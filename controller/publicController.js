import crypto from "crypto";
import { Op } from "sequelize";
import { dbConnect } from "../config/db.config.js";
import ResponseService from "../utils/httpService.js";
import {
    hotelModel, categoryModel, dishModel, dishPortionModel, tableModel, tableSessionModel,
    guestModel, orderModel, orderItemModel, paymentMethodModel, alertModel,
    complaintModel, supportTicketModel, dishRatingModel,
} from "../model/index.js";
import { toInt, isBlank } from "../utils/hotelScope.js";
import { hotelDto, hotelStagesOf, stageDto } from "./hotelController.js";
import { methodDto } from "./paymentMethodController.js";
import { snapshot, orderDto } from "../utils/serialize.js";
import { payBill, guestLabel } from "../services/billing.js";
import { notifyNewOrder, notifyAlert } from "../services/push.js";
import { emitHotelUpdate, subscribeTable } from "../services/events.js";
import { getPlatformConfig } from "../model/platformConfigModel.js";

const UPLOAD_DIR = "uploads";
const MAX_LINES = 40;
const MAX_QTY = 30;

const envRequireQr = () => String(process.env.REQUIRE_QR_TOKEN ?? "true").toLowerCase() !== "false";
const envCustomerPay = () => String(process.env.ALLOW_CUSTOMER_PAY ?? "false").toLowerCase() === "true";

