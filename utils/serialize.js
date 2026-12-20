import { Op } from "sequelize";
import { orderModel, orderItemModel, guestModel, billModel, alertModel, tableModel, tableSessionModel, refundModel } from "../model/index.js";
import { money } from "./hotelScope.js";
import { startOfToday } from "./businessDay.js";

export const orderLabel = (no) => `BYO-${no}`;

const lineDto = (i) => ({
    id: String(i.fk_dish_id),
    p: String(i.fk_portion_id),
    name: i.dish_name,
    portion: i.portion_label,
    price: Number(i.price),
    qty: i.qty,
    veg: i.is_veg,
});

/** Guest ka public (secret nahi) id. client_id hi guest ka "password" hai, wo dusre guests ko kabhi nahi jata */
export const publicGuestId = (pk) => (pk ? `p${pk}` : "");

/**
 * Customer view ke liye guest: apna ho to apna client_id (usko pata hi hai), dusre ka ho to sirf public id.
 * viewer = { clientId } (public table screen). viewer na ho = staff view, purana format.
 */
const guestOut = (o, viewer) => {
    const g = { id: o.guest?.client_id ?? "", name: o.guest?.guest_name ?? "", seat: o.guest?.seat ?? null };
    if (!viewer) return { guest: g };
    const mine = !!viewer.clientId && o.guest?.client_id === viewer.clientId;
    return { guest: { ...g, id: mine ? viewer.clientId : publicGuestId(o.guest?.pk_guest_id ?? o.fk_guest_id), pid: o.guest?.pk_guest_id ?? o.fk_guest_id ?? null }, mine };
};

/** Order -> customer/counter screens ka format. `id` dikhne wala number (BYO-1042), `pk` asli id */
export const orderDto = (o, tableNo, billNo = null, viewer = null) => ({
    pk: o.pk_order_id,
    id: orderLabel(o.order_no),
    table: tableNo,
    session: o.fk_session_id,
    round: o.round,
    createdAt: new Date(o.createdAt).getTime(),
    lines: (o.items ?? []).map(lineDto),
    note: o.note ?? "",
    ...guestOut(o, viewer),
    status: o.status,
    statusAt: new Date(o.status_at).getTime(),
    paidBill: billNo || undefined,
    viaQr: o.via_qr,
    byStaff: !!o.fk_staff_id,
    seen: !!o.seen_at,
    geo: o.geo_state ?? "na",
    geoDistance: o.geo_distance_m ?? null,
    voided: !!o.is_void,
    voidReason: o.void_reason ?? "",
});

/** Ek hi dish + size ki lines jod do */
export const mergeLines = (orders) => {
    const merged = new Map();
    for (const o of orders) {
        for (const l of o.items ?? []) {
            const key = `${l.fk_dish_id}|${l.fk_portion_id}`;
            const prev = merged.get(key);
            if (prev) prev.qty += l.qty;
            else merged.set(key, lineDto(l));
        }
    }
    return [...merged.values()];
};

/** Chhoot pehle ghatti hai, phir bachi rakam par service charge aur tax */
export const totalsOf = (subtotal, rate, serviceRate = 0, discount = 0) => {
    const sub = money(subtotal);
    const off = money(Math.min(discount, sub));
    const net = money(sub - off);
    const serviceCharge = money(net * Number(serviceRate || 0));
    const tax = money((net + serviceCharge) * Number(rate || 0));
    return { subtotal: sub, discount: off, serviceCharge, tax, total: money(net + serviceCharge + tax) };
};

const receiptGuest = (b, clientIdOf, viewer) => {
    const clientId = b.fk_guest_id ? clientIdOf(b.fk_guest_id) : null;
    if (!viewer) return { guestId: clientId };
    const mine = !!viewer.clientId && !!clientId && clientId === viewer.clientId;
    return { guestId: b.fk_guest_id ? (mine ? viewer.clientId : publicGuestId(b.fk_guest_id)) : null, mine };
};

export const receiptDto = (b, tableNo, orders, clientIdOf, viewer = null) => ({
    pk: b.pk_bill_id,
    billNo: b.bill_no,
    table: tableNo,
    session: b.fk_session_id,
    ...receiptGuest(b, clientIdOf, viewer),
    guestName: b.guest_name,
    orderIds: orders.map((o) => orderLabel(o.order_no)),
    paidAt: new Date(b.paid_at).getTime(),
    method: b.method_code,
    methodName: b.method_name,
    taxLabel: b.tax_label || "GST",
    lines: mergeLines(orders),
    discountReason: b.discount_reason ?? "",
    refunded: Number(b.refunded_amount || 0),
    totals: {
        subtotal: Number(b.subtotal),
        discount: Number(b.discount || 0),
        serviceCharge: Number(b.service_charge || 0),
        tax: Number(b.tax),
        total: Number(b.total),
    },
});

/**
 * Live snapshot. sessionIds = jin sessions ke orders chahiye. sinceDay = aaj ke bills bhi (sales ke liye).
 * Customer ke liye ek table, staff ke liye poora hotel.
 */
