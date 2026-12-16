import { test } from "node:test";
import assert from "node:assert/strict";
import { FreedcampOAuthProvider } from "../oauth.js";
import { FreedcampOAuthClient } from "../operations/fc-oauth.js";

const CALLBACK = "https://mcp.test/oauth/callback";

// Stub of the Freedcamp OAuth client; records calls instead of using the network.
function stubUpstream(overrides = {}) {
    const calls = { exchange: [], refresh: [] };
    return {
        calls,
        redirectUri: CALLBACK,
        baseUrl: "https://freedcamp.test/oauth",
        authorizeUrl: ({ state, name }) =>
            `https://freedcamp.test/oauth/authorize?${new URLSearchParams({
                client_id: "fc_mcp",
                redirect_uri: CALLBACK,
                scope: "API",
                name,
                state
            })}`,
        exchangeCode: async (code) => {
            calls.exchange.push(code);
            return { accessToken: "fc-at-1", refreshToken: "fc-rt-1", expiresIn: 3600 };
        },
        refresh: async (refreshToken) => {
            calls.refresh.push(refreshToken);
            return { accessToken: "fc-at-2", refreshToken: "fc-rt-2", expiresIn: 3600 };
        },
        ...overrides
    };
}

function newProvider(opts = {}) {
    return new FreedcampOAuthProvider({ tokenSecret: "t", upstream: stubUpstream(), ...opts });
}

function fakeRes({ method = "GET", body = {}, cookie, query = {}, referer } = {}) {
    const res = {
        req: { method, body, query, headers: { ...(cookie ? { cookie } : {}), ...(referer ? { referer } : {}) } },
        headers: {},
        cookies: [],
        statusCode: 200,
        status(c) { this.statusCode = c; return this; },
        setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
        append(k, v) { if (k.toLowerCase() === "set-cookie") this.cookies.push(v); },
        send(b) { this.body = b; },
        redirect(status, url) { this.statusCode = status; this.location = url; }
    };
    return res;
}

/** "name=value" pairs from Set-Cookie headers, ready for a Cookie header. */
function cookieHeader(res) {
    return res.cookies.map((c) => c.split(";")[0]).join("; ");
}

function register(provider, redirectUri, name) {
    return provider.clientsStore.registerClient({ redirect_uris: [redirectUri], client_name: name });
}

async function render(provider, client, reqOpts) {
    const res = fakeRes(reqOpts);
    await provider.authorize(client, { redirectUri: client.redirect_uris[0], codeChallenge: "x", state: "s" }, res);
    return res;
}

/** /authorize through the confirmation step; returns the redirect to Freedcamp. */
async function begin(provider, client) {
    const page = await render(provider, client);
    const confirm = /name="confirm" value="([^"]+)"/.exec(page.body)[1];
    return render(provider, client, { method: "POST", body: { confirm }, cookie: cookieHeader(page) });
}

/** Runs /authorize and the Freedcamp callback; returns the redirect back to the client. */
async function signIn(provider, client, query = { code: "fc-code" }) {
    const start = await begin(provider, client);
    const state = new URL(start.location).searchParams.get("state");
    const res = fakeRes({ cookie: cookieHeader(start), query: { state, ...query } });
    await provider.handleCallback(res.req, res);
    return res;
}

async function tokensFor(provider, client) {
    const back = await signIn(provider, client);
    const code = new URL(back.location).searchParams.get("code");
    return provider.exchangeAuthorizationCode(client, code, undefined, client.redirect_uris[0]);
}

