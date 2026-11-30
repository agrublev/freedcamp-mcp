import { dropDuplicateFields, withNextOffset } from "./slim.js";

/**
 * MCP CallToolResult.structuredContent must be a JSON object (a record).
 * The protocol schema is `z.record(z.string(), z.unknown())` — arrays, scalars,
 * and null are rejected by strict clients with:
 *   Invalid tools/call result: expected record, received array
 *
 * Text content is a JSON serialization of the same object. Object payloads
 * pass through unchanged.
 */
export function asStructuredContent(data) {
    if (data !== null && typeof data === "object" && !Array.isArray(data)) {
        return data;
    }
    return Array.isArray(data) ? { items: data } : { value: data ?? null };
}

// Max characters of JSON put in the text block. Bigger payloads are cut so a
// single call can't flood the model's context; structuredContent stays whole
// (clients validate it against the tool's outputSchema).
export const CHARACTER_LIMIT = Number(process.env.FREEDCAMP_MCP_CHARACTER_LIMIT) || 25000;

/**
 * Next-page instruction for list responses whose meta says has_more.
 * Expects `meta.next_offset` already set (see withNextOffset).
 * @param {object} sc structuredContent
 * @returns {string|null}
 */
export function paginationHint(sc) {
    const meta = sc?.meta ?? sc?.data?.meta;
    if (!meta || meta.has_more !== true || meta.next_offset == null) return null;
    const total = meta.total_count ?? meta.total;
    return `[More results${total != null ? ` (${total} total)` : ""}. Call again with offset=${meta.next_offset} to get the next page.]`;
}

/**
 * @param {unknown} data handler result
 * @param {object} [args] parsed tool arguments (used for next_offset)
 */
export function ok(data, args) {
    const structuredContent = withNextOffset(
        dropDuplicateFields(asStructuredContent(data)),
        args
    );
    let text = JSON.stringify(structuredContent);
    if (text.length > CHARACTER_LIMIT) {
        text =
            text.slice(0, CHARACTER_LIMIT) +
            `\n[Truncated: response is ${text.length} characters, limit ${CHARACTER_LIMIT}. ` +
            "Narrow it with filters, a project_id, or limit/offset.]";
    }
    const hint = paginationHint(structuredContent);
    if (hint) text += `\n${hint}`;
    return {
        content: [{ type: "text", text }],
        structuredContent
    };
}
