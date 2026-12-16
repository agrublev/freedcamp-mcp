import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import FreedcampHandler from "../operations/fc-handler.js";
import { buildServer } from "../index.js";
import { selectTools, toListEntry } from "../tools/index.js";
import { COVERAGE } from "./tools-coverage.data.js";
import { DEFAULT_SESSION, SAMPLE_TASK } from "./helpers/mock-api.js";
import { forHostedClient } from "../tools/hosted.js";

async function connect(t, fc) {
    const server = buildServer(fc, { hosted: true, accountTools: true });
    const client = new Client({ name: "hosted-tests", version: "1.0.0" }, { capabilities: {} });
    const [a, b] = InMemoryTransport.createLinkedPair();
    t.after(() => Promise.allSettled([client.close(), server.close()]));
    await Promise.all([server.connect(b), client.connect(a)]);
    const { tools } = await client.listTools();
    const raw = (name, args = {}) => client.callTool({ name, arguments: args });
    const call = async (name, args) => {
        const result = await raw(name, args);
        assert.ok(!result.isError, name + " " + result.content[0].text);
        return result.structuredContent;
    };
    return { tools, raw, call };
}

test("hosted inventory, annotations and known valid inputs", async (t) => {
    const { tools } = await connect(t, {});
    const hosted = selectTools({ accountTools: false }).map(forHostedClient);
    assert.deepEqual(
        tools.map((x) => x.name),
        hosted.map((x) => x.name)
    );
    assert.equal(new Set(tools.map((x) => x.name)).size, tools.length);
    assert.equal(new Set(tools.map((x) => x.title)).size, tools.length);
    for (const tool of tools) {
        assert.ok(tool.title && tool.description.trim());
        assert.equal(tool.inputSchema.type, "object");
        assert.doesNotMatch(
            JSON.stringify(tool.inputSchema),
            /"((current_)?password|file_path|reset_key)"/
        );
        const a = tool.annotations;
        for (const key of ["readOnlyHint", "openWorldHint", "destructiveHint"]) {
            assert.equal(typeof a[key], "boolean", tool.name);
        }
        const rows = COVERAGE.filter((row) => row.tool === tool.name);
        assert.ok(rows.length, tool.name);
        for (const row of rows) {
            assert.equal(a.readOnlyHint, (row.method || "GET") === "GET", tool.name);
            if (a.readOnlyHint) assert.equal(a.destructiveHint, false, tool.name);
            hosted.find((x) => x.name === tool.name).schema.parse(row.args);
        }
    }
    const hints = (name) => tools.find((x) => x.name === name).annotations;
    assert.equal(hints("fc_search_items").readOnlyHint, true);
    assert.equal(hints("fc_fetch_tasks").openWorldHint, false);
    for (const name of [
        "fc_batch_edit_tasks",
        "fc_edit_wiki",
        "fc_upload_avatar",
        "fc_update_status"
    ]) {
        assert.equal(hints(name).destructiveHint, true);
    }
    for (const name of ["fc_add_project", "fc_add_wiki", "fc_edit_wiki"]) {
        assert.equal(hints(name).openWorldHint, true);
    }
    assert.ok(
        toListEntry(selectTools().find((x) => x.name === "fc_upload_file")).inputSchema.properties
            .file_path
    );
});

test("hosted restricted inputs are rejected before reaching the handler", async (t) => {
    const seen = [];
    const submit = (args) => {
        seen.push(args);
        return { data: true };
    };
    const { raw, call } = await connect(t, {
        uploadAvatar: submit,
        uploadFile: submit,
        updateCurrentUser: submit
    });
    for (const name of ["fc_upload_avatar", "fc_upload_file"]) {
        assert.equal(
            (await raw(name, { file_path: "unused", content_base64: "YQ==" })).isError,
            true
        );
        assert.equal((await raw(name, {})).isError, true);
    }
    assert.equal(
        (await raw("fc_update_current_user", { current_password: "unused" })).isError,
        true
    );
    assert.equal((await raw("fc_delete_account", {})).isError, true);
    assert.deepEqual(seen, []);
    await call("fc_upload_file", { content_base64: "YQ==" });
    await call("fc_upload_avatar", { content_base64: "YQ==" });
    await call("fc_update_current_user", { first_name: "A" });
    assert.equal(seen.length, 3);
});

test("current session returns only directory data for hosted requests", async (t) => {
    const { raw } = await connect(t, {
        fetchCurrentSession: async () => ({ data: DEFAULT_SESSION })
    });
    const result = await raw("fc_fetch_current_session");
    assert.equal(result.structuredContent.data.user_id, DEFAULT_SESSION.user_id);
    assert.equal(result.structuredContent.data.groups[0].name, "Acme");
    assert.ok(!JSON.stringify(result).includes(DEFAULT_SESSION.api_token));
    assert.doesNotMatch(JSON.stringify(result), /api_token|@example/);
});

test("name-only task creation stops for duplicate project names", async (t) => {
    const { raw } = await connect(t, {
        ensureSession: async () => ({
            projects: [...DEFAULT_SESSION.projects, ...DEFAULT_SESSION.projects]
        })
    });
    const r = await raw("fc_add_item_by_names", {
        app_name: "Tasks",
        project_name: "Website",
        title: "Test"
    });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /Ambiguous project/);
    // The error must name a step the caller can take: the tool has no group input.
    assert.match(r.content[0].text, /fc_get_groups_projects/);
    assert.doesNotMatch(r.content[0].text, /Confirm the group/);
});

