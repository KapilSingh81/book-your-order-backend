import crypto from "crypto";
import { Op } from "sequelize";
import { dbConnect } from "../config/db.config.js";
import { hotelModel, planModel, subscriptionModel } from "../model/index.js";

/**
 * Razorpay plan payments.
 * Secret sirf backend .env me (RAZORPAY_KEY_SECRET) - frontend ko sirf key_id milti hai.
 * Plan tabhi active hota hai jab Razorpay confirm kare ki paisa aa gaya (signature + order "paid", ya webhook).
 */
const API = "https://api.razorpay.com/v1";
const DAY_MS = 86400000;
const SUB_PENDING = "awaiting_payment";

export const razorpayEnabled = () => !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
export const razorpayKeyId = () => process.env.RAZORPAY_KEY_ID || "";

const authHeader = () =>
    "Basic " + Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString("base64");

const rzp = async (method, path, body) => {
    const res = await fetch(API + path, {
        method,
        headers: { Authorization: authHeader(), "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        // Razorpay ka asli error sirf server log me; user ko generic message
        console.error(`[razorpay] ${method} ${path} -> ${res.status}`, data?.error?.description || "");
        const err = new Error("Payment service is unavailable right now. Please try again.");
        err.status = 502;
        throw err;
    }
    return data;
};

const safeEqual = (a, b) => {
    const x = Buffer.from(String(a ?? ""), "utf8");
    const y = Buffer.from(String(b ?? ""), "utf8");
    return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** Checkout ke baad browser jo signature bhejta hai: HMAC_SHA256(order_id|payment_id, key_secret) */
export const checkoutSignatureValid = (orderId, paymentId, signature) => {
    const expected = crypto
        .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET || "")
        .update(`${orderId}|${paymentId}`)
        .digest("hex");
    return safeEqual(expected, signature);
};

/** Webhook: HMAC_SHA256(raw body, webhook secret) == X-Razorpay-Signature */
export const webhookSignatureValid = (rawBody, signature) => {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) return false;
    const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
    return safeEqual(expected, signature);
};

/** Owner ne plan chuna: amount hamesha DB ke plan se, client se kabhi nahi */
export const createPlanOrder = async (hotelId, plan) => {
    const amount = Math.round(Number(plan.price) * 100); // paise
    const currency = plan.currency_code || "INR";
    const order = await rzp("POST", "/orders", {
        amount,
        currency,
        receipt: `h${hotelId}-p${plan.pk_plan_id}-${Date.now().toString(36)}`.slice(0, 40),
        notes: { hotel_id: String(hotelId), plan_id: String(plan.pk_plan_id), plan_code: plan.plan_code },
    });
    const sub = await subscriptionModel.create({
        fk_hotel_id: hotelId,
        fk_plan_id: plan.pk_plan_id,
        amount_paid: plan.price,
        billing_cycle: plan.plan_code,
        payment_ref: order.id,
        payment_mode: "razorpay",
        status: SUB_PENDING,
    });
    return { order, sub, amount, currency };
};

export const fetchOrder = (orderId) => rzp("GET", `/orders/${encodeURIComponent(orderId)}`);

/**
 * Paisa confirm hone par plan chalu karo. Idempotent: checkout-verify aur webhook dono aa sakte hain,
 * row lock ki wajah se plan sirf ek baar activate hoga.
 * expectedHotelId diya ho to order usi hotel ka hona chahiye.
 */
export const activatePaidOrder = async ({ orderId, paymentId, amountPaid, expectedHotelId = null }) => {
    return dbConnect.transaction(async (t) => {
        const sub = await subscriptionModel.findOne({
            where: { payment_mode: "razorpay", payment_ref: { [Op.or]: [orderId, { [Op.like]: `${orderId}|%` }] } },
            transaction: t,
            lock: t.LOCK.UPDATE,
        });
        if (!sub) return { status: "unknown_order" };
        if (expectedHotelId && sub.fk_hotel_id !== expectedHotelId) return { status: "unknown_order" };
        if (sub.status === "active") return { status: "already_active", sub };

        const plan = await planModel.findOne({ where: { pk_plan_id: sub.fk_plan_id }, transaction: t });
        const expectedPaise = Math.round(Number(sub.amount_paid) * 100);
        if (amountPaid != null && Number(amountPaid) < expectedPaise) {
            console.error(`[razorpay] amount mismatch for ${orderId}: paid ${amountPaid}, expected ${expectedPaise}`);
            return { status: "amount_mismatch" };
        }

        const hotel = await hotelModel.findOne({ where: { pk_hotel_id: sub.fk_hotel_id }, transaction: t, lock: t.LOCK.UPDATE });
        const now = Date.now();
        // Wahi plan renew kiya aur abhi chal raha hai -> purani expiry se aage badhao; warna aaj se
        const renewing = hotel && hotel.fk_plan_id === sub.fk_plan_id && hotel.plan_expires_at && new Date(hotel.plan_expires_at).getTime() > now;
        const base = renewing ? new Date(hotel.plan_expires_at).getTime() : now;
        const ends = plan && plan.duration_days > 0 ? new Date(base + plan.duration_days * DAY_MS) : null;

        await sub.update({
            status: "active",
            starts_at: new Date(now),
            ends_at: ends,
            payment_ref: paymentId ? `${orderId}|${paymentId}`.slice(0, 100) : sub.payment_ref,
        }, { transaction: t });
        await hotelModel.update({ fk_plan_id: sub.fk_plan_id, plan_expires_at: ends }, { where: { pk_hotel_id: sub.fk_hotel_id }, transaction: t });
        return { status: "activated", sub, plan, ends };
    });
};
