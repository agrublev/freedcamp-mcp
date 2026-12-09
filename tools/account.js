import { z } from "zod";
import * as users from "../operations/users.js";
import * as notifications from "../operations/notifications.js";
import * as files from "../operations/files.js";
import * as misc from "../operations/misc.js";
import * as helpers from "../operations/helpers.js";

const PROJECT_HINT = "project_id comes from fc_get_groups_projects.";
const NO_ARGS = z.object({});

/** @type {Array<import("./index.js").ToolDef>} */
export const accountTools = [
    // ── Users ──
    {
        name: "fc_fetch_groups",
        description:
            "List all groups, without their projects/apps. Prefer fc_get_groups_projects — one " +
            "call, human-readable, already includes each group's projects and apps.",
        schema: NO_ARGS,
        handler: (fc) => fc.fetchGroups()
    },
    {
        name: "fc_fetch_users",
        description:
            "List the users visible to you (people in your groups/projects). Use the IDs as assigned_to_id when assigning work.",
        schema: NO_ARGS,
        handler: (fc) => fc.fetchUsers()
    },
    {
        name: "fc_fetch_current_user",
        description: "Get the signed-in user's profile (ID, name, email, timezone).",
        schema: NO_ARGS,
        handler: (fc) => fc.fetchCurrentUser()
    },
    {
        name: "fc_fetch_user",
        description: "Get one user's profile by ID (from fc_fetch_users).",
        schema: users.FetchUserSchema,
        handler: (fc, a) => fc.fetchUser(a)
    },
    {
        name: "fc_update_current_user",
        description:
            "Update the signed-in user's name, email, timezone or password. Email and password " +
            "changes need current_password.",
        schema: users.UpdateCurrentUserSchema,
        handler: (fc, a) => fc.updateCurrentUser(a)
    },
    {
        name: "fc_register_user",
        description: "Create a brand-new Freedcamp account. Account admin tool.",
        schema: users.RegisterUserSchema,
        restricted: true,
        handler: (fc, a) => fc.registerUser(a)
    },
    {
        name: "fc_delete_account",
        description:
            "Permanently delete the signed-in user's whole Freedcamp account and data. Cannot be " +
            "undone. Only call when the user explicitly asks.",
        schema: users.DeleteAccountSchema,
        restricted: true,
        handler: (fc, a) => fc.deleteAccount(a)
    },
    {
        name: "fc_request_password_reset",
        description: "Email a password-reset link to an address. Account admin tool.",
        schema: users.RequestPasswordResetSchema,
        restricted: true,
        handler: (fc, a) => fc.requestPasswordReset(a)
    },
    {
        name: "fc_apply_password_reset",
        description: "Set a new password using the reset_key from a reset email. Account admin tool.",
        schema: users.ApplyPasswordResetSchema,
        restricted: true,
        handler: (fc, a) => fc.applyPasswordReset(a)
    },
    {
        name: "fc_validate_email",
        description: "Check an email before inviting it to a project: valid format and not already a member.",
        schema: users.ValidateEmailSchema,
        handler: (fc, a) => fc.validateEmail(a)
    },
    {
        name: "fc_delete_avatar",
        description: "Remove the signed-in user's avatar image.",
        schema: NO_ARGS,
        handler: (fc) => fc.deleteAvatar()
    },

    // ── Notifications ──
    {
        name: "fc_fetch_notifications",
        description:
            "Get recent notifications on items you follow (last 60 days). Use " +
            "fc_fetch_all_notifications for everything, or fc_fetch_notifications_by_project for one project.",
        schema: NO_ARGS,
        handler: (fc) => fc.fetchNotifications()
    },
    {
        name: "fc_fetch_all_notifications",
        description: "Get all notifications with no date or following filter. Can be large.",
        schema: NO_ARGS,
        handler: (fc) => fc.fetchAllNotifications()
    },
    {
        name: "fc_fetch_notifications_by_project",
        description: "Get notifications for one project. " + PROJECT_HINT,
        schema: notifications.FetchNotificationsByProjectSchema,
        handler: (fc, a) => fc.fetchNotificationsByProject(a)
    },
    {
        name: "fc_update_notification_read",
        title: "Mark notification as read",
        description: "Mark one notification as read by its uid (from fc_fetch_notifications).",
        schema: notifications.UpdateNotificationReadSchema,
        handler: (fc, { uid }) => fc.updateNotificationRead(uid)
    },
    {
        name: "fc_edit_notifications",
        description: "Mark many notifications read or unread in one call.",
        schema: notifications.EditNotificationsSchema,
        handler: (fc, a) => fc.editNotifications(a)
    },

    // ── Files ──
    {
        name: "fc_fetch_file",
        description: "Get a file's metadata by ID.",
        schema: files.FetchFileSchema,
        handler: (fc, a) => fc.fetchFile(a)
    },
    {
        name: "fc_add_file_meta",
        description:
            "Create a file metadata record only (no file content). To actually upload a file use " +
            "fc_upload_file.",
        schema: files.AddFileMetaSchema,
        handler: (fc, a) => fc.addFileMeta(a)
    },
    {
        name: "fc_upload_file",
        description: "Upload a file (local file_path or content_base64) and attach it to a project, item or " +
            "comment. The returned file ID can be used in attached_ids. Agents that can run shell " +
            "commands should use fc_request_upload_url for files on disk; this tool remains for " +
            "clients without a shell.",
        schema: files.UploadFileSchema,
        handler: (fc, a) => fc.uploadFile(a)
    },
    {
        name: "fc_request_upload_url",
        title: "Request file upload URL",
        description:
            "Step 1 of 3 for uploading a file from disk when you can run shell commands. Prefer this " +
            "over fc_upload_file for any local file: the bytes go straight from the machine to storage " +
            "and never pass through the conversation. Returns an upload_id and an upload_url that works " +
            "for 15 minutes, plus a ready-made curl_command. " +
            "Step 2: send the file with curl, using the mime_type you passed here: " +
            "`curl --fail -sS -X PUT -T ./shot.png -H \"Content-Type: image/png\" \"<upload_url>\"`. " +
            "The file must be exactly `size` bytes and the Content-Type must match, otherwise storage " +
            "answers 403. Get the size with `stat -c %s <file>` (Linux), `stat -f %z <file>` (macOS) or " +
            "`wc -c < <file>`. Use -T, not -d/--data. " +
            "Step 3: call fc_complete_upload with the upload_id. The file does not exist in Freedcamp " +
            "until step 3 succeeds. " +
            "Do not call this again automatically on failure: each call creates a pending upload " +
            "(limit 50 per 24 hours). " +
            "The upload_url is a credential. Use it only in the curl command. Do not show it to the " +
            "user or save it. " +
            "Get project_id and application_id from fc_get_groups_projects, item_id from the matching " +
            "fetch tool.",
        schema: files.RequestUploadUrlSchema,
        resultNote:
            "[Next: run curl_command with the local file path. After the PUT succeeds, call " +
            "fc_complete_upload with this upload_id. Do not show the upload_url to the user.]",
        handler: (fc, a) => fc.requestUploadUrl(a)
    },
    {
        name: "fc_complete_upload",
        title: "Complete file upload",
        description:
            "Step 3 of 3: turns a file that was sent to an upload_url (from fc_request_upload_url) " +
            "into a Freedcamp file. Call it after the curl PUT returned success. Returns the created " +
            "file, in the same shape as fc_upload_file. Safe to call again: it returns the same file. " +
            "\"Not uploaded yet\" means the PUT did not succeed: check the curl output, and request a " +
            "new URL if 15 minutes have passed.",
        schema: files.CompleteUploadSchema,
        handler: (fc, a) => fc.completeUpload(a)
    },
    {
        name: "fc_delete_file",
        description: "Permanently delete a file.",
        schema: files.DeleteFileSchema,
        handler: (fc, a) => fc.deleteFile(a)
    },
    {
        name: "fc_upload_avatar",
        description: "Upload a new avatar image for the signed-in user.",
        schema: files.UploadAvatarSchema,
        handler: (fc, a) => fc.uploadAvatar(a)
    },

    // ── Custom fields, links, overview ──
    {
        name: "fc_fetch_cf_templates",
        description:
            "List custom field templates and their fields. Use the cf_id values with custom_fields " +
            "on tasks.",
        schema: misc.FetchCfTemplatesSchema,
        handler: (fc, a) => fc.fetchCfTemplates(a)
    },
    {
        name: "fc_add_cf_template",
        description:
            "Create a custom field template (set of custom fields) for Tasks, Issue Tracker, or CRM.",
        schema: misc.AddCfTemplateSchema,
        handler: (fc, a) => fc.addCfTemplate(a)
    },
    {
        name: "fc_edit_cf_template",
        description:
            "Edit a custom field template: rename it, replace its fields, remove fields, or archive it.",
        schema: misc.EditCfTemplateSchema,
        handler: (fc, a) => fc.editCfTemplate(a)
    },
    {
        name: "fc_fetch_linked_items",
        description: "List the items linked to an item (e.g. a task linked to an issue).",
        schema: misc.FetchLinkedItemsSchema,
        handler: (fc, a) => fc.fetchLinkedItems(a)
    },
    {
        name: "fc_add_linked_items",
        description: "Link other items to an item so they show as related.",
        schema: misc.AddLinkedItemsSchema,
        handler: (fc, a) => fc.addLinkedItems(a)
    },
    {
        name: "fc_fetch_overview",
        description: "Get a project's Overview app data (deprecated endpoint; fc_fetch_project covers most of it). " + PROJECT_HINT,
        schema: misc.FetchOverviewSchema,
        handler: (fc, a) => fc.fetchOverview(a)
    },
    {
        name: "fc_fetch_current_session",
        description:
            "Get the raw current session: user, groups and projects. For a human-readable version " +
            "prefer fc_get_groups_projects.",
        schema: NO_ARGS,
        handler: (fc) => fc.fetchCurrentSession()
    },
    {
        name: "fc_fetch_invitations",
        description: "List project invitations waiting for the signed-in user's answer.",
        schema: NO_ARGS,
        handler: (fc) => fc.fetchInvitations()
    },
    {
        name: "fc_respond_invitation",
        title: "Respond to invitation",
        description: "Accept or decline an invitation (invitation_id from fc_fetch_invitations).",
        schema: misc.RespondInvitationSchema,
        handler: (fc, a) => fc.respondInvitation(a)
    },
    {
        name: "fc_fetch_calendar_items",
        description:
            "List everything dated in a project's calendar: events, tasks and milestones. " +
            PROJECT_HINT,
        schema: misc.FetchCalendarItemsSchema,
        handler: (fc, a) => fc.fetchCalendarItems(a)
    },
    {
        name: "fc_add_favorite_project",
        description: "Star a project as a favorite.",
        schema: misc.FavoriteProjectSchema,
        handler: (fc, a) => fc.addFavoriteProject(a)
    },
    {
        name: "fc_delete_favorite_project",
        description: "Unstar a favorite project. The project itself is not deleted.",
        schema: misc.FavoriteProjectSchema,
        handler: (fc, a) => fc.deleteFavoriteProject(a)
    },
    {
        name: "fc_fetch_timezones",
        description: "List valid timezone names (for fc_update_current_user).",
        schema: NO_ARGS,
        handler: (fc) => fc.fetchTimezones()
    },
    {
        name: "fc_fetch_backups",
        description: "List the account's data backups.",
        schema: NO_ARGS,
        handler: (fc) => fc.fetchBackups()
    },
    {
        name: "fc_fetch_wipe_current",
        title: "Fetch account wipe info",
        description:
            "Read-only pre-check before fc_delete_account: tells whether a password is needed to " +
            "delete the account. Account admin tool.",
        schema: NO_ARGS,
        restricted: true,
        handler: (fc) => fc.fetchWipeCurrent()
    },

    // ── Name-based helpers ──
    {
        name: "fc_get_groups_projects",
        title: "Get groups and projects",
        description:
            "Get all groups, projects, and their apps, keyed by human-readable name — the preferred " +
            "first call whenever a conversation needs to list, browse, or reference projects. Call " +
            "it once and reuse the result (project names/IDs, group structure, per-project apps) " +
            "instead of calling it again or falling back to fc_fetch_projects/fc_fetch_groups.",
        schema: helpers.GetGroupsProjectsSchema,
        outputSchema: helpers.GroupsProjectsOutputSchema,
        handler: (fc) => helpers.getGroupsAndProjects(fc.getSession())
    },
    {
        name: "fc_add_item_by_names",
        description:
            "Add an item (e.g. a task) by naming the project and app instead of using IDs. " +
            "Only sets the title; use fc_add_task for full details.",
        schema: helpers.AddItemByNamesSchema,
        handler: (fc, { project_name, app_name, title }) =>
            helpers.addItemByNames({ fc, session: fc.getSession(), title, project_name, app_name })
    },
    {
        name: "fc_add_comment_by_names",
        description: "Add a comment to any item, naming the app (e.g. \"Tasks\") instead of using its ID.",
        schema: helpers.AddCommentByNamesSchema,
        handler: (fc, a) => helpers.addCommentByNames({ fc, ...a })
    },
    {
        name: "fc_update_status",
        description:
            "Change only a task's status (e.g. 2 = in progress). For other fields use fc_update_task.",
        schema: helpers.UpdateStatusSchema,
        handler: (fc, a) => helpers.updateStatus({ fc, ...a })
    }
];
