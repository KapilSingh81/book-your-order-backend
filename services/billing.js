import { dbConnect } from "../config/db.config.js";
import {
    hotelModel, tableModel, tableSessionModel, guestModel, orderModel, orderItemModel,
    billModel, alertModel, paymentMethodModel, couponModel, refundModel,
} from "../model/index.js";
import { receiptDto, totalsOf } from "../utils/serialize.js";
import { dayKey } from "../utils/businessDay.js";
import { isBlank, money } from "../utils/hotelScope.js";
import { resolveDiscount } from "./discount.js";

export const guestLabel = (g) => (g.guest_name || "").trim() || (g.seat ? `Seat ${g.seat}` : "Guest");

/**
 * Abhi jo bill banega uska hisaab (kuch save nahi hota). payBill aur quoteBill dono yahin se, taaki dono me rakam same rahe.
 * lock=true sirf asli bill (payBill) ke liye: session, orders, coupon aur hotel row FOR UPDATE.
 * quoteBill (preview) koi lock nahi leta, taaki dekhne bhar se counter ka bill na ruke.
 */
const prepare = async ({ hotelId, tableId, guestClientId, discount, role, t, lock = true }) => {
    const session = await tableSessionModel.findOne({
        where: { fk_table_id: tableId, fk_hotel_id: hotelId, closed_at: null },
        transaction: t, ...(lock ? { lock: t.LOCK.UPDATE } : {}),
    });
    if (!session) return { error: "There is nothing to pay on this table" };

    let guest = null;
    const where = { fk_session_id: session.pk_session_id, fk_bill_id: null, is_void: false };
    if (guestClientId) {
        guest = await guestModel.findOne({ where: { fk_session_id: session.pk_session_id, client_id: guestClientId }, transaction: t });
        if (!guest) return { error: "This guest has nothing to pay" };
        where.fk_guest_id = guest.pk_guest_id;
    }

    // Order bhi lock: bill bante waqt guest use edit / cancel na kar de
    const orders = await orderModel.findAll({
        where, include: [{ model: orderItemModel, as: "items" }], transaction: t,
        ...(lock ? { lock: { level: t.LOCK.UPDATE, of: orderModel } } : {}),
    });
    const subtotal = orders.reduce((s, o) => s + o.items.reduce((n, i) => n + Number(i.price) * i.qty, 0), 0);
    if (!orders.length || subtotal <= 0) return { error: "There is nothing to pay" };

    // resolveDiscount locks the coupon row when given a transaction, so the preview reads it without one
    const off = await resolveDiscount({ hotelId, subtotal, input: discount, role, transaction: lock ? t : undefined });
    if (off.error) return { error: off.error };

    const hotel = await hotelModel.findOne({ where: { pk_hotel_id: hotelId }, transaction: t, ...(lock ? { lock: t.LOCK.UPDATE } : {}) });
    const rate = Number(hotel.tax_rate);
    const scRate = Number(hotel.service_charge_rate || 0);
    return { session, guest, orders, hotel, rate, scRate, off, totals: totalsOf(subtotal, rate, scRate, off.amount) };
};

/** Payment se pehle dikhane ke liye: is chhoot ke saath kitna banega */
export const quoteBill = ({ hotelId, tableId, guestClientId = null, discount = null, role = null }) =>
    dbConnect.transaction(async (t) => {
        const p = await prepare({ hotelId, tableId, guestClientId, discount, role, t, lock: false });
        return p.error ? { error: p.error } : { totals: p.totals, reason: p.off.reason };
    });

/**
 * Bill banao aur un orders ko paid mark karo.
 * guestClientId = ek guest ka alag bill, null = poore table ka ek bill.
 * Return: { receipt } ya { error: "message" }
 */
export const payBill = async ({ hotelId, tableId, guestClientId = null, methodCode, staffId = null, discount = null, role = null }) => {
    try {
        return await dbConnect.transaction(async (t) => {
            const method = await paymentMethodModel.findOne({
                where: { fk_hotel_id: hotelId, method_code: String(methodCode ?? ""), is_deleted: false, status: true },
                transaction: t,
            });
            if (!method) return { error: "Choose a valid payment method" };

            const p = await prepare({ hotelId, tableId, guestClientId, discount, role, t });
            if (p.error) return { error: p.error };
            const { session, guest, orders, hotel, rate, scRate, off, totals } = p;

            const seq = hotel.bill_seq + 1;
            await hotel.update({ bill_seq: seq }, { transaction: t });
            if (off.coupon) await off.coupon.increment("used_count", { transaction: t });

            const bill = await billModel.create({
                // Year of the business (IST) day, not the server's UTC clock: 31 Dec 23:30 UTC is already next year in India
                bill_no: `${dayKey().slice(0, 4)}-${seq}`,
                fk_hotel_id: hotelId, fk_table_id: tableId, fk_session_id: session.pk_session_id,
                fk_guest_id: guest?.pk_guest_id ?? null,
                guest_name: guest ? guestLabel(guest) : "",
                method_code: method.method_code, method_name: method.method_name,
                subtotal: totals.subtotal,
                discount: totals.discount, discount_reason: off.reason, fk_coupon_id: off.coupon?.pk_coupon_id ?? null,
                service_charge_rate: scRate,
                service_charge: totals.serviceCharge,
                tax_label: hotel.tax_label || "GST",
                tax_rate: rate, tax: totals.tax, total: totals.total,
                paid_at: new Date(), fk_staff_id: staffId,
            }, { transaction: t });

            await orderModel.update({ fk_bill_id: bill.pk_bill_id }, { where: { pk_order_id: orders.map((o) => o.pk_order_id) }, transaction: t });

            const left = await orderModel.count({ where: { fk_session_id: session.pk_session_id, fk_bill_id: null, is_void: false }, transaction: t });
            if (left === 0) {
                await alertModel.update(
                    { is_done: true, done_at: new Date() },
                    { where: { fk_table_id: tableId, type: "bill", is_done: false }, transaction: t },
                );
            }

            const table = await tableModel.findOne({ where: { pk_table_id: tableId }, transaction: t });
            return { receipt: receiptDto(bill, table.table_number, orders, () => guestClientId) };
        });
    } catch (e) {
        // DB / lock errors are not user messages: log them, show a plain retry message
        console.error("payBill failed:", e);
        return { error: "Could not create the bill, please try again" };
    }
};

