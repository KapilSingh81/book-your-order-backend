import ResponseService from "../utils/httpService.js";
import { pushSubscriptionModel } from "../model/index.js";
import { pushPublicKey } from "../services/push.js";

/**
 * Sirf asli browser push services ke address. Warna server kisi bhi URL par request bhejta (SSRF).
 * Exact host ya ".suffix" (subdomain)
 */
const PUSH_HOSTS = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com"];
const PUSH_SUFFIXES = [".push.services.mozilla.com", ".notify.windows.com", ".push.apple.com"];

export const isPushEndpoint = (raw) => {
    let u;
    try {
        u = new URL(String(raw));
    } catch {
        return false;
    }
    if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return false;
    const host = u.hostname.toLowerCase();
    return PUSH_HOSTS.includes(host) || PUSH_SUFFIXES.some((sfx) => host.endsWith(sfx) && host.length > sfx.length);
};

/** Browser ko push ke liye ye public key chahiye. Khali = server par push band */
const key = (req, res) => ResponseService.success(res, "Success", { publicKey: pushPublicKey() });

const subscribe = async (req, res) => {
    try {
        const s = req.body?.subscription ?? req.body;
        const endpoint = String(s?.endpoint ?? "");
        const p256dh = String(s?.keys?.p256dh ?? "");
        const auth = String(s?.keys?.auth ?? "");
        if (endpoint.length > 1000 || !isPushEndpoint(endpoint) || !p256dh || !auth || p256dh.length > 200 || auth.length > 100) {
            return ResponseService.badRequest(res, "Invalid push subscription");
        }

        // Ek device = ek endpoint. Usi hotel me staff badle (shared counter device) to naye staff ke naam par.
        // Dusre hotel ka endpoint chupke se apne naam nahi kar sakte
        const existing = await pushSubscriptionModel.findOne({ where: { endpoint } });
        if (existing && existing.fk_hotel_id !== req.user.fk_hotel_id) {
            return ResponseService.conflict(res, "This device is registered with another hotel. Turn off notifications there first");
        }
        const data = { fk_hotel_id: req.user.fk_hotel_id, fk_staff_id: req.user.pk_staff_id, role: req.user.role, endpoint, p256dh, auth };
        if (existing) await existing.update(data);
        else await pushSubscriptionModel.create(data);
        return ResponseService.success(res, "Notifications are on for this device");
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const unsubscribe = async (req, res) => {
    try {
        const endpoint = String(req.body?.endpoint ?? "");
        if (endpoint) await pushSubscriptionModel.destroy({ where: { endpoint, fk_staff_id: req.user.pk_staff_id } });
        return ResponseService.success(res, "Notifications are off for this device");
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

export { key, subscribe, unsubscribe };
