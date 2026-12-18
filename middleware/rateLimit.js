import ResponseService from "../utils/httpService.js";

/** Chhota in-memory limiter (public routes ke liye). Bade deployment me express-rate-limit/redis use karo */
export const rateLimit = ({ windowMs = 60_000, max = 40, keyBy = null, failuresOnly = false, message = "Too many requests. Please slow down" } = {}) => {
    const hits = new Map();
    setInterval(() => {
        const now = Date.now();
        for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    }, windowMs).unref();

    return (req, res, next) => {
        const extra = keyBy ? keyBy(req) : "";
        const key = extra ? `${req.ip}:${extra}` : req.ip;
        const now = Date.now();
        let entry = hits.get(key);
        if (!entry || entry.reset < now) {
            entry = { count: 0, reset: now + windowMs };
            hits.set(key, entry);
        }
        entry.count += 1;
        if (entry.count > max) return ResponseService.tooManyRequests(res, message);
        // Sahi login ho gaya to wo koshish ginti se hata do
        if (failuresOnly) res.on("finish", () => { if (res.statusCode < 400) entry.count -= 1; });
        next();
    };
};