const lockBill = (hotelId, billId, t) =>
    billModel.findOne({ where: { pk_bill_id: billId, fk_hotel_id: hotelId }, transaction: t, lock: t.LOCK.UPDATE });

const reasonOf = (v) => (isBlank(v) ? null : String(v).trim().slice(0, 120));

/** Cash likh diya par UPI tha: sirf tareeka badlo, rakam wahi. Counter sirf aaj ke bill, owner koi bhi */
export const changeBillMethod = ({ hotelId, billId, methodCode, user }) => dbConnect.transaction(async (t) => {
    const bill = await lockBill(hotelId, billId, t);
    if (!bill) return { error: "Bill not found" };
    if (bill.is_void) return { error: "This bill is cancelled" };
    if (user.role !== "owner" && dayKey(bill.paid_at) !== dayKey()) return { error: "Only the owner can correct a bill from an earlier day" };
    const method = await paymentMethodModel.findOne({
        where: { fk_hotel_id: hotelId, method_code: String(methodCode ?? ""), is_deleted: false, status: true }, transaction: t,
    });
    if (!method) return { error: "Choose a valid payment method" };
    if (method.method_code === bill.method_code) return { error: `This bill is already marked as ${method.method_name}` };
    await bill.update({
        correction_note: `${bill.method_name} changed to ${method.method_name} by ${user.staff_name}`.slice(0, 250),
        method_code: method.method_code, method_name: method.method_name,
    }, { transaction: t });
    return { bill };
});

/** Paisa wapas (poora ya thoda). Bill apni jagah rehta hai, refund alag entry hai */
export const refundBill = ({ hotelId, billId, amount, methodCode, reason, staffId }) => dbConnect.transaction(async (t) => {
    const bill = await lockBill(hotelId, billId, t);
    if (!bill) return { error: "Bill not found" };
    if (bill.is_void) return { error: "This bill is cancelled" };
    const value = Number(amount);
    const left = money(Number(bill.total) - Number(bill.refunded_amount));
    if (!Number.isFinite(value) || money(value) <= 0) return { error: "Enter the amount to give back" };
    if (money(value) > left) return { error: left > 0 ? `Only ${left} is left to refund on this bill` : "This bill is already fully refunded" };
    const why = reasonOf(reason);
    if (!why) return { error: "Enter a reason for the refund" };
    const method = await paymentMethodModel.findOne({
        where: { fk_hotel_id: hotelId, method_code: String(methodCode || bill.method_code), is_deleted: false }, transaction: t,
    });
    if (!method) return { error: "Choose a valid payment method" };
    await refundModel.create({
        fk_hotel_id: hotelId, fk_bill_id: bill.pk_bill_id, amount: money(value), method_code: method.method_code,
        method_name: method.method_name, reason: why, fk_staff_id: staffId,
    }, { transaction: t });
    await bill.update({ refunded_amount: money(Number(bill.refunded_amount) + value) }, { transaction: t });
    return { bill };
});

/**
 * Galat bill (galat guest, chhoot bhool gaye): bill radd, uske orders phir se unpaid, dobara bill bana sakte ho.
 * Bill number wapas nahi hota, radd bill record me dikhta rehta hai. Table khali ho chuka ho to refund karo.
 */
export const cancelBill = ({ hotelId, billId, reason, user }) => dbConnect.transaction(async (t) => {
    // payBill session ko pehle lock karta hai, isliye yahan bhi wahi kram (deadlock na ho)
    const found = await billModel.findOne({ where: { pk_bill_id: billId, fk_hotel_id: hotelId }, transaction: t });
    if (!found) return { error: "Bill not found" };
    const session = await tableSessionModel.findOne({ where: { pk_session_id: found.fk_session_id }, transaction: t, lock: t.LOCK.UPDATE });
    const bill = await lockBill(hotelId, billId, t);
    if (bill.is_void) return { error: "This bill is already cancelled" };
    if (Number(bill.refunded_amount) > 0) return { error: "Money was already refunded on this bill, so it cannot be cancelled" };
    if (!session || session.closed_at) return { error: "This table is already cleared. Give a refund instead" };
    const why = reasonOf(reason);
    if (!why) return { error: "Enter a reason for cancelling the bill" };
    await bill.update({ is_void: true, void_reason: why, correction_note: `Cancelled by ${user.staff_name}` }, { transaction: t });
    await orderModel.update({ fk_bill_id: null }, { where: { fk_bill_id: bill.pk_bill_id }, transaction: t });
    if (bill.fk_coupon_id) await couponModel.decrement("used_count", { where: { pk_coupon_id: bill.fk_coupon_id }, transaction: t });
    return { bill };
});
