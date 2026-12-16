export class OpenCodeError extends Error {
    status;
    constructor(status, message) {
        super(message);
        this.name = "OpenCodeError";
        this.status = status;
    }
}
