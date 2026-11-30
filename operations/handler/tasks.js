import { filterMap, statuses } from "../constants.js";

export class TasksMethods {
    async fetchTask({ task_id = null }) {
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
