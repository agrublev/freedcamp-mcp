import fs from "fs";
import path from "path";

// Both endpoints are open only to MCP callers (others get 501).
const MCP_HEADERS = { "X-APP-VERSION": "fc_mcp" };

const REQUEST_URL_HINTS = {
    416: "over the account's per-file limit or storage quota",
    429: "too many uploads were requested but not completed in the last 24 hours — do not retry; complete or abandon pending uploads first",
    501: "the call did not identify itself as the MCP"
};

const COMPLETE_HINTS = {
    400: "request a new upload URL with fc_request_upload_url and upload again",
    404: "request a new upload URL with fc_request_upload_url if you still need to upload",
    409: "check the curl PUT output and retry it, or wait a minute if another request is completing it; request a new URL if 15 minutes have passed",
    416: "the account's quota changed since the URL was requested — tell the user",
    501: "the call did not identify itself as the MCP"
};

const UPLOAD_URL_FIELDS = ["upload_id", "upload_url", "upload_method", "upload_headers", "name", "size", "expires_in"];

/** Single-quotes a value for POSIX shells. */
const shellQuote = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;

/**
 * Ready-to-run curl line for the presigned PUT. The local path is a placeholder.
 * @param {string} uploadUrl
 * @param {Record<string, string>} headers
 * @returns {string}
 */
export function buildCurlCommand(uploadUrl, headers) {
    const h = Object.entries(headers)
        .map(([k, v]) => `-H ${shellQuote(`${k}: ${v}`)}`)
        .join(" ");
    return `curl --fail -sS -X PUT -T "<path to the local file>" ${h} ${shellQuote(uploadUrl)}`;
}

export class FilesMethods {
    async fetchFile({ file_id }) {
        return this.request("GET", `/files/${file_id}`);
    }

    async addFileMeta({ project_id, group_id, application_id, item_id, comment_id, temporary }) {
        return this.request("POST", "/files", {
            data: { project_id, group_id, application_id, item_id, comment_id, temporary }
        });
    }

    async uploadAvatar({ file_path, filename, mime_type, content_base64 } = {}) {
        const { blob, name } = this._buildBlob({
            file_path,
            filename,
            mime_type,
            content_base64,
            defaultName: "avatar"
        });
        const form = new FormData();
        form.append("file", blob, name);
        try {
            const res = await this.client.post("/avatars/current", form);
            return res.data;
        } catch (error) {
            throw new Error(this._describeError("POST", "/avatars/current", error));
        }
    }

    async deleteAvatar() {
        return this.request("DELETE", "/avatars/current");
    }

    // ============ Files (upload + delete) ============

    _buildBlob({ file_path, filename, mime_type, content_base64, defaultName = "file" } = {}) {
        let buf;
        let name;
        if (file_path) {
            buf = fs.readFileSync(file_path);
            name = filename || path.basename(file_path);
        } else if (content_base64) {
            buf = Buffer.from(content_base64, "base64");
            name = filename || defaultName;
        } else {
            throw new Error("Provide file_path or content_base64");
        }
        const blob = new Blob([buf], { type: mime_type || "application/octet-stream" });
        return { blob, name };
    }

    async uploadFile({
        file_path,
        filename,
        mime_type,
        content_base64,
        project_id,
        group_id,
        application_id,
        item_id,
        comment_id,
        temporary
    } = {}) {
        const { blob, name } = this._buildBlob({ file_path, filename, mime_type, content_base64 });
        const form = new FormData();
        form.append("file", blob, name);
        const meta = { project_id, group_id, application_id, item_id, comment_id, temporary };
        // The API reads multipart metadata from one JSON-encoded `data` field (see api_docs/swagger.json).
        const cleanMeta = Object.fromEntries(
            Object.entries(meta).filter(([, v]) => v !== null && v !== undefined)
        );
        form.append("data", JSON.stringify(cleanMeta));
        try {
            const res = await this.client.post("/files", form);
            return res.data;
        } catch (error) {
            throw new Error(this._describeError("POST", "/files", error));
        }
    }

    async deleteFile({ file_id }) {
        return this.request("DELETE", `/files/${file_id}`);
    }

    // ============ Direct-to-storage upload ============

    /**
     * Step 1: reserve an upload and get a presigned PUT URL. Never retried
     * automatically — each call creates a pending upload that counts toward a limit.
     * The URL is a credential: it is returned to the caller only, never logged.
     */
    async requestUploadUrl({
        application_id, project_id, group_id, item_id, comment_id, temporary, filename, mime_type, size
    }) {
        const url = "/file_uploads";
        const data = Object.fromEntries(
            Object.entries({
                application_id, project_id, group_id, item_id, comment_id, temporary,
                name: filename, mime_type, size
            }).filter(([, v]) => v !== null && v !== undefined)
        );
        let res;
        try {
            res = await this.client.request({
                method: "POST", url, data, headers: MCP_HEADERS, noRetry429: true
            });
        } catch (error) {
            throw new Error(this._describeError("POST", url, error, REQUEST_URL_HINTS));
        }
        const body = res.data || {};
        const d = body.data || {};
        const upload_headers =
            d.upload_headers && typeof d.upload_headers === "object"
                ? d.upload_headers
                : { "Content-Type": mime_type || "application/octet-stream" };
        const picked = Object.fromEntries(
            UPLOAD_URL_FIELDS.filter((k) => d[k] !== undefined).map((k) => [k, d[k]])
        );
        return {
            ...body,
            data: {
                ...picked,
                upload_headers,
                curl_command: buildCurlCommand(d.upload_url, upload_headers)
            }
        };
    }

    /** Step 3: turn the uploaded object into a Freedcamp file. Idempotent. */
    async completeUpload({ upload_id }) {
        const url = `/file_uploads/${upload_id}/complete`;
        try {
            const res = await this.client.request({ method: "POST", url, headers: MCP_HEADERS });
            return res.data;
        } catch (error) {
            throw new Error(this._describeError("POST", url, error, COMPLETE_HINTS));
        }
    }
}
