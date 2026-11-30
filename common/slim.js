// ── Response slimming ──────────────────────────────────────────────────────
// Many MCP clients (claude.ai included) show the model structuredContent, not
// the text block, so size has to be cut in the data itself. These helpers
// return new objects; inputs are never mutated.

// Keys that only duplicate other fields: `description_processed` repeats
// `description`; `thumb_url` is a second signed link to the same file.
const DROP_KEYS = new Set(["description_processed", "thumb_url"]);

/**
 * Deep copy without the duplicate keys.
 * @param {unknown} value
 * @returns {unknown}
 */
export function dropDuplicateFields(value) {
    if (Array.isArray(value)) return value.map(dropDuplicateFields);
    if (!value || typeof value !== "object") return value;
    const out = {};
    for (const [k, v] of Object.entries(value)) {
        // undefined is dropped too, so structuredContent matches its JSON text.
        if (!DROP_KEYS.has(k) && v !== undefined) out[k] = dropDuplicateFields(v);
    }
    return out;
}

/** @param {string} html */
export function stripHtml(html) {
    return String(html ?? "")
        .replace(/<[^>]*>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#0?39;/g, "'")
        .replace(/\s+/g, " ")
        .trim();
}

/**
 * Short plain-text preview of an HTML body.
 * @param {string} html
 * @param {number} [max]
 */
export function excerpt(html, max = 300) {
    const text = stripHtml(html);
    return text.length > max ? `${text.slice(0, max)}…` : text;
}

/**
 * Replace `description` with a short `excerpt` on every item of the list at
 * `envelope.data[key]` (Freedcamp list envelope). Other fields are kept.
 * @param {any} envelope API response `{ data: { [key]: [...] }, ... }`
 * @param {string} key   e.g. "wikis", "discussions"
 */
export function withExcerpts(envelope, key) {
    const items = envelope?.data?.[key];
    if (!Array.isArray(items)) return envelope;
    const slimItems = items.map(({ description, ...rest }) =>
        description == null ? rest : { ...rest, excerpt: excerpt(description) }
    );
    return { ...envelope, data: { ...envelope.data, [key]: slimItems } };
}

function findMetaHolder(sc) {
    if (sc?.meta && typeof sc.meta === "object") return { holder: sc, path: [] };
    if (sc?.data?.meta && typeof sc.data.meta === "object") return { holder: sc.data, path: ["data"] };
    return null;
}

/**
 * When a list response says `meta.has_more`, add `meta.next_offset` so the
 * agent can page without arithmetic. Returns a new object.
 * @param {object} sc structuredContent
 * @param {{ offset?: number }} [args]
 */
export function withNextOffset(sc, args = {}) {
    const found = findMetaHolder(sc);
    if (!found || found.holder.meta.has_more !== true) return sc;
    const list = Object.values(found.holder).find(Array.isArray);
    if (!list) return sc;
    const next_offset = (Number(args?.offset) || 0) + list.length;
    const holder = { ...found.holder, meta: { ...found.holder.meta, next_offset } };
    return found.path.length ? { ...sc, data: holder } : holder;
}
