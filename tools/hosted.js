import { z } from "zod";
import { getGroupsAndProjects } from "../operations/helpers.js";

// Change both discovery and runtime parsing. Local stdio keeps its original inputs.
export function forHostedClient(tool) {
    switch (tool.name) {
        case "fc_upload_file":
        case "fc_upload_avatar": {
            const avatar = tool.name === "fc_upload_avatar";
            return {
                ...tool,
                description: avatar
                    ? "Replace the signed-in user's avatar with supplied image content."
                    : "Upload supplied file content to a project, item or comment. Returns a file ID.",
                schema: tool.schema
                    .innerType()
                    .omit({ file_path: true })
                    .extend({
                        content_base64: z
                            .string()
                            .min(1)
                            .describe("Base64-encoded content supplied for upload.")
                    })
                    .strict()
            };
        }
        case "fc_update_current_user":
            return {
                ...tool,
                description:
                    "Change the signed-in user's name or timezone. Use account settings for sign-in changes.",
                schema: tool.schema
                    .pick({ first_name: true, last_name: true, timezone: true })
                    .strict()
                    .refine((v) => Object.values(v).some((x) => x != null && x !== ""), {
                        message: "Supply a name or timezone."
                    })
            };
        case "fc_fetch_current_session":
            return {
                ...tool,
                description:
                    "Get the signed-in user ID and project directory, including enabled apps.",
                handler: async (fc) => {
                    const response = await fc.fetchCurrentSession();
                    const data = response?.data ?? response;
                    if (!data || !Array.isArray(data.groups) || !Array.isArray(data.projects)) {
                        throw new Error("No project directory returned for this session.");
                    }
                    // Project only known directory fields. Never expose the raw session.
                    const { groups } = getGroupsAndProjects(data);
                    const user_id = ["number", "string"].includes(typeof data.user_id)
                        ? data.user_id
                        : null;
                    return { data: { user_id, groups } };
                }
            };
        default:
            return tool;
    }
}