test("known clients and loopback redirects confirm once, without the warning, then go to Freedcamp", async () => {
    const p = newProvider();
    for (const uri of ["https://claude.ai/api/mcp/auth_callback", "http://localhost:33418/callback", "cursor://anysphere/cb"]) {
        const page = await render(p, register(p, uri, "Client"));
        assert.equal(page.location, undefined, uri);
        assert.match(page.body, /Continue to Freedcamp/);
        assert.doesNotMatch(page.body, /unverified application/, uri);
        const res = await begin(p, register(p, uri, "Client"));
        assert.equal(res.statusCode, 302, uri);
        const url = new URL(res.location);
        assert.equal(url.origin + url.pathname, "https://freedcamp.test/oauth/authorize");
        assert.equal(url.searchParams.get("client_id"), "fc_mcp");
        assert.equal(url.searchParams.get("redirect_uri"), CALLBACK);
        assert.equal(url.searchParams.get("scope"), "API");
        assert.equal(url.searchParams.get("name"), "Client");
        // The upstream state is our own random value, never the client's.
        assert.notEqual(url.searchParams.get("state"), "s");
        assert.match(res.cookies[0], /^fc_mcp_flow_[0-9a-f]+=.+; Path=\/; Max-Age=600; HttpOnly; SameSite=Lax$/);
    }
    assert.equal(p.pendingAuthCount(), 3);
});

test("unknown redirect hosts get a confirmation page first", async () => {
    const p = newProvider();
    const res = await render(p, register(p, "https://attacker.example.com/callback", "<b>Evil</b>"));
    assert.equal(res.location, undefined);
    assert.match(res.body, /attacker\.example\.com/);
    assert.match(res.body, /&lt;b&gt;Evil&lt;\/b&gt;/);
    assert.match(res.body, /unverified application/);
    assert.doesNotMatch(res.body, /api_secret/);
    assert.equal(res.headers["x-frame-options"], "DENY");
    assert.equal(res.headers["cache-control"], "no-store");
    assert.match(res.cookies[0], /^fc_mcp_confirm=.+SameSite=Strict/);
    assert.equal(p.pendingAuthCount(), 0);
});

test("the confirmation page cannot be skipped without its cookie", async () => {
    const p = newProvider();
    const client = register(p, "https://attacker.example.com/callback", "App");
    const page = await render(p, client);
    const confirm = /name="confirm" value="([^"]+)"/.exec(page.body)[1];

    // Cross-site auto-submit: the SameSite=Strict cookie is not sent.
    const forged = await render(p, client, { method: "POST", body: { confirm } });
    assert.equal(forged.location, undefined);
    assert.match(forged.body, /unverified application/);

    const wrong = await render(p, client, { method: "POST", body: { confirm: "x".repeat(43) }, cookie: cookieHeader(page) });
    assert.equal(wrong.location, undefined);

    // A token made for one application does not confirm another, even with the cookie.
    const other = register(p, "https://other.example.net/callback", "Other");
    const reused = await render(p, other, { method: "POST", body: { confirm }, cookie: cookieHeader(page) });
    assert.equal(reused.location, undefined);

    // A cookie value someone else chose does not make its own value a valid token.
    const planted = "p".repeat(43);
    const tossed = await render(p, client, { method: "POST", body: { confirm: planted }, cookie: `fc_mcp_confirm=${planted}` });
    assert.equal(tossed.location, undefined);

    const ok = await render(p, client, { method: "POST", body: { confirm }, cookie: cookieHeader(page) });
    assert.equal(ok.statusCode, 302);
    assert.match(ok.location, /^https:\/\/freedcamp\.test\/oauth\/authorize\?/);
});

test("secure deployments mark cookies Secure", async () => {
    const p = newProvider({ secureCookies: true });
    const res = await begin(p, register(p, "http://localhost:1/cb", "C"));
    assert.match(res.cookies[0], /; Secure$/);
});

