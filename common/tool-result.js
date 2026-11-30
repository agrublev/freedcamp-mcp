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

function findMeta(sc) {
    if (sc.meta && typeof sc.meta === "object") return { meta: sc.meta, holder: sc };
    const data = sc.data;
    if (data && typeof data === "object" && data.meta && typeof data.meta === "object") {
        return { meta: data.meta, holder: data };
    }
    return null;
}

/**
 * Freedcamp list responses carry `meta.has_more` (and `total_count` when
 * true). Turn that into an explicit next-page instruction for the agent.
 * @param {object} sc structuredContent
 * @param {{ offset?: number }} [args] parsed tool arguments
 * @returns {string|null}
 */
export function paginationHint(sc, args = {}) {
    const found = findMeta(sc);
    if (!found || found.meta.has_more !== true) return null;
    const list = Object.values(found.holder).find(Array.isArray);
    const offset = Number(args?.offset) || 0;
    const total = found.meta.total_count ?? found.meta.total;
    const shown = list ? `${list.length} returned` : "page returned";
    const next = list ? `offset=${offset + list.length}` : "a larger offset";
    return `[More results: ${shown}${total != null ? ` of ${total}` : ""}. Call again with ${next} to get the next page.]`;
}

/**
 * @param {unknown} data handler result
 * @param {object} [args] parsed tool arguments (used for the pagination hint)
 */
export function ok(data, args) {
    const structuredContent = asStructuredContent(data);
    let text = JSON.stringify(structuredContent);
    if (text.length > CHARACTER_LIMIT) {
        text =
            text.slice(0, CHARACTER_LIMIT) +
            `\n[Truncated: response is ${text.length} characters, limit ${CHARACTER_LIMIT}. ` +
            "Narrow it with filters, a project_id, or limit/offset.]";
    }
    const hint = paginationHint(structuredContent, args);
    if (hint) text += `\n${hint}`;
    return {
        content: [{ type: "text", text }],
        structuredContent
    };
}
