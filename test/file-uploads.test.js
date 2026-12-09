import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { startMockApi } from "./helpers/mock-api.js";
import { startMcp } from "./helpers/mcp.js";
import { buildCurlCommand } from "../operations/handler/files.js";

// fc_request_upload_url / fc_complete_upload: error mapping and URL secrecy.

const SECRET_URL = "https://b.s3.amazonaws.com/__fc_pending_uploads__/r?X-Amz-Signature=SECRET123";
const REQUEST_ARGS = { application_id: 2, project_id: "77", item_id: "42", filename: "a.txt", size: 5 };

let api;
let mcp;

before(async () => {
    api = await startMockApi();
    mcp = await startMcp({ apiBaseUrl: api.url });
});

after(async () => {
    await mcp.close();
    await api.stop();
});

const fail = (status, msg) => () => ({ status, body: { http_code: status, msg, error_id: 1, data: {} } });

describe("fc_request_upload_url errors", () => {
    for (const [status, msg] of [
        [400, "Size is required."],
        [403, "You cannot upload files to this application."],
        [416, "The file is bigger than your plan allows."],
        [429, "You have too many unfinished uploads."]
    ]) {
        test(`HTTP ${status} surfaces the API message`, async () => {
            api.reset();
            api.setHandler(fail(status, msg));
            const result = await mcp.callRaw("fc_request_upload_url", REQUEST_ARGS);
            api.setHandler(null);
            assert.equal(result.isError, true);
            assert.match(result.content[0].text, new RegExp(`HTTP ${status}\\): ${msg}`));
        });
    }

    test("429 is not retried (each call creates a pending upload)", async () => {
        api.reset();
        api.setHandler(fail(429, "Too many."));
        await mcp.callRaw("fc_request_upload_url", REQUEST_ARGS);
        api.setHandler(null);
        assert.equal(api.requests.filter((r) => r.path === "/file_uploads").length, 1);
    });

    test("rejects size < 1 without calling the API", async () => {
        api.reset();
        const result = await mcp.callRaw("fc_request_upload_url", { ...REQUEST_ARGS, size: 0 });
        assert.equal(result.isError, true);
        assert.equal(api.requests.length, 0);
    });
});

describe("fc_complete_upload errors", () => {
    for (const [status, msg] of [
        [409, "The file is not uploaded yet. Send it to the upload URL first."],
        [404, "Upload was not found. Request a new upload URL."]
    ]) {
        test(`HTTP ${status} surfaces the API message`, async () => {
            api.reset();
            api.setHandler(fail(status, msg));
            const result = await mcp.callRaw("fc_complete_upload", { upload_id: 15 });
            api.setHandler(null);
            assert.equal(result.isError, true);
            assert.ok(result.content[0].text.includes(msg), result.content[0].text);
            assert.match(result.content[0].text, /\/file_uploads\/15\/complete/);
        });
    }
});

test("upload_url never reaches log output", async () => {
    const logged = [];
    const orig = { log: console.log, error: console.error, warn: console.warn, info: console.info };
    const origWrite = process.stderr.write.bind(process.stderr);
    for (const k of Object.keys(orig)) console[k] = (...a) => logged.push(a.join(" "));
    process.stderr.write = (chunk, ...rest) => {
        logged.push(String(chunk));
        return origWrite(chunk, ...rest);
    };
    try {
        api.reset();
        api.setHandler(() => ({
            body: {
                http_code: 200, msg: "OK", error_id: 0,
                data: { upload_id: 15, upload_url: SECRET_URL, upload_headers: { "Content-Type": "text/plain" }, name: "a.txt", size: 5, expires_in: 900 }
            }
        }));
        const result = await mcp.call("fc_request_upload_url", REQUEST_ARGS);
        assert.ok(result.structuredContent.data.curl_command.includes(SECRET_URL));
        api.setHandler(fail(409, "The file is not uploaded yet. Send it to the upload URL first."));
        await mcp.callRaw("fc_complete_upload", { upload_id: 15 });
    } finally {
        Object.assign(console, orig);
        process.stderr.write = origWrite;
        api.setHandler(null);
    }
    assert.ok(!logged.some((l) => l.includes("SECRET123")), "upload_url leaked to logs");
});

test("buildCurlCommand quotes single quotes safely", () => {
    const cmd = buildCurlCommand("https://x/a'b", { "Content-Type": "text/plain" });
    assert.ok(cmd.endsWith(`'https://x/a'\\''b'`), cmd);
});