test("callback exchanges the Freedcamp code and returns an MCP code to the client", async () => {
    const p = newProvider();
    const client = register(p, "http://localhost:33418/callback", "Client");
    const back = await signIn(p, client);
    assert.equal(back.statusCode, 302);
    const url = new URL(back.location);
    assert.equal(url.origin + url.pathname, "http://localhost:33418/callback");
    assert.equal(url.searchParams.get("state"), "s");
    assert.notEqual(url.searchParams.get("code"), "fc-code");
    assert.deepEqual(p._upstream.calls.exchange, ["fc-code"]);
    assert.equal(p.pendingAuthCount(), 0);

    const tokens = await p.exchangeAuthorizationCode(client, url.searchParams.get("code"), undefined, client.redirect_uris[0]);
    assert.ok(tokens.expires_in > 0 && tokens.expires_in <= 3600, "never outlives the Freedcamp token");
    const info = await p.verifyAccessToken(tokens.access_token);
    assert.equal(info.extra.accessToken, "fc-at-1");
    assert.ok(info.extra.grantId);
    assert.ok(!JSON.stringify(tokens).includes("fc-at-1"), "Freedcamp tokens are encrypted");
    // The code is single use.
    await assert.rejects(p.exchangeAuthorizationCode(client, url.searchParams.get("code")), /Invalid or expired/);
});

test("denial and upstream errors go back to the client as OAuth error redirects", async () => {
    const p = newProvider();
    const client = register(p, "http://localhost:33418/callback", "Client");

    const denied = new URL((await signIn(p, client, { error: "access_denied" })).location);
    assert.equal(denied.searchParams.get("error"), "access_denied");
    assert.equal(denied.searchParams.get("state"), "s");
    assert.equal(denied.searchParams.get("code"), null);

    const odd = new URL((await signIn(p, client, { error: "<script>" })).location);
    assert.equal(odd.searchParams.get("error"), "server_error");

    const noCode = new URL((await signIn(p, client, {})).location);
    assert.equal(noCode.searchParams.get("error"), "server_error");
    assert.deepEqual(p._upstream.calls.exchange, []);

    const failing = newProvider({
        upstream: stubUpstream({ exchangeCode: async () => { throw new Error("HTTP 400"); } })
    });
    const c2 = register(failing, "http://localhost:33418/callback", "Client");
    const failed = new URL((await signIn(failing, c2)).location);
    assert.equal(failed.searchParams.get("error"), "server_error");
    assert.equal(failed.searchParams.get("state"), "s");
    assert.equal(failing.pendingCodeCount(), 0);
});

test("callback rejects unknown, replayed, expired and foreign-browser states without redirecting", async () => {
    const p = newProvider();
    const client = register(p, "http://localhost:33418/callback", "Client");

    const unknown = fakeRes({ query: { state: "nope", code: "c" } });
    await p.handleCallback(unknown.req, unknown);
    assert.equal(unknown.statusCode, 400);
    assert.equal(unknown.location, undefined);

    // Someone else's browser: right state, but no flow cookie.
    const start = await begin(p, client);
    const state = new URL(start.location).searchParams.get("state");
    const foreign = fakeRes({ query: { state, code: "c" } });
    await p.handleCallback(foreign.req, foreign);
    assert.equal(foreign.statusCode, 400);
    assert.match(foreign.body, /different browser/);
    // ...and that attempt burned the state.
    const replay = fakeRes({ cookie: cookieHeader(start), query: { state, code: "c" } });
    await p.handleCallback(replay.req, replay);
    assert.equal(replay.statusCode, 400);

    const late = await begin(p, client);
    const lateState = new URL(late.location).searchParams.get("state");
    p._pendingAuths.get(lateState).expiresAt = Date.now() - 1;
    const expired = fakeRes({ cookie: cookieHeader(late), query: { state: lateState, code: "c" } });
    await p.handleCallback(expired.req, expired);
    assert.equal(expired.statusCode, 400);
    assert.deepEqual(p._upstream.calls.exchange, []);
});

