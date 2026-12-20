import { Op, fn, col } from "sequelize";
import ResponseService from "../utils/httpService.js";
import {
    billModel, orderModel, orderItemModel, guestModel, tableModel, staffModel,
    dishModel, categoryModel, complaintModel, dishRatingModel, refundModel,
} from "../model/index.js";
import { hotelStagesOf } from "./hotelController.js";
import { hotelIdOf, isBlank, money } from "../utils/hotelScope.js";
import { orderLabel } from "../utils/serialize.js";
import { BUSINESS_TZ, addDays, dayKey, endOfDay, hourOf, parseDayKey, startOfDay } from "../utils/businessDay.js";

const amountOf = (o) => (o.items ?? []).reduce((s, i) => s + Number(i.price) * i.qty, 0);
const sumBy = (rows, pick) => money(rows.reduce((s, r) => s + Number(pick(r)), 0));
const guestNameOf = (g) => (g?.guest_name || "").trim() || (g?.seat ? `Seat ${g.seat}` : "Guest");

/** rows ko key se jodo: [{ ...init, count, sales }] bikri ke hisaab se bade se chhota */
const groupBy = (rows, keyOf, init, add) => {
    const map = new Map();
    for (const r of rows) {
        const key = keyOf(r);
        if (!map.has(key)) map.set(key, init(r));
        add(map.get(key), r);
    }
    return [...map.values()].map((g) => ({ ...g, sales: money(g.sales) })).sort((a, b) => b.sales - a.sales);
};

/**
 * Ek din ki poori report: GET /api/hotel/reports/day?date=YYYY-MM-DD (default: aaj)
 * Kai din ki: GET /api/hotel/reports/day?from=YYYY-MM-DD&to=YYYY-MM-DD (dono din shamil, max 93 din)
 *
 * Bikri = us din PAID hue bills. Dish / category ki bikri unhi bills ke orders se aati hai,
 * isliye unka jod hamesha summary.subtotal ke barabar hota hai.
 * Refund us din ki bikri se ghatta hai jis din paisa wapas diya (bill purane din ka ho tab bhi).
 * Orders = us din LAGE orders (bill kal bhi ban sakta hai).
 */
// The report returns every bill / order row of the range, so keep the range bounded (about one quarter)
const MAX_DAYS = 93;

