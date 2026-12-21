import { test, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { startMockApi } from "./helpers/mock-api.js";

// ── End-to-end sign-in through the real HTTP server ─────────────────────────
// MCP client → /register → /authorize → (mock) Freedcamp consent →
// /oauth/callback → /token (PKCE) → /mcp → refresh → same MCP session.
// Freedcamp's OAuth and API endpoints are local mocks; no real network.

const SECRETS = ["fc-code-1", "fc-at-1", "fc-rt-1", "fc-at-2", "fc-rt-2"];

// Mock of https://freedcamp.com/oauth — only the token endpoint is called by the server.
const fcOauth = { requests: [], respond: null };
const fcOauthServer = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const form = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString("utf8")));
    fcOauth.requests.push({ method: req.method, path: req.url, headers: req.headers, form });
    const custom = fcOauth.respond?.(form);
    const reply =
        custom ||
        (form.grant_type === "authorization_code"
            ? { body: { access_token: "fc-at-1", refresh_token: "fc-rt-1", expires_in: 2592000 } }
            : { body: { access_token: "fc-at-2", refresh_token: "fc-rt-2", expires_in: 2592000 } });
    res.writeHead(reply.status ?? 200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(reply.body ?? {}));
});
await new Promise((resolve) => fcOauthServer.listen(0, "127.0.0.1", resolve));
const fcOauthUrl = `http://127.0.0.1:${fcOauthServer.address().port}/oauth`;

const api = await startMockApi();

const PUBLIC_URL = "https://mcp.test";
process.env.PORT = "0";
process.env.HOST = "127.0.0.1";
process.env.MCP_PUBLIC_URL = PUBLIC_URL;
process.env.OAUTH_TOKEN_SECRET = "test-secret";
process.env.FREEDCAMP_OAUTH_URL = fcOauthUrl;
process.env.MCP_STATS_INTERVAL_MS = "100000";

// Everything the server logs, to prove no code or token is ever written out.
const logged = [];
const realError = console.error;
console.error = (...args) => logged.push(args.map(String).join(" "));

const { startHttpServer } = await import("../http.js");
const { buildServer } = await import("../index.js");
const { default: FreedcampHandler } = await import("../operations/fc-handler.js");

const handlers = new Map();
const listener = await startHttpServer({
    buildServer,
    handlerForToken: (key) => {
        if (!handlers.has(key)) {
            handlers.set(key, new FreedcampHandler(undefined, undefined, api.url, { sessionFilePath: null }));
        }
        return handlers.get(key);
    },
    dropHandlerForToken: (key) => handlers.delete(key),
    handlerCount: () => handlers.size
});
const base = `http://127.0.0.1:${listener.address().port}`;

after(async () => {
    console.error = realError;
    listener.close();
    fcOauthServer.close();
    await api.stop();
});

const CLIENT_REDIRECT = "http://localhost:9999/cb";
const verifier = crypto.randomBytes(32).toString("base64url");
const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");

async function registerClient() {
    const res = await fetch(`${base}/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
            redirect_uris: [CLIENT_REDIRECT],
            client_name: "Test Client",
            token_endpoint_auth_method: "none"
        })
    });
    assert.equal(res.status, 201);
    return res.json();
}

/** GET /authorize; returns the Freedcamp consent URL and the browser's cookies. */
async function startAuthorize(client) {
    const url = new URL(`${base}/authorize`);
    url.search = new URLSearchParams({
        response_type: "code",
        client_id: client.client_id,
        redirect_uri: CLIENT_REDIRECT,
        code_challenge: challenge,
        code_challenge_method: "S256",
        state: "client-state"
    }).toString();
    // Confirmation page first, then the form post that carries its cookie.
    const page = await fetch(url, { redirect: "manual" });
    assert.equal(page.status, 200);
    const fields = [...(await page.text()).matchAll(/name="([^"]+)" value="([^"]*)"/g)].map((m) => [
        m[1],
        m[2].replaceAll("&amp;", "&")
    ]);
    const res = await fetch(url, {
        method: "POST",
        redirect: "manual",
        headers: {
            "content-type": "application/x-www-form-urlencoded",
            cookie: page.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ")
        },
        body: new URLSearchParams(fields).toString()
    });
    assert.equal(res.status, 302);
    return {
        consentUrl: new URL(res.headers.get("location")),
        cookie: res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ")
    };
}

/** The browser returning from Freedcamp to /oauth/callback. */
async function callback(query, cookie) {
    const url = new URL(`${base}/oauth/callback`);
    url.search = new URLSearchParams(query).toString();
    return fetch(url, { redirect: "manual", headers: cookie ? { cookie } : {} });
}

function tokenRequest(form) {
    return fetch(`${base}/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(form).toString()
    });
}

