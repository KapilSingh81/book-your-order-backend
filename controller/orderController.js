import jwt from "jsonwebtoken";
import ResponseService from "../utils/httpService.js";
import { orderModel, tableModel, orderItemModel, guestModel, billModel, staffModel, roleModel, hotelModel } from "../model/index.js";
import { hotelStagesOf } from "./hotelController.js";
import { hotelIdOf, toId } from "../utils/hotelScope.js";
import { snapshot, orderDto } from "../utils/serialize.js";
import { emitHotelUpdate, subscribeStaff } from "../services/events.js";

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

        const order = await orderModel.findOne({
            where: { pk_order_id: id, fk_hotel_id: hotelId },
            include: [{ model: orderItemModel, as: "items" }, { model: guestModel, as: "guest" }],
        });
        if (!order) return ResponseService.notFound(res, "Order not found");

        const from = keys.indexOf(order.status);
        const to = keys.indexOf(next);
        if (from !== -1 && to < from) return ResponseService.badRequest(res, `This order is already ${order.status}`);
        if (from === -1 || to > from) await order.update({ status: next, status_at: new Date() });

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
        const curStage = stages.find((s) => s.stage_key === order.status);
        const canVoid = curStage ? (curStage.is_initial || curStage.customer_editable) : order.status === "placed";
        if (!canVoid) return ResponseService.badRequest(res, "The kitchen has already started this order");
        if (order.fk_bill_id) return ResponseService.badRequest(res, "This order is already billed");
        const reason = String(req.body?.reason ?? "").trim().slice(0, 120) || "Cancelled by the hotel";
        await order.update({ is_void: true, void_reason: reason });
        const table = await tableModel.findOne({ where: { pk_table_id: order.fk_table_id } });
        emitHotelUpdate(hotelId, table?.table_number ?? null, "order_voided");
        return ResponseService.success(res, "Order removed");
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

const streamEvents = async (req, res) => {
    try {
        const rawAuth = req.headers["authorization"];
        const token = req.query.token ? String(req.query.token) : (rawAuth?.startsWith("Bearer ") ? rawAuth.slice(7) : "");
        if (!token) return ResponseService.unauthorized(res, "Unauthorized");

        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        if (decoded?.kind === "refresh") return ResponseService.unauthorized(res, "Invalid token");
        const staff = await staffModel.findOne({
            where: { pk_staff_id: decoded.id, is_deleted: false, status: true },
            include: [{ model: roleModel, as: "role", attributes: ["name"] }],
        });
        const role = String(staff?.role?.name ?? "").toLowerCase();
        if (!staff || !["owner", "counter", "kitchen"].includes(role) || !staff.fk_hotel_id) {
            return ResponseService.forbidden(res, "Forbidden");
        }
        const hotel = await hotelModel.findOne({ where: { pk_hotel_id: staff.fk_hotel_id, is_deleted: false } });
        if (!hotel || hotel.is_active === false) return ResponseService.forbidden(res, "Hotel inactive");

        res.setHeader("Content-Type", "text/event-stream");
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("Connection", "keep-alive");
        res.flushHeaders?.();
        res.write(`event: connected\ndata: ${JSON.stringify({ hotelId: staff.fk_hotel_id })}\n\n`);
        const unsubscribe = subscribeStaff(staff.fk_hotel_id, res);
        req.on("close", unsubscribe);
    } catch {
        return ResponseService.unauthorized(res, "Invalid or expired token");
    }
};

export { live, setStatus, voidOrder, streamEvents };
