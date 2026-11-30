export class DiscussionsMethods {
    async fetchDiscussions({ project_id, limit = 200, offset = 0 } = {}) {
        return this.request("GET", "/discussions", { params: { project_id, limit, offset } });
    }

    async fetchDiscussion({ discussion_id }) {
        return this.request("GET", `/discussions/${discussion_id}`);
    }

    async addDiscussion({
        title,
        description,
        project_id,
        list_id,
        list_title,
        list_descr,
        f_sticky,
        f_private,
        private_users,
        notifications,
        attached_ids
    }) {
        return this.request("POST", "/discussions", {
            data: {
                title,
                description,
                project_id,
                list_id,
                list_title,
                list_descr,
                f_sticky,
                f_private,
                private_users,
                notifications,
                attached_ids
            }
        });
    }

    async editDiscussion({ discussion_id, title, list_id, list_title, list_descr, f_sticky }) {
        return this.request("POST", `/discussions/${discussion_id}`, {
            data: { title, list_id, list_title, list_descr, f_sticky }
        });
    }

    async deleteDiscussion({ discussion_id }) {
        return this.request("DELETE", `/discussions/${discussion_id}`);
    }

}