function mcp(token, body, sessionId) {
    return fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            ...(sessionId ? { "mcp-session-id": sessionId } : {})
        },
        body: JSON.stringify(body)
    });
}

const initialize = {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } }
};
const callProjects = (id) => ({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name: "fc_fetch_projects", arguments: {} }
});

function assertBearerOnly(req, fcToken) {
    assert.equal(req.headers.authorization, `Bearer ${fcToken}`);
    assert.match(req.headers["x-app-version"], /^fc_mcp_\d/);
    assert.ok(!("api_key" in req.query), "no HMAC params");
    assert.ok(!("x-freedcamp-api-token" in req.headers), "no session-token auth");
}

let client;
let tokens;
let sessionId;

test("metadata still advertises the MCP-facing OAuth endpoints", async () => {
    const meta = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
    assert.equal(meta.authorization_endpoint, `${PUBLIC_URL}/authorize`);
    assert.equal(meta.token_endpoint, `${PUBLIC_URL}/token`);
    assert.equal(meta.registration_endpoint, `${PUBLIC_URL}/register`);
    assert.deepEqual(meta.code_challenge_methods_supported, ["S256"]);
    assert.ok(meta.grant_types_supported.includes("refresh_token"));
});

test("authorize redirects to Freedcamp's consent screen with the fc_mcp parameters", async () => {
    client = await registerClient();
    const { consentUrl, cookie } = await startAuthorize(client);
    assert.equal(consentUrl.origin + consentUrl.pathname, `${fcOauthUrl}/authorize`);
    assert.equal(consentUrl.searchParams.get("client_id"), "fc_mcp");
    assert.equal(consentUrl.searchParams.get("redirect_uri"), `${PUBLIC_URL}/oauth/callback`);
    assert.equal(consentUrl.searchParams.get("scope"), "API");
    assert.equal(consentUrl.searchParams.get("name"), "Test Client");
    assert.ok(consentUrl.searchParams.get("state"));
    assert.match(cookie, /^fc_mcp_flow_/);
});

test("callback + token exchange issue MCP tokens backed by Freedcamp tokens", async () => {
    const { consentUrl, cookie } = await startAuthorize(client);
    const back = await callback({ code: "fc-code-1", state: consentUrl.searchParams.get("state") }, cookie);
    assert.equal(back.status, 302);
    const target = new URL(back.headers.get("location"));
    assert.equal(target.origin + target.pathname, CLIENT_REDIRECT);
    assert.equal(target.searchParams.get("state"), "client-state");

    // Freedcamp's token endpoint got the documented form-encoded request.
    const upstream = fcOauth.requests.at(-1);
    assert.equal(upstream.method, "POST");
    assert.equal(upstream.path, "/oauth/token");
    assert.match(upstream.headers["content-type"], /application\/x-www-form-urlencoded/);
    assert.deepEqual(upstream.form, {
        grant_type: "authorization_code",
        code: "fc-code-1",
        redirect_uri: consentUrl.searchParams.get("redirect_uri"),
        client_id: "fc_mcp"
    });

    const code = target.searchParams.get("code");
    const wrongPkce = await tokenRequest({
        grant_type: "authorization_code",
        client_id: client.client_id,
        code,
        code_verifier: "not-the-verifier",
        redirect_uri: CLIENT_REDIRECT
    });
    assert.equal(wrongPkce.status, 400);

    const res = await tokenRequest({
        grant_type: "authorization_code",
        client_id: client.client_id,
        code,
        code_verifier: verifier,
        redirect_uri: CLIENT_REDIRECT
    });
    assert.equal(res.status, 200);
    tokens = await res.json();
    assert.ok(tokens.access_token && tokens.refresh_token);
    assert.ok(tokens.expires_in > 0 && tokens.expires_in <= 2592000);
    for (const secret of SECRETS) assert.ok(!JSON.stringify(tokens).includes(secret));
});