test("ambiguous projects preserve the requested app in recovery guidance", async (t) => {
    const { raw } = await connect(t, {
        ensureSession: async () => ({
            projects: ["77", "88"].map((id) => ({ id, project_name: "Website" }))
        })
    });
    for (const [app_name, tool] of [
        ["Tasks", "fc_add_task"],
        ["Discussions", "fc_add_discussion"],
        ["Milestones", "fc_add_milestone"],
        ["Issue Tracker", "fc_add_issue"]
    ]) {
        const r = await raw("fc_add_item_by_names", {
            project_name: "Website",
            app_name,
            title: "Test",
            ...(app_name === "Milestones" ? { due_date: "2027-01-15" } : {})
        });
        assert.equal(r.isError, true);
        assert.match(r.content[0].text, /fc_get_groups_projects/);
        assert.deepEqual(r.content[0].text.match(/fc_add_\w+/g), [tool], app_name);
    }
});

test("instructions: hosted gets the short safety text, stdio keeps the reuse guidance", async (t) => {
    const instructionsFor = async (opts) => {
        const server = buildServer({}, opts);
        const client = new Client({ name: "instructions", version: "1.0.0" }, { capabilities: {} });
        const [a, b] = InMemoryTransport.createLinkedPair();
        t.after(() => Promise.allSettled([client.close(), server.close()]));
        await Promise.all([server.connect(b), client.connect(a)]);
        return client.getInstructions();
    };
    const hosted = await instructionsFor({ hosted: true });
    assert.match(hosted, /never request passwords/);
    const local = await instructionsFor({ accountTools: true });
    assert.match(local, /call fc_get_groups_projects once/);
    assert.match(local, /Reuse that result/);
    // stdio still has tools that take current_password, so it must not forbid them.
    assert.doesNotMatch(local, /never request passwords/);
});

test("sample project supports discovery, search, details, milestones, creation and completion", async (t) => {
    const tasks = [
        { ...SAMPLE_TASK, title: "Proof the invitation", status: 2, status_title: "In Progress" },
        { ...SAMPLE_TASK, id: "43", title: "Reserve chairs" }
    ];
    const session = {
        groups: [{ ...DEFAULT_SESSION.groups[0], name: "Studio" }],
        projects: [
            { ...DEFAULT_SESSION.projects[0], project_name: "Spring Launch", applications: [2, 4] }
        ]
    };
    // Use real Freedcamp handlers up to the API boundary. No network or account required.
    const fc = new FreedcampHandler(undefined, undefined, undefined, { sessionFilePath: null });
    fc.sessionData = session;
    fc.client = {
        get: async (url) => {
            if (url === "/lists/2?project_id=77")
                return { data: { data: { lists: [{ id: "9", title: "Logistics" }] } } };
            if (url === "/tasks/42") return { data: { data: { tasks: [tasks[0]] } } };
            throw new Error("Unexpected read " + url);
        }
    };
    fc.request = async (method, route, { params, data } = {}) => {
        if (method === "GET") {
            assert.equal(params.project_id, "77");
            if (route === "/tasks") return { data: { tasks, meta: { has_more: false } } };
            if (route === "/milestones")
                return { data: { milestones: [{ title: "Print approval" }] } };
        }
        if (method === "POST" && route === "/tasks") {
            assert.equal(data.project_id, "77");
            assert.equal(data.title, "Check the venue map");
            tasks.push({ ...data, id: "44" });
            return { data: { id: "44" } };
        }
        if (method === "POST" && route === "/tasks/43") {
            const fields = Object.fromEntries(Object.entries(data).filter(([, v]) => v != null));
            assert.deepEqual(fields, { status: 1 });
            tasks[1].status = data.status;
            return { data: true };
        }
        throw new Error("Unexpected request " + method + " " + route);
    };
    const { call } = await connect(t, fc);
    const group = (await call("fc_get_groups_projects")).groups[0];
    assert.equal(group.name, "Studio");
    const project = group.projects.find((p) => p.project_name === "Spring Launch");
    assert.ok(project.applications.includes("Tasks"));
    const project_id = project.id;
    const search = async (query) =>
        (await call("fc_search_items", { project_id, apps: ["tasks"], query })).hits[0].id;
    const task_id = await search("Proof the invitation");
    assert.equal((await call("fc_fetch_task", { task_id })).status, 2);
    assert.equal(
        (await call("fc_fetch_milestones", { project_id })).data.milestones[0].title,
        "Print approval"
    );
    const list_id = (await call("fc_fetch_lists", { project_id, app_id: 2 })).lists.find(
        (l) => l.title === "Logistics"
    ).id;
    await call("fc_add_task", { project_id, list_id, title: "Check the venue map" });
    assert.equal(tasks.length, 3);
    assert.equal(tasks[2].list_id, "9");
    assert.equal(tasks[2].assigned_to_id, undefined);
    await call("fc_update_status", { item_id: await search("Reserve chairs"), status: 1 });
    assert.deepEqual(
        tasks.map((x) => x.status),
        [2, 1, undefined]
    );
});
