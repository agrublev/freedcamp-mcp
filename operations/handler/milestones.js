export class MilestonesMethods {
    async fetchMilestones({ project_id, limit = 200, offset = 0 } = {}) {
        return this.request("GET", "/milestones", { params: { project_id, limit, offset } });
    }

    async fetchMilestone({ milestone_id }) {
        return this.request("GET", `/milestones/${milestone_id}`);
    }

    async addMilestone({
        title,
        description,
        project_id,
        priority,
        assigned_to_id,
        due_date,
        status,
        start_date
    }) {
        return this.request("POST", "/milestones", {
            data: {
                title,
                description,
                project_id,
                priority,
                assigned_to_id,
                due_date,
                status,
                start_date
            }
        });
    }

    async editMilestone({
        milestone_id,
        title,
        description,
        priority,
        status,
        assigned_to_id,
        due_date,
        start_date
    }) {
        return this.request("POST", `/milestones/${milestone_id}`, {
            data: { title, description, priority, status, assigned_to_id, due_date, start_date }
        });
    }

    async deleteMilestone({ milestone_id }) {
        return this.request("DELETE", `/milestones/${milestone_id}`);
    }

}
