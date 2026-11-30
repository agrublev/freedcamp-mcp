export class CrmMethods {
    async fetchCrmTasks({ group_id, limit = 200, offset = 0 } = {}) {
        return this.request("GET", "/crm_tasks", { params: { group_id, limit, offset } });
    }

    async fetchCrmTask({ crm_task_id }) {
        return this.request("GET", `/crm_tasks/${crm_task_id}`);
    }

    async addCrmTask({
        title,
        description,
        group_id,
        type,
        contact_title,
        f_private,
        assigned_to_id,
        due_date
    }) {
        return this.request("POST", "/crm_tasks", {
            data: {
                title,
                description,
                group_id,
                type,
                contact_title,
                f_private,
                assigned_to_id,
                due_date
            }
        });
    }

    async editCrmTask({
        crm_task_id,
        title,
        description,
        status,
        type,
        contact_title,
        f_private,
        assigned_to_id,
        due_date
    }) {
        return this.request("POST", `/crm_tasks/${crm_task_id}`, {
            data: {
                title,
                description,
                status,
                type,
                contact_title,
                f_private,
                assigned_to_id,
                due_date
            }
        });
    }

    async deleteCrmTask({ crm_task_id }) {
        return this.request("DELETE", `/crm_tasks/${crm_task_id}`);
    }

    // ============ CRM Calls ============

    async fetchCrmCalls({ group_id, limit = 200, offset = 0 } = {}) {
        return this.request("GET", "/crm_calls", { params: { group_id, limit, offset } });
    }

    async fetchCrmCall({ crm_call_id }) {
        return this.request("GET", `/crm_calls/${crm_call_id}`);
    }

    async addCrmCall({
        title,
        description,
        group_id,
        f_inbound,
        contact_title,
        assigned_to_id,
        due_date,
        duration
    }) {
        return this.request("POST", "/crm_calls", {
            data: {
                title,
                description,
                group_id,
                f_inbound,
                contact_title,
                assigned_to_id,
                due_date,
                duration
            }
        });
    }

    async editCrmCall({
        crm_call_id,
        title,
        description,
        f_inbound,
        contact_title,
        assigned_to_id,
        due_date,
        duration
    }) {
        return this.request("POST", `/crm_calls/${crm_call_id}`, {
            data: {
                title,
                description,
                f_inbound,
                contact_title,
                assigned_to_id,
                due_date,
                duration
            }
        });
    }

    async deleteCrmCall({ crm_call_id }) {
        return this.request("DELETE", `/crm_calls/${crm_call_id}`);
    }

}
