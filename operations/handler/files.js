import fs from "fs";
import path from "path";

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

}
