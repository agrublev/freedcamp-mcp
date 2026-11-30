import { filterMap, statuses } from "../constants.js";

/**
 * Keep only the newest `limit` comments (the API returns them all inline,
 * which can be hundreds). Adds comments_total / comments_omitted.
 */
// Oldest → newest; API order is not documented, so sort by created_ts.
function byCreated(comments) {
    return [...comments].sort((x, y) => Number(x.created_ts ?? 0) - Number(y.created_ts ?? 0));
}

function limitComments(task, limit) {
    if (!task || !Array.isArray(task.comments)) return task;
    const total = task.comments.length;
    if (total <= limit) return task;
    return {
        ...task,
        comments: limit > 0 ? byCreated(task.comments).slice(-limit) : [],
        comments_total: total,
        comments_omitted: total - limit
    };
}

export class TasksMethods {
    async fetchTask({ task_id = null, comments_limit = 20 }) {
        const task = await this._fetchTaskRaw(task_id);
        return limitComments(task, comments_limit);
    }

    /**
     * Child tasks of a task. The API has no parent filter, so page through the
     * parent's project (bounded by max_scan) and match h_parent_id.
     */
    async fetchSubtasks({ task_id, max_scan = 2000 }) {
        const parent = await this._fetchTaskRaw(task_id);
        const project_id = parent?.project_id;
        if (!project_id) throw new Error(`Task ${task_id} has no project_id; cannot look up subtasks.`);
        const subtasks = [];
        let offset = 0;
        let complete = false;
        while (offset < max_scan) {
            const page = await this.fetchTasks({ project_id, limit: 200, offset });
            const tasks = page.tasks || [];
            for (const t of tasks) {
                if (String(t.h_parent_id) === String(task_id)) {
                    subtasks.push({
                        id: t.id,
                        title: t.title,
                        status: t.status,
                        status_title: t.status_title,
                        assigned_to_id: t.assigned_to_id,
                        due_date: t.due_date,
                        completed_ts: t.completed_ts,
                        url: t.url
                    });
                }
            }
            offset += tasks.length;
            if (!page.meta?.has_more || tasks.length === 0) {
                complete = true;
                break;
            }
        }
        return { parent_id: String(task_id), project_id, subtasks, scanned: offset, complete };
    }

    async _fetchTaskRaw(task_id) {
        let res;
        try {
            res = await this.client.get(`/tasks/${task_id}`);
        } catch (error) {
            throw new Error(this._describeError("GET", `/tasks/${task_id}`, error));
        }
        // GET /tasks/{task_id} returns the same envelope as the list endpoint:
        // { tasks: [task], cf_templates, meta } — NOT the bare task
        // (api_docs/swagger.json → GET /tasks/{task_id} 200). Unwrap it so the
        // result matches the declared TaskSchema outputSchema. Older API
        // flavors returned the task object directly, hence the fallback.
        const payload = res.data.data;
        return payload?.tasks?.[0] ?? payload;
    }

    async fetchTasks({
        limit = 200,
        offset = 0,
        project_id = null,
        filters = {
            status: [],
            assigned_to_id: [],
            created_by_id: null,
            due_date_from: null,
            due_date_to: null,
            created_date_from: null,
            created_date_to: null,
            f_with_archived: 0,
            list_status: "active",
            order_due_date: null
        }
    }) {
        const params = new URLSearchParams();
        params.set("limit", String(limit));
        params.set("offset", String(offset));
        if (project_id !== null) {
            params.set("project_id", project_id);
        }
        for (const key of Object.keys(filters)) {
            const value = filters[key];
            if (key === "status") {
                for (const status of value) {
                    params.append("status[]", String(statuses[status]));
                }
            } else if (key === "assigned_to_id") {
                for (const id of value) {
                    params.append("assigned_to_id[]", String(id));
                }
            } else if (value !== null) {
                const paramKey = filterMap[key] !== undefined ? filterMap[key] : key;
                params.append(paramKey, String(value));
            }
        }
        const res = await this.client.get(`/tasks?${params.toString()}`);
        return { tasks: res.data.data.tasks, meta: res.data.data.meta };
    }

    async addTask({
        title,
        description,
        project_id,
        list_id,
        task_group_id,
        priority,
        assigned_to_id,
        start_date,
        r_rule,
        due_date,
        status,
        completed_date,
        attached_ids,
        h_parent_id,
        cf_tpl_id,
        custom_fields
    }) {
        // The API's documented field is list_id (api_docs/swagger.json →
        // TaskCreate). task_group_id is a legacy alias kept working for
        // compatibility with older API flavors, so send both when set.
        const resolvedListId = list_id ?? task_group_id ?? null;
        return this.request("POST", "/tasks", {
            data: {
                title,
                description,
                project_id,
                list_id: resolvedListId,
                task_group_id: resolvedListId,
                priority,
                assigned_to_id,
                start_date,
                r_rule,
                due_date,
                status,
                completed_date,
                attached_ids,
                h_parent_id,
                cf_tpl_id,
                custom_fields
            }
        });
    }

    async updateTask({
        task_id,
        title = null,
        description = null,
        list_id = null,
        task_group_id = null,
        status = null,
        priority = null,
        assigned_to_id = null,
        start_date = null,
        r_rule = null,
        due_date = null,
        attached_ids = null,
        h_parent_id = null,
        cf_tpl_id = null,
        custom_fields = null
    }) {
        const resolvedListId = list_id ?? task_group_id ?? null;
        return this.request("POST", `/tasks/${task_id}`, {
            data: {
                title,
                description,
                list_id: resolvedListId,
                task_group_id: resolvedListId,
                status,
                priority,
                assigned_to_id,
                start_date,
                r_rule,
                due_date,
                attached_ids,
                h_parent_id,
                cf_tpl_id,
                custom_fields
            }
        });
    }

    async batchEditTasks({
        batch_ids,
        title = null,
        description = null,
        status = null,
        priority = null,
        assigned_to_id = null,
        assigned_ids = null,
        start_date = null,
        due_date = null,
        ms_id = null,
        h_parent_id = null,
        tags = null,
        custom_fields = null,
        follower_ids = null,
        followers_operation = null
    }) {
        return this.request("POST", "/tasks/batch", {
            data: {
                batch_ids,
                title,
                description,
                status_id: status,
                priority,
                assigned_to_id,
                assigned_ids,
                start_date,
                due_date,
                ms_id,
                h_parent_id,
                tags,
                custom_fields,
                follower_ids,
                followers_operation
            }
        });
    }

    async deleteTask({ task_id }) {
        return this.request("DELETE", `/tasks/${task_id}`);
    }

}
