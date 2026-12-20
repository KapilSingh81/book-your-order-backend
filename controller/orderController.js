import crypto from "crypto";
import jwt from "jsonwebtoken";
import ResponseService from "../utils/httpService.js";
import { orderModel, tableModel, billModel, staffModel, roleModel, hotelModel } from "../model/index.js";
import { hotelStagesOf } from "./hotelController.js";
import { hotelIdOf, toId, toInt, isBlank } from "../utils/hotelScope.js";
import { snapshot, orderDto } from "../utils/serialize.js";
import {
    changeOrder, cleanGuest, cleanNote, cleanRequestId, createOrder, findOrderFull, validateItems,
} from "../services/ordering.js";
import { guestLabel } from "../services/billing.js";
import { notifyNewOrder } from "../services/push.js";
import { emitHotelUpdate, subscribeStaff } from "../services/events.js";
import { tokenIsStale } from "../services/passwordReset.js";

const SSE_ROLES = ["owner", "counter", "kitchen"];
const SSE_TICKET_SEC = 60;

/**
 * Counter / kitchen ka live data: abhi khule sabhi tables ke orders, bills (aaj ke), alerts.
 * Frontend isko har kuch second me poll karta hai.
 */
const live = async (req, res) => {
    try {
        const hotelId = hotelIdOf(req);
        const stages = await hotelStagesOf(hotelId);
        const initialKey = stages.find((s) => s.is_initial)?.stage_key ?? stages[0]?.stage_key ?? "placed";
        await orderModel.update({ seen_at: new Date() }, { where: { fk_hotel_id: hotelId, status: initialKey, seen_at: null, is_void: false } });
        const data = await snapshot({ hotelId, includeTodayBills: true });
        return ResponseService.success(res, "Success", data);
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

/** Dynamic stage flow: hotel_order_stage ki sort_order ke hisaab se aage badhao */
const setStatus = async (req, res) => {
    try {
        const hotelId = hotelIdOf(req);
        const id = toId(req.params.id);
        const next = String(req.body?.status ?? "").trim();
        if (!id) return ResponseService.badRequest(res, "Valid order id is required");

        const stages = await hotelStagesOf(hotelId);
        const keys = stages.map((s) => s.stage_key);
        if (!keys.includes(next)) {
            return ResponseService.badRequest(res, `status must be one of: ${keys.join(", ")}`);
        }

        const to = keys.indexOf(next);
        const changed = await changeOrder({ pk_order_id: id, fk_hotel_id: hotelId }, (o) => {
            if (o.is_void) return "This order was cancelled. Please do not prepare it";
            return keys.indexOf(o.status) > to ? `This order is already ${o.status}` : null;
        }, (o, t) => (o.status === next ? null : o.update({ status: next, status_at: new Date() }, { transaction: t })));
        if (changed.error) return changed.error === "Order not found" ? ResponseService.notFound(res, changed.error) : ResponseService.badRequest(res, changed.error);

        const order = await findOrderFull({ pk_order_id: id });
        const table = await tableModel.findOne({ where: { pk_table_id: order.fk_table_id } });
        const bill = order.fk_bill_id ? await billModel.findOne({ where: { pk_bill_id: order.fk_bill_id } }) : null;
        emitHotelUpdate(hotelId, table?.table_number ?? null, "order_status");
        return ResponseService.success(res, `Order is ${order.status}`, orderDto(order, table?.table_number ?? 0, bill?.bill_no));
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

/**
 * Order hatao: galat / duplicate / hotel ke bahar se aaya. Sirf tab jab initial/editable stage me ho
 * aur bill na bana ho.
 */
const voidOrder = async (req, res) => {
    try {
        const hotelId = hotelIdOf(req);
        const id = toId(req.params.id);
        if (!id) return ResponseService.badRequest(res, "Valid order id is required");
        const order = await orderModel.findOne({ where: { pk_order_id: id, fk_hotel_id: hotelId } });
        if (!order) return ResponseService.notFound(res, "Order not found");
        if (order.is_void) return ResponseService.success(res, "Order was already removed");

        const stages = await hotelStagesOf(hotelId);
        const reason = String(req.body?.reason ?? "").trim().slice(0, 120) || "Cancelled by the hotel";
        const changed = await changeOrder({ pk_order_id: id }, (o) => {
            const st = stages.find((x) => x.stage_key === o.status);
            if (!(st ? st.is_initial || st.customer_editable : o.status === "placed")) return "The kitchen has already started this order";
            return o.fk_bill_id ? "This order is already billed" : null;
        }, (o, t) => o.update({ is_void: true, void_reason: reason }, { transaction: t }));
        if (changed.error) return ResponseService.badRequest(res, changed.error);
        const table = await tableModel.findOne({ where: { pk_table_id: order.fk_table_id } });
        emitHotelUpdate(hotelId, table?.table_number ?? null, "order_voided");
        return ResponseService.success(res, "Order removed");
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

/** Guest ke paas phone na ho: counter uski taraf se order le. guest_id do to usi guest me judta hai, na do to naya guest */
const placeByStaff = async (req, res) => {
    const requestId = cleanRequestId(req.body.request_id);
    const hotelId = hotelIdOf(req);
    // Network toot kar dobara aaye to wahi order lautao
    const already = async () => {
        const again = requestId && (await findOrderFull({ fk_hotel_id: hotelId, client_request_id: requestId }));
        if (!again) return null;
        const t = await tableModel.findOne({ where: { pk_table_id: again.fk_table_id } });
        return ResponseService.success(res, "Order already received", orderDto(again, t?.table_number ?? 0));
    };
    try {
        const number = toInt(req.body.table, null);
        const table = number && (await tableModel.findOne({ where: { fk_hotel_id: hotelId, table_number: number, is_deleted: false, status: true } }));
        if (!table) return ResponseService.badRequest(res, "Choose a table");
        if (await already()) return undefined;

        const guestId = isBlank(req.body.guest_id) ? `staff-${crypto.randomUUID()}` : req.body.guest_id;
        const guest = cleanGuest({ id: guestId, name: req.body.guest_name, seat: req.body.seat });
        if (!guest) return ResponseService.badRequest(res, "Choose a valid guest");

        const validated = await validateItems(hotelId, req.body.items);
        if (validated.error) return validated.error[0](res, validated.error[1]);
        const order = await createOrder({
            hotelId, table, guest, lines: validated.lines, note: cleanNote(req.body.note), requestId, staffId: req.user.pk_staff_id,
        });
        void notifyNewOrder(hotelId, order, table.table_number, guestLabel(order.guest), "na");
        emitHotelUpdate(hotelId, table.table_number, "order_placed");
        return ResponseService.created(res, "Order placed", orderDto(order, table.table_number));
    } catch (error) {
        if (error.name === "SequelizeUniqueConstraintError" && (await already())) return undefined;
        return ResponseService.error(res, error.message);
    }
};

/**
 * EventSource header nahi bhej sakta, isliye login token URL me jata tha (logs / history me leak).
 * Ab: pehle POST /api/order/events/ticket (normal Bearer login se) -> 60 second ka chhota ticket,
 * phir GET /api/order/events?ticket=... Ticket sirf connect ke waqt check hota hai.
 */
const eventsTicket = async (req, res) => {
    try {
        if (!SSE_ROLES.includes(req.user.role) || !req.user.fk_hotel_id) return ResponseService.forbidden(res, "Forbidden");
        const ticket = jwt.sign(
            { sub: String(req.user.pk_staff_id), hotel: req.user.fk_hotel_id, role: req.user.role, typ: "sse" },
            process.env.JWT_SECRET,
            { algorithm: "HS256", expiresIn: SSE_TICKET_SEC },
        );
        return ResponseService.success(res, "Success", { ticket, expires_in: SSE_TICKET_SEC });
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

const streamEvents = async (req, res) => {
    let decoded;
    try {
        const ticket = String(req.query.ticket ?? "");
        if (!ticket) return ResponseService.unauthorized(res, "Unauthorized");
        decoded = jwt.verify(ticket, process.env.JWT_SECRET, { algorithms: ["HS256"] });
    } catch {
        return ResponseService.unauthorized(res, "Invalid or expired ticket");
    }
    try {
        // Sirf SSE ticket. Normal access token query string me nahi chalega
        if (decoded?.typ !== "sse" || !decoded?.sub) return ResponseService.unauthorized(res, "Invalid ticket");

        // Wahi checks jo Auth middleware karta hai: staff active, password badla to purana ticket band, hotel active
        const staff = await staffModel.findOne({
            where: { pk_staff_id: toId(decoded.sub), is_deleted: false },
            include: [{ model: roleModel, as: "role", attributes: ["name"] }],
        });
        if (!staff || !staff.status) return ResponseService.unauthorized(res, "Unauthorized");
        if (tokenIsStale(decoded, staff)) return ResponseService.unauthorized(res, "Your password was changed - Please login again");
        const role = String(staff.role?.name ?? "").toLowerCase();
        if (!SSE_ROLES.includes(role) || !staff.fk_hotel_id || Number(decoded.hotel) !== staff.fk_hotel_id) {
            return ResponseService.forbidden(res, "Forbidden");
        }
        const hotel = await hotelModel.findOne({ where: { pk_hotel_id: staff.fk_hotel_id, is_deleted: false } });
        if (!hotel || hotel.is_active === false) return ResponseService.forbidden(res, "Hotel inactive");

        res.setHeader("Content-Type", "text/event-stream");
        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("Connection", "keep-alive");
        res.setHeader("X-Accel-Buffering", "no");
        res.flushHeaders?.();
        res.write(`event: connected\ndata: ${JSON.stringify({ hotelId: staff.fk_hotel_id })}\n\n`);
        const unsubscribe = subscribeStaff(staff.fk_hotel_id, res);
        let done = false;
        const cleanup = () => { if (!done) { done = true; unsubscribe(); } };
        req.on("close", cleanup);
        res.on("close", cleanup);
        res.on("error", cleanup);
    } catch (error) {
        if (!res.headersSent) return ResponseService.error(res, error.message);
        return res.end();
    }
};

export { live, setStatus, voidOrder, placeByStaff, streamEvents, eventsTicket };
