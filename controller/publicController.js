import crypto from "crypto";
import { Op, fn, col } from "sequelize";
import { dbConnect } from "../config/db.config.js";
import ResponseService from "../utils/httpService.js";
import {
    hotelModel, categoryModel, dishModel, dishPortionModel, tableModel, tableSessionModel,
    guestModel, orderModel, orderItemModel, paymentMethodModel, alertModel,
    complaintModel, supportTicketModel, dishRatingModel, planModel, demoRequestModel,
} from "../model/index.js";
import { toInt, isBlank } from "../utils/hotelScope.js";
import { cleanClientId } from "../utils/clientId.js";
import { hotelDto, hotelStagesOf, stageDto } from "./hotelController.js";
import { methodDto } from "./paymentMethodController.js";
import { snapshot, orderDto, guestHistory } from "../utils/serialize.js";
import {
    cleanGuest, cleanNote, cleanRequestId, validateItems, openSession, createOrder, findOrderFull, changeOrder, replaceItems,
} from "../services/ordering.js";
import { guestLabel } from "../services/billing.js";
import { notifyNewOrder, notifyAlert } from "../services/push.js";
import { emitHotelUpdate, subscribeTable } from "../services/events.js";
import { getPlatformConfig } from "../model/platformConfigModel.js";

import { UPLOAD_DIR } from "../config/uploads.js";

