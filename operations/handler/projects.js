export class ProjectsMethods {
    async addFavoriteProject({ project_id }) {
        return this.request("POST", `/favorite_projects/${project_id}`);
    }

    async deleteFavoriteProject({ project_id }) {
        return this.request("DELETE", `/favorite_projects/${project_id}`);
    }

    // ============ Projects ============

    async fetchProjects() {
        return this.request("GET", "/projects");
    }

    async fetchProject({ project_id }) {
        return this.request("GET", `/projects/${project_id}`);
    }

    async fetchRecentProjectIds() {
        return this.request("GET", "/recent_project_ids");
    }

    async addProject({
        project_name,
        project_description,
        project_color,
        todo_view_type,
        usage_type,
        group_id,
        group_name,
        app_ids,
        changed_users
    }) {
        return this.request("POST", "/projects", {
            data: {
                project_name,
                project_description,
                project_color,
                todo_view_type,
                usage_type,
                group_id,
                group_name,
                app_ids,
                changed_users
            }
        });
    }

    async editProject({ project_id, project_name, project_color, group_id, cs_tpl_id }) {
        return this.request("POST", `/projects/${project_id}`, {
            data: { project_name, project_color, group_id, cs_tpl_id }
        });
    }

    async leaveProject({ project_id, membership_id }) {
        return this.request("DELETE", `/project_memberships/${project_id ?? membership_id}`);
    }

    async deleteProject({ project_id }) {
        // Not in Postman collection but supported by the public API.
        return this.request("DELETE", `/projects/${project_id}`);
    }

}
