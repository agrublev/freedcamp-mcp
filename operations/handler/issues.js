export class IssuesMethods {
    async fetchIssues({
        project_id,
        limit = 200,
        offset = 0,
        status,
        priority,
        type,
        assigned_to_id,
        due_date_from,
        due_date_to,
        order_due_date
    } = {}) {
        const params = {
            project_id,
            limit,
            offset,
            status,
            priority,
            type,
            assigned_to_id,
            "due_date[from]": due_date_from,
            "due_date[to]": due_date_to,
            "order[due_date]": order_due_date
        };
        return this.request("GET", "/issues", { params });
    }

    async fetchIssue({ issue_id }) {
        return this.request("GET", `/issues/${issue_id}`);
    }

    async addIssue({
        title,
        description,
        project_id,
        priority,
        status,
        type,
        assigned_to_id,
        due_date,
        closer_id,
        attached_ids
    }) {
        return this.request("POST", "/issues", {
            data: {
                title,
                description,
                project_id,
                priority,
                status,
                type,
                assigned_to_id,
                due_date,
                closer_id,
                attached_ids
            }
        });
    }

    async editIssue({
        issue_id,
        title,
        description,
        priority,
        status,
        type,
        assigned_to_id,
        due_date,
        closer_id,
        attached_ids
    }) {
        return this.request("POST", `/issues/${issue_id}`, {
            data: {
                title,
                description,
                priority,
                status,
                type,
                assigned_to_id,
                due_date,
                closer_id,
                attached_ids
            }
        });
    }

    async deleteIssue({ issue_id }) {
        return this.request("DELETE", `/issues/${issue_id}`);
    }

}
