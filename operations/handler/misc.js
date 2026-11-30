export class MiscMethods {
    async fetchCalendarItems({ project_id } = {}) {
        return this.request("GET", "/calendar_items", { params: { project_id } });
    }

    // ============ Account / Favorites ============

    async fetchLinkedItems({ app_id, item_id }) {
        return this.request("GET", `/linked_items/${app_id}/${item_id}`);
    }

    async addLinkedItems({ app_id, item_id, links }) {
        // links: e.g. { "2": [task_id, ...] } — keyed by app_id of the items being linked
        return this.request("POST", `/linked_items/${app_id}/${item_id}`, { data: links });
    }

    // ============ Groups / CF Templates / Users ============

    async fetchGroups() {
        return this.request("GET", "/groups");
    }

    async fetchCfTemplates({ module_id = 2 } = {}) {
        return this.request("GET", "/cf_templates", { params: { module_id } });
    }

    async addCfTemplate({ title, module_id, owner_id, fields }) {
        return this.request("POST", "/cf_templates", {
            data: { title, module_id, owner_id, fields }
        });
    }

    async editCfTemplate({
        cft_id,
        title,
        module_id,
        owner_id,
        fields,
        deleted_field_ids,
        f_archived
    }) {
        return this.request("POST", `/cf_templates/${cft_id}`, {
            data: { title, module_id, owner_id, fields, deleted_field_ids, f_archived }
        });
    }

    async fetchUsers() {
        return this.request("GET", "/users");
    }

    // ============ Sessions ============

    async fetchCurrentSession() {
        return this.request("GET", "/sessions/current");
    }

    // ============ Overviews ============

    async fetchOverview({ project_id }) {
        return this.request("GET", `/overviews/${project_id}`);
    }

    // ============ Invitations ============

    async fetchInvitations() {
        return this.request("GET", "/invitations");
    }

    async respondInvitation({ invitation_id, action, response, project_id } = {}) {
        return this.request("POST", "/invitations", {
            data: { invitation_id, action, response, project_id }
        });
    }

    // ============ Users (extras) ============

    async fetchBackups() {
        return this.request("GET", "/backups");
    }

    // ============ Timezones ============

    async fetchTimezones() {
        return this.request("GET", "/timezones");
    }
}
