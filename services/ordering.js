import { dbConnect } from "../config/db.config.js";
import ResponseService from "../utils/httpService.js";
import {
    hotelModel, dishModel, dishPortionModel, tableModel, tableSessionModel, guestModel, orderModel, orderItemModel,
} from "../model/index.js";
import { toInt, isBlank } from "../utils/hotelScope.js";
import { hotelStagesOf } from "../controller/hotelController.js";

const MAX_LINES = 40;
const MAX_QTY = 30;

export const cleanGuest = (g) => {
    const id = String(g?.id ?? "").trim();
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(id)) return null;
    const seat = toInt(g?.seat, null);
    return { id, name: String(g?.name ?? "").trim().slice(0, 60), seat: seat && seat > 0 && seat <= 50 ? seat : null };
};
export const cleanNote = (note) => (isBlank(note) ? null : String(note).trim().slice(0, 200));
export const cleanRequestId = (id) => (/^[A-Za-z0-9_-]{8,64}$/.test(String(id ?? "")) ? String(id) : null);

export const openSession = async (hotelId, tableId, t) => {
    await tableModel.findOne({ where: { pk_table_id: tableId }, transaction: t, lock: t.LOCK.UPDATE });
    const open = await tableSessionModel.findOne({ where: { fk_table_id: tableId, closed_at: null }, transaction: t });
    return open ?? tableSessionModel.create({ fk_hotel_id: hotelId, fk_table_id: tableId }, { transaction: t });
};

export const validateItems = async (hotelId, raw) => {
    if (!Array.isArray(raw) || !raw.length) return { error: [ResponseService.badRequest, "Your cart is empty"] };
    if (raw.length > MAX_LINES) return { error: [ResponseService.badRequest, `You can order at most ${MAX_LINES} different items at once`] };

    const wanted = new Map();
    for (const r of raw) {
        const dishId = toInt(r?.dish_id, null);
        const portionId = toInt(r?.portion_id, null);
        const qty = toInt(r?.qty, null);
        if (!dishId || !portionId || !qty || qty < 1 || qty > MAX_QTY) {
            return { error: [ResponseService.badRequest, `Every item needs a dish, a size and a quantity from 1 to ${MAX_QTY}`] };
        }
        const key = `${dishId}|${portionId}`;
        const prev = wanted.get(key);
        wanted.set(key, { dishId, portionId, qty: Math.min(MAX_QTY, (prev?.qty ?? 0) + qty) });
    }

    const dishes = await dishModel.findAll({
        where: { pk_dish_id: [...new Set([...wanted.values()].map((w) => w.dishId))], fk_hotel_id: hotelId, is_deleted: false, status: true },
    });
    const dishById = new Map(dishes.map((d) => [d.pk_dish_id, d]));
    const portions = await dishPortionModel.findAll({
        where: { pk_portion_id: [...new Set([...wanted.values()].map((w) => w.portionId))], is_deleted: false, status: true },
    });
    const portionById = new Map(portions.map((p) => [p.pk_portion_id, p]));

    const unavailable = [];
    const lines = [];
    for (const w of wanted.values()) {
        const dish = dishById.get(w.dishId);
        const portion = portionById.get(w.portionId);
        if (!dish || !portion || portion.fk_dish_id !== dish.pk_dish_id) {
            return { error: [ResponseService.badRequest, "Some items in your cart are no longer on the menu. Please refresh the menu"] };
        }
        if (!dish.is_available) unavailable.push(dish.dish_name);
        else lines.push({ dish, portion, qty: w.qty });
    }
    if (unavailable.length) {
        const names = [...new Set(unavailable)].join(", ");
        return { error: [ResponseService.conflict, `${names} ${unavailable.length > 1 ? "are" : "is"} currently unavailable. Please remove ${unavailable.length > 1 ? "them" : "it"} from your cart`] };
    }
    return { lines };
};

export const findOrderFull = (where) => orderModel.findOne({
    where, include: [{ model: orderItemModel, as: "items" }, { model: guestModel, as: "guest" }],
});

const itemRows = (orderId, lines) => lines.map((l) => ({
    fk_order_id: orderId,
    fk_dish_id: l.dish.pk_dish_id,
    fk_portion_id: l.portion.pk_portion_id,
    dish_name: l.dish.dish_name,
    portion_label: l.portion.portion_label,
    price: l.portion.price,
    qty: l.qty,
    is_veg: l.dish.is_veg,
}));

/** Order banao (guest ke phone se ya staff ke haath se, dono yahin se). lines = validateItems ka result */
export const createOrder = async ({ hotelId, table, guest, lines, note, requestId = null, viaQr = false, staffId = null, geo = { state: "na", distance: null } }) => {
    const stages = await hotelStagesOf(hotelId, false);
    const initialStage = stages.find((s) => s.is_initial)?.stage_key ?? stages[0]?.stage_key ?? "placed";

    const orderId = await dbConnect.transaction(async (t) => {
        const session = await openSession(hotelId, table.pk_table_id, t);

        let g = await guestModel.findOne({ where: { fk_session_id: session.pk_session_id, client_id: guest.id }, transaction: t });
        if (g) await g.update({ guest_name: guest.name || g.guest_name, seat: guest.seat ?? g.seat }, { transaction: t });
        else g = await guestModel.create({ fk_session_id: session.pk_session_id, client_id: guest.id, guest_name: guest.name, seat: guest.seat }, { transaction: t });

        const round = (await orderModel.count({ where: { fk_session_id: session.pk_session_id, fk_guest_id: g.pk_guest_id }, transaction: t })) + 1;
        const h = await hotelModel.findOne({ where: { pk_hotel_id: hotelId }, transaction: t, lock: t.LOCK.UPDATE });
        const orderNo = h.order_seq + 1;
        await h.update({ order_seq: orderNo }, { transaction: t });

        const order = await orderModel.create({
            order_no: orderNo, fk_hotel_id: hotelId, fk_table_id: table.pk_table_id, fk_session_id: session.pk_session_id,
            fk_guest_id: g.pk_guest_id, round, note, status: initialStage, status_at: new Date(), via_qr: viaQr,
            client_request_id: requestId, geo_state: geo.state, geo_distance_m: geo.distance, fk_staff_id: staffId,
        }, { transaction: t });
        await orderItemModel.bulkCreate(itemRows(order.pk_order_id, lines), { transaction: t });
        return order.pk_order_id;
    });
    return findOrderFull({ pk_order_id: orderId });
};

/**
 * Order ko lock karke change karo. Guest cancel kare aur usi pal kitchen start kare, to dono me se ek hi chalega.
 * check(order) error message lautaye to kuch nahi badalta. Return: { order } ya { error }
 */
export const changeOrder = (where, check, apply) => dbConnect.transaction(async (t) => {
    const order = await orderModel.findOne({ where, transaction: t, lock: t.LOCK.UPDATE });
    if (!order) return { error: "Order not found" };
    const error = check(order);
    if (error) return { error };
    await apply(order, t);
    return { order };
});

export const replaceItems = async (orderId, lines, t) => {
    await orderItemModel.destroy({ where: { fk_order_id: orderId }, transaction: t });
    await orderItemModel.bulkCreate(itemRows(orderId, lines), { transaction: t });
};