const sameToken = (a, b) => {
    const x = Buffer.from(String(a ?? ""));
    const y = Buffer.from(String(b ?? ""));
    return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** Hotel + table dhoondo aur QR ka secret check karo. Galat ho to { error: [fn, message] } */
const resolveTable = async (slug, number, token, { needTable = true } = {}) => {
    const hotel = await hotelModel.findOne({ where: { hotel_slug: String(slug), is_deleted: false } });
    if (!hotel) return { error: [ResponseService.notFound, "Hotel not found"] };
    if (hotel.is_active === false) return { error: [ResponseService.forbidden, "This hotel is currently unavailable"] };
    if (!needTable) return { hotel };

    const n = toInt(number, null);
    if (!n) return { error: [ResponseService.badRequest, "Table number is required"] };
    const table = await tableModel.findOne({ where: { fk_hotel_id: hotel.pk_hotel_id, table_number: n, is_deleted: false, status: true } });
    if (!table) return { error: [ResponseService.notFound, `Table ${n} does not exist at this hotel`] };

    const checkQr = envRequireQr() && hotel.require_qr_token !== false;
    if (checkQr && !sameToken(token, table.qr_token)) {
        return { error: [ResponseService.forbidden, "This QR code is no longer valid. Please scan the QR on your table again"] };
    }
    return { hotel, table };
};

const metersBetween = (la1, lo1, la2, lo2) => {
    const R = 6371000, rad = (d) => (d * Math.PI) / 180;
    const a = Math.sin(rad(la2 - la1) / 2) ** 2 + Math.cos(rad(la1)) * Math.cos(rad(la2)) * Math.sin(rad(lo2 - lo1) / 2) ** 2;
    return Math.round(2 * R * Math.asin(Math.sqrt(a)));
};

const checkGeo = (hotel, geo) => {
    if (hotel.geo_mode === "off" || hotel.latitude === null || hotel.longitude === null) return { state: "na", distance: null };
    const la = Number(geo?.lat), lo = Number(geo?.lng);
    if (!geo || !Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) {
        return {
            state: "unknown", distance: null,
            blocked: hotel.geo_mode === "block" ? "Please allow location access so we can confirm you are at the hotel, then place your order again" : null,
        };
    }
    const acc = Math.min(Math.max(Number(geo.acc) || 0, 0), 100);
    const distance = metersBetween(la, lo, Number(hotel.latitude), Number(hotel.longitude));
    if (distance <= hotel.geo_radius_m + acc) return { state: "ok", distance };
    return {
        state: "outside", distance,
        blocked: hotel.geo_mode === "block" ? "You seem to be away from the hotel. Orders can only be placed from inside. Please ask the staff for help" : null,
    };
};

const portionOut = (p) => ({ id: String(p.pk_portion_id), label: p.portion_label, price: Number(p.price) });

/** Public Hotel Directory (sorted by rating high-to-low by default) */
const hotelsList = async (req, res) => {
    try {
        const q = String(req.query.q ?? "").trim();
        const city = String(req.query.city ?? "").trim();
        const sort = String(req.query.sort ?? "rating");
        const where = { is_deleted: false, is_active: true };
        if (q) {
            where[Op.or] = [
                { hotel_name: { [Op.iLike]: `%${q}%` } },
                { city: { [Op.iLike]: `%${q}%` } },
                { hotel_address: { [Op.iLike]: `%${q}%` } },
                { tagline: { [Op.iLike]: `%${q}%` } },
            ];
        }
        if (city) where.city = { [Op.iLike]: `%${city}%` };

        const order = sort === "name"
            ? [["hotel_name", "ASC"]]
            : [["google_rating", "DESC"], ["google_reviews_count", "DESC"], ["pk_hotel_id", "ASC"]];

        const hotels = await hotelModel.findAll({ where, order, limit: 100 });
        const ids = hotels.map((h) => h.pk_hotel_id);
        const dishCounts = new Map();
        if (ids.length) {
            const dishes = await dishModel.findAll({ where: { fk_hotel_id: ids, is_deleted: false, status: true }, attributes: ["fk_hotel_id"] });
            for (const d of dishes) dishCounts.set(d.fk_hotel_id, (dishCounts.get(d.fk_hotel_id) ?? 0) + 1);
        }

        const list = hotels.map((h) => ({
            ...hotelDto(h),
            dish_count: dishCounts.get(h.pk_hotel_id) ?? 0,
        }));
        return ResponseService.success(res, "Hotels retrieved", list);
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

const buildHotelPayload = async (hotel) => {
    const hotelId = hotel.pk_hotel_id;
    const [categories, tables, methods, stages] = await Promise.all([
        categoryModel.findAll({ where: { fk_hotel_id: hotelId, is_deleted: false, status: true }, order: [["sort_order", "ASC"], ["pk_category_id", "ASC"]] }),
        tableModel.findAll({ where: { fk_hotel_id: hotelId, is_deleted: false, status: true }, attributes: ["table_number", "table_label", "seats"], order: [["table_number", "ASC"]] }),
        paymentMethodModel.findAll({ where: { fk_hotel_id: hotelId, is_deleted: false, status: true }, order: [["sort_order", "ASC"], ["pk_method_id", "ASC"]] }),
        hotelStagesOf(hotelId, false),
    ]);

    const dishes = await dishModel.findAll({
        where: { fk_hotel_id: hotelId, is_deleted: false, status: true, fk_category_id: categories.map((c) => c.pk_category_id) },
        order: [["pk_dish_id", "ASC"]],
    });
    const portions = dishes.length
        ? await dishPortionModel.findAll({
            where: { fk_dish_id: dishes.map((d) => d.pk_dish_id), is_deleted: false, status: true },
            order: [["sort_order", "ASC"], ["pk_portion_id", "ASC"]],
        })
        : [];
    const byDish = new Map();
    for (const p of portions) byDish.set(p.fk_dish_id, [...(byDish.get(p.fk_dish_id) ?? []), p]);

    return {
        hotel: hotelDto(hotel),
        stages: stages.map(stageDto),
        categories: categories.map((c) => ({ id: String(c.pk_category_id), name: c.category_name, blurb: c.blurb ?? "" })),
        dishes: dishes
            .filter((d) => (byDish.get(d.pk_dish_id) ?? []).length > 0)
            .map((d) => ({
                id: String(d.pk_dish_id),
                name: d.dish_name,
                desc: d.description ?? "",
                category: String(d.fk_category_id),
                veg: d.is_veg,
                rating: Number(d.rating),
                votes: d.votes,
                minutes: d.prep_minutes,
                spicy: d.spicy_level,
                bestseller: d.is_bestseller,
                available: d.is_available,
                portions: byDish.get(d.pk_dish_id).map(portionOut),
                image: d.image_url ? `/${UPLOAD_DIR}/${d.image_url}` : (d.illustration || ""),
            })),
        tables: tables.map((t) => ({ number: t.table_number, name: t.table_label ?? "", seats: t.seats })),
        payment_methods: methods.map(methodDto),
        settings: {
            customerPay: !!hotel.allow_customer_pay || envCustomerPay(),
            requireQr: envRequireQr() && hotel.require_qr_token !== false,
            customerEdit: hotel.allow_customer_edit !== false,
            customerCancel: hotel.allow_customer_cancel !== false,
            customerTableSwitch: hotel.allow_customer_table_switch !== false,
            defaultLang: hotel.default_lang || "en",
        },
    };
};

/** Customer ka menu + dynamic stages + theme + settings */
const menu = async (req, res) => {
    try {
        const hotel = await hotelModel.findOne({ where: { hotel_slug: req.params.slug, is_deleted: false } });
        if (!hotel) return ResponseService.notFound(res, "Hotel not found");
        if (hotel.is_active === false) return ResponseService.forbidden(res, "This hotel is currently paused");
        return ResponseService.success(res, "Menu retrieved successfully", await buildHotelPayload(hotel));
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

/** Is table ke orders, bills, alerts */
const tableState = async (req, res) => {
    try {
        const { hotel, table, error } = await resolveTable(req.params.slug, req.params.number, req.query.k);
        if (error) return error[0](res, error[1]);
        const data = await snapshot({ hotelId: hotel.pk_hotel_id, tableIds: [table.pk_table_id] });
        return ResponseService.success(res, "Success", data);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const cleanGuest = (g) => {
    const id = String(g?.id ?? "").trim();
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(id)) return null;
    const seat = toInt(g?.seat, null);
    return { id, name: String(g?.name ?? "").trim().slice(0, 60), seat: seat && seat > 0 && seat <= 50 ? seat : null };
};

export const openSession = async (hotelId, tableId, t) => {
    await tableModel.findOne({ where: { pk_table_id: tableId }, transaction: t, lock: t.LOCK.UPDATE });
    const open = await tableSessionModel.findOne({ where: { fk_table_id: tableId, closed_at: null }, transaction: t });
    return open ?? tableSessionModel.create({ fk_hotel_id: hotelId, fk_table_id: tableId }, { transaction: t });
};

const validateItems = async (hotelId, raw) => {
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

const placeOrder = async (req, res) => {
    try {
        const { hotel, table, error } = await resolveTable(req.params.slug, req.body.table, req.body.k);
        if (error) return error[0](res, error[1]);

        const guest = cleanGuest(req.body.guest);
        if (!guest) return ResponseService.badRequest(res, "Guest id is missing. Please reload the page");

        const requestId = /^[A-Za-z0-9_-]{8,64}$/.test(String(req.body.request_id ?? "")) ? String(req.body.request_id) : null;
        const findOrder = (where) => orderModel.findOne({
            where, include: [{ model: orderItemModel, as: "items" }, { model: guestModel, as: "guest" }],
        });
        if (requestId) {
            const again = await findOrder({ fk_hotel_id: hotel.pk_hotel_id, client_request_id: requestId });
            if (again) return ResponseService.success(res, "Order already received", orderDto(again, table.table_number));
        }

        const geo = checkGeo(hotel, req.body.geo);
        if (geo.blocked) return ResponseService.forbidden(res, geo.blocked);

        const hotelId = hotel.pk_hotel_id;
        const validated = await validateItems(hotelId, req.body.items);
        if (validated.error) return validated.error[0](res, validated.error[1]);
        const { lines } = validated;

        const stages = await hotelStagesOf(hotelId, false);
        const initialStage = stages.find((s) => s.is_initial)?.stage_key ?? stages[0]?.stage_key ?? "placed";
        const note = isBlank(req.body.note) ? null : String(req.body.note).trim().slice(0, 200);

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
                fk_guest_id: g.pk_guest_id, round, note, status: initialStage, status_at: new Date(), via_qr: !!req.body.k,
                client_request_id: requestId, geo_state: geo.state, geo_distance_m: geo.distance,
            }, { transaction: t });

            await orderItemModel.bulkCreate(lines.map((l) => ({
                fk_order_id: order.pk_order_id,
                fk_dish_id: l.dish.pk_dish_id,
                fk_portion_id: l.portion.pk_portion_id,
                dish_name: l.dish.dish_name,
                portion_label: l.portion.portion_label,
                price: l.portion.price,
                qty: l.qty,
                is_veg: l.dish.is_veg,
            })), { transaction: t });
            return order.pk_order_id;
        });

        const order = await findOrder({ pk_order_id: orderId });
        const gName = guestLabel(order.guest);
        void notifyNewOrder(hotelId, order, table.table_number, gName, geo.state);
        emitHotelUpdate(hotelId, table.table_number, "order_placed");
        return ResponseService.created(res, "Order placed", orderDto(order, table.table_number));
    } catch (e) {
        if (e.name === "SequelizeUniqueConstraintError" && req.body?.request_id) {
            const hotel = await hotelModel.findOne({ where: { hotel_slug: String(req.params.slug) } });
            const again = hotel && await orderModel.findOne({
                where: { fk_hotel_id: hotel.pk_hotel_id, client_request_id: String(req.body.request_id) },
                include: [{ model: orderItemModel, as: "items" }, { model: guestModel, as: "guest" }],
            });
            if (again) {
                const t = await tableModel.findOne({ where: { pk_table_id: again.fk_table_id } });
                return ResponseService.success(res, "Order already received", orderDto(again, t?.table_number ?? 0));
            }
        }
        return ResponseService.error(res, e.message);
    }
};

/** Customer edits their own order while it is in an editable stage */
const updateGuestOrder = async (req, res) => {
    try {
        const orderPk = toInt(req.params.id, null);
        if (!orderPk) return ResponseService.badRequest(res, "Valid order id is required");

        const { hotel, table, error } = await resolveTable(req.params.slug, req.body.table, req.body.k);
        if (error) return error[0](res, error[1]);
        if (hotel.allow_customer_edit === false) return ResponseService.forbidden(res, "Order editing is disabled by this hotel");

        const guestId = String(req.body.guest_id ?? "").trim();
        if (!guestId) return ResponseService.badRequest(res, "Guest id is required");

        const order = await orderModel.findOne({
            where: { pk_order_id: orderPk, fk_hotel_id: hotel.pk_hotel_id, fk_table_id: table.pk_table_id },
            include: [{ model: guestModel, as: "guest" }],
        });
        if (!order || order.guest?.client_id !== guestId) return ResponseService.notFound(res, "Order not found");
        if (order.is_void) return ResponseService.badRequest(res, "This order is already cancelled");
        if (order.fk_bill_id) return ResponseService.badRequest(res, "This order is already billed");

        const stages = await hotelStagesOf(hotel.pk_hotel_id, false);
        const curStage = stages.find((s) => s.stage_key === order.status);
        const canEdit = curStage ? curStage.customer_editable : order.status === "placed";
        if (!canEdit) return ResponseService.badRequest(res, "Kitchen has already started this order, so it cannot be edited now");

        const validated = await validateItems(hotel.pk_hotel_id, req.body.items);
        if (validated.error) return validated.error[0](res, validated.error[1]);
        const note = req.body.note !== undefined ? (isBlank(req.body.note) ? null : String(req.body.note).trim().slice(0, 200)) : order.note;

        await dbConnect.transaction(async (t) => {
            await order.update({ note }, { transaction: t });
            await orderItemModel.destroy({ where: { fk_order_id: order.pk_order_id }, transaction: t });
            await orderItemModel.bulkCreate(validated.lines.map((l) => ({
                fk_order_id: order.pk_order_id,
                fk_dish_id: l.dish.pk_dish_id,
                fk_portion_id: l.portion.pk_portion_id,
                dish_name: l.dish.dish_name,
                portion_label: l.portion.portion_label,
                price: l.portion.price,
                qty: l.qty,
                is_veg: l.dish.is_veg,
            })), { transaction: t });
        });

        const fresh = await orderModel.findOne({
            where: { pk_order_id: order.pk_order_id },
            include: [{ model: orderItemModel, as: "items" }, { model: guestModel, as: "guest" }],
        });
        emitHotelUpdate(hotel.pk_hotel_id, table.table_number, "order_updated");
        return ResponseService.success(res, "Order updated", orderDto(fresh, table.table_number));
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

/** Customer cancels their own order while it is in an editable stage */
const cancelGuestOrder = async (req, res) => {
    try {
        const orderPk = toInt(req.params.id, null);
        if (!orderPk) return ResponseService.badRequest(res, "Valid order id is required");

        const { hotel, table, error } = await resolveTable(req.params.slug, req.body.table, req.body.k);
        if (error) return error[0](res, error[1]);
        if (hotel.allow_customer_cancel === false) return ResponseService.forbidden(res, "Order cancellation is disabled by this hotel");

        const guestId = String(req.body.guest_id ?? "").trim();
        if (!guestId) return ResponseService.badRequest(res, "Guest id is required");

        const order = await orderModel.findOne({
            where: { pk_order_id: orderPk, fk_hotel_id: hotel.pk_hotel_id, fk_table_id: table.pk_table_id },
            include: [{ model: guestModel, as: "guest" }],
        });
        if (!order || order.guest?.client_id !== guestId) return ResponseService.notFound(res, "Order not found");
        if (order.is_void) return ResponseService.success(res, "Order was already cancelled");
        if (order.fk_bill_id) return ResponseService.badRequest(res, "This order is already billed");

        const stages = await hotelStagesOf(hotel.pk_hotel_id, false);
        const curStage = stages.find((s) => s.stage_key === order.status);
        const canCancel = curStage ? curStage.customer_editable : order.status === "placed";
        if (!canCancel) return ResponseService.badRequest(res, "Kitchen has already started this order, so it cannot be cancelled now");

        const reason = String(req.body.reason ?? "").trim().slice(0, 120) || "Cancelled by guest";
        await order.update({ is_void: true, void_reason: reason });
        emitHotelUpdate(hotel.pk_hotel_id, table.table_number, "order_cancelled");
        return ResponseService.success(res, "Order cancelled");
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

/** Customer updates their own Name, Seat, or switches Table (if enabled by hotel) */
const updateGuestProfile = async (req, res) => {
    try {
        const { hotel, table, error } = await resolveTable(req.params.slug, req.body.table, req.body.k);
        if (error) return error[0](res, error[1]);

        const guest = cleanGuest(req.body.guest);
        if (!guest) return ResponseService.badRequest(res, "Guest id is required");

        const newTableNo = toInt(req.body.new_table, null);
        let targetTable = table;
        if (newTableNo && newTableNo !== table.table_number) {
            if (hotel.allow_customer_table_switch === false) {
                return ResponseService.forbidden(res, "Table switching is disabled by this hotel");
            }
            const nextT = await tableModel.findOne({ where: { fk_hotel_id: hotel.pk_hotel_id, table_number: newTableNo, is_deleted: false, status: true } });
            if (!nextT) return ResponseService.notFound(res, `Table ${newTableNo} does not exist`);
            targetTable = nextT;
        }

        await dbConnect.transaction(async (t) => {
            const curSession = await tableSessionModel.findOne({ where: { fk_table_id: table.pk_table_id, closed_at: null }, transaction: t });
            if (!curSession) return;
            const g = await guestModel.findOne({ where: { fk_session_id: curSession.pk_session_id, client_id: guest.id }, transaction: t });
            if (!g) return;

            await g.update({ guest_name: guest.name, seat: guest.seat }, { transaction: t });

            if (targetTable.pk_table_id !== table.pk_table_id) {
                const nextSession = await openSession(hotel.pk_hotel_id, targetTable.pk_table_id, t);
                let targetGuest = await guestModel.findOne({ where: { fk_session_id: nextSession.pk_session_id, client_id: guest.id }, transaction: t });
                if (!targetGuest) {
                    targetGuest = await guestModel.create({
                        fk_session_id: nextSession.pk_session_id,
                        client_id: guest.id,
                        guest_name: guest.name,
                        seat: guest.seat,
                    }, { transaction: t });
                } else {
                    await targetGuest.update({ guest_name: guest.name, seat: guest.seat }, { transaction: t });
                }
                await orderModel.update(
                    { fk_table_id: targetTable.pk_table_id, fk_session_id: nextSession.pk_session_id, fk_guest_id: targetGuest.pk_guest_id },
                    { where: { fk_session_id: curSession.pk_session_id, fk_guest_id: g.pk_guest_id, fk_bill_id: null }, transaction: t },
                );
            }
        });

        emitHotelUpdate(hotel.pk_hotel_id, table.table_number, "guest_updated");
        if (targetTable.pk_table_id !== table.pk_table_id) {
            emitHotelUpdate(hotel.pk_hotel_id, targetTable.table_number, "guest_updated");
        }
        return ResponseService.success(res, "Guest details updated", {
            table: targetTable.table_number,
            token: targetTable.pk_table_id !== table.pk_table_id ? targetTable.qr_token : req.body.k,
            guest,
        });
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const raiseAlert = async (req, res) => {
    try {
        const { hotel, table, error } = await resolveTable(req.params.slug, req.body.table, req.body.k);
        if (error) return error[0](res, error[1]);

        const type = req.body.type;
        if (!["waiter", "bill"].includes(type)) return ResponseService.badRequest(res, "type must be waiter or bill");

        const session = await tableSessionModel.findOne({ where: { fk_table_id: table.pk_table_id, closed_at: null } });
        const dup = await alertModel.findOne({ where: { fk_table_id: table.pk_table_id, type, is_done: false } });
        if (!dup) {
            const gName = String(req.body.guest_name ?? "").trim().slice(0, 60);
            await alertModel.create({
                fk_hotel_id: hotel.pk_hotel_id, fk_table_id: table.pk_table_id, fk_session_id: session?.pk_session_id ?? null,
                type, guest_name: gName,
            });
            void notifyAlert(hotel.pk_hotel_id, type, table.table_number, gName);
            emitHotelUpdate(hotel.pk_hotel_id, table.table_number, "alert_raised");
        }
        return ResponseService.success(res, type === "bill" ? "The counter knows you are ready to pay" : "A waiter is on the way");
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const customerPay = async (req, res) => {
    try {
        const { hotel, table, error } = await resolveTable(req.params.slug, req.body.table, req.body.k);
        if (error) return error[0](res, error[1]);
        if (!hotel.allow_customer_pay && !envCustomerPay()) return ResponseService.forbidden(res, "Please pay at the counter");

        const scope = req.body.scope === "table" ? null : String(req.body.guest_id ?? "");
        if (scope !== null && !scope) return ResponseService.badRequest(res, "Guest id is required");

        const result = await payBill({ hotelId: hotel.pk_hotel_id, tableId: table.pk_table_id, guestClientId: scope, methodCode: req.body.method, staffId: null });
        if (result.error) return ResponseService.badRequest(res, result.error);
        emitHotelUpdate(hotel.pk_hotel_id, table.table_number, "bill_paid");
        return ResponseService.created(res, "Payment received", result.receipt);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

export const syncHotelRating = async (hotelId) => {
    const rated = await complaintModel.findAll({
        where: { fk_hotel_id: hotelId, rating: { [Op.ne]: null } },
        attributes: ["rating"],
    });
    if (!rated.length) return;
    const sum = rated.reduce((s, r) => s + Number(r.rating), 0);
    const avg = Math.round((sum / rated.length) * 10) / 10;
    await hotelModel.update(
        { google_rating: avg, google_reviews_count: rated.length },
        { where: { pk_hotel_id: hotelId } },
    );
};

// ---------- Customer Complaints & Public Support ----------
const raiseComplaint = async (req, res) => {
    try {
        const hotel = await hotelModel.findOne({ where: { hotel_slug: String(req.params.slug), is_deleted: false } });
        if (!hotel) return ResponseService.notFound(res, "Hotel not found");

        const message = String(req.body.message ?? "").trim();
        if (!message) return ResponseService.badRequest(res, "Please describe your feedback or complaint");

        const tableNo = toInt(req.body.table, null);
        const table = tableNo ? await tableModel.findOne({ where: { fk_hotel_id: hotel.pk_hotel_id, table_number: tableNo, is_deleted: false } }) : null;
        const rating = toInt(req.body.rating, null);
        const validRating = rating && rating >= 1 && rating <= 5 ? rating : null;

        const row = await complaintModel.create({
            fk_hotel_id: hotel.pk_hotel_id,
            fk_table_id: table?.pk_table_id ?? null,
            fk_order_id: toInt(req.body.order_id, null),
            client_id: isBlank(req.body.client_id) ? null : String(req.body.client_id).trim().slice(0, 64),
            customer_name: isBlank(req.body.customer_name) ? "Guest" : String(req.body.customer_name).trim().slice(0, 80),
            customer_phone: isBlank(req.body.customer_phone) ? null : String(req.body.customer_phone).trim().slice(0, 20),
            category: String(req.body.category || "other").slice(0, 30),
            rating: validRating,
            message: message.slice(0, 1500),
            status: "open",
        });
        if (validRating) await syncHotelRating(hotel.pk_hotel_id);
        return ResponseService.created(res, "Feedback submitted", row);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const rateDishes = async (req, res) => {
    try {
        const hotel = await hotelModel.findOne({ where: { hotel_slug: String(req.params.slug), is_deleted: false } });
        if (!hotel) return ResponseService.notFound(res, "Hotel not found");
        if (hotel.is_active === false) return ResponseService.forbidden(res, "This hotel is currently unavailable");

        const clientId = String(req.body.client_id ?? "").trim();
        if (!/^[A-Za-z0-9_-]{6,64}$/.test(clientId)) return ResponseService.badRequest(res, "Valid client_id is required");

        const rawRatings = Array.isArray(req.body.ratings) ? req.body.ratings.slice(0, 40) : [];
        if (!rawRatings.length) return ResponseService.badRequest(res, "Select at least one dish rating");

        const dishIds = [...new Set(rawRatings.map((r) => toInt(r?.dish_id, null)).filter(Boolean))];
        const dishes = await dishModel.findAll({
            where: { pk_dish_id: dishIds, fk_hotel_id: hotel.pk_hotel_id, is_deleted: false },
        });
        const validIds = new Set(dishes.map((d) => d.pk_dish_id));
        const updated = [];

        for (const r of rawRatings) {
            const dishId = toInt(r?.dish_id, null);
            const score = toInt(r?.rating, null);
            if (!dishId || !validIds.has(dishId) || !score || score < 1 || score > 5) continue;

            const existing = await dishRatingModel.findOne({ where: { fk_dish_id: dishId, client_id: clientId } });
            if (existing) await existing.update({ rating: score });
            else await dishRatingModel.create({ fk_hotel_id: hotel.pk_hotel_id, fk_dish_id: dishId, client_id: clientId, rating: score });

            const all = await dishRatingModel.findAll({ where: { fk_dish_id: dishId }, attributes: ["rating"] });
            const avg = Math.round((all.reduce((s, x) => s + Number(x.rating), 0) / all.length) * 10) / 10;
            await dishModel.update({ rating: avg, votes: all.length }, { where: { pk_dish_id: dishId } });
            updated.push({ dish_id: dishId, rating: avg, votes: all.length });
        }

        return ResponseService.success(res, "Thank you for rating your dishes!", updated);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const streamEvents = async (req, res) => {
    try {
        const { hotel, table, error } = await resolveTable(req.params.slug, req.query.table, req.query.k);
        if (error) return error[0](res, error[1]);
        res.setHeader("Content-Type", "text/event-stream");
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("Connection", "keep-alive");
        res.flushHeaders?.();
        res.write(`event: connected\ndata: ${JSON.stringify({ table: table.table_number })}\n\n`);
        const unsubscribe = subscribeTable(hotel.pk_hotel_id, table.table_number, res);
        req.on("close", unsubscribe);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const myComplaints = async (req, res) => {
    try {
        const hotel = await hotelModel.findOne({ where: { hotel_slug: String(req.params.slug), is_deleted: false } });
        if (!hotel) return ResponseService.notFound(res, "Hotel not found");
        const clientId = String(req.query.client_id ?? "").trim();
        if (!clientId) return ResponseService.success(res, "Complaints retrieved", []);
        const rows = await complaintModel.findAll({
            where: { fk_hotel_id: hotel.pk_hotel_id, client_id: clientId },
            order: [["pk_complaint_id", "DESC"]],
            limit: 30,
        });
        return ResponseService.success(res, "Complaints retrieved", rows);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const createPublicSupport = async (req, res) => {
    try {
        const { contact_name, contact_info, subject, description, priority } = req.body;
        if (isBlank(contact_name) || isBlank(subject) || isBlank(description)) {
            return ResponseService.badRequest(res, "Name, subject and description are required");
        }
        const ticketNo = `SUP-${Date.now().toString().slice(-6)}`;
        const row = await supportTicketModel.create({
            ticket_no: ticketNo,
            source_type: "customer",
            contact_name: String(contact_name).trim().slice(0, 80),
            contact_info: isBlank(contact_info) ? null : String(contact_info).trim().slice(0, 120),
            subject: String(subject).trim().slice(0, 140),
            description: String(description).trim().slice(0, 2000),
            priority: ["low", "medium", "high"].includes(priority) ? priority : "medium",
            status: "open",
        });
        return ResponseService.created(res, "Support ticket submitted", row);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const platformConfig = async (req, res) => {
    try {
        return ResponseService.success(res, "Platform config retrieved", await getPlatformConfig());
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

export {
    platformConfig, hotelsList, menu, tableState, placeOrder,
    updateGuestOrder, cancelGuestOrder, updateGuestProfile,
    raiseAlert, customerPay, raiseComplaint, myComplaints, createPublicSupport,
    rateDishes, streamEvents,
};