test("MCP requests call the Freedcamp API with Bearer auth", async () => {
    const init = await mcp(tokens.access_token, initialize);
    assert.equal(init.status, 200);
    sessionId = init.headers.get("mcp-session-id");
    assert.ok(sessionId);
    assertBearerOnly(api.requestsFor("GET", "/sessions/current").at(-1), "fc-at-1");

    const call = await mcp(tokens.access_token, callProjects(2), sessionId);
    assert.equal(call.status, 200);
    assert.ok(!(await call.json()).result.isError);
    assertBearerOnly(api.requestsFor("GET", "/projects").at(-1), "fc-at-1");
});

test("refresh grant refreshes upstream and the same MCP session keeps working", async () => {
    const before = fcOauth.requests.length;
    const form = { grant_type: "refresh_token", client_id: client.client_id, refresh_token: tokens.refresh_token };
    const res = await tokenRequest(form);
    assert.equal(res.status, 200);
    const refreshed = await res.json();
    assert.notEqual(refreshed.access_token, tokens.access_token);
    assert.ok(refreshed.refresh_token);
    assert.deepEqual(fcOauth.requests.at(-1).form, {
        grant_type: "refresh_token",
        refresh_token: "fc-rt-1",
        client_id: "fc_mcp"
    });

    // A retry of the same refresh does not spend the Freedcamp refresh token twice.
    const retry = await (await tokenRequest(form)).json();
    assert.equal(retry.access_token, refreshed.access_token);
    assert.equal(fcOauth.requests.length, before + 1);

    // New bearer token, old session id: still the same user's session.
    const call = await mcp(refreshed.access_token, callProjects(3), sessionId);
    assert.equal(call.status, 200);
    assertBearerOnly(api.requestsFor("GET", "/projects").at(-1), "fc-at-2");
    tokens = refreshed;
});

test("another sign-in cannot use this session", async () => {
    const { consentUrl, cookie } = await startAuthorize(client);
    const back = await callback({ code: "fc-code-1", state: consentUrl.searchParams.get("state") }, cookie);
    const code = new URL(back.headers.get("location")).searchParams.get("code");
    const other = await (
        await tokenRequest({
            grant_type: "authorization_code",
            client_id: client.client_id,
            code,
            code_verifier: verifier,
            redirect_uri: CLIENT_REDIRECT
        })
    ).json();
    const res = await mcp(other.access_token, callProjects(4), sessionId);
    assert.equal(res.status, 403);
});

test("a session load that fails at connect is tried again on the next new session", async () => {
    const { consentUrl, cookie } = await startAuthorize(client);
    const back = await callback({ code: "fc-code-1", state: consentUrl.searchParams.get("state") }, cookie);
    const code = new URL(back.headers.get("location")).searchParams.get("code");
    const fresh = await (
        await tokenRequest({
            grant_type: "authorization_code",
            client_id: client.client_id,
            code,
            code_verifier: verifier,
            redirect_uri: CLIENT_REDIRECT
        })
    ).json();
    const sessionLoads = () => api.requestsFor("GET", "/sessions/current").length;
    const start = sessionLoads();
    try {
        api.setHandler((info) =>
            info.path === "/sessions/current" ? { status: 503, body: { msg: "down" } } : undefined
        );
        // Not fatal: the client still connects.
        assert.equal((await mcp(fresh.access_token, initialize)).status, 200);
        assert.equal(sessionLoads(), start + 1);
    } finally {
        api.setHandler(null);
    }
    assert.equal((await mcp(fresh.access_token, initialize)).status, 200);
    assert.equal(sessionLoads(), start + 2, "the failed load is not kept");
    // Once loaded it is shared by later sessions of the same sign-in.
    assert.equal((await mcp(fresh.access_token, initialize)).status, 200);
    assert.equal(sessionLoads(), start + 2);
});

test("denying on Freedcamp's screen returns access_denied to the MCP client", async () => {
    const before = fcOauth.requests.length;
    const { consentUrl, cookie } = await startAuthorize(client);
    const back = await callback({ error: "access_denied", state: consentUrl.searchParams.get("state") }, cookie);
    assert.equal(back.status, 302);
    const target = new URL(back.headers.get("location"));
    assert.equal(target.origin + target.pathname, CLIENT_REDIRECT);
    assert.equal(target.searchParams.get("error"), "access_denied");
    assert.equal(target.searchParams.get("state"), "client-state");
    assert.equal(target.searchParams.get("code"), null);
    assert.equal(fcOauth.requests.length, before, "no token request after a denial");
});