test("a denial without state is matched by the flow cookie; a code without state never is", async () => {
    const p = newProvider();
    const client = register(p, "http://localhost:33418/callback", "Client");

    const start = await begin(p, client);
    // Sent here by another site: the sign-in is left alone.
    const crossSite = fakeRes({ cookie: cookieHeader(start), query: { error: "access_denied" }, referer: "https://evil.example/" });
    await p.handleCallback(crossSite.req, crossSite);
    assert.equal(crossSite.statusCode, 400);
    assert.equal(p.pendingAuthCount(), 1);

    // A look-alike host is not Freedcamp; a Freedcamp subdomain is.
    const lookAlike = fakeRes({ cookie: cookieHeader(start), query: { error: "access_denied" }, referer: "https://evilfreedcamp.test/" });
    await p.handleCallback(lookAlike.req, lookAlike);
    assert.equal(lookAlike.statusCode, 400);
    assert.equal(p.pendingAuthCount(), 1);

    const denied = fakeRes({
        cookie: cookieHeader(start),
        query: { error: "access_denied" },
        referer: "https://app.freedcamp.test/consent"
    });
    await p.handleCallback(denied.req, denied);
    const url = new URL(denied.location);
    assert.equal(url.searchParams.get("error"), "access_denied");
    assert.equal(url.searchParams.get("state"), "s");

    // Freedcamp's page may send no Referer at all: the denial still reaches the client.
    const quiet = await begin(p, client);
    const noReferer = fakeRes({ cookie: cookieHeader(quiet), query: { error: "access_denied" } });
    await p.handleCallback(noReferer.req, noReferer);
    assert.equal(new URL(noReferer.location).searchParams.get("error"), "access_denied");

    // No cookie: nothing to match, so no redirect.
    await begin(p, client);
    const anonymous = fakeRes({ query: { error: "access_denied" } });
    await p.handleCallback(anonymous.req, anonymous);
    assert.equal(anonymous.statusCode, 400);

    const again = await begin(p, client);
    const injected = fakeRes({ cookie: cookieHeader(again), query: { code: "attacker-code" } });
    await p.handleCallback(injected.req, injected);
    assert.equal(injected.statusCode, 400);
    assert.equal(injected.location, undefined);
    assert.deepEqual(p._upstream.calls.exchange, []);
});

test("an unregistered client can refresh after a restart, but only with its own refresh token", async () => {
    const before = newProvider();
    const stale = "82bad9c4-b02a-4ad8-8473-8d567d145cea";
    const client = before.adoptClient(stale, "http://localhost:57484/callback");
    const tokens = await tokensFor(before, client);

    const after = newProvider();
    assert.equal(after.clientsStore.getClient(stale), undefined);
    assert.equal(after.adoptClientForRefresh("someone-else", tokens.refresh_token), undefined);
    assert.equal(after.adoptClientForRefresh(stale, tokens.access_token), undefined);
    assert.equal(after.adoptClientForRefresh(stale, "garbage"), undefined);
    assert.equal(after.clientsStore.getClient(stale), undefined);

    const adopted = after.adoptClientForRefresh(stale, tokens.refresh_token);
    assert.equal(adopted.token_endpoint_auth_method, "none");
    const refreshed = await after.exchangeRefreshToken(adopted, tokens.refresh_token);
    assert.ok(refreshed.access_token);
    // A registered client is never replaced.
    const real = register(after, "https://claude.ai/api/mcp/auth_callback", "Claude");
    assert.equal(after.adoptClientForRefresh(real.client_id, tokens.refresh_token), undefined);
});

test("refresh grant refreshes Freedcamp tokens and keeps the grant id", async () => {
    const p = newProvider();
    const client = register(p, "http://localhost:33418/callback", "Client");
    const first = await tokensFor(p, client);
    const before = await p.verifyAccessToken(first.access_token);

    const second = await p.exchangeRefreshToken(client, first.refresh_token);
    assert.deepEqual(p._upstream.calls.refresh, ["fc-rt-1"]);
    const after = await p.verifyAccessToken(second.access_token);
    assert.equal(after.extra.accessToken, "fc-at-2");
    assert.equal(after.extra.grantId, before.extra.grantId);

    // A retried request gets the same answer without a second upstream call.
    const replay = await p.exchangeRefreshToken(client, first.refresh_token);
    assert.equal(replay.access_token, second.access_token);
    assert.equal(p._upstream.calls.refresh.length, 1);

    // The rotated Freedcamp refresh token is what the new MCP refresh token carries.
    await p.exchangeRefreshToken(client, second.refresh_token);
    assert.deepEqual(p._upstream.calls.refresh, ["fc-rt-1", "fc-rt-2"]);
});

