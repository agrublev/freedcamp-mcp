export class EventsMethods {
    async fetchEvents({ project_id = null, limit, offset, from_date, to_date } = {}) {
        // YYYY-MM-DD (UTC) → epoch seconds; to_date covers the whole day.
        const toTs = (day, endOfDay) =>
            day ? Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000) + (endOfDay ? 86399 : 0) : undefined;
        const params = {
            project_id,
            limit,
            offset,
            from_ts: toTs(from_date, false),
            to_ts: toTs(to_date, true)
        };
        return this.request("GET", "/events", { params });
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
