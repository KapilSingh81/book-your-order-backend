import { couponModel, hotelModel } from "../model/index.js";
import { isBlank, money } from "../utils/hotelScope.js";
import { dayKey } from "../utils/businessDay.js";

export const NO_DISCOUNT = { amount: 0, type: null, value: 0, reason: null, coupon: null };
export const couponCode = (v) => String(v ?? "").trim().toUpperCase();

const couponAmount = (c, subtotal) => {
    const raw = c.type === "percent" ? (subtotal * Number(c.value)) / 100 : Number(c.value);
    const capped = c.max_discount === null ? raw : Math.min(raw, Number(c.max_discount));
    return money(Math.min(capped, subtotal));
};

/**
 * Counter ne jo chhoot bheji hai use check karke rakam nikalo.
 * input: { type: "percent" | "flat" | "coupon", value, code, reason }. Na ho to koi chhoot nahi.
 * Haath se di chhoot par counter ki seema hai (hotel.counter_discount_max %), owner aur coupon par nahi.
 * Return: NO_DISCOUNT jaisa object ya { error }
 */
export const resolveDiscount = async ({ hotelId, subtotal, input, role, transaction }) => {
    if (!input || isBlank(input.type)) return NO_DISCOUNT;

    if (input.type === "coupon") {
        const code = couponCode(input.code);
        if (!code) return { error: "Enter a coupon code" };
        const c = await couponModel.findOne({
            where: { fk_hotel_id: hotelId, code }, transaction, ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}),
        });
        const today = dayKey();
        if (!c || !c.is_active) return { error: `Coupon ${code} is not valid` };
        if (c.starts_on && today < c.starts_on) return { error: `Coupon ${code} starts on ${c.starts_on}` };
        if (c.ends_on && today > c.ends_on) return { error: `Coupon ${code} has expired` };
        if (c.usage_limit !== null && c.used_count >= c.usage_limit) return { error: `Coupon ${code} has been used up` };
        if (subtotal < Number(c.min_amount)) return { error: `Coupon ${code} needs a bill of at least ${Number(c.min_amount)} before tax` };
        return { amount: couponAmount(c, subtotal), type: c.type, value: Number(c.value), reason: `Coupon ${code}`, coupon: c };
    }

    if (!["percent", "flat"].includes(input.type)) return { error: "Discount must be a percent, an amount or a coupon" };
    const value = Number(input.value);
    if (!Number.isFinite(value) || value <= 0) return { error: "Enter a discount above zero" };
    if (input.type === "percent" && value > 100) return { error: "A discount cannot be more than 100%" };
    if (input.type === "flat" && value > subtotal) return { error: "The discount is more than the bill" };
    const amount = money(input.type === "percent" ? (subtotal * value) / 100 : value);

    if (role !== "owner") {
        const hotel = await hotelModel.findOne({ where: { pk_hotel_id: hotelId }, attributes: ["counter_discount_max"], transaction });
        const max = Number(hotel?.counter_discount_max ?? 0);
        if (amount > money((subtotal * max) / 100)) {
            return { error: max > 0 ? `The counter can give up to ${max}% off. Ask the owner for more` : "Only the owner can give a discount" };
        }
    }
    const reason = isBlank(input.reason) ? null : String(input.reason).trim().slice(0, 120);
    return { amount, type: input.type, value, reason, coupon: null };
};