test("refresh keeps the old Freedcamp refresh token when none is returned", async () => {
    const upstream = stubUpstream({
        refresh: async (rt) => {
            upstream.calls.refresh.push(rt);
            return { accessToken: `fc-at-${upstream.calls.refresh.length + 1}`, expiresIn: 3600 };
        }
    });
    const p = newProvider({ upstream });
    const client = register(p, "http://localhost:33418/callback", "Client");
    const first = await tokensFor(p, client);
    const second = await p.exchangeRefreshToken(client, first.refresh_token);
    await p.exchangeRefreshToken(client, second.refresh_token);
    assert.deepEqual(upstream.calls.refresh, ["fc-rt-1", "fc-rt-1"]);
});

test("refresh failures: rejected grant is invalid_grant, outage is server_error", async () => {
    let error = Object.assign(new Error("HTTP 400"), { rejected: true });
    const p = newProvider({ upstream: stubUpstream({ refresh: async () => { throw error; } }) });
    const client = register(p, "http://localhost:33418/callback", "Client");
    const other = register(p, "http://localhost:1/cb", "Other");
    const tokens = await tokensFor(p, client);

    await assert.rejects(p.exchangeRefreshToken(client, tokens.refresh_token), { errorCode: "invalid_grant" });
    error = new Error("unreachable");
    await assert.rejects(p.exchangeRefreshToken(client, tokens.refresh_token), { errorCode: "server_error" });

    await assert.rejects(p.exchangeRefreshToken(other, tokens.refresh_token), { errorCode: "invalid_grant" });
    await assert.rejects(p.exchangeRefreshToken(client, tokens.access_token), { errorCode: "invalid_grant" });
    await assert.rejects(p.exchangeRefreshToken(client, "garbage"), { errorCode: "invalid_grant" });
});

test("token endpoint: only HTTP 400/401 mean a rejected grant; other failures are temporary", async () => {
    const rejectedFor = async (status, body = { error: "x" }) => {
        const upstream = new FreedcampOAuthClient({
            redirectUri: CALLBACK,
            fetchImpl: async () => ({ ok: false, status, json: async () => body })
        });
        const error = await upstream.refresh("fc-rt-1").then(
            () => assert.fail("refresh should fail"),
            (e) => e
        );
        assert.equal(error.status, status);
        return error.rejected;
    };
    for (const status of [400, 401]) assert.equal(await rejectedFor(status), true, `HTTP ${status}`);
    // Rate limits, timeouts and proxy errors must not sign the user out.
    for (const status of [403, 408, 429, 500, 503]) {
        assert.equal(await rejectedFor(status), false, `HTTP ${status}`);
    }
    // An explicit invalid_grant is a refusal whatever the status.
    assert.equal(await rejectedFor(403, { error: "invalid_grant" }), true);
    assert.equal(await rejectedFor(422, { data: { error: "invalid_grant" } }), true);
});

