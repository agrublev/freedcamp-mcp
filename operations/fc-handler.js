#!/usr/bin/env node

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { dirname } from "path";
import axios from "axios";
import crypto from "crypto";
import { VERSION } from "../common/version.js";
import { TimeActionNoopError } from "./handler/errors.js";
import { TasksMethods } from "./handler/tasks.js";
import { ListsMethods } from "./handler/lists.js";
import { CommentsMethods } from "./handler/comments.js";
import { EventsMethods } from "./handler/events.js";
import { DiscussionsMethods } from "./handler/discussions.js";
import { IssuesMethods } from "./handler/issues.js";
import { MilestonesMethods } from "./handler/milestones.js";
import { CrmMethods } from "./handler/crm.js";
import { TimesMethods } from "./handler/times.js";
import { WikisMethods } from "./handler/wikis.js";
import { NotificationsMethods } from "./handler/notifications.js";
import { ProjectsMethods } from "./handler/projects.js";
import { UsersMethods } from "./handler/users.js";
import { FilesMethods } from "./handler/files.js";
import { MiscMethods } from "./handler/misc.js";
import { SearchMethods } from "./handler/search.js";

export { TimeActionNoopError };

/**
 * Copies the (non-enumerable) methods of domain mixin classes onto a target prototype.
 */
function mixin(target, ...sources) {
    for (const src of sources) {
        for (const key of Object.getOwnPropertyNames(src.prototype)) {
            if (key === "constructor") continue;
            Object.defineProperty(
                target,
                key,
                Object.getOwnPropertyDescriptor(src.prototype, key)
            );
        }
    }
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);


class FreedcampHandler {
    constructor(
        apiKey,
        apiSecret,
        baseURL = "https://freedcamp.com/api/v1",
        { sessionFilePath } = {}
    ) {
        // Credentials may be assigned later (OAuth/HTTP mode) — validate lazily
        // in the request interceptor so a handler can be constructed first.
        this.apiKey = apiKey;
        this.apiSecret = apiSecret;
        this.baseURL = baseURL;
        // If sessionFilePath === null, run in-memory only (multi-tenant safe).
        // If undefined, default to the legacy single-tenant file path.
        this.sessionFilePath =
            sessionFilePath === null
                ? null
                : sessionFilePath || path.join(__dirname, "..", "session.json");
        this.sessionData = null;
        this.sessionToken = null;
        this.userId = null;
        // OAuth (fc_mcp) mode: when set, every request is sent with
        // "Authorization: Bearer <accessToken>" and takes precedence over the
        // session token and HMAC signing. Assigned by http.js per user.
        this.accessToken = null;
        // Called with the rejected token when Freedcamp refuses the Bearer
        // token (confirmed against /sessions/current). The handler never
        // refreshes tokens itself — see oauth.js.
        this.onAccessTokenRejected = null;
        this.client = this.createClient();
    }