const dayReport = async (req, res) => {
    try {
        const hotelId = hotelIdOf(req);
        // ?date=D (ek din) ya ?from=A&to=B (kai din). Kuch nahi = aaj
        const q = req.query;
        const fromAsked = isBlank(q.from) ? q.date : q.from;
        const date = isBlank(fromAsked) ? dayKey() : parseDayKey(fromAsked);
        const to = isBlank(q.to) ? date : parseDayKey(q.to);
        if (!date || !to) return ResponseService.badRequest(res, "date, from and to must be valid days in YYYY-MM-DD format");
        if (to < date) return ResponseService.badRequest(res, "to must be on or after from");
        const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000) + 1;
        if (days > MAX_DAYS) {
            return ResponseService.badRequest(res, `A report can cover at most ${MAX_DAYS} days. Choose a shorter range (from ${date} to ${addDays(date, MAX_DAYS - 1)} is allowed)`);
        }

        const inDay = { [Op.between]: [startOfDay(date), endOfDay(to)] };
        // Pichhla utne hi din ka samay, e.g. 8-14 ki report ko 1-7 se milao
        const prevDate = addDays(date, -days);
        const inPrevDay = { [Op.between]: [startOfDay(prevDate), endOfDay(addDays(date, -1))] };
        const withItems = { model: orderItemModel, as: "items" };

        const [allBills, refunds, prevSales, prevRefunds, orders, tables, staff, dishes, categories, complaints, ratings, stages] = await Promise.all([
            billModel.findAll({
                where: { fk_hotel_id: hotelId, paid_at: inDay },
                include: [{ model: orderModel, as: "orders", include: [withItems] }],
                order: [["pk_bill_id", "ASC"]],
            }),
            refundModel.findAll({
                where: { fk_hotel_id: hotelId, refunded_at: inDay },
                include: [{ model: billModel, as: "bill", attributes: ["bill_no"] }],
                order: [["pk_refund_id", "ASC"]],
            }),
            billModel.sum("total", { where: { fk_hotel_id: hotelId, is_void: false, paid_at: inPrevDay } }),
            refundModel.sum("amount", { where: { fk_hotel_id: hotelId, refunded_at: inPrevDay } }),
            orderModel.findAll({
                where: { fk_hotel_id: hotelId, createdAt: inDay },
                include: [withItems, { model: guestModel, as: "guest" }],
                order: [["pk_order_id", "ASC"]],
            }),
            // Hataye hue table / staff / dish bhi chahiye, warna purani report me naam gayab ho jate hain
            tableModel.findAll({ where: { fk_hotel_id: hotelId }, attributes: ["pk_table_id", "table_number"] }),
            staffModel.findAll({ where: { fk_hotel_id: hotelId }, attributes: ["pk_staff_id", "staff_name"] }),
            dishModel.findAll({ where: { fk_hotel_id: hotelId }, attributes: ["pk_dish_id", "fk_category_id"] }),
            categoryModel.findAll({ where: { fk_hotel_id: hotelId }, attributes: ["pk_category_id", "category_name"] }),
            complaintModel.findAll({ where: { fk_hotel_id: hotelId, createdAt: inDay }, order: [["pk_complaint_id", "ASC"]] }),
            // COUNT / AVG in SQL instead of loading every rating row
            dishRatingModel.findOne({
                where: { fk_hotel_id: hotelId, updatedAt: inDay },
                attributes: [[fn("COUNT", col("pk_rating_id")), "n"], [fn("AVG", col("rating")), "avg"]],
                raw: true,
            }),
            hotelStagesOf(hotelId, true),
        ]);

        const tableNo = new Map(tables.map((t) => [t.pk_table_id, t.table_number]));
        const staffName = new Map(staff.map((s) => [s.pk_staff_id, s.staff_name]));
        const categoryName = new Map(categories.map((c) => [c.pk_category_id, c.category_name]));
        const dishCategory = new Map(dishes.map((d) => [d.pk_dish_id, categoryName.get(d.fk_category_id)]));
        const stageLabel = new Map(stages.map((s) => [s.stage_key, s.label]));
        const collectedBy = (b) => (b.fk_staff_id ? staffName.get(b.fk_staff_id) ?? "Removed staff" : "Paid by guest");

        const bills = allBills.filter((b) => !b.is_void);
        const valid = orders.filter((o) => !o.is_void);
        const cancelled = orders.filter((o) => o.is_void);
        const unpaid = valid.filter((o) => !o.fk_bill_id);
        const billedItems = bills.flatMap((b) => (b.orders ?? []).flatMap((o) => o.items ?? []));

        const sales = sumBy(bills, (b) => b.total);
        const refunded = sumBy(refunds, (r) => r.amount);
        const netSales = money(sales - refunded);
        const previous = money((prevSales || 0) - (prevRefunds || 0));

        const addBill = (g, b) => { g.bills += 1; g.sales += Number(b.total); };
        const addItem = (g, i) => { g.qty += i.qty; g.sales += Number(i.price) * i.qty; };

        const hourly = Array.from({ length: 24 }, (_, hour) => ({ hour, sales: 0, bills: 0, orders: 0 }));
        for (const b of bills) { const h = hourly[hourOf(b.paid_at)]; h.bills += 1; h.sales = money(h.sales + Number(b.total)); }
        for (const o of valid) hourly[hourOf(o.createdAt)].orders += 1;

        // Har din ka jod (kai din ki report me)
        const daily = Array.from({ length: days }, (_, i) => ({ date: addDays(date, i), sales: 0, refunds: 0, net: 0, bills: 0, orders: 0 }));
        const dayIndex = new Map(daily.map((d, i) => [d.date, i]));
        const dayOf = (at) => daily[dayIndex.get(dayKey(at))];
        for (const b of bills) { const d = dayOf(b.paid_at); if (d) { d.bills += 1; d.sales = money(d.sales + Number(b.total)); } }
        for (const r of refunds) { const d = dayOf(r.refunded_at); if (d) d.refunds = money(d.refunds + Number(r.amount)); }
        for (const o of valid) { const d = dayOf(o.createdAt); if (d) d.orders += 1; }
        for (const d of daily) d.net = money(d.sales - d.refunds);

        // Galle ka milaan: har tareeke se kitna aaya, kitna wapas gaya
        const payments = groupBy(
            [...bills, ...refunds],
            (x) => x.method_code,
            (x) => ({ code: x.method_code, name: x.method_name, bills: 0, sales: 0, refunds: 0 }),
            (g, x) => { if (x.paid_at) addBill(g, x); else g.refunds = money(g.refunds + Number(x.amount)); },
        ).map((p) => ({ ...p, net: money(p.sales - p.refunds) }));

        return ResponseService.success(res, "Day report retrieved", {
            date,
            to,
            days,
            today: dayKey(),
            timezone: BUSINESS_TZ,
            generatedAt: new Date(),
            summary: {
                // sales = bane hue bill, netSales = aaj diye refund ghatakar
                sales,
                refunds: refunded,
                netSales,
                discount: sumBy(bills, (b) => b.discount),
                previousSales: previous,
                // Pichhle din kuch nahi bika to % ka koi matlab nahi
                changePct: previous > 0 ? Math.round(((netSales - previous) / previous) * 1000) / 10 : null,
                bills: bills.length,
                averageBill: bills.length ? money(sales / bills.length) : 0,
                subtotal: sumBy(bills, (b) => b.subtotal),
                serviceCharge: sumBy(bills, (b) => b.service_charge),
                tax: sumBy(bills, (b) => b.tax),
                orders: valid.length,
                guests: new Set(valid.map((o) => o.fk_guest_id)).size,
                itemsSold: billedItems.reduce((s, i) => s + i.qty, 0),
                unpaidOrders: unpaid.length,
                unpaidAmount: sumBy(unpaid, amountOf),
                cancelledOrders: cancelled.length,
                cancelledAmount: sumBy(cancelled, amountOf),
            },
            payments,
            hourly,
            daily,
            dishes: groupBy(
                billedItems,
                (i) => `${i.fk_dish_id}|${i.fk_portion_id}|${i.dish_name}|${i.portion_label}`,
                (i) => ({ name: i.dish_name, portion: i.portion_label, veg: i.is_veg, qty: 0, sales: 0 }),
                addItem,
            ),
            categories: groupBy(
                billedItems,
                (i) => dishCategory.get(i.fk_dish_id) ?? "Other",
                (i) => ({ name: dishCategory.get(i.fk_dish_id) ?? "Other", qty: 0, sales: 0 }),
                addItem,
            ),
            tables: groupBy(bills, (b) => b.fk_table_id, (b) => ({ table: tableNo.get(b.fk_table_id) ?? 0, bills: 0, sales: 0 }), addBill),
            staff: groupBy(bills, (b) => b.fk_staff_id ?? 0, (b) => ({ name: collectedBy(b), bills: 0, sales: 0 }), addBill),
            feedback: {
                dishRatings: Number(ratings?.n ?? 0),
                averageDishRating: Number(ratings?.n ?? 0) ? Math.round(Number(ratings.avg) * 10) / 10 : null,
                complaints: complaints.map((c) => ({
                    id: c.pk_complaint_id, customer: c.customer_name || "Guest", category: c.category,
                    rating: c.rating, message: c.message, status: c.status, at: c.createdAt,
                })),
            },
            bills: bills.map((b) => ({
                billNo: b.bill_no, paidAt: b.paid_at, table: tableNo.get(b.fk_table_id) ?? 0,
                guest: b.guest_name || "Whole table", method: b.method_name, staff: collectedBy(b),
                orders: (b.orders ?? []).map((o) => orderLabel(o.order_no)),
                subtotal: Number(b.subtotal), discount: Number(b.discount), discountReason: b.discount_reason ?? "", serviceCharge: Number(b.service_charge), tax: Number(b.tax), total: Number(b.total),
            })),
            refunds: refunds.map((r) => ({
                billNo: r.bill?.bill_no ?? "", at: r.refunded_at, amount: Number(r.amount), method: r.method_name,
                reason: r.reason, staff: staffName.get(r.fk_staff_id) ?? "Removed staff",
            })),
            cancelledBills: allBills.filter((b) => b.is_void).map((b) => ({
                billNo: b.bill_no, paidAt: b.paid_at, table: tableNo.get(b.fk_table_id) ?? 0, total: Number(b.total),
                reason: b.void_reason ?? "", note: b.correction_note ?? "",
            })),
            orders: orders.map((o) => ({
                id: orderLabel(o.order_no), createdAt: o.createdAt, table: tableNo.get(o.fk_table_id) ?? 0, guest: guestNameOf(o.guest),
                items: (o.items ?? []).map((i) => `${i.qty}x ${i.dish_name} (${i.portion_label})`).join(", "),
                amount: money(amountOf(o)),
                stage: stageLabel.get(o.status) ?? o.status,
                payment: o.is_void ? "cancelled" : o.fk_bill_id ? "paid" : "unpaid",
                cancelReason: o.is_void ? o.void_reason ?? "" : "",
            })),
        });
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

export { dayReport };