test("a full sign-in queue turns new sign-ins away and keeps the ones in progress", async () => {
    const p = newProvider();
    const client = register(p, "http://localhost:33418/callback", "Client");
    const first = await begin(p, client);
    const firstState = new URL(first.location).searchParams.get("state");
    const filler = (expiresAt) => ({ clientId: "x", cookieName: "none", nonceHash: "", expiresAt });
    for (let i = 0; p.pendingAuthCount() < 5000; i++) {
        p._pendingAuths.set(`filler-${i}`, filler(Date.now() + 60_000));
    }

    await assert.rejects(begin(p, client), { errorCode: "temporarily_unavailable" });
    assert.equal(p.pendingAuthCount(), 5000);
    assert.ok(p._pendingAuths.has(firstState), "the oldest sign-in in progress is kept");

    // Expired entries make room again.
    p._pendingAuths.set("filler-0", filler(Date.now() - 1));
    assert.equal((await begin(p, client)).statusCode, 302);
    assert.ok(p._pendingAuths.has(firstState));
});

test("a rejected-token mark expires, and a refresh that returns the same token clears it", async (t) => {
    const upstream = stubUpstream({
        // Freedcamp does not rotate the access token here.
        refresh: async () => ({ accessToken: "fc-at-1", refreshToken: "fc-rt-2", expiresIn: 3600 })
    });
    const p = newProvider({ upstream });
    const client = register(p, "http://localhost:33418/callback", "Client");
    const tokens = await tokensFor(p, client);

    p.markUpstreamTokenDead("fc-at-1");
    await assert.rejects(p.verifyAccessToken(tokens.access_token), /expired or was revoked/);
    const refreshed = await p.exchangeRefreshToken(client, tokens.refresh_token);
    assert.equal((await p.verifyAccessToken(refreshed.access_token)).extra.accessToken, "fc-at-1");

    // A single false 401 must not lock the token out until it expires.
    p.markUpstreamTokenDead("fc-at-1");
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    t.mock.timers.tick(9 * 60 * 1000);
    await assert.rejects(p.verifyAccessToken(tokens.access_token), /expired or was revoked/);
    t.mock.timers.tick(2 * 60 * 1000);
    assert.equal((await p.verifyAccessToken(tokens.access_token)).extra.accessToken, "fc-at-1");
});

test("access token verification: token types, legacy tokens and rejected Freedcamp tokens", async () => {
    const p = newProvider();
    const client = register(p, "http://localhost:33418/callback", "Client");
    const tokens = await tokensFor(p, client);

    await assert.rejects(p.verifyAccessToken(tokens.refresh_token), /Invalid access token/);
    await assert.rejects(p.verifyAccessToken(client.client_id.slice(4)), /Invalid access token/);

    // Tokens issued before the fc_mcp flow keep working until they expire.
    const legacy = p._encrypt({ apiKey: "k", apiSecret: "s", exp: Math.floor(Date.now() / 1000) + 60 });
    assert.deepEqual((await p.verifyAccessToken(legacy)).extra, { apiKey: "k", apiSecret: "s" });
    const expired = p._encrypt({ apiKey: "k", apiSecret: "s", exp: Math.floor(Date.now() / 1000) - 60 });
    await assert.rejects(p.verifyAccessToken(expired), /expired/);

    p.markUpstreamTokenDead("fc-at-1");
    await assert.rejects(p.verifyAccessToken(tokens.access_token), /expired or was revoked/);
});

test("allowlist rejects unknown web hosts but keeps loopback and custom schemes", () => {
    const p = new FreedcampOAuthProvider({ tokenSecret: "t", allowedRedirectHosts: ["claude.ai"] });
    assert.throws(() => register(p, "https://attacker.example.com/cb"), /redirect_uri not allowed/);
    assert.throws(() => register(p, "http://claude.ai/cb"), /redirect_uri not allowed/);
    assert.ok(register(p, "https://claude.ai/api/mcp/auth_callback").client_id);
    assert.ok(register(p, "http://127.0.0.1:5000/cb").client_id);
    assert.ok(register(p, "vscode://cb").client_id);
});