export const snapshot = async ({ hotelId, tableIds = null, includeTodayBills = false, viewer = null }) => {
    const tableWhere = { fk_hotel_id: hotelId, is_deleted: false };
    if (tableIds) tableWhere.pk_table_id = tableIds;
    const tables = await tableModel.findAll({ where: tableWhere });
    const tableNo = new Map(tables.map((t) => [t.pk_table_id, t.table_number]));

    const sessions = await tableSessionModel.findAll({
        where: { fk_hotel_id: hotelId, closed_at: null, fk_table_id: [...tableNo.keys()] },
    });
    const sessionByTable = {};
    for (const s of sessions) sessionByTable[tableNo.get(s.fk_table_id)] = s.pk_session_id;
    const sessionIds = sessions.map((s) => s.pk_session_id);

    const orders = sessionIds.length
        ? await orderModel.findAll({
            where: { fk_session_id: sessionIds },
            include: [{ model: orderItemModel, as: "items" }, { model: guestModel, as: "guest" }],
            order: [["pk_order_id", "ASC"]],
        })
        : [];

    const billWhere = includeTodayBills
        ? { fk_hotel_id: hotelId, is_void: false, [Op.or]: [{ fk_session_id: sessionIds }, { paid_at: { [Op.gte]: startOfToday() } }] }
        : { fk_hotel_id: hotelId, is_void: false, fk_session_id: sessionIds };
    const bills = sessionIds.length || includeTodayBills ? await billModel.findAll({ where: billWhere, order: [["pk_bill_id", "ASC"]] }) : [];
    const billNoById = new Map(bills.map((b) => [b.pk_bill_id, b.bill_no]));

    // Bills ke orders (aaj ke purane sessions ke bhi)
    const billOrders = bills.length
        ? await orderModel.findAll({
            where: { fk_bill_id: bills.map((b) => b.pk_bill_id) },
            include: [{ model: orderItemModel, as: "items" }],
        })
        : [];
    const ordersByBill = new Map();
    for (const o of billOrders) ordersByBill.set(o.fk_bill_id, [...(ordersByBill.get(o.fk_bill_id) ?? []), o]);

    const guestIds = [...new Set(bills.map((b) => b.fk_guest_id).filter(Boolean))];
    const guests = guestIds.length ? await guestModel.findAll({ where: { pk_guest_id: guestIds } }) : [];
    const clientIds = new Map(guests.map((g) => [g.pk_guest_id, g.client_id]));

    const alerts = await alertModel.findAll({
        where: { fk_hotel_id: hotelId, is_done: false, fk_table_id: [...tableNo.keys()] },
        order: [["pk_alert_id", "ASC"]],
    });

    // Aaj wapas kiya paisa, taaki counter ki "aaj ki bikri" report se mile
    const todayRefunds = includeTodayBills
        ? money((await refundModel.sum("amount", { where: { fk_hotel_id: hotelId, refunded_at: { [Op.gte]: startOfToday() } } })) || 0)
        : 0;

    return {
        todayRefunds,
        sessions: sessionByTable,
        orders: orders.map((o) => orderDto(o, tableNo.get(o.fk_table_id), billNoById.get(o.fk_bill_id), viewer)),
        receipts: bills.map((b) =>
            receiptDto(b, tableNo.get(b.fk_table_id) ?? 0, ordersByBill.get(b.pk_bill_id) ?? [], (id) => clientIds.get(id) ?? null, viewer)),
        alerts: alerts.map((a) => ({
            id: String(a.pk_alert_id),
            type: a.type,
            table: tableNo.get(a.fk_table_id),
            guestName: a.guest_name,
            at: new Date(a.createdAt).getTime(),
            done: false,
        })),
    };
};

/**
 * Customer ki purani history (table clear hone ke baad bhi): is phone (client_id) ne is hotel me jahan-jahan
 * khaya, wahan ke paid bills. Apna bill + us table ka "whole table" bill (jo usne saath me bhara).
 * client_id sirf us phone ke paas hota hai (doosre guests ko kabhi nahi dikhta), wahi yahan saboot hai.
 */
export const guestHistory = async ({ hotelId, clientId, limit = 50 }) => {
    const guests = await guestModel.findAll({
        where: { client_id: clientId },
        include: [{ model: tableSessionModel, as: "session", attributes: ["pk_session_id", "fk_hotel_id"], where: { fk_hotel_id: hotelId }, required: true }],
        attributes: ["pk_guest_id", "fk_session_id"],
    });
    if (!guests.length) return [];
    const myGuestIds = guests.map((g) => g.pk_guest_id);
    const sessionIds = [...new Set(guests.map((g) => g.fk_session_id))];

    const bills = await billModel.findAll({
        where: {
            fk_hotel_id: hotelId,
            is_void: false,
            fk_session_id: sessionIds,
            [Op.or]: [{ fk_guest_id: myGuestIds }, { fk_guest_id: null }],
        },
        order: [["paid_at", "DESC"]],
        limit,
    });
    if (!bills.length) return [];

    const tables = await tableModel.findAll({ where: { pk_table_id: [...new Set(bills.map((b) => b.fk_table_id))] }, attributes: ["pk_table_id", "table_number"] });
    const tableNo = new Map(tables.map((t) => [t.pk_table_id, t.table_number]));
    const billOrders = await orderModel.findAll({
        where: { fk_bill_id: bills.map((b) => b.pk_bill_id) },
        include: [{ model: orderItemModel, as: "items" }],
    });
    const ordersByBill = new Map();
    for (const o of billOrders) ordersByBill.set(o.fk_bill_id, [...(ordersByBill.get(o.fk_bill_id) ?? []), o]);
    const viewer = { clientId };
    const mine = new Set(myGuestIds);
    return bills.map((b) => receiptDto(b, tableNo.get(b.fk_table_id) ?? 0, ordersByBill.get(b.pk_bill_id) ?? [], (id) => (mine.has(id) ? clientId : null), viewer));
};
