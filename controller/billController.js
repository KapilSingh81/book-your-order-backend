import { Op } from "sequelize";
import ResponseService from "../utils/httpService.js";
import { tableModel, billModel, orderModel, orderItemModel, guestModel, refundModel } from "../model/index.js";
import { hotelIdOf, toId, toInt, isBlank, money } from "../utils/hotelScope.js";
import { payBill, quoteBill, changeBillMethod, refundBill, cancelBill } from "../services/billing.js";
import { receiptDto } from "../utils/serialize.js";
import { dayKey, endOfDay, parseDayKey, startOfDay } from "../utils/businessDay.js";
import { emitHotelUpdate } from "../services/events.js";

/** Table dhoondo (body.table_number). Na mile to response bhej kar null */
const tableOf = async (req, res) => {
    const number = toInt(req.body.table_number, null);
    if (!number) { ResponseService.badRequest(res, "Table number is required"); return null; }
    const table = await tableModel.findOne({ where: { fk_hotel_id: hotelIdOf(req), table_number: number, is_deleted: false } });
    if (!table) ResponseService.notFound(res, "Table not found");
    return table;
};
const guestOf = (req) => (isBlank(req.body.guest_id) ? null : String(req.body.guest_id));

/** Counter se payment: ek guest ka alag bill (guest_id) ya poore table ka (guest_id na bhejo) */
const pay = async (req, res) => {
    try {
        const table = await tableOf(req, res);
        if (!table) return undefined;
        const result = await payBill({
            hotelId: hotelIdOf(req), tableId: table.pk_table_id, guestClientId: guestOf(req), discount: req.body.discount,
            methodCode: req.body.method, staffId: req.user.pk_staff_id, role: req.user.role,
        });
        if (result.error) return ResponseService.badRequest(res, result.error);
        emitHotelUpdate(hotelIdOf(req), table.table_number, "bill_paid");
        return ResponseService.created(res, "Payment recorded", result.receipt);
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

/** Chhoot lagakar kitna banega, bina bill banaye */
const quote = async (req, res) => {
    try {
        const table = await tableOf(req, res);
        if (!table) return undefined;
        const result = await quoteBill({
            hotelId: hotelIdOf(req), tableId: table.pk_table_id, guestClientId: guestOf(req), discount: req.body.discount, role: req.user.role,
        });
        if (result.error) return ResponseService.badRequest(res, result.error);
        return ResponseService.success(res, "Success", result);
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

/** changeMethod / refund / cancel teeno ka ek hi dhaancha */
const correction = (message, run) => async (req, res) => {
    try {
        const billId = toId(req.params.id);
        if (!billId) return ResponseService.badRequest(res, "Valid bill id is required");
        const hotelId = hotelIdOf(req);
        const { bill, error } = await run({ hotelId, billId, req });
        if (error) return error === "Bill not found" ? ResponseService.notFound(res, error) : ResponseService.badRequest(res, error);
        const table = await tableModel.findOne({ where: { pk_table_id: bill.fk_table_id } });
        emitHotelUpdate(hotelId, table?.table_number ?? null, "bill_changed");
        return ResponseService.success(res, message);
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};
const changeMethod = correction("Payment method corrected", ({ hotelId, billId, req }) =>
    changeBillMethod({ hotelId, billId, methodCode: req.body.method, user: req.user }));
const refund = correction("Refund recorded", ({ hotelId, billId, req }) =>
    refundBill({ hotelId, billId, amount: req.body.amount, methodCode: req.body.method, reason: req.body.reason, staffId: req.user.pk_staff_id }));
const cancel = correction("Bill cancelled. The orders can be billed again", ({ hotelId, billId, req }) =>
    cancelBill({ hotelId, billId, reason: req.body.reason, user: req.user }));

/** Bills ki history. ?from=YYYY-MM-DD&to=YYYY-MM-DD (default: aaj) */
const history = async (req, res) => {
    try {
        const hotelId = hotelIdOf(req);
        const from = startOfDay(parseDayKey(req.query.from) ?? dayKey());
        const to = endOfDay(parseDayKey(req.query.to) ?? dayKey());

        const bills = await billModel.findAll({
            where: { fk_hotel_id: hotelId, paid_at: { [Op.between]: [from, to] } },
            include: [{ model: refundModel, as: "refunds" }],
            order: [["pk_bill_id", "DESC"]],
            limit: 500,
        });
        const tables = await tableModel.findAll({ where: { fk_hotel_id: hotelId } });
        const tableNo = new Map(tables.map((t) => [t.pk_table_id, t.table_number]));
        const orders = bills.length
            ? await orderModel.findAll({ where: { fk_bill_id: bills.map((b) => b.pk_bill_id) }, include: [{ model: orderItemModel, as: "items" }] })
            : [];
        const guestIds = [...new Set(bills.map((b) => b.fk_guest_id).filter(Boolean))];
        const guests = guestIds.length ? await guestModel.findAll({ where: { pk_guest_id: guestIds } }) : [];
        const clientIds = new Map(guests.map((g) => [g.pk_guest_id, g.client_id]));

        const data = bills.map((b) => ({
            ...receiptDto(b, tableNo.get(b.fk_table_id) ?? 0, orders.filter((o) => o.fk_bill_id === b.pk_bill_id), (id) => clientIds.get(id) ?? null),
            voided: b.is_void, voidReason: b.void_reason ?? "", correctionNote: b.correction_note ?? "",
            refunds: b.refunds.map((r) => ({ amount: Number(r.amount), methodName: r.method_name, reason: r.reason, at: new Date(r.refunded_at).getTime() })),
        }));
        const valid = data.filter((r) => !r.voided);
        const sales = money(valid.reduce((s, r) => s + r.totals.total, 0));
        return ResponseService.success(res, "Bills retrieved successfully", {
            from, to, count: valid.length, sales, bills: data,
        });
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

export { pay, quote, changeMethod, refund, cancel, history };
