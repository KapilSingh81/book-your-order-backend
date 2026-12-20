import crypto from "crypto";

const isProd = () => (process.env.NODE_ENV || "").trim() === "production";
export const GENERIC_ERROR = "Something went wrong, please try again";

/** Short id to match a user's error report with the server log */
export const newRequestId = () => crypto.randomBytes(4).toString("hex");

const requestIdOf = (res) => {
    const req = res.req;
    if (req && !req.id) req.id = newRequestId();
    return req?.id ?? newRequestId();
};

class ResponseService {
    static success(res, message = "Success", data = null, statusCode = 200) {
        return res.status(statusCode).json({ success: true, message, data });
    }

    /** created(res, message, data)  -> 201 */
    static created(res, message = "Created", data = null) {
        return ResponseService.success(res, message, data, 201);
    }

    /**
     * 4xx: message is shown to the user as-is (intentional messages).
     * 5xx: logged server-side with a request id; in production the client only gets a generic message + the id.
     */
    static error(res, message = "Internal Server Error", errors = null, statusCode = 500) {
        if (statusCode >= 500) {
            const requestId = requestIdOf(res);
            const req = res.req;
            const detail = message instanceof Error ? (message.stack || message.message) : message;
            console.error(`[${requestId}] ${req?.method ?? "-"} ${req?.originalUrl ?? "-"} -> ${statusCode}:`, detail);
            const shown = isProd() ? GENERIC_ERROR : (message instanceof Error ? message.message : message) || GENERIC_ERROR;
            return res.status(statusCode).json({ success: false, message: shown, errors: errors ?? statusCode, requestId });
        }
        return res.status(statusCode).json({ success: false, message, errors: errors ?? statusCode });
    }

    static unauthorized(res, message = "Unauthorized") { return ResponseService.error(res, message, null, 401); }
    static forbidden(res, message = "Forbidden") { return ResponseService.error(res, message, null, 403); }
    static notFound(res, message = "Not Found") { return ResponseService.error(res, message, null, 404); }
    static conflict(res, message = "Conflict") { return ResponseService.error(res, message, null, 409); }
    static badRequest(res, message = "Bad Request", errors = null) { return ResponseService.error(res, message, errors, 400); }
    static unprocessable(res, message = "Unprocessable Entity", errors = null) { return ResponseService.error(res, message, errors, 422); }
    static tooManyRequests(res, message = "Too Many Requests") { return ResponseService.error(res, message, null, 429); }
    static internal(res, message = "Internal Server Error") { return ResponseService.error(res, message, null, 500); }
}

export default ResponseService;
