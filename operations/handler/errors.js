
/**
 * Thrown by timeAction when the Freedcamp API returned 200 OK but the entry's
 * state did not actually change (a silent no-op). The CallTool handler surfaces
 * this as an isError:true result so the failure is not mistaken for success.
 */
export class TimeActionNoopError extends Error {
    constructor(message, details = {}) {
        super(message);
        this.name = "TimeActionNoopError";
        this.details = details;
    }
}
