import { z } from "zod";
import * as times from "../operations/times.js";
import * as wikis from "../operations/wikis.js";
import * as projects from "../operations/projects.js";
import * as crm from "../operations/crm.js";
import { withExcerpts } from "../common/slim.js";

const PROJECT_HINT = "project_id comes from fc_get_groups_projects.";
const GROUP_HINT = "group_id comes from fc_get_groups_projects.";
const NO_ARGS = z.object({});

/** @type {Array<import("./index.js").ToolDef>} */
export const projectTools = [
    // ── Time tracking ──
    {
        name: "fc_fetch_times",
        description:
            "List time entries in a project, newest first, optionally filtered by user " +
            "(assigned_to_id) and date range (date_from/date_to). Paginated with limit/offset " +
            "(meta.next_offset). " +
            PROJECT_HINT,
        schema: times.FetchTimesSchema,
        handler: (fc, a) => fc.fetchTimes(a)
    },
    {
        name: "fc_fetch_time",
        description: "Get one time entry by ID (from fc_fetch_times), including timer state.",
        schema: times.FetchTimeSchema,
        handler: (fc, a) => fc.fetchTime(a)
    },
    {
        name: "fc_add_time",
        description:
            "Log a time entry in a project: description, date, minutes and who did it. " +
            "To run a live timer, create the entry and then use fc_time_action. " +
            PROJECT_HINT,
        schema: times.AddTimeSchema,
        handler: (fc, a) => fc.addTime(a)
    },
    {
        name: "fc_edit_time",
        description: "Update a time entry's description, date, minutes or assignee.",
        schema: times.EditTimeSchema,
        handler: (fc, a) => fc.editTime(a)
    },
    {
        name: "fc_delete_time",
        description: "Permanently delete a time entry.",
        schema: times.DeleteTimeSchema,
        handler: (fc, a) => fc.deleteTime(a)
    },
    {
        name: "fc_time_action",
        title: "Start, stop, bill or unbill time",
        description:
            "Start or stop the timer on a time entry, or mark it billed/unbilled. Returns an error " +
            "if the entry's state did not actually change (e.g. timer already running).",
        schema: times.TimeActionSchema,
        handler: (fc, a) => fc.timeAction(a)
    },

    // ── Wikis ──
    {
        name: "fc_fetch_wikis",
        description:
            "List wiki pages in a project. Returns a short excerpt per page unless include_content " +
            "is true; use fc_fetch_wiki for one page's full HTML. " +
            PROJECT_HINT,
        schema: wikis.FetchWikisSchema,
        handler: async (fc, { include_content, ...a }) => {
            const res = await fc.fetchWikis(a);
            return include_content ? res : withExcerpts(res, "wikis");
        }
    },
    {
        name: "fc_fetch_wiki",
        description: "Get one wiki page with its HTML content, by ID (from fc_fetch_wikis).",
        schema: wikis.FetchWikiSchema,
        handler: (fc, a) => fc.fetchWiki(a)
    },
    {
        name: "fc_add_wiki",
        description:
            "Create a wiki page (HTML description) in a project, optionally in a list and private. " +
            "Setting f_public to 1 publishes it without login. " +
            PROJECT_HINT,
        schema: wikis.AddWikiSchema,
        handler: (fc, a) => fc.addWiki(a)
    },
    {
        name: "fc_edit_wiki",
        description:
            "Edit a wiki page. Setting f_public to 1 publishes it without login. Pass " +
            "f_new_version: true to keep the old text as a previous version instead of " +
            "overwriting it.",
        schema: wikis.EditWikiSchema,
        handler: (fc, a) => fc.editWiki(a)
    },
    {
        name: "fc_delete_wiki",
        description: "Permanently delete a wiki page and its versions.",
        schema: wikis.DeleteWikiSchema,
        handler: (fc, a) => fc.deleteWiki(a)
    },
    {
        name: "fc_add_wiki_version",
        description:
            "Save new content for a wiki page as a new version, keeping history. Public pages " +
            "show the new version.",
        schema: wikis.AddWikiVersionSchema,
        handler: (fc, a) => fc.addWikiVersion(a)
    },

    // ── Projects ──
    {
        name: "fc_fetch_projects",
        description:
            "List all projects (flat, no group/app context). Prefer fc_get_groups_projects — one " +
            "call, human-readable, already includes groups and per-project apps.",
        schema: NO_ARGS,
        handler: (fc) => fc.fetchProjects()
    },
    {
        name: "fc_fetch_project",
        description: "Get one project's details and members. " + PROJECT_HINT,
        schema: projects.FetchProjectSchema,
        handler: (fc, a) => fc.fetchProject(a)
    },
    {
        name: "fc_fetch_recent_project_ids",
        description: "Get the IDs of projects the user opened most recently.",
        schema: NO_ARGS,
        handler: (fc) => fc.fetchRecentProjectIds()
    },
    {
        name: "fc_add_project",
        description:
            "Create a project in a group (group_id or group_name) with chosen apps (app_ids). " +
            "The optional changed_users field can invite people by email. " +
            GROUP_HINT,
        schema: projects.AddProjectSchema,
        handler: (fc, a) => fc.addProject(a)
    },
    {
        name: "fc_edit_project",
        description: "Rename a project, change its color, or move it to another group.",
        schema: projects.EditProjectSchema,
        handler: (fc, a) => fc.editProject(a)
    },
    {
        name: "fc_set_project_app",
        description:
            "Turn ONE app (Tasks, Wikis, Issue Tracker, ...) on or off in an existing project. " +
            "Only the app you name changes; the project's other apps stay as they are. Turning " +
            "an app off removes it from the project for every member, so do that only when asked. " +
            "The caller must be a manager of the project. Read the project's applications with " +
            "fc_fetch_project afterwards to confirm. " +
            PROJECT_HINT,
        schema: projects.SetProjectAppSchema,
        handler: (fc, a) => fc.setProjectApp(a)
    },
    {
        name: "fc_leave_project",
        description:
            "Remove the current user from a project. You lose access until re-invited. Not " +
            "allowed for the project owner or a Group Admin. " +
            PROJECT_HINT,
        schema: projects.LeaveProjectSchema,
        handler: (fc, a) => fc.leaveProject(a)
    },
    {
        name: "fc_delete_project",
        description: "Permanently delete a project and everything in it. Cannot be undone.",
        schema: projects.DeleteProjectSchema,
        handler: (fc, a) => fc.deleteProject(a)
    },

    // ── CRM tasks ──
    {
        name: "fc_fetch_crm_tasks",
        description: "List CRM tasks of a group (CRM is per group, not per project). " + GROUP_HINT,
        schema: crm.FetchCrmTasksSchema,
        handler: (fc, a) => fc.fetchCrmTasks(a)
    },
    {
        name: "fc_fetch_crm_task",
        description: "Get one CRM task by ID (from fc_fetch_crm_tasks).",
        schema: crm.FetchCrmTaskSchema,
        handler: (fc, a) => fc.fetchCrmTask(a)
    },
    {
        name: "fc_add_crm_task",
        description: "Create a CRM task for a contact in a group. " + GROUP_HINT,
        schema: crm.AddCrmTaskSchema,
        handler: (fc, a) => fc.addCrmTask(a)
    },
    {
        name: "fc_edit_crm_task",
        description: "Update a CRM task's title, status, type, contact, assignee or due date.",
        schema: crm.EditCrmTaskSchema,
        handler: (fc, a) => fc.editCrmTask(a)
    },
    {
        name: "fc_delete_crm_task",
        description: "Permanently delete a CRM task.",
        schema: crm.DeleteCrmTaskSchema,
        handler: (fc, a) => fc.deleteCrmTask(a)
    },

    // ── CRM calls ──
    {
        name: "fc_fetch_crm_calls",
        description: "List logged CRM calls of a group. " + GROUP_HINT,
        schema: crm.FetchCrmCallsSchema,
        handler: (fc, a) => fc.fetchCrmCalls(a)
    },
    {
        name: "fc_fetch_crm_call",
        description: "Get one CRM call by ID (from fc_fetch_crm_calls).",
        schema: crm.FetchCrmCallSchema,
        handler: (fc, a) => fc.fetchCrmCall(a)
    },
    {
        name: "fc_add_crm_call",
        description:
            "Log a CRM call (inbound or outbound) with contact, duration and assignee. " + GROUP_HINT,
        schema: crm.AddCrmCallSchema,
        handler: (fc, a) => fc.addCrmCall(a)
    },
    {
        name: "fc_edit_crm_call",
        description: "Update a logged CRM call.",
        schema: crm.EditCrmCallSchema,
        handler: (fc, a) => fc.editCrmCall(a)
    },
    {
        name: "fc_delete_crm_call",
        description: "Permanently delete a logged CRM call.",
        schema: crm.DeleteCrmCallSchema,
        handler: (fc, a) => fc.deleteCrmCall(a)
    }
];
