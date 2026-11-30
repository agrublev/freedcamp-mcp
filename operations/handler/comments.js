export class CommentsMethods {
    async addComment({ item_id, app_id, description, attached_ids = [] }) {
        // The original working shape: item_id + app_id + description, with an
        // explicit attached_ids array (Postman always includes it). Don't send
        // task_id alongside — that form returns "this item can no longer be
        // accessed" on the public API.
        return this.request("POST", "/comments", {
            data: { item_id: String(item_id), app_id, description, attached_ids }
        });
    }

    async editComment({ comment_id, description }) {
        return this.request("POST", `/comments/${comment_id}`, { data: { description } });
    }

    async deleteComment({ comment_id }) {
        return this.request("DELETE", `/comments/${comment_id}`);
    }

}