const envRequireQr = () => String(process.env.REQUIRE_QR_TOKEN ?? "true").toLowerCase() !== "false";
const COMPLAINT_FIELDS = ["pk_complaint_id", "category", "rating", "message", "status", "resolution_note", "createdAt"];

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
                image: d.image_url ? `/uploads/${d.image_url}` : (d.illustration || ""),
            })),
        tables: tables.map((t) => ({ number: t.table_number, name: t.table_label ?? "", seats: t.seats })),
        payment_methods: methods.map(methodDto),
        settings: {
            // Online payment band hai jab tak verified webhook wala payment gateway nahi lagta (customerPay dekho)
            customerPay: false,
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
        // Dusre guests ka client_id kabhi nahi bhejte. Apna client_id (query ?client_id= ya header X-Client-Id) do
        // to apne orders me guest.id = apna client_id aur mine=true aata hai
        const clientId = cleanClientId(req.query.client_id ?? req.get("x-client-id"));
        const data = await snapshot({ hotelId: hotel.pk_hotel_id, tableIds: [table.pk_table_id], viewer: { clientId } });
        return ResponseService.success(res, "Success", data);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const placeOrder = async (req, res) => {
    try {
        const { hotel, table, error } = await resolveTable(req.params.slug, req.body.table, req.body.k);
        if (error) return error[0](res, error[1]);

        const guest = cleanClientId(req.body.guest?.id) ? cleanGuest(req.body.guest) : null;
        if (!guest) return ResponseService.badRequest(res, "Guest id is missing. Please reload the page");
        const viewer = { clientId: guest.id };

        // Offline / retry: same request_id dobara aaye to wahi order lautao (DB me (hotel, request_id) unique hai)
        const requestId = cleanRequestId(req.body.request_id);
        if (requestId) {
            const again = await findOrderFull({ fk_hotel_id: hotel.pk_hotel_id, client_request_id: requestId });
            if (again && again.guest?.client_id !== guest.id) return ResponseService.conflict(res, "Please try placing the order again");
            if (again) return ResponseService.success(res, "Order already received", orderDto(again, table.table_number, null, viewer));
        }

        const geo = checkGeo(hotel, req.body.geo);
        if (geo.blocked) return ResponseService.forbidden(res, geo.blocked);

        const hotelId = hotel.pk_hotel_id;
        const validated = await validateItems(hotelId, req.body.items);
        if (validated.error) return validated.error[0](res, validated.error[1]);

        const order = await createOrder({
            hotelId, table, guest, lines: validated.lines, note: cleanNote(req.body.note), requestId, viaQr: !!req.body.k, geo,
        });
        const gName = guestLabel(order.guest);
        void notifyNewOrder(hotelId, order, table.table_number, gName, geo.state);
        emitHotelUpdate(hotelId, table.table_number, "order_placed");
        return ResponseService.created(res, "Order placed", orderDto(order, table.table_number, null, viewer));
    } catch (e) {
        if (e.name === "SequelizeUniqueConstraintError" && req.body?.request_id) {
            const hotel = await hotelModel.findOne({ where: { hotel_slug: String(req.params.slug) } });
            const again = hotel && await orderModel.findOne({
                where: { fk_hotel_id: hotel.pk_hotel_id, client_request_id: String(req.body.request_id) },
                include: [{ model: orderItemModel, as: "items" }, { model: guestModel, as: "guest" }],
            });
            const mineId = cleanClientId(req.body?.guest?.id);
            if (again && mineId && again.guest?.client_id === mineId) {
                const t = await tableModel.findOne({ where: { pk_table_id: again.fk_table_id } });
                return ResponseService.success(res, "Order already received", orderDto(again, t?.table_number ?? 0, null, { clientId: mineId }));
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

        const guestId = cleanClientId(req.body.guest_id);
        if (!guestId) return ResponseService.badRequest(res, "Guest id is required");

        const order = await orderModel.findOne({
            where: { pk_order_id: orderPk, fk_hotel_id: hotel.pk_hotel_id, fk_table_id: table.pk_table_id },
            include: [{ model: guestModel, as: "guest" }],
        });
        if (!order || order.guest?.client_id !== guestId) return ResponseService.notFound(res, "Order not found");
        const stages = await hotelStagesOf(hotel.pk_hotel_id, false);
        const canEdit = (o) => {
            const st = stages.find((x) => x.stage_key === o.status);
            return st ? st.customer_editable : o.status === "placed";
        };
        const blocked = (o) => o.is_void ? "This order is already cancelled"
            : o.fk_bill_id ? "This order is already billed"
            : canEdit(o) ? null : "Kitchen has already started this order, so it cannot be edited now";
        if (blocked(order)) return ResponseService.badRequest(res, blocked(order));

        const validated = await validateItems(hotel.pk_hotel_id, req.body.items);
        if (validated.error) return validated.error[0](res, validated.error[1]);
        const note = req.body.note !== undefined ? cleanNote(req.body.note) : order.note;

        const changed = await changeOrder({ pk_order_id: order.pk_order_id }, blocked, async (o, t) => {
            await o.update({ note }, { transaction: t });
            await replaceItems(o.pk_order_id, validated.lines, t);
        });
        if (changed.error) return ResponseService.badRequest(res, changed.error);

        const fresh = await findOrderFull({ pk_order_id: order.pk_order_id });
        emitHotelUpdate(hotel.pk_hotel_id, table.table_number, "order_updated");
        return ResponseService.success(res, "Order updated", orderDto(fresh, table.table_number, null, { clientId: guestId }));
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

        const guestId = cleanClientId(req.body.guest_id);
        if (!guestId) return ResponseService.badRequest(res, "Guest id is required");

        const order = await orderModel.findOne({
            where: { pk_order_id: orderPk, fk_hotel_id: hotel.pk_hotel_id, fk_table_id: table.pk_table_id },
            include: [{ model: guestModel, as: "guest" }],
        });
        if (!order || order.guest?.client_id !== guestId) return ResponseService.notFound(res, "Order not found");
        if (order.is_void) return ResponseService.success(res, "Order was already cancelled");

        const stages = await hotelStagesOf(hotel.pk_hotel_id, false);
        const reason = String(req.body.reason ?? "").trim().slice(0, 120) || "Cancelled by guest";
        const changed = await changeOrder({ pk_order_id: order.pk_order_id }, (o) => {
            if (o.fk_bill_id) return "This order is already billed";
            const st = stages.find((x) => x.stage_key === o.status);
            return (st ? st.customer_editable : o.status === "placed") ? null : "Kitchen has already started this order, so it cannot be cancelled now";
        }, (o, t) => o.update({ is_void: true, void_reason: reason }, { transaction: t }));
        if (changed.error) return ResponseService.badRequest(res, changed.error);
        emitHotelUpdate(hotel.pk_hotel_id, table.table_number, "order_cancelled");
        return ResponseService.success(res, "Order cancelled");
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

/**
 * Customer updates their own Name, Seat, or switches Table (if enabled by hotel).
 * Table badalne ke liye naye table ka QR token (new_table_token) bhi chahiye: guest ne wo QR scan kiya ho.
 * Server kabhi kisi dusre table ka token nahi lautata.
 */
const updateGuestProfile = async (req, res) => {
    try {
        const { hotel, table, error } = await resolveTable(req.params.slug, req.body.table, req.body.k);
        if (error) return error[0](res, error[1]);

        const guest = cleanClientId(req.body.guest?.id) ? cleanGuest(req.body.guest) : null;
        if (!guest) return ResponseService.badRequest(res, "Guest id is required");

        const newTableNo = toInt(req.body.new_table, null);
        let targetTable = table;
        if (newTableNo && newTableNo !== table.table_number) {
            if (hotel.allow_customer_table_switch === false) {
                return ResponseService.forbidden(res, "Table switching is disabled by this hotel");
            }
            const nextT = await tableModel.findOne({ where: { fk_hotel_id: hotel.pk_hotel_id, table_number: newTableNo, is_deleted: false, status: true } });
            if (!nextT) return ResponseService.notFound(res, `Table ${newTableNo} does not exist`);
            const checkQr = envRequireQr() && hotel.require_qr_token !== false;
            if (checkQr && !sameToken(req.body.new_table_token, nextT.qr_token)) {
                return ResponseService.forbidden(res, `Please scan the QR code on table ${newTableNo} to move there`);
            }
            targetTable = nextT;
        }
        const switching = targetTable.pk_table_id !== table.pk_table_id;

        const found = await dbConnect.transaction(async (t) => {
            const curSession = await tableSessionModel.findOne({ where: { fk_table_id: table.pk_table_id, closed_at: null }, transaction: t });
            if (!curSession) return false;
            const g = await guestModel.findOne({ where: { fk_session_id: curSession.pk_session_id, client_id: guest.id }, transaction: t });
            if (!g) return false;

            await g.update({ guest_name: guest.name, seat: guest.seat }, { transaction: t });

            if (switching) {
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
            return true;
        });

        // Guest ne abhi order nahi kiya (server par row nahi): naam/seat sirf phone par hai, wo theek hai.
        // Par table badalna bina guest ke "ho gaya" nahi bolenge
        if (!found) {
            if (switching) return ResponseService.notFound(res, "No orders found for you on this table. Scan the QR on your new table to order there");
            return ResponseService.success(res, "Guest details saved", { table: table.table_number, token: req.body.k ?? "", guest, saved: false });
        }

        emitHotelUpdate(hotel.pk_hotel_id, table.table_number, "guest_updated");
        if (switching) emitHotelUpdate(hotel.pk_hotel_id, targetTable.table_number, "guest_updated");
        return ResponseService.success(res, "Guest details updated", {
            table: targetTable.table_number,
            // Sirf wahi token jo guest ne khud bheja (scan kiya hua). Server ka qr_token kabhi nahi
            token: switching ? String(req.body.new_table_token ?? "") : (req.body.k ?? ""),
            guest,
            saved: true,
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

/**
 * Customer khud online pay: BAND hai (hotel.allow_customer_pay / ALLOW_CUSTOMER_PAY ki parwah kiye bina).
 * Pehle bina kisi payment proof ke bill "paid" ho jata tha. Jab payment gateway (Razorpay waghera) ka
 * signature-verified webhook lag jaye, tab bill sirf webhook se paid hoga - yahan se nahi.
 */
const customerPay = async (req, res) => ResponseService.forbidden(res, "Online payment not available, please pay at the counter");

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
        // Sirf table par baitha guest (QR ka token sahi ho) feedback de sakta hai, warna koi bhi fake rating bhar deta
        const { hotel, table, error } = await resolveTable(req.params.slug, req.body.table, req.body.k);
        if (error) return error[0](res, error[1]);

        const message = String(req.body.message ?? "").trim();
        if (!message) return ResponseService.badRequest(res, "Please describe your feedback or complaint");

        const rating = toInt(req.body.rating, null);
        const validRating = rating && rating >= 1 && rating <= 5 ? rating : null;

        const row = await complaintModel.create({
            fk_hotel_id: hotel.pk_hotel_id,
            fk_table_id: table.pk_table_id,
            fk_order_id: null,
            client_id: cleanClientId(req.body.client_id),
            customer_name: isBlank(req.body.customer_name) ? "Guest" : String(req.body.customer_name).trim().slice(0, 80),
            customer_phone: isBlank(req.body.customer_phone) ? null : String(req.body.customer_phone).trim().slice(0, 20),
            category: String(req.body.category || "other").slice(0, 30),
            rating: validRating,
            message: message.slice(0, 1500),
            status: "open",
        });
        if (validRating) await syncHotelRating(hotel.pk_hotel_id);
        const out = {};
        for (const k of COMPLAINT_FIELDS) out[k] = row[k] ?? null;
        return ResponseService.created(res, "Feedback submitted", out);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const rateDishes = async (req, res) => {
    try {
        // Table ka QR token zaroori, aur client_id ne is hotel me order kiya ho. Sirf wahi dish rate jo khud mangayi thi
        const { hotel, error } = await resolveTable(req.params.slug, req.body.table, req.body.k);
        if (error) return error[0](res, error[1]);

        const clientId = cleanClientId(req.body.client_id);
        if (!clientId) return ResponseService.badRequest(res, "Valid client_id is required");

        const rawRatings = Array.isArray(req.body.ratings) ? req.body.ratings.slice(0, 40) : [];
        if (!rawRatings.length) return ResponseService.badRequest(res, "Select at least one dish rating");

        const guests = await guestModel.findAll({ where: { client_id: clientId }, attributes: ["pk_guest_id"], limit: 500 });
        const myOrders = guests.length
            ? await orderModel.findAll({
                where: { fk_hotel_id: hotel.pk_hotel_id, fk_guest_id: guests.map((g) => g.pk_guest_id), is_void: false },
                attributes: ["pk_order_id"],
            })
            : [];
        if (!myOrders.length) return ResponseService.forbidden(res, "You can rate dishes after ordering them");
        const orderedRows = await orderItemModel.findAll({
            where: { fk_order_id: myOrders.map((o) => o.pk_order_id) },
            attributes: ["fk_dish_id"],
        });
        const ordered = new Set(orderedRows.map((r) => r.fk_dish_id));

        const dishIds = [...new Set(rawRatings.map((r) => toInt(r?.dish_id, null)).filter((id) => id && ordered.has(id)))];
        const dishes = dishIds.length
            ? await dishModel.findAll({ where: { pk_dish_id: dishIds, fk_hotel_id: hotel.pk_hotel_id, is_deleted: false }, attributes: ["pk_dish_id"] })
            : [];
        const validIds = new Set(dishes.map((d) => d.pk_dish_id));
        const updated = [];
        const done = new Set();

        for (const r of rawRatings) {
            const dishId = toInt(r?.dish_id, null);
            const score = toInt(r?.rating, null);
            if (!dishId || done.has(dishId) || !validIds.has(dishId) || !score || score < 1 || score > 5) continue;
            done.add(dishId);

            const existing = await dishRatingModel.findOne({ where: { fk_dish_id: dishId, client_id: clientId } });
            if (existing) await existing.update({ rating: score });
            else await dishRatingModel.create({ fk_hotel_id: hotel.pk_hotel_id, fk_dish_id: dishId, client_id: clientId, rating: score });

            // Average + ginti DB se (saari rows load nahi karte)
            const agg = await dishRatingModel.findOne({
                where: { fk_dish_id: dishId },
                attributes: [[fn("AVG", col("rating")), "avg"], [fn("COUNT", col("pk_rating_id")), "votes"]],
                raw: true,
            });
            const votes = Number(agg?.votes ?? 0);
            const avg = votes ? Math.round(Number(agg.avg) * 10) / 10 : 0;
            await dishModel.update({ rating: avg, votes }, { where: { pk_dish_id: dishId } });
            updated.push({ dish_id: dishId, rating: avg, votes });
        }

        return ResponseService.success(res, "Thank you for rating your dishes!", updated);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

/** Ek IP / ek table par kitne public SSE connection khule reh sakte hain (memory / file-descriptor bachane ke liye) */
const SSE_PER_IP = 20;
const SSE_PER_TABLE = 50;
const sseByIp = new Map();
const sseByTable = new Map();
const bump = (map, key, d) => {
    const n = (map.get(key) ?? 0) + d;
    if (n <= 0) map.delete(key);
    else map.set(key, n);
};

const streamEvents = async (req, res) => {
    try {
        const { hotel, table, error } = await resolveTable(req.params.slug, req.query.table, req.query.k);
        if (error) return error[0](res, error[1]);

        const ipKey = String(req.ip);
        const tableKey = `${hotel.pk_hotel_id}:${table.table_number}`;
        if ((sseByIp.get(ipKey) ?? 0) >= SSE_PER_IP || (sseByTable.get(tableKey) ?? 0) >= SSE_PER_TABLE) {
            return ResponseService.tooManyRequests(res, "Too many open connections. Please close other tabs");
        }
        bump(sseByIp, ipKey, 1);
        bump(sseByTable, tableKey, 1);

        res.setHeader("Content-Type", "text/event-stream");
        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("Connection", "keep-alive");
        res.setHeader("X-Accel-Buffering", "no");
        res.flushHeaders?.();
        res.write(`event: connected\ndata: ${JSON.stringify({ table: table.table_number })}\n\n`);
        const unsubscribe = subscribeTable(hotel.pk_hotel_id, table.table_number, res);
        let done = false;
        const cleanup = () => {
            if (done) return;
            done = true;
            unsubscribe();
            bump(sseByIp, ipKey, -1);
            bump(sseByTable, tableKey, -1);
        };
        req.on("close", cleanup);
        res.on("close", cleanup);
        res.on("error", cleanup);
    } catch (e) {
        if (!res.headersSent) return ResponseService.error(res, e.message);
        return res.end();
    }
};

const myComplaints = async (req, res) => {
    try {
        const hotel = await hotelModel.findOne({ where: { hotel_slug: String(req.params.slug), is_deleted: false } });
        if (!hotel) return ResponseService.notFound(res, "Hotel not found");
        const clientId = cleanClientId(req.query.client_id);
        if (!clientId) return ResponseService.success(res, "Complaints retrieved", []);
        // Sirf wahi jo guest ko chahiye: phone / client_id / table waghera nahi
        const rows = await complaintModel.findAll({
            where: { fk_hotel_id: hotel.pk_hotel_id, client_id: clientId },
            attributes: COMPLAINT_FIELDS,
            order: [["pk_complaint_id", "DESC"]],
            limit: 30,
        });
        return ResponseService.success(res, "Complaints retrieved", rows);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

/** GET /public/:slug/history?client_id= : table clear hone ke baad bhi customer apne purane bills dekh / download kar sake */
const myHistory = async (req, res) => {
    try {
        const hotel = await hotelModel.findOne({ where: { hotel_slug: String(req.params.slug), is_deleted: false }, attributes: ["pk_hotel_id"] });
        if (!hotel) return ResponseService.notFound(res, "Hotel not found");
        const clientId = cleanClientId(req.query.client_id);
        if (!clientId) return ResponseService.success(res, "History retrieved", []);
        const receipts = await guestHistory({ hotelId: hotel.pk_hotel_id, clientId });
        return ResponseService.success(res, "History retrieved", receipts);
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

const publicPlans = async (req, res) => {
    try {
        const rows = await planModel.findAll({
            where: { is_active: true },
            order: [["price", "ASC"], ["pk_plan_id", "ASC"]],
            attributes: [
                "pk_plan_id", "plan_code", "plan_name", "description", "duration_days",
                "price", "currency_code", "currency_symbol", "max_staff", "max_tables",
                "max_dishes", "whatsapp_enabled", "custom_theme_enabled",
            ],
        });
        return ResponseService.success(res, "Plans retrieved", rows);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const isValidContact = (value) => {
    const v = String(value ?? "").trim();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) return true;
    const digits = v.replace(/[\s\-()+]/g, "");
    return /^\d{7,15}$/.test(digits);
};

const createDemoRequest = async (req, res) => {
    try {
        const {
            business_name, contact_name, phone_or_email, city,
            business_type, tables_count, message, source,
            utm_source, utm_medium, utm_campaign, referral_code, consent,
        } = req.body;

        if (isBlank(business_name) || isBlank(contact_name) || isBlank(phone_or_email)) {
            return ResponseService.badRequest(res, "Business name, contact name, and phone or email are required");
        }
        if (!isValidContact(phone_or_email)) {
            return ResponseService.badRequest(res, "Enter a valid phone number or email address");
        }
        if (consent !== true && consent !== "true" && consent !== 1) {
            return ResponseService.badRequest(res, "Please accept the contact consent to proceed");
        }

        const cleanBusiness = String(business_name).trim().slice(0, 120);
        const cleanContact = String(contact_name).trim().slice(0, 80);
        const cleanPhoneOrEmail = String(phone_or_email).trim().slice(0, 120);

        // Prevent duplicate accidental submissions within 10 minutes
        const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000);
        const recent = await demoRequestModel.findOne({
            where: {
                phone_or_email: cleanPhoneOrEmail,
                business_name: cleanBusiness,
                createdAt: { [Op.gte]: tenMinAgo },
            },
            order: [["pk_demo_id", "DESC"]],
        });
        if (recent) {
            return ResponseService.success(res, "Your demo request has already been received", {
                submitted: true,
                duplicate: true,
                reference_no: recent.reference_no,
            });
        }

        const referenceNo = `DEMO-${Date.now().toString().slice(-6)}`;
        const allowedSources = new Set(["landing_demo", "contact_page", "roi_calculator", "pricing_enquiry"]);
        const cleanSource = allowedSources.has(String(source)) ? String(source) : "landing_demo";
        const parsedTables = toInt(tables_count, null);

        await demoRequestModel.create({
            reference_no: referenceNo,
            business_name: cleanBusiness,
            contact_name: cleanContact,
            phone_or_email: cleanPhoneOrEmail,
            city: isBlank(city) ? null : String(city).trim().slice(0, 80),
            business_type: isBlank(business_type) ? null : String(business_type).trim().slice(0, 40),
            tables_count: parsedTables && parsedTables > 0 && parsedTables <= 2000 ? parsedTables : null,
            message: isBlank(message) ? null : String(message).trim().slice(0, 2000),
            source: cleanSource,
            utm_source: isBlank(utm_source) ? null : String(utm_source).trim().slice(0, 80),
            utm_medium: isBlank(utm_medium) ? null : String(utm_medium).trim().slice(0, 80),
            utm_campaign: isBlank(utm_campaign) ? null : String(utm_campaign).trim().slice(0, 80),
            referral_code: isBlank(referral_code) ? null : String(referral_code).trim().slice(0, 60),
            consent: true,
            status: "new",
        });

        return ResponseService.created(res, "Demo request submitted successfully", {
            submitted: true,
            reference_no: referenceNo,
        });
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

export {
    platformConfig, publicPlans, hotelsList, menu, tableState, placeOrder,
    updateGuestOrder, cancelGuestOrder, updateGuestProfile,
    raiseAlert, customerPay, raiseComplaint, myComplaints, myHistory, createPublicSupport,
    createDemoRequest, rateDishes, streamEvents,
};
