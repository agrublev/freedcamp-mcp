import { zodToJsonSchema } from "zod-to-json-schema";
import { ApiResponseSchema } from "../common/types.js";
import { workTools } from "./work.js";
import { projectTools } from "./projects.js";
import { accountTools } from "./account.js";

/**
 * @typedef {object} ToolDef
 * @property {string} name            fc_<verb>_<entity>
 * @property {string} description
 * @property {import("zod").ZodTypeAny} schema   input schema (also runtime validation)
 * @property {(fc: any, args: any) => Promise<unknown> | unknown} handler  gets parsed args
 * @property {string} [title]         overrides the title derived from the name
 * @property {import("zod").ZodTypeAny} [outputSchema]  defaults to ApiResponseSchema
 * @property {boolean} [restricted]   account-admin tool, hidden unless enabled
 */

/** @type {ToolDef[]} */
export const ALL_TOOLS = [...workTools, ...projectTools, ...accountTools];

// Account-admin tools (register, delete account, password reset, wipe info)
// are hidden from agents unless this env var is "1"/"true".
export const ACCOUNT_TOOLS_ENV = "FREEDCAMP_ENABLE_ACCOUNT_TOOLS";

/** @returns {boolean} */
export function accountToolsEnabledFromEnv() {
    return /^(1|true|yes)$/i.test(process.env[ACCOUNT_TOOLS_ENV] || "");
}

/**
 * @param {{ accountTools?: boolean }} [opts]
 * @returns {ToolDef[]}
 */
export function selectTools({ accountTools = accountToolsEnabledFromEnv() } = {}) {
    return accountTools ? ALL_TOOLS : ALL_TOOLS.filter((t) => !t.restricted);
}

// ── Annotations ────────────────────────────────────────────────────────────
// Classify by possible effects. An API request within a private workspace
// is bounded. Public wiki content and invitations to arbitrary addresses are not.
const openWorld = new Set([
    "fc_add_project", "fc_add_wiki", "fc_edit_wiki", "fc_add_wiki_version",
    "fc_delete_wiki", "fc_validate_email", "fc_register_user", "fc_request_password_reset"
]);
// Not edits or deletes by name, but they replace or remove something.
// Creates (fc_add_*) only add, so they are not destructive. The exception is
// fc_add_wiki_version: it replaces the text readers see.
const irreversible = new Set([
    "fc_leave_project", "fc_set_project_app", "fc_batch_edit_tasks", "fc_respond_invitation",
    "fc_upload_avatar", "fc_time_action", "fc_add_wiki_version", "fc_register_user",
    "fc_request_password_reset", "fc_apply_password_reset"
]);
// Edits that add a record on each call: fc_edit_wiki with f_new_version.
const notIdempotent = new Set(["fc_edit_wiki"]);

/** @param {string} name */
export function inferAnnotations(name) {
    const readOnlyHint = /^fc_(fetch|get|validate|search)_/.test(name);
    const destructiveHint = !readOnlyHint &&
        (/^fc_(delete|edit|update)_/.test(name) || irreversible.has(name));
    // Setting fields to given values, or deleting, is safe to repeat.
    const idempotentHint = readOnlyHint ||
        (/^fc_(delete|edit|update)_/.test(name) && !notIdempotent.has(name)) ||
        name === "fc_set_project_app";
    return { readOnlyHint, destructiveHint, idempotentHint, openWorldHint: openWorld.has(name) };
}

// ── Titles ─────────────────────────────────────────────────────────────────
// "fc_fetch_crm_calls" → "Fetch CRM calls". An entry sets `title` only where
// the derived one reads badly.
const TITLE_WORDS = {
    cf: "custom field",
    crm: "CRM",
    ids: "IDs",
    meta: "metadata",
    time: "time entry",
    times: "time entries"
};

/** @param {string} name */
export function inferTitle(name) {
    const text = name
        .replace(/^fc_/, "")
        .split("_")
        .map((word) => TITLE_WORDS[word] ?? word)
        .join(" ");
    return text.charAt(0).toUpperCase() + text.slice(1);
}

// ── JSON Schema conversion ─────────────────────────────────────────────────
// zod-to-json-schema merges primitive unions into `type` arrays
// ({ type: ["string", "number"] }). Several MCP clients read `type` as a single
// string and reject the tool or drop the constraint, so rewrite every type
// array into single-type anyOf branches. Sibling keywords stay on the wrapper.
function splitTypeArrays(node) {
    if (Array.isArray(node)) return node.map(splitTypeArrays);
    if (!node || typeof node !== "object") return node;
    const { type, ...rest } = node;
    if (!Array.isArray(type)) {
        const out = {};
        for (const [k, v] of Object.entries(node)) out[k] = splitTypeArrays(v);
        return out;
    }
    const out = { anyOf: type.map((t) => ({ type: t })) };
    for (const [k, v] of Object.entries(rest)) out[k] = splitTypeArrays(v);
    return out;
}

/**
 * MCP tools/list entry for a tool definition. `title` is sent both top-level
 * (current spec) and in annotations (older clients and directory checks).
 * @param {ToolDef} tool
 */
export function toListEntry({ name, title = inferTitle(name), description, schema, outputSchema }) {
    return {
        name,
        title,
        description,
        inputSchema: splitTypeArrays(zodToJsonSchema(schema)),
        outputSchema: splitTypeArrays(zodToJsonSchema(outputSchema || ApiResponseSchema)),
        annotations: { title, ...inferAnnotations(name) }
    };
}
