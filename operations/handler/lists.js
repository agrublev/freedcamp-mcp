export class ListsMethods {
    async fetchLists({ project_id = null, app_id = 2 }) {
        let res;
        try {
            res = await this.client.get(`/lists/${app_id}?project_id=${project_id}`);
        } catch (error) {
            throw new Error(this._describeError("GET", `/lists/${app_id}`, error));
        }
        return res.data.data;
    }

    async addList({ app_id = 2, project_id, title, description }) {
        return this.request("POST", `/lists/${app_id}`, {
            data: { project_id, title, description }
        });
    }

    async editList({ app_id = 2, list_id, title, description }) {
        return this.request("POST", `/lists/${app_id}/${list_id}`, {
            data: { title, description }
        });
    }

    async deleteList({ app_id = 2, list_id }) {
        return this.request("DELETE", `/lists/${app_id}/${list_id}`);
    }

}
