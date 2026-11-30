export class EventsMethods {
    async fetchEvents({ project_id = null } = {}) {
        return this.request("GET", "/events", { params: { project_id } });
    }

    async fetchEvent({ event_id }) {
        return this.request("GET", `/events/${event_id}`);
    }

    async addEvent({
        project_id,
        title,
        description,
        f_all_day,
        start_date,
        start_time,
        end_date,
        end_time,
        r_rule,
        f_response_notify,
        mixed_users,
        attached_ids
    }) {
        return this.request("POST", "/events", {
            data: {
                project_id,
                title,
                description,
                f_all_day,
                start_date,
                start_time,
                end_date,
                end_time,
                r_rule,
                f_response_notify,
                mixed_users,
                attached_ids
            }
        });
    }

    async editEvent({
        event_id,
        title,
        description,
        f_all_day,
        start_date,
        start_time,
        end_date,
        end_time,
        r_rule,
        attached_ids
    }) {
        return this.request("POST", `/events/${event_id}`, {
            data: {
                title,
                description,
                f_all_day,
                start_date,
                start_time,
                end_date,
                end_time,
                r_rule,
                attached_ids
            }
        });
    }

    async deleteEvent({ event_id }) {
        return this.request("DELETE", `/events/${event_id}`);
    }

}
