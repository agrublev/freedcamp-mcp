export class UsersMethods {
    async fetchCurrentUser() {
        return this.request("GET", "/users/current");
    }

    async fetchUser({ user_id }) {
        return this.request("GET", `/users/${user_id}`);
    }

    async registerUser({ email, password, first_name, last_name, timezone } = {}) {
        return this.request("POST", "/users", {
            data: { email, password, first_name, last_name, timezone }
        });
    }

    async updateCurrentUser({
        first_name,
        last_name,
        email,
        timezone,
        password,
        current_password
    } = {}) {
        return this.request("POST", "/users/current", {
            data: { first_name, last_name, email, timezone, password, current_password }
        });
    }

    // ============ Account / Wipe ============

    async fetchWipeCurrent() {
        return this.request("GET", "/wipe/current");
    }

    async deleteAccount({ password, confirm } = {}) {
        return this.request("POST", "/wipe/current", { data: { password, confirm } });
    }

    // ============ Password reset ============

    async requestPasswordReset({ email }) {
        return this.request("POST", "/password_reset_emails", { data: { email } });
    }

    async applyPasswordReset({ reset_key, password } = {}) {
        return this.request("POST", "/passwords", { data: { reset_key, password } });
    }

    async validateEmail({ email }) {
        return this.request("GET", "/validations/email", { params: { email } });
    }

}
