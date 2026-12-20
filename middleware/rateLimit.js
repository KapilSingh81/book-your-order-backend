import ResponseService from "../utils/httpService.js";

/**
 * Chhota in-memory limiter (public routes ke liye). Bade deployment me express-rate-limit/redis use karo.
 * Default key = IP. keyBy(req) do to IP + wo value. ipless:true ho to sirf keyBy ki value (IP badalne se bypass na ho,
 * jaise login me ek email ke liye). Client ki bheji cheez (client_id waghera) par akele limit mat lagao: wo badal sakta hai.
 */
export const rateLimit = ({ windowMs = 60_000, max = 40, keyBy = null, ipless = false, failuresOnly = false, message = "Too many requests. Please slow down" } = {}) => {
    const hits = new Map();
    setInterval(() => {
        const now = Date.now();
        for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    }, windowMs).unref();

    return (req, res, next) => {
        const extra = keyBy ? String(keyBy(req) ?? "") : "";
        if (ipless && !extra) return next();
        const key = ipless ? `k:${extra}` : (extra ? `${req.ip}:${extra}` : req.ip);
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
