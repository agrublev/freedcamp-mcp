import { test } from "node:test";
import assert from "node:assert/strict";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { asStructuredContent, ok } from "../common/tool-result.js";
import { getGroupsAndProjects, GroupsProjectsOutputSchema } from "../operations/helpers.js";

test("asStructuredContent passes objects through", () => {
    const obj = { tasks: [{ id: "1" }], meta: { total: 1 } };
    assert.equal(asStructuredContent(obj), obj);
});

test("asStructuredContent wraps arrays as { items }", () => {
    const items = [{ id: "1" }, { id: "2" }];
    assert.deepEqual(asStructuredContent(items), { items });
});

test("asStructuredContent wraps scalars and null as { value }", () => {
    assert.deepEqual(asStructuredContent("ok"), { value: "ok" });
    assert.deepEqual(asStructuredContent(true), { value: true });
    assert.deepEqual(asStructuredContent(null), { value: null });
    assert.deepEqual(asStructuredContent(undefined), { value: null });
});

test("ok() result is a valid CallToolResult even when data is an array", () => {
    const result = ok([{ id: "1" }, { id: "2" }]);
    const parsed = CallToolResultSchema.parse(result);
    assert.deepEqual(parsed.structuredContent, { items: [{ id: "1" }, { id: "2" }] });
    assert.equal(parsed.content[0].type, "text");
    assert.match(parsed.content[0].text, /"items"/);
});

test("ok() result is a valid CallToolResult for object payloads", () => {
    const data = { data: { id: "1" }, msg: "OK", status: "success" };
    const parsed = CallToolResultSchema.parse(ok(data));
    assert.deepEqual(parsed.structuredContent, data);
});

test("raw array structuredContent is rejected by the MCP schema (the original bug)", () => {
    const bad = {
        content: [{ type: "text", text: "[]" }],
        structuredContent: []
    };
    assert.throws(() => CallToolResultSchema.parse(bad), /expected record, received array|Invalid input/i);
});

test("getGroupsAndProjects returns a { groups } object, not a top-level array", () => {
    const session = {
        groups: [
            {
                name: "Acme",
                group_id: "g1",
                applications: [2],
                projects: ["p1"]
            }
        ],
        projects: [{ id: "p1", project_name: "Website", applications: [2] }]
    };
    const result = getGroupsAndProjects(session);
    assert.ok(!Array.isArray(result));
    assert.equal(typeof result, "object");
    assert.ok(Array.isArray(result.groups));
    GroupsProjectsOutputSchema.parse(result);
    CallToolResultSchema.parse(ok(result));
});

test("ok() truncates oversized text but keeps structuredContent whole", async () => {
    const { CHARACTER_LIMIT } = await import("../common/tool-result.js");
    const data = { items: [{ body: "x".repeat(CHARACTER_LIMIT + 500) }] };
    const result = ok(data);
    assert.ok(result.content[0].text.length < CHARACTER_LIMIT + 300);
    assert.match(result.content[0].text, /\[Truncated: response is \d+ characters/);
    assert.deepEqual(result.structuredContent, data);
});

test("ok() adds meta.next_offset and a next-page hint when has_more is true", () => {
    const data = { data: { tasks: [{ id: 1 }, { id: 2 }], meta: { has_more: true, total_count: 9 } } };
    const result = ok(data, { offset: 4 });
    assert.equal(result.structuredContent.data.meta.next_offset, 6);
    assert.match(result.content[0].text, /\(9 total\)\. Call again with offset=6/);
    assert.equal(data.data.meta.next_offset, undefined, "input not mutated");
});

test("ok() drops duplicate description_processed and thumb_url fields deeply", () => {
    const data = {
        data: {
            tasks: [{ id: 1, description: "a", description_processed: "a", files: [{ url: "u", thumb_url: "t" }] }]
        }
    };
    const sc = ok(data).structuredContent;
    assert.deepEqual(sc.data.tasks[0], { id: 1, description: "a", files: [{ url: "u" }] });
});

test("ok() adds no hint when has_more is false or absent", () => {
    assert.doesNotMatch(ok({ data: { tasks: [], meta: { has_more: false } } }).content[0].text, /More results/);
    assert.doesNotMatch(ok({ id: 1 }).content[0].text, /More results/);
});
