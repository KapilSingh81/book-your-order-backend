import ResponseService from "../utils/httpService.js";

export const notFoundHandler = (req, res) => ResponseService.notFound(res, `Route not found: ${req.method} ${req.originalUrl}`);

/** Multer ya kisi bhi route se aaya error JSON me jaye, HTML me nahi */
// eslint-disable-next-line no-unused-vars
export const errorHandler = (err, req, res, next) => {
    if (res.headersSent) return res.end();
    if (err?.code === "LIMIT_FILE_SIZE") return ResponseService.badRequest(res, "Image must be 2 MB or smaller");
    if (err?.name === "MulterError" || err?.message === "Only image files are allowed") {
        return ResponseService.badRequest(res, err.message);
    }
    // body-parser errors (express.json / urlencoded)
    if (err?.type === "entity.parse.failed") return ResponseService.badRequest(res, "Invalid JSON body");
    if (err?.type === "entity.too.large") return ResponseService.error(res, "Request body is too large", null, 413);
    if (err?.message === "Not allowed by CORS") return ResponseService.forbidden(res, "Origin not allowed");
    const status = Number(err?.status || err?.statusCode);
    if (status >= 400 && status < 500) {
        // Client errors raised by express / body-parser (bad encoding, unsupported charset, ...)
        return ResponseService.error(res, err.expose && err.message ? err.message : "Bad request", null, status);
    }
    // 5xx: full error (with stack) goes to the server log via ResponseService, client gets a generic message + request id
    return ResponseService.error(res, err instanceof Error ? err : String(err ?? "Internal Server Error"), null, 500);
};