test("registered clients survive a restart with the same token secret", () => {
    const before = new FreedcampOAuthProvider({ tokenSecret: "t" });
    const client = register(before, "http://127.0.0.1:6274/oauth/callback", "MCP Inspector");
    const after = new FreedcampOAuthProvider({ tokenSecret: "t" });
    const found = after.clientsStore.getClient(client.client_id);
    assert.equal(found.client_id, client.client_id);
    assert.deepEqual(found.redirect_uris, ["http://127.0.0.1:6274/oauth/callback"]);
    assert.equal(found.client_name, "MCP Inspector");
});

test("forged, tampered, or foreign-secret client ids are rejected", async () => {
    const p = new FreedcampOAuthProvider({ tokenSecret: "t" });
    const { client_id } = register(p, "http://localhost/cb", "C");
    const other = new FreedcampOAuthProvider({ tokenSecret: "different" });
    assert.equal(other.clientsStore.getClient(client_id), undefined);
    const fresh = new FreedcampOAuthProvider({ tokenSecret: "t" });
    assert.equal(fresh.clientsStore.getClient(client_id.slice(0, -2) + "AA"), undefined);
    assert.equal(fresh.clientsStore.getClient("21f33811-cf9e-4ac0-893b-8dc92f5d17da"), undefined);
    // An access token (same cipher) must not be accepted as a client id.
    const token = p._encrypt({ apiKey: "k", apiSecret: "s" });
    assert.equal(fresh.clientsStore.getClient("fc1." + token), undefined);
});

test("unknown client ids are adopted as public clients at /authorize", async () => {
    const p = new FreedcampOAuthProvider({ tokenSecret: "t" });
    const stale = "82bad9c4-b02a-4ad8-8473-8d567d145cea";
    assert.equal(p.clientsStore.getClient(stale), undefined);
    const client = p.adoptClient(stale, "http://localhost:57484/callback");
    assert.equal(client.token_endpoint_auth_method, "none");
    assert.equal(client.client_secret, undefined);
    assert.equal(p.clientsStore.getClient(stale), client);
    // A later attempt on another port/redirect is merged in, not rejected.
    p.adoptClient(stale, "http://127.0.0.1:6000/cb");
    assert.deepEqual(p.clientsStore.getClient(stale).redirect_uris, [
        "http://localhost:57484/callback",
        "http://127.0.0.1:6000/cb"
    ]);
    // Freedcamp's consent screen gets a neutral name, not the placeholder.
    const withUpstream = newProvider();
    const adopted = withUpstream.adoptClient(stale, "http://localhost:57484/callback");
    const res = await begin(withUpstream, adopted);
    assert.equal(new URL(res.location).searchParams.get("name"), "Freedcamp MCP");
});

test("adoption respects the redirect allowlist, never shadows real clients, and is bounded", () => {
    const strict = new FreedcampOAuthProvider({ tokenSecret: "t", allowedRedirectHosts: ["claude.ai"] });
    assert.equal(strict.adoptClient("old-id", "https://attacker.example.com/cb"), undefined);
    assert.ok(strict.adoptClient("old-id", "http://localhost:1234/cb"));

    const p = new FreedcampOAuthProvider({ tokenSecret: "t" });
    const real = register(p, "https://claude.ai/api/mcp/auth_callback", "Claude");
    assert.equal(p.adoptClient(real.client_id, "https://attacker.example.com/cb"), undefined);
    assert.deepEqual(p.clientsStore.getClient(real.client_id).redirect_uris, ["https://claude.ai/api/mcp/auth_callback"]);
    assert.equal(p.adoptClient("x".repeat(300), "http://localhost/cb"), undefined);
    assert.equal(p.adoptClient("bad id", "http://localhost/cb"), undefined);
    assert.equal(p.adoptClient("id", "not a url"), undefined);

    for (let i = 0; i < 1100; i++) p.adoptClient(`id-${i}`, "http://localhost/cb");
    assert.equal(p.adoptedClientCount(), 1000);
    assert.equal(p.clientsStore.getClient("id-0"), undefined);
    assert.ok(p.clientsStore.getClient("id-1099"));
});
