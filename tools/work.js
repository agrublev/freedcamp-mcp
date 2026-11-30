import { TaskSchema, TaskListResponseSchema } from "../common/types.js";
import * as tasks from "../operations/tasks.js";
import * as lists from "../operations/lists.js";
import * as comments from "../operations/comments.js";
import * as events from "../operations/events.js";
import * as discussions from "../operations/discussions.js";
import * as issues from "../operations/issues.js";
import * as milestones from "../operations/milestones.js";

// Tool entries: { name, description, schema, handler(fc, args), title?, outputSchema? }.
// `args` passed to handler is already parsed by `schema`.

const PROJECT_HINT = "project_id comes from fc_get_groups_projects.";

/** @type {Array<import("./index.js").ToolDef>} */
export const workTools = [
    // ── Tasks ──
    {
        name: "fc_fetch_task",
        description:
            "Get one task by ID, with description, assignees, dates, custom fields and comments. " +
            "Task IDs come from fc_fetch_tasks.",
        schema: tasks.FetchTaskSchema,
        outputSchema: TaskSchema,
        handler: (fc, a) => fc.fetchTask(a)
    },
    {
        name: "fc_fetch_tasks",
        description:
            "List tasks, optionally narrowed by project and filters (status, assignee, dates, list…). " +
            "Paginated with limit/offset — when meta.has_more is true, call again with a larger offset. " +
            PROJECT_HINT,
        schema: tasks.FetchTasksSchema,
        outputSchema: TaskListResponseSchema,
        handler: (fc, a) => fc.fetchTasks(a)
    },
    {
        name: "fc_add_task",
        description:
            "Create a task in a project. Supports list (list_id from fc_fetch_lists), scheduling " +
            "(start_date, due_date), recurrence (r_rule), assignment, attachments, subtasks " +
            "(h_parent_id) and custom fields (cf_id from fc_fetch_cf_templates). " +
            PROJECT_HINT,
        schema: tasks.AddTaskSchema,
        handler: (fc, a) => fc.addTask(a)
    },
    {
        name: "fc_update_task",
        description:
            "Update one task: title, description, status, priority, dates, recurrence, assignee, " +
            "list, attachments, parent and custom fields. Only fields you pass change. For the same " +
            "change on many tasks use fc_batch_edit_tasks; to change only status use fc_update_status.",
        schema: tasks.UpdateTaskSchema,
        handler: (fc, a) => fc.updateTask(a)
    },
    {
        name: "fc_batch_edit_tasks",
        description:
            "Apply the same edit to up to 500 tasks in one request. Only the fields you provide " +
            "change; every task in batch_ids gets the same values (status, priority, assignees, " +
            "dates, tags, custom fields, milestone, parent, followers).",
        schema: tasks.BatchEditTasksSchema,
        handler: (fc, a) => fc.batchEditTasks(a)
    },
    {
        name: "fc_delete_task",
        description: "Permanently delete a task (and its subtasks/comments). Cannot be undone.",
        schema: tasks.DeleteTaskSchema,
        handler: (fc, a) => fc.deleteTask(a)
    },

    // ── Lists ──
    {
        name: "fc_fetch_lists",
        description:
            "Get the lists (task groups) of one app in a project, e.g. app_id 2 for Tasks. " +
            "Use the returned list IDs as list_id when creating or moving items. " +
            PROJECT_HINT,
        schema: lists.FetchListsSchema,
        handler: (fc, a) => fc.fetchLists(a)
    },
    {
        name: "fc_add_list",
        description: "Create a list inside an app of a project (e.g. a new task list). " + PROJECT_HINT,
        schema: lists.AddListSchema,
        handler: (fc, a) => fc.addList(a)
    },
    {
        name: "fc_edit_list",
        description: "Rename a list or change its description. list_id comes from fc_fetch_lists.",
        schema: lists.EditListSchema,
        handler: (fc, a) => fc.editList(a)
    },
    {
        name: "fc_delete_list",
        description: "Permanently delete a list and the items in it. list_id comes from fc_fetch_lists.",
        schema: lists.DeleteListSchema,
        handler: (fc, a) => fc.deleteList(a)
    },

    // ── Comments ──
    {
        name: "fc_add_comment",
        description:
            "Add a comment to an item (task, issue, discussion, …) by item_id. If you only know " +
            "the app by name, use fc_add_comment_by_names instead.",
        schema: comments.AddCommentSchema,
        handler: (fc, a) => fc.addComment(a)
    },
    {
        name: "fc_edit_comment",
        description: "Replace the text of an existing comment. comment_id comes from the item's comments.",
        schema: comments.EditCommentSchema,
        handler: (fc, a) => fc.editComment(a)
    },
    {
        name: "fc_delete_comment",
        description: "Permanently delete a comment.",
        schema: comments.DeleteCommentSchema,
        handler: (fc, a) => fc.deleteComment(a)
    },

    // ── Calendar events ──
    {
        name: "fc_fetch_events",
        description:
            "List calendar events of a project. For events plus dated tasks/milestones together, " +
            "use fc_fetch_calendar_items. " +
            PROJECT_HINT,
        schema: events.FetchEventsSchema,
        handler: (fc, a) => fc.fetchEvents(a)
    },
    {
        name: "fc_fetch_event",
        description: "Get one calendar event by ID (from fc_fetch_events).",
        schema: events.FetchEventSchema,
        handler: (fc, a) => fc.fetchEvent(a)
    },
    {
        name: "fc_add_event",
        description:
            "Create a calendar event in a project: all-day or timed, optional recurrence (r_rule), " +
            "invitees and attachments. " +
            PROJECT_HINT,
        schema: events.AddEventSchema,
        handler: (fc, a) => fc.addEvent(a)
    },
    {
        name: "fc_edit_event",
        description: "Update a calendar event's title, description, time, recurrence or attachments.",
        schema: events.EditEventSchema,
        handler: (fc, a) => fc.editEvent(a)
    },
    {
        name: "fc_delete_event",
        description: "Permanently delete a calendar event.",
        schema: events.DeleteEventSchema,
        handler: (fc, a) => fc.deleteEvent(a)
    },

    // ── Discussions ──
    {
        name: "fc_fetch_discussions",
        description: "List discussions (message threads) in a project. " + PROJECT_HINT,
        schema: discussions.FetchDiscussionsSchema,
        handler: (fc, a) => fc.fetchDiscussions(a)
    },
    {
        name: "fc_fetch_discussion",
        description: "Get one discussion with its comments, by ID (from fc_fetch_discussions).",
        schema: discussions.FetchDiscussionSchema,
        handler: (fc, a) => fc.fetchDiscussion(a)
    },
    {
        name: "fc_add_discussion",
        description:
            "Start a discussion in a project. Can go into an existing list (list_id) or a new one " +
            "(list_title), be sticky or private. " +
            PROJECT_HINT,
        schema: discussions.AddDiscussionSchema,
        handler: (fc, a) => fc.addDiscussion(a)
    },
    {
        name: "fc_edit_discussion",
        description: "Rename a discussion, move it to another list, or pin/unpin it (f_sticky).",
        schema: discussions.EditDiscussionSchema,
        handler: (fc, a) => fc.editDiscussion(a)
    },
    {
        name: "fc_delete_discussion",
        description: "Permanently delete a discussion and its comments.",
        schema: discussions.DeleteDiscussionSchema,
        handler: (fc, a) => fc.deleteDiscussion(a)
    },

    // ── Issues ──
    {
        name: "fc_fetch_issues",
        description: "List issues (Issue Tracker app, app_id 13) in a project. " + PROJECT_HINT,
        schema: issues.FetchIssuesSchema,
        handler: (fc, a) => fc.fetchIssues(a)
    },
    {
        name: "fc_fetch_issue",
        description: "Get one issue with its details and comments, by ID (from fc_fetch_issues).",
        schema: issues.FetchIssueSchema,
        handler: (fc, a) => fc.fetchIssue(a)
    },
    {
        name: "fc_add_issue",
        description:
            "Report an issue in a project's Issue Tracker with priority, status, type, assignee and " +
            "due date. " +
            PROJECT_HINT,
        schema: issues.AddIssueSchema,
        handler: (fc, a) => fc.addIssue(a)
    },
    {
        name: "fc_edit_issue",
        description: "Update an issue: title, description, priority, status, type, assignee, due date.",
        schema: issues.EditIssueSchema,
        handler: (fc, a) => fc.editIssue(a)
    },
    {
        name: "fc_delete_issue",
        description: "Permanently delete an issue.",
        schema: issues.DeleteIssueSchema,
        handler: (fc, a) => fc.deleteIssue(a)
    },

    // ── Milestones ──
    {
        name: "fc_fetch_milestones",
        description: "List milestones in a project. " + PROJECT_HINT,
        schema: milestones.FetchMilestonesSchema,
        handler: (fc, a) => fc.fetchMilestones(a)
    },
    {
        name: "fc_fetch_milestone",
        description: "Get one milestone by ID (from fc_fetch_milestones).",
        schema: milestones.FetchMilestoneSchema,
        handler: (fc, a) => fc.fetchMilestone(a)
    },
    {
        name: "fc_add_milestone",
        description:
            "Create a milestone with start/due dates, priority, status and assignee. " + PROJECT_HINT,
        schema: milestones.AddMilestoneSchema,
        handler: (fc, a) => fc.addMilestone(a)
    },
    {
        name: "fc_edit_milestone",
        description: "Update a milestone's title, description, dates, priority, status or assignee.",
        schema: milestones.EditMilestoneSchema,
        handler: (fc, a) => fc.editMilestone(a)
    },
    {
        name: "fc_delete_milestone",
        description: "Permanently delete a milestone.",
        schema: milestones.DeleteMilestoneSchema,
        handler: (fc, a) => fc.deleteMilestone(a)
    }
];
