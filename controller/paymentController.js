import ResponseService from "../utils/httpService.js";
import { planModel, hotelModel } from "../model/index.js";
import { hotelIdOf, toId } from "../utils/hotelScope.js";
import {
    razorpayEnabled, razorpayKeyId, createPlanOrder, fetchOrder,
    checkoutSignatureValid, webhookSignatureValid, activatePaidOrder,
} from "../services/razorpay.js";

const ORDER_ID_RE = /^order_[A-Za-z0-9]{6,40}$/;
const PAYMENT_ID_RE = /^pay_[A-Za-z0-9]{6,40}$/;

/** POST /api/hotel/plans/checkout { plan_id } -> Razorpay order banao (owner) */
export const planCheckout = async (req, res) => {
    try {
        if (!razorpayEnabled()) return ResponseService.error(res, "Online payment is not set up yet. Please contact support.", null, 503);
        const hotelId = hotelIdOf(req);
        const planId = toId(req.body.plan_id);
        if (!planId) return ResponseService.badRequest(res, "Select a valid plan");

        const plan = await planModel.findOne({ where: { pk_plan_id: planId, is_active: true } });
        if (!plan) return ResponseService.notFound(res, "Plan not found");
        if (!(Number(plan.price) > 0)) return ResponseService.badRequest(res, "This plan is free, no payment needed");

        const hotel = await hotelModel.findOne({ where: { pk_hotel_id: hotelId }, attributes: ["hotel_name", "phone_number"] });
        const { order, amount, currency } = await createPlanOrder(hotelId, plan);
        return ResponseService.created(res, "Payment started", {
            key_id: razorpayKeyId(),
            order_id: order.id,
            amount,
            currency,
            plan: { id: plan.pk_plan_id, name: plan.plan_name, duration_days: plan.duration_days },
            prefill: {
                name: req.user?.staff_name || "",
                email: req.user?.email || "",
                contact: hotel?.phone_number || "",
            },
            business_name: hotel?.hotel_name || "",
        });
    } catch (error) {
        if (error.status === 502) return ResponseService.error(res, error.message, null, 502);
        return ResponseService.error(res, error.message);
    }
};

/**
 * POST /api/hotel/plans/verify { razorpay_order_id, razorpay_payment_id, razorpay_signature }
 * Signature sahi ho + Razorpay bole order "paid" -> plan chalu. Capture baaki ho to webhook baad me chalu karega.
 */
export const planVerify = async (req, res) => {
    try {
        if (!razorpayEnabled()) return ResponseService.error(res, "Online payment is not set up yet.", null, 503);
        const hotelId = hotelIdOf(req);
        const orderId = String(req.body.razorpay_order_id ?? "");
        const paymentId = String(req.body.razorpay_payment_id ?? "");
        const signature = String(req.body.razorpay_signature ?? "");
        if (!ORDER_ID_RE.test(orderId) || !PAYMENT_ID_RE.test(paymentId) || !signature) {
            return ResponseService.badRequest(res, "Invalid payment details");
        }
        if (!checkoutSignatureValid(orderId, paymentId, signature)) {
            return ResponseService.badRequest(res, "Payment could not be verified. If money was deducted, contact support with your payment id.");
        }

        const order = await fetchOrder(orderId);
        if (order.status !== "paid") {
            // Authorized hai par capture nahi hua: webhook (payment.captured) aane par plan chalu ho jayega
            return ResponseService.success(res, "Payment received. Your plan will be activated in a few minutes.", { status: "pending" });
        }
        const result = await activatePaidOrder({ orderId, paymentId, amountPaid: order.amount_paid, expectedHotelId: hotelId });
        if (result.status === "unknown_order") return ResponseService.notFound(res, "Payment not found for this account");
        if (result.status === "amount_mismatch") return ResponseService.badRequest(res, "Payment amount does not match the plan. Please contact support.");
        return ResponseService.success(res, "Payment successful, your plan is active!", {
            status: "active",
            plan_id: result.sub.fk_plan_id,
            ends_at: result.sub.ends_at,
        });
    } catch (error) {
        if (error.status === 502) return ResponseService.error(res, error.message, null, 502);
        return ResponseService.error(res, error.message);
    }
};

/**
 * POST /api/payments/razorpay/webhook  (raw body, Razorpay server -> hum)
 * Dashboard me events: payment.captured, order.paid. Browser band ho jaye tab bhi plan chalu hota hai.
 */
export const razorpayWebhook = async (req, res) => {
    try {
        const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
        if (!webhookSignatureValid(raw, req.get("x-razorpay-signature"))) {
            return res.status(400).json({ ok: false });
        }
        const event = JSON.parse(raw.toString("utf8"));
        let orderId = null, paymentId = null, amountPaid = null;
        if (event.event === "order.paid") {
            orderId = event.payload?.order?.entity?.id;
            paymentId = event.payload?.payment?.entity?.id ?? null;
            amountPaid = event.payload?.order?.entity?.amount_paid ?? null;
        } else if (event.event === "payment.captured") {
            orderId = event.payload?.payment?.entity?.order_id;
            paymentId = event.payload?.payment?.entity?.id ?? null;
            amountPaid = event.payload?.payment?.entity?.amount ?? null;
        }
        if (orderId && ORDER_ID_RE.test(orderId)) {
            const r = await activatePaidOrder({ orderId, paymentId, amountPaid });
            if (r.status === "activated") console.log(`[razorpay] plan activated via webhook for ${orderId}`);
        }
        // Hamesha 200 (jab signature sahi ho) taaki Razorpay baar-baar retry na kare
        return res.status(200).json({ ok: true });
    } catch (error) {
        console.error("[razorpay] webhook error", error);
        return res.status(500).json({ ok: false });
    }
};
