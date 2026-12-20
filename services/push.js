import webpush from "web-push";
import { dbConnect } from "../config/db.config.js";
import { pushSubscriptionModel, tableModel } from "../model/index.js";
import { orderLabel } from "../utils/serialize.js";

const pub = () => process.env.VAPID_PUBLIC_KEY || "";
let ready = false;

/** VAPID keys .env me ho to push chalu, warna chup-chap band (baaki app chalti rahegi) */
export const initPush = () => {
    if (!pub() || !process.env.VAPID_PRIVATE_KEY) {
        console.log("Push notifications are OFF (VAPID keys missing in .env)");
        return;
    }
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:admin@example.com", pub(), process.env.VAPID_PRIVATE_KEY);
    ready = true;
    console.log("Push notifications are ON");
};

export const pushPublicKey = () => (ready ? pub() : "");

/**
 * Hotel ke staff ko notification bhejo. roles: kin logon ko (owner hamesha)
 * Kharab / purane device (404, 410) apne aap hat jate hain.
 */
export const notifyStaff = async (hotelId, payload, roles = ["counter", "kitchen"]) => {
    if (!ready) return;
    try {
        const subs = await pushSubscriptionModel.findAll({ where: { fk_hotel_id: hotelId, role: [...roles, "owner"] } });
        // Angular service worker ka format: { notification: {...} }. Click par app (ya naya tab) us page par khulta hai
        const body = JSON.stringify({
            notification: {
                title: payload.title, body: payload.body, tag: payload.tag,
                icon: "/icons/icon-192.png", badge: "/icons/icon-192.png",
                vibrate: [200, 100, 200, 100, 300], requireInteraction: payload.kind !== "alert", renotify: true,
                data: { kind: payload.kind, onActionClick: { default: { operation: "navigateLastFocusedOrOpen", url: payload.url } } },
            },
        });
        await Promise.all(subs.map(async (s) => {
            try {
                await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, { TTL: 60 * 30, urgency: "high" });
            } catch (e) {
                if (e.statusCode === 404 || e.statusCode === 410) await s.destroy();
            }
        }));
    } catch (e) {
        console.log("push failed:", e.message);
    }
};

export const notifyNewOrder = (hotelId, order, tableNo, guestLabel, geoState) =>
    notifyStaff(hotelId, {
        title: `New order ${orderLabel(order.order_no)} - Table ${tableNo}`,
        body: `${guestLabel}${geoState === "outside" ? " - location looks OUTSIDE the hotel" : ""}`,
        url: "/staff/counter", tag: `order-${order.pk_order_id}`, kind: "order",
    });

export const notifyAlert = (hotelId, type, tableNo, guestName) =>
    notifyStaff(hotelId, {
        title: type === "bill" ? `Table ${tableNo} wants the bill` : `Table ${tableNo} is calling a waiter`,
        body: guestName || "A guest at the table",
        url: "/staff/counter", tag: `alert-${type}-${tableNo}`, kind: "alert",
    }, ["counter"]);

/**
 * Har kuch der me chalao: jo order STALE_ORDER_MIN minute se hotel ki pehli stage me pada hai (kisi ne start nahi kiya),
 * uske liye staff ko dubara push (ek order ke liye ek hi baar).
 * - sirf pichhle 2 ghante ke, bina bill ke, void nahi
 * - status = "placed" ya hotel ki configured is_initial stage
 * - rows UPDATE ... RETURNING se "claim" hoti hain: do instance ek hi order ka push do baar nahi bhejte
 */
export const checkStaleOrders = async () => {
    if (!ready) return;
    const mins = Math.max(1, Number(process.env.STALE_ORDER_MIN) || 3);
    const [claimed] = await dbConnect.query(`
        UPDATE "order_master" AS o SET "stale_notified_at" = NOW()
        WHERE o."pk_order_id" IN (
            SELECT c."pk_order_id" FROM "order_master" AS c
            WHERE c."stale_notified_at" IS NULL AND c."fk_bill_id" IS NULL AND c."is_void" = false
              AND c."createdAt" > NOW() - INTERVAL '2 hours'
              AND c."createdAt" < NOW() - (:mins * INTERVAL '1 minute')
              AND (c."status" = 'placed' OR EXISTS (
                    SELECT 1 FROM "hotel_order_stage" AS s
                    WHERE s."fk_hotel_id" = c."fk_hotel_id" AND s."is_initial" = true AND s."stage_key" = c."status"))
            ORDER BY c."createdAt"
            LIMIT 50
            FOR UPDATE SKIP LOCKED
        ) AND o."stale_notified_at" IS NULL
        RETURNING o."pk_order_id", o."order_no", o."fk_hotel_id", o."fk_table_id"`,
    { replacements: { mins } });
    if (!claimed?.length) return;

    const tableIds = [...new Set(claimed.map((o) => o.fk_table_id))];
    const tables = await tableModel.findAll({ where: { pk_table_id: tableIds }, attributes: ["pk_table_id", "table_number"], raw: true });
    const tableNo = new Map(tables.map((t) => [t.pk_table_id, t.table_number]));

    for (const o of claimed) {
        await notifyStaff(o.fk_hotel_id, {
            title: `Order ${orderLabel(o.order_no)} is waiting`,
            body: `Table ${tableNo.get(o.fk_table_id) ?? "?"} - nobody has started it for ${mins}+ minutes`,
            url: "/staff/kitchen", tag: `stale-${o.pk_order_id}`, kind: "stale",
        });
    }
};
