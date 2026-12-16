// ── Freedcamp OAuth client (the fc_mcp consent flow) ───────────────────────
//
// Freedcamp is the upstream identity provider for the HTTP transport:
//   1. GET  {base}/authorize?client_id=fc_mcp&redirect_uri&scope=API&name&state
//   2. POST {base}/token  grant_type=authorization_code&code&redirect_uri&client_id
//   3. POST {base}/token  grant_type=refresh_token&refresh_token&client_id
// Freedcamp has no PKCE, no client secret, and no real scopes.
//
// Nothing here logs or echoes codes, tokens, or token-endpoint bodies.

export const FC_OAUTH_CLIENT_ID = "fc_mcp";
export const FC_OAUTH_SCOPE = "API";
const DEFAULT_BASE_URL = "https://freedcamp.com/oauth";
const DEFAULT_EXPIRES_IN_S = 30 * 24 * 3600;
const TOKEN_TIMEOUT_MS = 20000;

/** A failed call to Freedcamp's token endpoint. `rejected` = Freedcamp refused the grant. */
export class FreedcampOAuthError extends Error {
    /**
     * @param {string} message safe to log; never contains token material
     * @param {{ status?: number, rejected?: boolean }} [info]
     */
    constructor(message, { status, rejected = false } = {}) {
        super(message);
        this.name = "FreedcampOAuthError";
        this.status = status;
        this.rejected = rejected;
    }
}

export class FreedcampOAuthClient {
    /**
     * @param {{ redirectUri: string, baseUrl?: string, fetchImpl?: typeof fetch }} opts
     *   redirectUri is sent verbatim in both the authorize and token requests.
     */
    constructor({ redirectUri, baseUrl, fetchImpl } = {}) {
        if (!redirectUri) throw new Error("FreedcampOAuthClient requires a redirectUri");
        this.redirectUri = redirectUri;
        this.baseUrl = (baseUrl || DEFAULT_BASE_URL).replace(/\/$/, "");
        this._fetch = fetchImpl || fetch;
    }

    /**
     * URL of Freedcamp's consent screen.
     * @param {{ state: string, name: string }} params
     * @returns {string}
     */
    authorizeUrl({ state, name }) {
        const url = new URL(`${this.baseUrl}/authorize`);
        url.searchParams.set("client_id", FC_OAUTH_CLIENT_ID);
        url.searchParams.set("redirect_uri", this.redirectUri);
        url.searchParams.set("scope", FC_OAUTH_SCOPE);
        url.searchParams.set("name", name);
        url.searchParams.set("state", state);
        return url.href;
    }

    /**
     * Exchanges the code from the callback for Freedcamp tokens.
     * @param {string} code
     * @returns {Promise<{ accessToken: string, refreshToken?: string, expiresIn: number }>}
     */
    exchangeCode(code) {
        return this._token({
            grant_type: "authorization_code",
            code,
            redirect_uri: this.redirectUri,
            client_id: FC_OAUTH_CLIENT_ID
        });
    }

    /**
     * Trades a Freedcamp refresh token for a new access token. The result has
     * no refreshToken when Freedcamp does not rotate it — keep the old one.
     * @param {string} refreshToken
     * @returns {Promise<{ accessToken: string, refreshToken?: string, expiresIn: number }>}
     */
    refresh(refreshToken) {
        return this._token({
            grant_type: "refresh_token",
            refresh_token: refreshToken,
            client_id: FC_OAUTH_CLIENT_ID
        });
    }

    async _token(form) {
        let res;
        try {
            res = await this._fetch(`${this.baseUrl}/token`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/x-www-form-urlencoded",
                    Accept: "application/json"
                },
                body: new URLSearchParams(form).toString(),
                signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS)
            });
        } catch (error) {
            throw new FreedcampOAuthError(
                `Freedcamp token endpoint unreachable (${error?.name || "error"})`
            );
        }
        let body = null;
        try {
            body = await res.json();
        } catch {
            // Non-JSON body — handled below as a malformed response.
        }
        if (!res.ok) {
            // 400/401, or an invalid_grant body on any status, mean Freedcamp
            // refused the code/refresh token; anything else (429, 403 from a
            // proxy, 5xx) is treated as a temporary failure.
            const errorCode = body?.error ?? body?.data?.error;
            throw new FreedcampOAuthError(
                `Freedcamp token endpoint returned HTTP ${res.status} for ${form.grant_type}`,
                { status: res.status, rejected: res.status === 400 || res.status === 401 || errorCode === "invalid_grant" }
            );
        }
        const data = body?.data && typeof body.data === "object" ? body.data : body;
        if (!data || typeof data.access_token !== "string" || !data.access_token) {
            throw new FreedcampOAuthError(
                "Freedcamp token endpoint returned no access_token",
                { status: res.status, rejected: Boolean(body?.error) }
            );
        }
        const expiresIn = Number(data.expires_in);
        return {
            accessToken: data.access_token,
            refreshToken:
                typeof data.refresh_token === "string" && data.refresh_token
                    ? data.refresh_token
                    : undefined,
            expiresIn: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : DEFAULT_EXPIRES_IN_S
        };
    }
}
