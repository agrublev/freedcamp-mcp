import { z } from "zod";
import { Opt } from "./schemas.js";
import { id_to_name, name_to_app_id, statuses } from "./constants.js";

// ── High-level, human-readable-name convenience tools ──────────────────────
// These wrap the ID-based primitives (fc_add_task, fc_add_comment, ...) with
// lookups by project/app *name* instead of numeric ID, for callers that only
// know names (e.g. an LLM working from a conversation, not from prior IDs).

export const GetGroupsProjectsSchema = z.object({});

// MCP structuredContent must be a JSON object (not a top-level array).
export const GroupsProjectsOutputSchema = z.object({
    groups: z.array(
        z
            .object({
                name: z.string().optional(),
                id: z.union([z.string(), z.number()]).optional(),
                applications: z.array(z.string().nullable()).optional(),
                projects: z
                    .array(
                        z
                            .object({
                                id: z.union([z.string(), z.number()]),
                                project_name: z.string().optional(),
                                applications: z.array(z.string().nullable()).optional()
                            })
                            .passthrough()
                    )
                    .optional()
            })
            .passthrough()
    )
});

// Apps where an item can be created from a title and, at most, a due date:
// app ID → the FreedcampHandler method that creates it, and whether the app
// takes a due date ("required" for milestones per api_docs/swagger.json).
// Other apps need more (an event needs dates, a time entry needs minutes).
const CREATE_BY_APP_ID = {
    2: { method: "addTask", tool: "fc_add_task", dueDate: "optional" },
    3: { method: "addDiscussion", tool: "fc_add_discussion", dueDate: "none" },
    4: { method: "addMilestone", tool: "fc_add_milestone", dueDate: "required" },
    13: { method: "addIssue", tool: "fc_add_issue", dueDate: "optional" }
};
export const ADD_ITEM_APP_NAMES = Object.keys(CREATE_BY_APP_ID).map((id) => id_to_name[id].name);

export const AddItemByNamesSchema = z.object({
    project_name: z.string().describe("A project name inside a project group."),
    app_name: z.string().describe(`One of ${JSON.stringify(ADD_ITEM_APP_NAMES)}.`),
    title: z.string().describe("The title of the item to add."),
    due_date: Opt(z.string()).describe(
        "Due date, e.g. 'YYYY-MM-DD'. Required for Milestones, optional for Tasks and " +
            "Issue Tracker, not accepted for Discussions."
    )
});

export const AddCommentByNamesSchema = z.object({
    item_id: z.string().describe("ID of the item (task, issue, discussion, etc.) to comment on."),
    app_name: z
        .string()
        .describe(`An app name from ${JSON.stringify(Object.values(id_to_name).map((a) => a.name))}.`),
    description: z.string().describe("Comment body text (wrap in <p> tags).")
});

export const UpdateStatusSchema = z.object({
    item_id: z.string().describe("ID of the task to update."),
    status: z
        .union([z.string(), z.number()])
        .describe(`Status value from ${JSON.stringify(statuses)} (numeric value, e.g. 2 for in progress).`)
});

/**
 * Flattens a Freedcamp session's groups/projects/applications into a
 * human-readable tree: { groups: [{ name, id, applications: [...],
 * projects: [{ id, project_name, applications: [...] }] }] }.
 */
export function getGroupsAndProjects(session) {
    const groups = [];
    (session?.groups || []).forEach((group) => {
        const groupObj = { name: group.name, id: group.group_id };
        groupObj.applications = (group.applications || []).map((appId) => id_to_name[appId]?.name);
        const projectsAll = (group.projects || []).map((projectId) => {
            const project = (session.projects || []).find((p) => p.id === projectId);
            // Archived projects may no longer appear in session.projects.
            if (!project) return undefined;
            return {
                id: project.id,
                project_name: project.project_name,
                applications: (project.applications || []).map((appId) => id_to_name[appId]?.name)
            };
        });
        groupObj.projects = projectsAll.filter((p) => p !== undefined);
        groups.push(groupObj);
    });
    // Object wrapper: CallToolResult.structuredContent is a record, not an array.
    return { groups };
}

/**
 * Adds an item to an app inside a project, resolving both by human-readable
 * name instead of numeric ID. Supports the apps in ADD_ITEM_APP_NAMES. The app
 * name must match (any case): an unknown name is an error, never a task.
 * @param {{ fc: object, session: object, title: string, project_name: string,
 *   app_name: string, due_date?: string | null }} input
 * @returns {Promise<unknown>} the create call's API response
 */
export async function addItemByNames({ fc, session, title, project_name, app_name, due_date }) {
    const wanted = String(app_name ?? "").trim().toLowerCase();
    const app = Object.values(id_to_name).find((a) => a.name.toLowerCase() === wanted);
    const create = app && CREATE_BY_APP_ID[app.id];
    if (!create) {
        const problem = app
            ? `fc_add_item_by_names does not yet support the "${app.name}" app`
            : `Unknown app "${app_name}"`;
        throw new Error(`${problem}. Use one of: ${ADD_ITEM_APP_NAMES.join(", ")}.`);
    }
    if (create.dueDate === "required" && !due_date) {
        throw new Error(`${app.name} need a due_date, e.g. 'YYYY-MM-DD'.`);
    }
    if (create.dueDate === "none" && due_date) {
        throw new Error(`${app.name} do not take a due_date. Leave it out.`);
    }
    const matches = (session?.projects || []).filter((p) => p.project_name === project_name);
    if (matches.length > 1) {
        throw new Error(
            `Ambiguous project name: ${matches.length} projects are named "${project_name}". ` +
                "Use fc_get_groups_projects to find the matches. Ask the user which project " +
                `they mean if unclear, then call ${create.tool} with the selected project ID.`
        );
    }
    const [project] = matches;
    if (!project) {
        throw new Error(`No project found named "${project_name}"`);
    }
    return fc[create.method]({
        title,
        project_id: project.id,
        ...(due_date ? { due_date } : {})
    });
}

/** Adds a comment to an item, resolving the app by human-readable name. */
export async function addCommentByNames({ fc, item_id, app_name, description }) {
    const app_id = name_to_app_id(app_name);
    return fc.addComment({ item_id, app_id, description });
}

/** Updates a task's status. Thin, name-agnostic convenience wrapper. */
export async function updateStatus({ fc, item_id, status }) {
    return fc.updateTask({ task_id: item_id, status });
}
