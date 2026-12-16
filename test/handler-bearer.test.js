import { test, describe } from "node:test";
import assert from "node:assert/strict";
import FreedcampHandler from "../operations/fc-handler.js";
import { VERSION } from "../common/version.js";
import { startMockApi } from "./helpers/mock-api.js";

// ── Bearer (fc_mcp OAuth) auth on the Freedcamp API client ──────────────────

function bearerHandler(apiUrl, accessToken = "fc-access-1") {
    const fc = new FreedcampHandler(undefined, undefined, apiUrl, { sessionFilePath: null });
    fc.accessToken = accessToken;
    return fc;
}

describe("Bearer auth", () => {
    test("requests carry Authorization: Bearer and X-APP-VERSION, never HMAC or session headers", async () => {
        const api = await startMockApi();
        try {
            const fc = bearerHandler(api.url);
            // The session response includes api_token; Bearer must still win afterwards.
            await fc.initialize();
            await fc.fetchProjects();

            assert.equal(api.requests.length, 2);
            for (const req of api.requests) {
                assert.equal(req.headers.authorization, "Bearer fc-access-1");
                assert.equal(req.headers["x-app-version"], `fc_mcp_${VERSION}`);
                assert.ok(!("x-freedcamp-api-token" in req.headers));
                assert.ok(!("api_key" in req.query) && !("hash" in req.query));
            }
            assert.equal(fc.getSession().user_id, "111", "session data is still loaded for name-based tools");
            assert.equal(fc.userId, "111");
        } finally {
            await api.stop();
        }
    });

    test("a per-request X-APP-VERSION still ends up containing fc_mcp", async () => {
        const api = await startMockApi();
        try {
            const fc = bearerHandler(api.url);
            await fc.request("GET", "/installs", { headers: { "X-APP-VERSION": "fc_mcp" } });
            assert.match(api.requests.at(-1).headers["x-app-version"], /fc_mcp/);
        } finally {
            await api.stop();
        }
    });

    test("a newer access token is used on the next request", async () => {
        const api = await startMockApi();
        try {
            const fc = bearerHandler(api.url);
            await fc.fetchProjects();
            fc.accessToken = "fc-access-2";
            await fc.fetchProjects();
            assert.equal(api.requests.at(-1).headers.authorization, "Bearer fc-access-2");
        } finally {
            await api.stop();
        }
    });

    test("401 everywhere reports the token as rejected, once, with no retry loop", async () => {
        const api = await startMockApi();
        try {
            const rejected = [];
            const fc = bearerHandler(api.url);
            fc.onAccessTokenRejected = (token) => rejected.push(token);
            api.setHandler(() => ({ status: 401, body: { msg: "Unauthorized" } }));

            await assert.rejects(fc.fetchProjects(), /HTTP 401.*sign-in has expired or was revoked/);
            assert.deepEqual(rejected, ["fc-access-1"]);
            // The failed call plus one probe of /sessions/current.
            assert.deepEqual(api.requests.map((r) => r.path), ["/projects", "/sessions/current"]);
        } finally {
            await api.stop();
        }
    });

    test("401 on one endpoint only does not report the token", async () => {
        const api = await startMockApi();
        try {
            const rejected = [];
            const fc = bearerHandler(api.url);
            fc.onAccessTokenRejected = (token) => rejected.push(token);
            api.setHandler((info) =>
                info.path === "/projects" ? { status: 401, body: { msg: "Unauthorized" } } : undefined
            );

            await assert.rejects(fc.fetchProjects(), /HTTP 401/);
            assert.deepEqual(rejected, []);
        } finally {
            await api.stop();
        }
    });

    test("errors never contain the access token", async () => {
        const api = await startMockApi();
        try {
            const fc = bearerHandler(api.url, "fc-very-secret-token");
            api.setHandler(() => ({ status: 500, body: { msg: "boom" } }));
            const err = await fc.fetchProjects().catch((e) => e);
            assert.ok(!String(err.message).includes("fc-very-secret-token"));
        } finally {
            await api.stop();
        }
    });
});