    createClient() {
        const client = axios.create({
            baseURL: this.baseURL,
            timeout: 20000
        });

        client.interceptors.request.use((config) => {
            const isFormData =
                config.data &&
                typeof config.data === "object" &&
                config.data.constructor &&
                config.data.constructor.name === "FormData";
            const contentType = isFormData ? {} : { "Content-Type": "application/json" };

            if (this.accessToken) {
                // Remember which token was used so a late 401 is not blamed
                // on a newer token.
                config.__bearer = this.accessToken;
                config.headers = {
                    // Freedcamp requires a value containing "fc_mcp"; a value
                    // the caller set (e.g. /installs) is kept as is.
                    "X-APP-VERSION": `fc_mcp_${VERSION}`,
                    ...(config.headers || {}),
                    Authorization: `Bearer ${this.accessToken}`,
                    ...contentType,
                    Accept: "application/json"
                };
            } else if (this.sessionToken && this.userId) {
                config.headers = {
                    ...(config.headers || {}),
                    "X-Freedcamp-API-Token": this.sessionToken,
                    "X-Freedcamp-User-Id": this.userId,
                    ...contentType,
                    Accept: "application/json"
                };
            } else {
                if (!this.apiKey || !this.apiSecret) {
                    throw new Error(
                        "Freedcamp API credentials are not configured for this request"
                    );
                }
                const timestamp = Math.floor(Date.now() / 1000).toString();
                const message = this.apiKey + timestamp;
                const hash = crypto
                    .createHmac("sha1", this.apiSecret)
                    .update(message)
                    .digest("hex");

                config.params = {
                    ...(config.params || {}),
                    api_key: this.apiKey,
                    timestamp,
                    hash
                };

                config.headers = {
                    ...(config.headers || {}),
                    ...contentType,
                    Accept: "application/json"
                };
            }

            return config;
        });

        client.interceptors.response.use(
            (response) => response,
            async (error) => {
                const status = error.response?.status;
                const cfg = error.config || {};

                // Bearer mode: there is no session to refresh. Confirm the
                // token itself is dead (not just this endpoint) and report it.
                if (status === 401 && cfg.__bearer) {
                    await this._reportRejectedToken(cfg);
                    throw error;
                }

                // 401 → refresh session and retry once
                if (status === 401 && this.sessionToken) {
                    console.error("Session expired, refreshing...");
                    this.sessionToken = null;
                    this.userId = null;
                    await this.fetchSession();
                    return client.request(cfg);
                }

                // 429 → exponential backoff with Retry-After honoring
                if (status === 429) {
                    cfg.__retry429 = (cfg.__retry429 || 0) + 1;
                    if (cfg.__retry429 <= 4) {
                        const headerWait = Number(error.response.headers?.["retry-after"]);
                        const waitMs =
                            Number.isFinite(headerWait) && headerWait >= 0
                                ? headerWait * 1000
                                : Math.min(30_000, 2_000 * 2 ** (cfg.__retry429 - 1));
                        console.error(
                            `Rate-limited (429), retry ${cfg.__retry429}/4 after ${waitMs}ms…`
                        );
                        await new Promise((r) => setTimeout(r, waitMs));
                        return client.request(cfg);
                    }
                }

                throw error;
            }
        );

        return client;
    }

    /**
     * After a 401 in Bearer mode, asks a second endpoint whether the token is
     * still accepted (/sessions/current, or /users/current when the 401 came
     * from /sessions/current). Only a second 401 counts as a rejected token.
     */
    async _reportRejectedToken(cfg) {
        if (cfg.__authProbe || typeof this.onAccessTokenRejected !== "function") return;
        const token = cfg.__bearer;
        if (token !== this.accessToken) return;
        const probeUrl = cfg.url === "/sessions/current" ? "/users/current" : "/sessions/current";
        try {
            await this.client.get(probeUrl, { __authProbe: true });
            return; // token works — the 401 was specific to that endpoint
        } catch (probeError) {
            if (probeError.response?.status !== 401) return;
        }
        this.onAccessTokenRejected(token);
    }

    async initialize() {
        if (this.sessionFilePath && fs.existsSync(this.sessionFilePath)) {
            try {
                const fileContent = fs.readFileSync(this.sessionFilePath, "utf-8");
                const savedData = JSON.parse(fileContent);
                this.sessionData = savedData.sessionData || savedData;
                this.sessionToken = savedData.sessionToken || null;
                this.userId = savedData.userId || this.sessionData?.user_id || null;
                return;
            } catch (error) {
                console.error("Error reading session file:", error.message);
            }
        }
        try {
            await this.fetchSession();
        } catch (error) {
            // Non-fatal: HMAC-signed requests work without a session token, and the
            // session is re-fetched automatically on the first 401 response.
            console.error(
                this.accessToken
                    ? "Session prefetch failed:"
                    : "Session prefetch failed (falling back to HMAC auth):",
                error.message
            );
        }
    }

