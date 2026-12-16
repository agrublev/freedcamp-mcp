// ── OAuth 2.1 authorization server for the Freedcamp MCP HTTP transport ────
//
// MCP clients talk OAuth 2.1 (PKCE, dynamic registration) to this server via
// the SDK's mcpAuthRouter. The user signs in upstream on Freedcamp's own
// consent screen (the fc_mcp OAuth flow, see operations/fc-oauth.js):
//
//   MCP client → /authorize → Freedcamp consent → /oauth/callback
//     → Freedcamp code exchanged for Freedcamp tokens
//     → MCP client gets its own authorization code → /token (PKCE)
//
// Nothing is stored on disk. The MCP access token embeds the Freedcamp access
// token and the MCP refresh token embeds the Freedcamp refresh token, both
// encrypted with AES-256-GCM using a key derived (scrypt) from the
// OAUTH_TOKEN_SECRET env var. Freedcamp tokens are refreshed only inside the
// MCP refresh grant, so a rotated Freedcamp refresh token always reaches the
// client. Set OAUTH_TOKEN_SECRET to a stable random value in production;
// otherwise a random secret is generated at startup (issuing new tokens on
// every restart).
//
// Codes and tokens are never logged.

import crypto from "crypto";
import {
    InvalidClientMetadataError,
    InvalidGrantError,
    InvalidRequestError,
    InvalidTokenError,
    ServerError,
    TemporarilyUnavailableError
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { renderConfirmPage, renderErrorPage } from "./common/oauth-pages.js";

/** Path of the Freedcamp OAuth callback route (appended to MCP_PUBLIC_URL). */
export const OAUTH_CALLBACK_PATH = "/oauth/callback";

const AUTH_CODE_BYTES = 32;
const SCRYPT_KEYLEN = 32;
const AUTH_CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes
// How long the user has to finish Freedcamp's consent screen.
const PENDING_AUTH_TTL_MS = 10 * 60 * 1000;
// Upper bounds on in-memory maps that unauthenticated requests can grow.
const MAX_PENDING_AUTHS = 5000;
const MAX_DEAD_TOKENS = 5000;
// A rejected-token mark is dropped after this long; a token that is really
// dead is simply marked again on its next 401.
const DEAD_TOKEN_TTL_MS = 10 * 60 * 1000;
// A retried refresh request (lost response, concurrent tabs) gets the same
// answer for this long, because Freedcamp may rotate the refresh token.
const REFRESH_REPLAY_MS = 60 * 1000;
// MCP access tokens expire this long before the Freedcamp token they carry.
const EXPIRY_MARGIN_S = 60;
const CLIENT_ID_PREFIX = "fc1.";
// Upper bound on in-memory "adopted" clients (see adoptClient) so that
// requests with random client_ids cannot grow memory without limit.
const MAX_ADOPTED_CLIENTS = 1000;
const ADOPTABLE_CLIENT_ID = /^[\x21-\x7e]{1,256}$/;
const DEFAULT_APP_NAME = "Freedcamp MCP";
const CONFIRM_COOKIE = "fc_mcp_confirm";
const FLOW_COOKIE_PREFIX = "fc_mcp_flow_";
const COOKIE_VALUE = /^[A-Za-z0-9_-]{20,64}$/;
// Authorization errors that may be passed through from Freedcamp's callback.
const PASSTHROUGH_ERRORS = new Set(["access_denied", "temporarily_unavailable"]);

// Redirect hosts of well-known MCP clients. Authorizing for any other web host
// shows a confirmation page first, since dynamic client registration is open
// and anyone can register a client with any redirect URI.
const DEFAULT_TRUSTED_REDIRECT_HOSTS = ["claude.ai", "claude.com", "chatgpt.com", "chat.openai.com"];
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const sha256 = (value) => crypto.createHash("sha256").update(String(value)).digest("hex");
const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");

/** True when sha256(value) equals the expected hex digest (constant time). */
function matchesHash(value, expectedHash) {
    if (typeof value !== "string" || !value || !expectedHash) return false;
    return crypto.timingSafeEqual(Buffer.from(sha256(value), "hex"), Buffer.from(expectedHash, "hex"));
}

function parseCookies(header) {
    const out = {};
    for (const part of String(header || "").split(";")) {
        const i = part.indexOf("=");
        if (i < 1) continue;
        out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
    }
    return out;
}

/**
 * OAuthServerProvider implementation that signs users in with Freedcamp's
 * fc_mcp OAuth consent flow.
 */
export class FreedcampOAuthProvider {
    /**
     * @param {object} [opts]
     * @param {string} [opts.tokenSecret] key material for token encryption
     * @param {string[]} [opts.allowedRedirectHosts] strict redirect allowlist
     * @param {import("./operations/fc-oauth.js").FreedcampOAuthClient} [opts.upstream]
     *   Freedcamp OAuth client; required for /authorize, the callback and refresh
     * @param {boolean} [opts.secureCookies] add Secure to cookies (HTTPS deployments)
     */
    constructor({ tokenSecret, allowedRedirectHosts, upstream, secureCookies = false } = {}) {
        // Key used to encrypt tokens. A random per-boot secret is secure (and
        // means nothing decryptable is ever persisted), but invalidates all
        // tokens on restart — production deployments should set
        // OAUTH_TOKEN_SECRET to a stable value.
        this._tokenSecret = tokenSecret || crypto.randomBytes(32).toString("hex");
        this._encryptionKey = null;
        this._upstream = upstream || null;
        this._secureCookies = Boolean(secureCookies);
        // __Host- cookies cannot be set from another subdomain; browsers only
        // accept the prefix on Secure cookies.
        this._confirmCookie = (this._secureCookies ? "__Host-" : "") + CONFIRM_COOKIE;
        // Sign-ins waiting on Freedcamp's consent screen: upstream state →
        // { clientId, codeChallenge, redirectUri, state, resource, scopes,
        //   cookieName, nonceHash, expiresAt }
        this._pendingAuths = new Map();
        // Pending authorization codes: code → { clientId, codeChallenge,
        // redirectUri, resource, scopes, upstream, expiresAt }
        this._authCodes = new Map();
        // Recent refresh results, keyed by a hash of the MCP refresh token.
        this._refreshes = new Map();
        // Hashes of Freedcamp access tokens that Freedcamp rejected.
        this._deadUpstreamTokens = new Map();
        // Cache of registered OAuth clients. The client_id itself is the
        // encrypted registration (see _decodeClientId), so clients survive
        // restarts and this map is only a lookup cache.
        this._clients = new Map();
        // Unknown client_ids seen at /authorize, accepted as public clients
        // (see adoptClient): client_id → client.
        this._adoptedClients = new Map();
        // Optional strict mode (OAUTH_ALLOWED_REDIRECT_HOSTS): when set, web
        // redirect URIs must point at one of these hosts. Loopback and custom
        // URI schemes (desktop/CLI clients) are always allowed, since an
        // attacker cannot receive a code delivered to the victim's own machine.
        this._allowedRedirectHosts = allowedRedirectHosts?.length ? new Set(allowedRedirectHosts) : null;
        this._trustedRedirectHosts = new Set([...DEFAULT_TRUSTED_REDIRECT_HOSTS, ...(allowedRedirectHosts || [])]);
        this.clientsStore = {
            getClient: (clientId) =>
                this._clients.get(clientId) || this._adoptedClients.get(clientId) || this._decodeClientId(clientId),
            registerClient: (client) => {
                for (const uri of client.redirect_uris || []) {
                    if (!this._redirectAllowed(uri)) {
                        throw new InvalidClientMetadataError(`redirect_uri not allowed: ${uri}`);
                    }
                }
                const { client_id: _ignored, ...metadata } = client;
                metadata.client_id_issued_at = Math.floor(Date.now() / 1000);
                const full = {
                    ...metadata,
                    client_id: CLIENT_ID_PREFIX + this._encrypt({ typ: "client", client: metadata })
                };
                this._clients.set(full.client_id, full);
                return full;
            }
        };
    }

    /**
     * Accepts an unknown client_id at /authorize instead of failing with
     * invalid_client. Clients cache their registration indefinitely, so ids
     * from an older server version, a rotated OAUTH_TOKEN_SECRET, or another
     * deployment would otherwise lock users out until they clear the client's
     * stored credentials by hand.
     *
     * This grants nothing beyond what open dynamic client registration already
     * allows: the client is public (no secret, PKCE required), the redirect URI
     * must pass the same checks as at /register, and unknown redirect hosts
     * still get the confirmation page. Returns undefined if not adoptable.
     */
    adoptClient(clientId, redirectUri) {
        if (typeof clientId !== "string" || !ADOPTABLE_CLIENT_ID.test(clientId)) return undefined;
        if (typeof redirectUri !== "string" || !URL.canParse(redirectUri)) return undefined;
        if (!this._redirectAllowed(redirectUri)) return undefined;
        if (this.clientsStore.getClient(clientId) && !this._adoptedClients.has(clientId)) return undefined;

        const existing = this._adoptedClients.get(clientId);
        const client = {
            client_id: clientId,
            client_name: "An unregistered application",
            redirect_uris: [...new Set([...(existing?.redirect_uris || []), redirectUri])].slice(-10),
            token_endpoint_auth_method: "none",
            grant_types: ["authorization_code", "refresh_token"],
            response_types: ["code"],
            client_id_issued_at: existing?.client_id_issued_at ?? Math.floor(Date.now() / 1000)
        };
        // Re-insert so Map order tracks recency, then evict the oldest.
        this._adoptedClients.delete(clientId);
        this._adoptedClients.set(clientId, client);
        while (this._adoptedClients.size > MAX_ADOPTED_CLIENTS) {
            this._adoptedClients.delete(this._adoptedClients.keys().next().value);
        }
        return client;
    }

    /**
     * Re-adopts an unregistered client at /token when it presents a refresh
     * token this server issued to that same client_id. Adopted clients live
     * only in memory, so without this a restart would break their refresh.
     * Returns undefined if the token does not prove the client_id.
     */
    adoptClientForRefresh(clientId, refreshToken) {
        if (typeof clientId !== "string" || !ADOPTABLE_CLIENT_ID.test(clientId)) return undefined;
        if (this.clientsStore.getClient(clientId)) return undefined;
        let payload;
        try {
            payload = this._decrypt(refreshToken);
        } catch {
            return undefined;
        }
        if (payload?.typ !== "refresh" || payload.clientId !== clientId) return undefined;
        const client = {
            client_id: clientId,
            client_name: "An unregistered application",
            redirect_uris: [],
            token_endpoint_auth_method: "none",
            grant_types: ["authorization_code", "refresh_token"],
            response_types: ["code"],
            client_id_issued_at: Math.floor(Date.now() / 1000)
        };
        this._adoptedClients.set(clientId, client);
        while (this._adoptedClients.size > MAX_ADOPTED_CLIENTS) {
            this._adoptedClients.delete(this._adoptedClients.keys().next().value);
        }
        return client;
    }

    /** Classifies a redirect URI: "local" (loopback/custom scheme), "trusted", or "unknown". */
    _redirectKind(uri) {
        let u;
        try {
            u = new URL(uri);
        } catch {
            return "unknown";
        }
        if (u.protocol !== "http:" && u.protocol !== "https:") return "local";
        if (LOOPBACK_HOSTS.has(u.hostname)) return "local";
        if (u.protocol === "https:" && this._trustedRedirectHosts.has(u.hostname)) return "trusted";
        return "unknown";
    }

    _redirectAllowed(uri) {
        if (!this._allowedRedirectHosts) return true;
        let u;
        try {
            u = new URL(uri);
        } catch {
            return false;
        }
        if (u.protocol !== "http:" && u.protocol !== "https:") return true;
        if (LOOPBACK_HOSTS.has(u.hostname)) return true;
        return u.protocol === "https:" && this._allowedRedirectHosts.has(u.hostname);
    }

    /** Drops expired sign-ins, unexchanged codes and stale refresh results. */
    pruneExpiredCodes() {
        const now = Date.now();
        for (const map of [this._pendingAuths, this._authCodes, this._refreshes]) {
            for (const [key, entry] of map) {
                if (entry.expiresAt < now) map.delete(key);
            }
        }
    }

    clientCount() {
        return this._clients.size;
    }

    adoptedClientCount() {
        return this._adoptedClients.size;
    }

    pendingCodeCount() {
        return this._authCodes.size;
    }

    pendingAuthCount() {
        return this._pendingAuths.size;
    }

    _key() {
        if (!this._encryptionKey) {
            this._encryptionKey = crypto.scryptSync(this._tokenSecret, "freedcamp-mcp-oauth", SCRYPT_KEYLEN);
        }
        return this._encryptionKey;
    }

    _encrypt(payload) {
        const iv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv("aes-256-gcm", this._key(), iv);
        const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
        const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
        const tag = cipher.getAuthTag();
        return Buffer.concat([iv, tag, encrypted]).toString("base64url");
    }

    /** Recovers a client registration from its stateless client_id, or undefined. */
    _decodeClientId(clientId) {
        if (typeof clientId !== "string" || !clientId.startsWith(CLIENT_ID_PREFIX)) return undefined;
        let payload;
        try {
            payload = this._decrypt(clientId.slice(CLIENT_ID_PREFIX.length));
        } catch {
            return undefined;
        }
        if (payload?.typ !== "client" || !payload.client) return undefined;
        const full = { ...payload.client, client_id: clientId };
        this._clients.set(clientId, full);
        return full;
    }

    _decrypt(token) {
        const raw = Buffer.from(String(token), "base64url");
        if (raw.length < 12 + 16 + 1) throw new Error("malformed token");
        const iv = raw.subarray(0, 12);
        const tag = raw.subarray(12, 28);
        const ciphertext = raw.subarray(28);
        const decipher = crypto.createDecipheriv("aes-256-gcm", this._key(), iv);
        decipher.setAuthTag(tag);
        const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
        return JSON.parse(plaintext.toString("utf8"));
    }

    _cookie(name, value, { sameSite, maxAgeS }) {
        return (
            `${name}=${value}; Path=/; Max-Age=${maxAgeS}; HttpOnly; SameSite=${sameSite}` +
            (this._secureCookies ? "; Secure" : "")
        );
    }

    // ── /authorize: send the user to Freedcamp's consent screen ────────────

    /**
     * Known MCP clients and local apps are redirected straight to Freedcamp.
     * Any other redirect destination first gets a confirmation page that
     * names where the access will be sent.
     */
    async authorize(client, params, res) {
        const { redirectUri } = params;
        // Clients registered before an allowlist was configured are still in memory.
        if (!this._redirectAllowed(redirectUri)) {
            throw new InvalidRequestError("redirect_uri not allowed");
        }
        if (!this._upstream) {
            throw new ServerError("Freedcamp sign-in is not configured");
        }
        // Every client is confirmed here first: Freedcamp sees one static
        // client (fc_mcp) and may not ask again for a repeat authorization.
        if (!this._isConfirmed(res.req, client, redirectUri)) {
            return this._renderConfirm(client, params, res);
        }
        this._redirectToFreedcamp(client, params, res);
    }

    _clientName(client) {
        const name = typeof client.client_name === "string" ? client.client_name.trim() : "";
        return name ? name.slice(0, 100) : "An unnamed application";
    }

    /** App name shown on Freedcamp's consent screen. */
    _upstreamAppName(client) {
        if (this._adoptedClients.has(client.client_id)) return DEFAULT_APP_NAME;
        const name =
            typeof client.client_name === "string"
                ? // eslint-disable-next-line no-control-regex
                  client.client_name.replace(/[\x00-\x1f\x7f]/g, "").trim()
                : "";
        return name ? name.slice(0, 60) : DEFAULT_APP_NAME;
    }

    /**
     * The confirmation page posts back a token that must equal a
     * SameSite=Strict cookie, so another site cannot skip the page by
     * auto-submitting the form.
     */
    _isConfirmed(req, client, redirectUri) {
        if (req.method !== "POST") return false;
        const submitted = req.body?.confirm;
        const cookie = parseCookies(req.headers?.cookie)[this._confirmCookie];
        if (typeof submitted !== "string" || !COOKIE_VALUE.test(submitted)) return false;
        if (typeof cookie !== "string" || !COOKIE_VALUE.test(cookie)) return false;
        return matchesHash(submitted, sha256(this._confirmToken(cookie, client, redirectUri)));
    }

    /**
     * The form token for one browser (its cookie secret), client and redirect
     * destination. Keyed with the server secret, so a planted cookie does not
     * let anyone compute it, and a token for one client is no use for another.
     */
    _confirmToken(cookieSecret, client, redirectUri) {
        return crypto
            .createHmac("sha256", this._key())
            .update(`confirm\n${cookieSecret}\n${client.client_id}\n${redirectUri}`)
            .digest("base64url");
    }

    _renderConfirm(client, params, res) {
        const { state, redirectUri, codeChallenge, scopes = [], resource } = params;
        const existing = parseCookies(res.req.headers?.cookie)[this._confirmCookie];
        const cookieSecret = COOKIE_VALUE.test(existing || "") ? existing : randomToken();
        const confirm = this._confirmToken(cookieSecret, client, redirectUri);
        res.append(
            "Set-Cookie",
            this._cookie(this._confirmCookie, cookieSecret, {
                sameSite: "Strict",
                maxAgeS: PENDING_AUTH_TTL_MS / 1000
            })
        );
        const fields = {
            response_type: "code",
            client_id: client.client_id,
            redirect_uri: redirectUri,
            code_challenge: codeChallenge,
            code_challenge_method: "S256"
        };
        if (state !== undefined) fields.state = state;
        if (scopes.length) fields.scope = scopes.join(" ");
        if (resource) fields.resource = resource.href;
        fields.confirm = confirm;
        renderConfirmPage(res, {
            clientName: this._clientName(client),
            redirectUri,
            fields,
            unverified: this._redirectKind(redirectUri) === "unknown"
        });
    }

    _redirectToFreedcamp(client, params, res) {
        const { state, redirectUri, codeChallenge, scopes = [], resource } = params;
        this.pruneExpiredCodes();
        // Full: turn the new sign-in away rather than drop someone else's.
        if (this._pendingAuths.size >= MAX_PENDING_AUTHS) {
            throw new TemporarilyUnavailableError("Too many sign-ins in progress; try again shortly");
        }
        // The callback must come from the browser that started here: the
        // upstream state alone could be handed to someone else as a link.
        const upstreamState = randomToken();
        const nonce = randomToken();
        const cookieName = FLOW_COOKIE_PREFIX + crypto.randomBytes(6).toString("hex");
        this._pendingAuths.set(upstreamState, {
            clientId: client.client_id,
            codeChallenge,
            redirectUri,
            state,
            resource: resource ? resource.href : undefined,
            scopes,
            cookieName,
            nonceHash: sha256(nonce),
            expiresAt: Date.now() + PENDING_AUTH_TTL_MS
        });
        // Lax: the return from freedcamp.com is a cross-site top-level GET.
        res.append(
            "Set-Cookie",
            this._cookie(cookieName, nonce, { sameSite: "Lax", maxAgeS: PENDING_AUTH_TTL_MS / 1000 })
        );
        res.setHeader("Cache-Control", "no-store");
        res.redirect(
            302,
            this._upstream.authorizeUrl({ state: upstreamState, name: this._upstreamAppName(client) })
        );
    }

    // ── /oauth/callback: Freedcamp sends the user back here ────────────────

    /**
     * Express handler for the Freedcamp callback. On success the Freedcamp
     * code is exchanged for tokens and the user is redirected to the MCP
     * client with an authorization code. A denial or failed exchange goes
     * back to the MCP client as an OAuth error redirect; a callback that
     * cannot be matched to a sign-in gets an error page and no redirect.
     */
    async handleCallback(req, res) {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Referrer-Policy", "no-referrer");
        const { state: upstreamState, code, error } = req.query || {};
        const cookies = parseCookies(req.headers?.cookie);
        let stateKey = typeof upstreamState === "string" ? upstreamState : undefined;
        // A denial that arrives without state is matched by the browser's
        // flow cookie instead, so the client still gets its error redirect.
        // Never done for a code: that would let a code be injected.
        // Only when the browser arrives from Freedcamp, so another site
        // cannot cancel a sign-in by sending the user here.
        if (
            !this._pendingAuths.has(stateKey) &&
            typeof error === "string" &&
            error &&
            !code &&
            this._cameFromUpstream(req)
        ) {
            stateKey = this._pendingStateForCookies(cookies);
        }
        const entry = this._pendingAuths.get(stateKey);
        if (entry) this._pendingAuths.delete(stateKey); // single use
        if (!entry || entry.expiresAt < Date.now()) {
            return renderErrorPage(res, 400, "This sign-in link has expired or was already used.");
        }
        const cookie = cookies[entry.cookieName];
        res.append("Set-Cookie", this._cookie(entry.cookieName, "", { sameSite: "Lax", maxAgeS: 0 }));
        if (!matchesHash(cookie, entry.nonceHash)) {
            return renderErrorPage(res, 400, "This sign-in was started in a different browser.");
        }

        const fail = (errorCode, description) => {
            const target = new URL(entry.redirectUri);
            target.searchParams.set("error", errorCode);
            target.searchParams.set("error_description", description);
            if (entry.state !== undefined) target.searchParams.set("state", entry.state);
            res.redirect(302, target.href);
        };

        if (typeof error === "string" && error) {
            if (error === "access_denied") {
                return fail("access_denied", "The user denied access to their Freedcamp account");
            }
            return fail(
                PASSTHROUGH_ERRORS.has(error) ? error : "server_error",
                "Freedcamp could not complete the sign-in"
            );
        }
        if (typeof code !== "string" || !code) {
            return fail("server_error", "Freedcamp returned no authorization code");
        }

        let tokens;
        try {
            tokens = await this._upstream.exchangeCode(code);
        } catch (err) {
            console.error(`[oauth] Freedcamp code exchange failed: ${err?.message}`);
            return fail("server_error", "Could not complete the sign-in with Freedcamp");
        }

        const mcpCode = randomToken(AUTH_CODE_BYTES);
        this._authCodes.set(mcpCode, {
            clientId: entry.clientId,
            codeChallenge: entry.codeChallenge,
            redirectUri: entry.redirectUri,
            resource: entry.resource,
            scopes: entry.scopes,
            upstream: {
                accessToken: tokens.accessToken,
                refreshToken: tokens.refreshToken,
                expiresAt: Date.now() + tokens.expiresIn * 1000
            },
            expiresAt: Date.now() + AUTH_CODE_TTL_MS
        });
        const target = new URL(entry.redirectUri);
        target.searchParams.set("code", mcpCode);
        if (entry.state !== undefined) target.searchParams.set("state", entry.state);
        res.redirect(302, target.href);
    }

    /**
     * True when the request's Referer is Freedcamp's OAuth host or a subdomain
     * of it. A request with no Referer also passes: Freedcamp's page may send
     * none, and the user's client must still hear about a denial.
     */
    _cameFromUpstream(req) {
        if (!req.headers?.referer) return true;
        try {
            const from = new URL(req.headers.referer);
            const upstream = new URL(this._upstream.baseUrl);
            return (
                from.protocol === upstream.protocol &&
                (from.host === upstream.host || from.hostname.endsWith(`.${upstream.hostname}`))
            );
        } catch {
            return false;
        }
    }

    /** State of the one pending sign-in this browser's flow cookies belong to, if exactly one. */
    _pendingStateForCookies(cookies) {
        const names = Object.keys(cookies).filter((name) => name.startsWith(FLOW_COOKIE_PREFIX));
        if (!names.length) return undefined;
        const matches = [];
        for (const [state, entry] of this._pendingAuths) {
            if (names.includes(entry.cookieName) && matchesHash(cookies[entry.cookieName], entry.nonceHash)) {
                matches.push(state);
            }
        }
        return matches.length === 1 ? matches[0] : undefined;
    }

    // ── Code exchange ──────────────────────────────────────────────────────

    _takeCode(authorizationCode) {
        const entry = this._authCodes.get(authorizationCode);
        if (!entry) return undefined;
        this._authCodes.delete(authorizationCode); // single use
        if (entry.expiresAt < Date.now()) return undefined;
        return entry;
    }

    async challengeForAuthorizationCode(client, authorizationCode) {
        // Called by the SDK token handler for PKCE validation before the code
        // exchange, so this must peek (not consume) — the code is consumed in
        // exchangeAuthorizationCode below.
        const entry = this._authCodes.get(authorizationCode);
        if (!entry || entry.expiresAt < Date.now()) {
            throw new InvalidGrantError("Invalid or expired authorization code");
        }
        return entry.codeChallenge;
    }

    async exchangeAuthorizationCode(client, authorizationCode, _codeVerifier, redirectUri, resource) {
        const entry = this._takeCode(authorizationCode);
        if (!entry || entry.clientId !== client.client_id) {
            throw new InvalidGrantError("Invalid or expired authorization code");
        }
        if (redirectUri && entry.redirectUri && redirectUri !== entry.redirectUri) {
            throw new InvalidGrantError("redirect_uri does not match the authorization request");
        }
        return this._issueTokens({
            // Stable id for this sign-in; survives token refreshes so MCP
            // sessions stay attached to the same user.
            grantId: crypto.randomUUID(),
            clientId: client.client_id,
            scopes: entry.scopes,
            resource: resource?.href || entry.resource,
            upstream: entry.upstream
        });
    }

    /** Builds the MCP token response that wraps a set of Freedcamp tokens. */
    _issueTokens({ grantId, clientId, scopes = [], resource, upstream }) {
        const now = Math.floor(Date.now() / 1000);
        const upstreamExp = Math.floor(upstream.expiresAt / 1000);
        const exp = Math.max(now + 30, upstreamExp - EXPIRY_MARGIN_S);
        const shared = { gid: grantId, clientId, scopes, ...(resource ? { resource } : {}) };
        const response = {
            token_type: "bearer",
            access_token: this._encrypt({ typ: "access", ...shared, fcAccess: upstream.accessToken, exp }),
            expires_in: exp - now,
            ...(scopes.length ? { scope: scopes.join(" ") } : {})
        };
        if (upstream.refreshToken) {
            response.refresh_token = this._encrypt({
                typ: "refresh",
                ...shared,
                fcRefresh: upstream.refreshToken
            });
        }
        return response;
    }

    // ── Refresh ────────────────────────────────────────────────────────────

    /**
     * Refreshes the Freedcamp tokens and issues a new MCP token pair. This is
     * the only place Freedcamp tokens are refreshed.
     */
    async exchangeRefreshToken(client, refreshToken, _scopes, resource) {
        let payload;
        try {
            payload = this._decrypt(refreshToken);
        } catch {
            throw new InvalidGrantError("Invalid refresh token");
        }
        if (payload?.typ !== "refresh" || !payload.fcRefresh || payload.clientId !== client.client_id) {
            throw new InvalidGrantError("Invalid refresh token");
        }
        if (!this._upstream) throw new ServerError("Freedcamp sign-in is not configured");

        const key = sha256(refreshToken);
        const recent = this._refreshes.get(key);
        if (recent && recent.expiresAt > Date.now()) return recent.promise;

        const promise = this._refreshUpstream(payload, resource);
        this._refreshes.set(key, { promise, expiresAt: Date.now() + REFRESH_REPLAY_MS });
        promise.catch(() => this._refreshes.delete(key));
        return promise;
    }

    async _refreshUpstream(payload, resource) {
        let tokens;
        try {
            tokens = await this._upstream.refresh(payload.fcRefresh);
        } catch (err) {
            console.error(`[oauth] Freedcamp token refresh failed: ${err?.message}`);
            if (err?.rejected) {
                throw new InvalidGrantError("Freedcamp sign-in has expired; connect again");
            }
            throw new ServerError("Freedcamp is temporarily unavailable; try again");
        }
        // A fresh answer from Freedcamp outranks an earlier rejection.
        this._deadUpstreamTokens.delete(sha256(tokens.accessToken));
        return this._issueTokens({
            grantId: payload.gid,
            clientId: payload.clientId,
            scopes: Array.isArray(payload.scopes) ? payload.scopes : [],
            resource: resource?.href || payload.resource,
            upstream: {
                accessToken: tokens.accessToken,
                // Freedcamp may or may not rotate the refresh token.
                refreshToken: tokens.refreshToken || payload.fcRefresh,
                expiresAt: Date.now() + tokens.expiresIn * 1000
            }
        });
    }

    /**
     * Records that Freedcamp rejected an access token, so the MCP token that
     * carries it stops verifying and the client refreshes or signs in again.
     * @param {string} fcAccessToken
     */
    markUpstreamTokenDead(fcAccessToken) {
        if (typeof fcAccessToken !== "string" || !fcAccessToken) return;
        this._deadUpstreamTokens.set(sha256(fcAccessToken), Date.now());
        while (this._deadUpstreamTokens.size > MAX_DEAD_TOKENS) {
            this._deadUpstreamTokens.delete(this._deadUpstreamTokens.keys().next().value);
        }
    }

    /** True while a Freedcamp access token is marked as rejected. */
    isUpstreamTokenDead(fcAccessToken) {
        const key = sha256(fcAccessToken);
        const markedAt = this._deadUpstreamTokens.get(key);
        if (markedAt === undefined) return false;
        if (Date.now() - markedAt > DEAD_TOKEN_TTL_MS) {
            this._deadUpstreamTokens.delete(key);
            return false;
        }
        return true;
    }

    // ── Token verification (used by the bearer-auth middleware) ────────────

    async verifyAccessToken(token) {
        let payload;
        try {
            payload = this._decrypt(token);
        } catch {
            throw new InvalidTokenError("Invalid access token");
        }
        const isOAuth = payload?.typ === "access" && typeof payload.fcAccess === "string" && payload.fcAccess;
        // Tokens issued before the fc_mcp flow embed an API key/secret. They
        // keep working until they expire (30 days at most).
        const isLegacy = payload && payload.typ === undefined && payload.apiKey && payload.apiSecret;
        if (!isOAuth && !isLegacy) {
            throw new InvalidTokenError("Invalid access token");
        }
        if (payload.exp && payload.exp * 1000 < Date.now()) {
            throw new InvalidTokenError("Access token expired");
        }
        if (isOAuth && this.isUpstreamTokenDead(payload.fcAccess)) {
            throw new InvalidTokenError("Freedcamp access expired or was revoked");
        }
        return {
            token,
            clientId: payload.clientId || "unknown",
            scopes: Array.isArray(payload.scopes) ? payload.scopes : [],
            expiresAt: payload.exp,
            ...(payload.resource ? { resource: new URL(payload.resource) } : {}),
            extra: isOAuth
                ? { grantId: payload.gid, accessToken: payload.fcAccess }
                : { apiKey: payload.apiKey, apiSecret: payload.apiSecret }
        };
    }
}