test("a failed Freedcamp code exchange returns server_error to the MCP client", async () => {
    fcOauth.respond = () => ({ status: 400, body: { error: "invalid_grant" } });
    try {
        const { consentUrl, cookie } = await startAuthorize(client);
        const back = await callback({ code: "fc-code-1", state: consentUrl.searchParams.get("state") }, cookie);
        const target = new URL(back.headers.get("location"));
        assert.equal(target.searchParams.get("error"), "server_error");
        assert.equal(target.searchParams.get("state"), "client-state");
    } finally {
        fcOauth.respond = null;
    }
});

test("callbacks without a matching sign-in show an error page and do not redirect", async () => {
    const unknown = await callback({ code: "fc-code-1", state: "unknown-state" });
    assert.equal(unknown.status, 400);
    assert.equal(unknown.headers.get("location"), null);

    // Right state, but opened in a browser that did not start the sign-in.
    const { consentUrl } = await startAuthorize(client);
    const foreign = await callback({ code: "fc-code-1", state: consentUrl.searchParams.get("state") });
    assert.equal(foreign.status, 400);
    assert.equal(foreign.headers.get("location"), null);
});

test("a refresh token Freedcamp rejects becomes invalid_grant", async () => {
    fcOauth.respond = () => ({ status: 400, body: { error: "invalid_grant" } });
    try {
        const res = await tokenRequest({
            grant_type: "refresh_token",
            client_id: client.client_id,
            refresh_token: tokens.refresh_token
        });
        assert.equal(res.status, 400);
        assert.equal((await res.json()).error, "invalid_grant");
    } finally {
        fcOauth.respond = null;
    }
});

test("once Freedcamp rejects the access token, the MCP token stops working (401)", async () => {
    api.setHandler(() => ({ status: 401, body: { msg: "Unauthorized" } }));
    try {
        const call = await mcp(tokens.access_token, callProjects(5), sessionId);
        assert.equal(call.status, 200);
        assert.ok((await call.json()).result.isError);

        const next = await mcp(tokens.access_token, callProjects(6), sessionId);
        assert.equal(next.status, 401);
        assert.match(next.headers.get("www-authenticate"), /invalid_token/);
    } finally {
        api.setHandler(null);
    }
});

test("token exchange accepts a confidential client's credentials in an HTTP Basic header", async () => {
    // Registered without token_endpoint_auth_method: the client gets a secret and,
    // per RFC 7591, defaults to client_secret_basic.
    const reg = await fetch(`${base}/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ redirect_uris: [CLIENT_REDIRECT], client_name: "Basic Client" })
    });
    assert.equal(reg.status, 201);
    const confidential = await reg.json();
    assert.ok(confidential.client_secret);

    const authorizeAndCode = async () => {
        const { consentUrl, cookie } = await startAuthorize(confidential);
        const back = await callback({ code: "fc-code-1", state: consentUrl.searchParams.get("state") }, cookie);
        assert.equal(back.status, 302);
        return new URL(back.headers.get("location")).searchParams.get("code");
    };
    const basicToken = (secret, code) =>
        fetch(`${base}/token`, {
            method: "POST",
            headers: {
                "content-type": "application/x-www-form-urlencoded",
                authorization: `Basic ${Buffer.from(
                    `${encodeURIComponent(confidential.client_id)}:${encodeURIComponent(secret)}`
                ).toString("base64")}`
            },
            body: new URLSearchParams({
                grant_type: "authorization_code",
                code,
                code_verifier: verifier,
                redirect_uri: CLIENT_REDIRECT
            }).toString()
        });

    const wrong = await basicToken("not-the-secret", await authorizeAndCode());
    assert.equal(wrong.status, 400);
    assert.equal((await wrong.json()).error, "invalid_client");

    const ok = await basicToken(confidential.client_secret, await authorizeAndCode());
    assert.equal(ok.status, 200);
    const issued = await ok.json();
    assert.ok(issued.access_token && issued.refresh_token);
});

test("no Freedcamp code or token is ever logged", () => {
    const output = logged.join("\n");
    for (const secret of [...SECRETS, tokens.access_token, tokens.refresh_token]) {
        assert.ok(!output.includes(secret), "log output must not contain secrets");
    }
    assert.match(output, /Freedcamp code exchange failed/, "failures are still logged, without secrets");
});