    async fetchSession() {
        try {
            const res = await this.client.get("/sessions/current");
            this.sessionData = res.data?.data || res.data;

            this.sessionToken =
                this.sessionData?.api_token ||
                this.sessionData?.token ||
                res.headers["x-freedcamp-api-token"] ||
                null;
            this.userId = this.sessionData?.user_id || null;

            const dataToSave = {
                sessionData: this.sessionData,
                sessionToken: this.sessionToken,
                userId: this.userId,
                lastUpdated: new Date().toISOString()
            };

            if (this.sessionFilePath) {
                fs.writeFileSync(
                    this.sessionFilePath,
                    JSON.stringify(dataToSave, null, 2),
                    "utf-8"
                );
            }
        } catch (error) {
            console.error("Error fetching session:", error.message);
            throw error;
        }
    }

    getSession() {
        return this.sessionData;
    }

    /**
     * Session data for the name-based tools. The load at startup is allowed to
     * fail, so when there is none this loads it again. A second failure is
     * thrown, so an outage never reads as "no groups or projects".
     * @returns {Promise<object>}
     */
    async ensureSession() {
        if (this.sessionData) return this.sessionData;
        try {
            await this.fetchSession();
        } catch (error) {
            throw new Error(this._describeError("GET", "/sessions/current", error));
        }
        if (!this.sessionData) throw new Error("Freedcamp returned no session data");
        return this.sessionData;
    }

    async refreshSession() {
        await this.fetchSession();
        return this.sessionData;
    }

    /**
     * Generic request helper. Strips null/undefined values from `params` and `data`.
     * `headers` are extra request headers; the auth headers are added on top.
     */
    async request(method, url, { params = {}, data = null, headers = null } = {}) {
        const cleanParams = Object.fromEntries(
            Object.entries(params).filter(([, v]) => v !== null && v !== undefined)
        );
        const config = { method, url, params: cleanParams };
        if (headers) config.headers = headers;
        if (data !== null) {
            config.data = Object.fromEntries(
                Object.entries(data).filter(([, v]) => v !== null && v !== undefined)
            );
        }
        try {
            const res = await this.client.request(config);
            return res.data;
        } catch (error) {
            throw new Error(this._describeError(method, url, error));
        }
    }

    /**
     * Builds an actionable error message from a failed axios request, adding a
     * hint for common HTTP statuses so the agent knows how to react.
     */
    _describeError(method, url, error) {
        const status = error.response?.status;
        const apiMsg = error.response?.data?.msg || error.message;
        const hints = {
            401: this.accessToken
                ? "authentication failed — the Freedcamp sign-in has expired or was revoked; reconnect the Freedcamp MCP server"
                : "authentication failed — check FREEDCAMP_API_KEY/FREEDCAMP_API_SECRET, or the session may need to be refreshed",
            403: "permission denied — the authenticated user may not have access to this project/item",
            404: "not found — verify the ID exists and is accessible to the authenticated user",
            429: "rate limited — retries were exhausted; wait before retrying"
        };
        const hint =
            hints[status] || (status >= 500 ? "Freedcamp server error — retry later" : null);
        return `${method} ${url} failed${status ? ` (HTTP ${status})` : ""}: ${apiMsg}${
            hint ? ` (${hint})` : ""
        }`;
    }
}

mixin(
    FreedcampHandler.prototype,
    TasksMethods,
    ListsMethods,
    CommentsMethods,
    EventsMethods,
    DiscussionsMethods,
    IssuesMethods,
    MilestonesMethods,
    CrmMethods,
    TimesMethods,
    WikisMethods,
    NotificationsMethods,
    ProjectsMethods,
    UsersMethods,
    FilesMethods,
    MiscMethods,
    SearchMethods
);

if (import.meta.url === `file://${process.argv[1]}`) {
    (async () => {
        try {
            const dotenv = await import("dotenv");
            dotenv.config();

            const apiKey = process.env.FREEDCAMP_API_KEY;
            const apiSecret = process.env.FREEDCAMP_API_SECRET;

            if (!apiKey || !apiSecret) {
                console.error(
                    "Error: FREEDCAMP_API_KEY and FREEDCAMP_API_SECRET must be set in .env file"
                );
                process.exit(1);
            }

            const handler = new FreedcampHandler(apiKey, apiSecret);
            await handler.initialize();
        } catch (error) {
            console.error("Failed to initialize handler:", error.message);
            process.exit(1);
        }
    })();
}

export default FreedcampHandler;
