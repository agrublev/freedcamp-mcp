// ── Streamable HTTP transport with OAuth 2.1 authorization ─────────────────
//
// Enabled with MCP_TRANSPORT=http. Exposes:
//   POST/GET/DELETE /mcp                     — MCP endpoint (bearer auth)
//   /.well-known/oauth-authorization-server  — OAuth metadata
//   /authorize, /token, /register            — OAuth flow endpoints
//   GET /oauth/callback                      — return from Freedcamp's consent screen
//
// Each MCP client completes the OAuth flow: /authorize sends the user to
// Freedcamp's consent screen (the fc_mcp OAuth flow) and /oauth/callback
// exchanges the result for Freedcamp tokens. The resulting bearer token
// carries the user's Freedcamp access token; buildServer is called once per
// sign-in with a FreedcampHandler that calls the API with it.

import express from "express";
import crypto from "crypto";
import {
    mcpAuthRouter,
    getOAuthProtectedResourceMetadataUrl
} from "@modelcontextprotocol/sdk/server/auth/router.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { FreedcampOAuthProvider, OAUTH_CALLBACK_PATH } from "./oauth.js";
import { FreedcampOAuthClient } from "./operations/fc-oauth.js";
import { VERSION } from "./common/version.js";

// Sessions with no request (and no open GET stream) for this long are closed.
// Most clients never send DELETE /mcp, so without this, sessions accumulate
// until the process hits its memory limit. Clients transparently re-initialize
// after a 404 on an unknown session ID (MCP spec, Streamable HTTP §Session
// Management), and all user state lives in the bearer token, not the session.
const SESSION_IDLE_MS = Number(process.env.MCP_SESSION_IDLE_MS ?? 30 * 60 * 1000);
const MAX_SESSIONS = Number(process.env.MCP_MAX_SESSIONS || 1000);
const SWEEP_INTERVAL_MS = Number(process.env.MCP_SESSION_SWEEP_MS || 60 * 1000);
const STATS_INTERVAL_MS = Number(process.env.MCP_STATS_INTERVAL_MS || 5 * 60 * 1000);

