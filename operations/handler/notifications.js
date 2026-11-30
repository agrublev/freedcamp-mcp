import moment from "moment";

export class NotificationsMethods {
    async fetchNotifications() {
        const url = `/notifications?following=1&from_ts=${moment()
            .subtract(60, "days")
            .format("X")}`;
        let res;
        try {
            res = await this.client.get(url);
        } catch (error) {
            throw new Error(this._describeError("GET", "/notifications", error));
        }
        return res.data;
    }

    async fetchAllNotifications() {
        return this.request("GET", "/notifications");
    }

    async updateNotificationRead(uid = null) {
        return this.request("POST", "/notifications", {
            data: { new_state: "read", items: [{ item_u_key: uid }] }
        });
    }

    async editNotifications({ new_state = "read", items }) {
        return this.request("POST", "/notifications", { data: { new_state, items } });
    }

    async fetchNotificationsByProject({ project_id }) {
        return this.request("GET", `/notifications/${project_id}`);
    }

}
