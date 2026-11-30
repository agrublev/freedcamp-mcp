export class WikisMethods {
    async fetchWikis({ project_id, limit = 200, offset = 0, order_title = "asc" } = {}) {
        const params = { project_id, limit, offset };
        if (order_title) params["order[title]"] = order_title;
        return this.request("GET", "/wikis", { params });
    }

    async fetchWiki({ wiki_id }) {
        return this.request("GET", `/wikis/${wiki_id}`);
    }

    async addWiki({
        title,
        description,
        project_id,
        list_id,
        list_title,
        list_descr,
        f_private,
        f_public,
        private_users,
        attached_ids
    }) {
        return this.request("POST", "/wikis", {
            data: {
                title,
                description,
                project_id,
                list_id,
                list_title,
                list_descr,
                f_private,
                f_public,
                private_users,
                attached_ids
            }
        });
    }

    async editWiki({
        wiki_id,
        title,
        description,
        list_id,
        list_title,
        list_descr,
        f_private,
        f_public,
        private_users,
        attached_ids,
        f_new_version = false
    }) {
        return this.request("POST", `/wikis/${wiki_id}`, {
            data: {
                f_new_version,
                title,
                description,
                list_id,
                list_title,
                list_descr,
                f_private,
                f_public,
                private_users,
                attached_ids
            }
        });
    }

    async deleteWiki({ wiki_id }) {
        return this.request("DELETE", `/wikis/${wiki_id}`);
    }

    async addWikiVersion({ wiki_id, title, description, attached_ids }) {
        return this.request("POST", `/wikis/${wiki_id}`, {
            data: { f_new_version: true, title, description, attached_ids }
        });
    }

}