export async function startHttpServer({ buildServer, handlerForToken, dropHandlerForToken, handlerCount }) {
    const port = Number(process.env.PORT || 3000);
    const host = process.env.HOST || "127.0.0.1";
    const publicUrl = (
        process.env.MCP_PUBLIC_URL || `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${port}`
    ).replace(/\/$/, "");

    // Freedcamp sends the user back here after the consent screen. The same
    // string is used as redirect_uri in the authorize and token requests.
    const callbackUrl = `${publicUrl}${OAUTH_CALLBACK_PATH}`;
    const provider = new FreedcampOAuthProvider({
        upstream: new FreedcampOAuthClient({
            redirectUri: callbackUrl,
            baseUrl: process.env.FREEDCAMP_OAUTH_URL
        }),
        secureCookies: publicUrl.startsWith("https://"),
        tokenSecret: process.env.OAUTH_TOKEN_SECRET,
        allowedRedirectHosts: (process.env.OAUTH_ALLOWED_REDIRECT_HOSTS || "")
            .split(",")
            .map((h) => h.trim().toLowerCase())
            .filter(Boolean)
    });
    if (!process.env.OAUTH_TOKEN_SECRET) {
        console.error(
            "[oauth] OAUTH_TOKEN_SECRET is not set — generated a random secret. " +
                "All issued tokens become invalid when the server restarts. " +
                "Set OAUTH_TOKEN_SECRET to a stable random value in production."
        );
    }

    const app = express();
    app.disable("x-powered-by");
    app.set("trust proxy", 1);
    app.use(express.json());

    const mcpUrl = new URL(`${publicUrl}/mcp`);
    const resourceMetadataUrl = getOAuthProtectedResourceMetadataUrl(mcpUrl);

    // Convenience alias: some clients probe the bare well-known path (without
    // the /mcp suffix) for protected-resource metadata.
    app.get("/.well-known/oauth-protected-resource", (_req, res) =>
        res.redirect(308, resourceMetadataUrl)
    );

    // Accept unknown client_ids at /authorize (stale registrations cached by
    // MCP clients) rather than failing with invalid_client. See adoptClient.
    app.all("/authorize", express.urlencoded({ extended: false }), async (req, res, next) => {
        const params = req.method === "POST" ? { ...req.query, ...req.body } : req.query;
        const { client_id: clientId, redirect_uri: redirectUri } = params;
        // A client re-adopted at /token has no redirect URIs yet.
        const known = typeof clientId === "string" && (await provider.clientsStore.getClient(clientId));
        if (typeof clientId === "string" && (!known || !known.redirect_uris?.length)) {
            if (provider.adoptClient(clientId, redirectUri)) {
                console.error(`[oauth] adopted unknown client_id ${clientId.slice(0, 24)}… for ${redirectUri}`);
            }
        }
        next();
    });

    // Same idea at /token for refresh: an adopted client is forgotten on
    // restart, but its refresh token proves the client_id it was issued to.
    app.post("/token", express.urlencoded({ extended: false }), async (req, res, next) => {
        // RFC 6749 §2.3.1: a client with a secret may send its credentials in an
        // HTTP Basic header instead of the form (client_secret_basic, the RFC 7591
        // default when a registration names no method). The SDK's token handler
        // only reads the form, so copy them over; a form client_id wins.
        const basic = /^Basic\s+(\S+)$/i.exec(req.headers.authorization || "");
        if (basic && req.body && req.body.client_id === undefined) {
            const pair = Buffer.from(basic[1], "base64").toString("utf8");
            const colon = pair.indexOf(":");
            if (colon > 0) {
                const formDecode = (v) => {
                    try {
                        return decodeURIComponent(v.replace(/\+/g, " "));
                    } catch {
                        return v;
                    }
                };
                req.body.client_id = formDecode(pair.slice(0, colon));
                req.body.client_secret = formDecode(pair.slice(colon + 1));
            }
        }
        const { grant_type: grantType, client_id: clientId, refresh_token: refreshToken } = req.body || {};
        if (grantType === "refresh_token" && typeof clientId === "string") {
            provider.adoptClientForRefresh(clientId, refreshToken);
        }
        next();
    });

    // OAuth authorization server endpoints (metadata, /authorize, /token, /register).
    app.use(
        mcpAuthRouter({
            provider,
            issuerUrl: new URL(publicUrl),
            baseUrl: new URL(publicUrl),
            resourceServerUrl: mcpUrl,
            serviceDocumentationUrl: new URL(
                "https://github.com/agrublev/freedcamp-mcp#readme"
            )
        })
    );

    // Return leg of the Freedcamp consent screen (code or error=access_denied).
    app.get(OAUTH_CALLBACK_PATH, async (req, res) => {
        try {
            await provider.handleCallback(req, res);
        } catch (error) {
            console.error(`[oauth] callback failed: ${error?.message}`);
            if (!res.headersSent) res.status(500).send("Sign-in failed. Start the connection again.");
        }
    });

    const bearerAuth = requireBearerAuth({
        verifier: provider,
        resourceMetadataUrl
    });

    // A session belongs to a sign-in, not to one bearer string: the grant id
    // stays the same when the client refreshes its token. Legacy API-key
    // tokens have no grant id and are never refreshed, so the token is used.
    const ownerOf = (auth) => auth.extra?.grantId || auth.token;

    // Active MCP sessions: sessionId → { transport, server, fc, owner, lastActivity, openStreams }
    const sessions = new Map();

    // Map owner → Set<sessionId> to track all sessions for a user
    const tokenSessions = new Map();

    // Counters since process start, logged with periodic stats.
    const counters = { created: 0, closedByClient: 0, evictedIdle: 0, evictedCap: 0, unknownSessionId: 0 };

    const forgetSession = (sid, token) => {
        if (!sessions.delete(sid)) return false;
        const sids = tokenSessions.get(token);
        if (sids) {
            sids.delete(sid);
            if (sids.size === 0) {
                tokenSessions.delete(token);
                dropHandlerForToken(token);
            }
        }
        return true;
    };

    const evictSession = (sid, reason) => {
        const session = sessions.get(sid);
        if (!session || !forgetSession(sid, session.owner)) return;
        counters[reason]++;
        session.transport.close().catch(() => {});
        session.server.close().catch(() => {});
    };

    const touch = (session) => {
        session.lastActivity = Date.now();
    };

    const sweepSessions = () => {
        const now = Date.now();
        if (SESSION_IDLE_MS > 0) {
            for (const [sid, session] of sessions) {
                if (session.openStreams === 0 && now - session.lastActivity > SESSION_IDLE_MS) {
                    evictSession(sid, "evictedIdle");
                }
            }
        }
        if (sessions.size > MAX_SESSIONS) {
            const oldest = [...sessions.entries()].sort((a, b) => a[1].lastActivity - b[1].lastActivity);
            for (const [sid] of oldest.slice(0, sessions.size - MAX_SESSIONS)) evictSession(sid, "evictedCap");
        }
        provider.pruneExpiredCodes();
    };
    setInterval(sweepSessions, SWEEP_INTERVAL_MS).unref();

    // One JSON line per interval to correlate session counts with memory use.
    const logStats = () => {
        const mem = process.memoryUsage();
        let oldestIdleS = 0;
        for (const session of sessions.values()) {
            oldestIdleS = Math.max(oldestIdleS, Math.round((Date.now() - session.lastActivity) / 1000));
        }
        console.error(
            "[stats] " +
                JSON.stringify({
                    sessions: sessions.size,
                    users: tokenSessions.size,
                    handlers: handlerCount ? handlerCount() : undefined,
                    oauthClients: provider.clientCount(),
                    oauthAdoptedClients: provider.adoptedClientCount(),
                    pendingCodes: provider.pendingCodeCount(),
                    pendingSignIns: provider.pendingAuthCount(),
                    oldestIdleS,
                    ...counters,
                    rssMB: Math.round(mem.rss / 1048576),
                    heapUsedMB: Math.round(mem.heapUsed / 1048576),
                    uptimeS: Math.round(process.uptime())
                })
        );
    };
    setInterval(logStats, STATS_INTERVAL_MS).unref();

    const unknownSession = (res) => {
        counters.unknownSessionId++;
        res.status(404).json({
            jsonrpc: "2.0",
            error: { code: -32001, message: "Session not found" },
            id: null
        });
    };

    // Points the handler at the Freedcamp access token carried by this
    // request's bearer token. After a refresh the client sends a newer token
    // on the same session; an older token never replaces a newer one, unless
    // Freedcamp rejected the one in use. Returns true when the token changed.
    const applyAccessToken = (fc, auth) => {
        const accessToken = auth.extra?.accessToken;
        if (!accessToken || fc.accessToken === accessToken) return false;
        if (
            fc.accessToken &&
            !provider.isUpstreamTokenDead(fc.accessToken) &&
            (auth.expiresAt || 0) < (fc.accessTokenExpiresAt || 0)
        ) {
            return false;
        }
        fc.accessToken = accessToken;
        fc.accessTokenExpiresAt = auth.expiresAt;
        fc.onAccessTokenRejected = (rejected) => provider.markUpstreamTokenDead(rejected);
        return true;
    };

    // Loads the session data that name-based tools read; shared by concurrent
    // requests for the same sign-in. A failed load is not kept, so it is tried
    // again on the next new session or token change.
    const loadSession = async (fc) => {
        if (!fc.ready) fc.ready = fc.initialize();
        await fc.ready;
        if (!fc.getSession()) fc.ready = null;
    };

    const getHandler = async (owner, auth) => {
        const fc = handlerForToken(owner);
        if (auth.extra?.accessToken) {
            applyAccessToken(fc, auth);
            await loadSession(fc);
        } else if (!fc.apiKey) {
            // Legacy bearer token that embeds an API key/secret.
            fc.apiKey = auth.extra?.apiKey;
            fc.apiSecret = auth.extra?.apiSecret;
            fc.sessionToken = null;
            fc.userId = null;
            await fc.initialize();
        }
        return fc;
    };

    app.post("/mcp", bearerAuth, async (req, res) => {
        const owner = ownerOf(req.auth);
        const sessionId = req.headers["mcp-session-id"];
        try {
            let session;
            if (sessionId && !sessions.has(sessionId)) {
                unknownSession(res);
                return;
            } else if (sessionId) {
                session = sessions.get(sessionId);
                // Verify that this session belongs to the authenticated token
                if (session.owner !== owner) {
                    res.status(403).json({
                        jsonrpc: "2.0",
                        error: {
                            code: -32000,
                            message: "Forbidden: Session belongs to a different user"
                        },
                        id: null
                    });
                    return;
                }
            } else if (!sessionId && isInitializeRequest(req.body)) {
                // New initialization request
                const fc = await getHandler(owner, req.auth);
                const transport = new StreamableHTTPServerTransport({
                    sessionIdGenerator: () => crypto.randomUUID(),
                    enableJsonResponse: true,
                    onsessioninitialized: (sid) => {
                        counters.created++;
                        sessions.set(sid, { transport, server, fc, owner, lastActivity: Date.now(), openStreams: 0 });
                        let sids = tokenSessions.get(owner);
                        if (!sids) {
                            sids = new Set();
                            tokenSessions.set(owner, sids);
                        }
                        sids.add(sid);
                    },
                    onsessionclosed: (sid) => {
                        if (forgetSession(sid, owner)) counters.closedByClient++;
                    }
                });
                const server = buildServer(fc, { hosted: true });
                await server.connect(transport);
                await transport.handleRequest(req, res, req.body);
                return;
            } else {
                res.status(400).json({
                    jsonrpc: "2.0",
                    error: {
                        code: -32000,
                        message: "Bad Request: No valid session ID provided or session expired"
                    },
                    id: null
                });
                return;
            }

            touch(session);
            if (applyAccessToken(session.fc, req.auth) && !session.fc.getSession()) {
                await loadSession(session.fc);
            }
            await session.transport.handleRequest(req, res, req.body);
        } catch (error) {
            // Message only: a full axios error carries the Authorization header.
            console.error(`[http] MCP request failed: ${error?.message}`);
            if (!res.headersSent) {
                res.status(500).json({ error: "internal_error", message: error.message });
            }
        }
    });

    app.get("/mcp", bearerAuth, async (req, res) => {
        const owner = ownerOf(req.auth);
        const sessionId = req.headers["mcp-session-id"];
        if (!sessionId) {
            res.status(400).send("Missing session ID");
            return;
        }
        const session = sessions.get(sessionId);
        if (!session) return unknownSession(res);
        if (session.owner !== owner) {
            res.status(403).send("Session belongs to a different user");
            return;
        }
        // An open GET stream keeps the session alive; activity resumes from when it closes.
        touch(session);
        session.openStreams++;
        res.on("close", () => {
            session.openStreams--;
            touch(session);
        });
        await session.transport.handleRequest(req, res);
    });

    app.delete("/mcp", bearerAuth, async (req, res) => {
        const owner = ownerOf(req.auth);
        const sessionId = req.headers["mcp-session-id"];
        if (!sessionId) {
            res.status(400).send("Missing session ID");
            return;
        }
        const session = sessions.get(sessionId);
        if (!session) return unknownSession(res);
        if (session.owner !== owner) {
            res.status(403).send("Session belongs to a different user");
            return;
        }
        await session.transport.handleRequest(req, res);
    });

    app.get(["/healthz", "/mcp/health"], (_req, res) => res.json({ ok: true, version: VERSION }));

    return await new Promise((resolve, reject) => {
        const listener = app.listen(port, host, () => {
            console.error(`Freedcamp MCP Server (HTTP + OAuth) listening on http://${host}:${port}`);
            console.error(`  MCP endpoint:      ${publicUrl}/mcp`);
            console.error(`  OAuth metadata:    ${publicUrl}/.well-known/oauth-authorization-server`);
            console.error(`  Authorization URL: ${publicUrl}/authorize`);
            console.error(`  Freedcamp callback: ${callbackUrl}`);
            resolve(listener);
        });
        listener.on("error", reject);
    });
}
