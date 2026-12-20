import fs from "fs";
import path from "path";
import { Op, QueryTypes, fn, col } from "sequelize";
import { dbConnect } from "../config/db.config.js";
import ResponseService from "../utils/httpService.js";
import {
    hotelModel, orderStageModel, orderModel, orderItemModel, billModel, refundModel,
    guestModel, tableModel, planModel, subscriptionModel,
} from "../model/index.js";
import { DEFAULT_ORDER_STAGES, seedDefaultStages } from "../model/orderStageModel.js";
import { hotelIdOf, isBlank, toBool, toId, slugify } from "../utils/hotelScope.js";
import { parseTheme, parseContent } from "../utils/hotelConfig.js";
import { effectivePlanOf, usageOf } from "../services/planLimits.js";
import { orderLabel } from "../utils/serialize.js";
import { BUSINESS_TZ, addDays, dayKey, endOfDay, parseDayKey, startOfDay, startOfToday } from "../utils/businessDay.js";

import { UPLOAD_DIR } from "../config/uploads.js";
const removeFile = (filename) => { if (filename) fs.unlink(path.join(UPLOAD_DIR, filename), () => {}); };
const optionalText = (v) => (isBlank(v) ? null : String(v).trim());

/** Website me https:// na ho to laga do (QR ka address galat na bane) */
const normaliseWebsite = (v) => {
    const t = optionalText(v);
    if (!t) return null;
    return /^https?:\/\//i.test(t) ? t.replace(/\/+$/, "") : `https://${t.replace(/\/+$/, "")}`;
};

export const stageDto = (s) => ({
    id: s.pk_stage_id,
    key: s.stage_key,
    label: s.label,
    hint: s.hint ?? "",
    icon: s.icon || "fa-circle-dot",
    color: s.color || "forest",
    sort_order: s.sort_order,
    is_initial: !!s.is_initial,
    is_terminal: !!s.is_terminal,
    customer_editable: !!s.customer_editable,
    is_active: !!s.is_active,
});

export const hotelStagesOf = async (hotelId, includeInactive = false) => {
    await seedDefaultStages(hotelId);
    const where = { fk_hotel_id: hotelId };
    if (!includeInactive) where.is_active = true;
    const rows = await orderStageModel.findAll({ where, order: [["sort_order", "ASC"], ["pk_stage_id", "ASC"]] });
    return rows.length ? rows : DEFAULT_ORDER_STAGES.map((s, i) => ({ pk_stage_id: i + 1, ...s }));
};

export const hotelDto = (h) => ({
    pk_hotel_id: h.pk_hotel_id,
    hotel_name: h.hotel_name,
    hotel_slug: h.hotel_slug,
    owner_name: h.owner_name ?? "",
    city: h.city ?? "",
    tagline: h.tagline,
    phone_number: h.phone_number,
    whatsapp_number: h.whatsapp_number ?? "",
    whatsapp_notify_enabled: !!h.whatsapp_notify_enabled,
    hotel_address: h.hotel_address,
    GSTIN: h.GSTIN,
    website: h.website,
    logo: h.logo ? `/uploads/${h.logo}` : null,
    cover_image: h.cover_image ? `/uploads/${h.cover_image}` : null,
    tax_rate: Number(h.tax_rate),
    tax_label: h.tax_label || "GST",
    split_tax: h.split_tax !== false,
    service_charge_rate: Number(h.service_charge_rate || 0),
    currency_code: h.currency_code || "INR",
    currency_symbol: h.currency_symbol || "₹",
    default_lang: h.default_lang || "en",
    require_qr_token: h.require_qr_token !== false,
    allow_customer_pay: !!h.allow_customer_pay,
    allow_customer_edit: h.allow_customer_edit !== false,
    allow_customer_cancel: h.allow_customer_cancel !== false,
    allow_customer_table_switch: h.allow_customer_table_switch !== false,
    latitude: h.latitude === null ? null : Number(h.latitude),
    longitude: h.longitude === null ? null : Number(h.longitude),
    geo_radius_m: h.geo_radius_m,
    geo_mode: h.geo_mode,
    google_rating: Number(h.google_rating ?? 0),
    google_reviews_count: Number(h.google_reviews_count ?? 0),
    is_active: h.is_active !== false,
    fk_plan_id: h.fk_plan_id ?? null,
    plan_expires_at: h.plan_expires_at ?? null,
    theme: parseTheme(h.theme_config),
    content: parseContent(h.portal_content),
});

/** Logged-in owner/staff ka apna hotel */
const getMine = async (req, res) => {
    try {
        const hotel = await hotelModel.findOne({ where: { pk_hotel_id: hotelIdOf(req), is_deleted: false } });
        if (!hotel) return ResponseService.notFound(res, "Hotel not found");
        const stages = await hotelStagesOf(hotel.pk_hotel_id, true);
        return ResponseService.success(res, "Hotel retrieved successfully", { ...hotelDto(hotel), stages: stages.map(stageDto) });
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

/** Slug kabhi nahi badalta (chhape hue QR chalte rehne chahiye) */
const updateMine = async (req, res) => {
    const logo = req.files?.logo?.[0] ?? req.file ?? null;
    const cover = req.files?.cover_image?.[0] ?? null;
    try {
        const hotel = await hotelModel.findOne({ where: { pk_hotel_id: hotelIdOf(req), is_deleted: false } });
        const fail = (fn_, message) => { removeFile(logo?.filename); removeFile(cover?.filename); return fn_(res, message); };
        if (!hotel) return fail(ResponseService.notFound, "Hotel not found");

        const b = req.body;
        const changes = {};

        if (b.hotel_name !== undefined) {
            if (isBlank(b.hotel_name)) return fail(ResponseService.badRequest, "Hotel name is required");
            changes.hotel_name = b.hotel_name.trim();
        }
        if (b.owner_name !== undefined) changes.owner_name = optionalText(b.owner_name);
        if (b.city !== undefined) changes.city = optionalText(b.city);
        if (b.phone_number !== undefined) {
            if (isBlank(b.phone_number)) return fail(ResponseService.badRequest, "Phone number is required");
            changes.phone_number = String(b.phone_number).trim();
        }
        if (b.whatsapp_number !== undefined) changes.whatsapp_number = optionalText(b.whatsapp_number);
        if (b.whatsapp_notify_enabled !== undefined) changes.whatsapp_notify_enabled = toBool(b.whatsapp_notify_enabled, false);
        if (b.hotel_address !== undefined) {
            if (isBlank(b.hotel_address)) return fail(ResponseService.badRequest, "Hotel address is required");
            changes.hotel_address = b.hotel_address.trim();
        }
        if (b.GSTIN !== undefined) changes.GSTIN = optionalText(b.GSTIN);
        if (b.tagline !== undefined) changes.tagline = optionalText(b.tagline);
        if (b.website !== undefined) changes.website = normaliseWebsite(b.website);
        if (b.tax_rate !== undefined) {
            const rate = Number(b.tax_rate);
            if (!(rate >= 0 && rate <= 0.4)) return fail(ResponseService.badRequest, "Tax rate must be between 0 and 0.40 (0.05 = 5%)");
            changes.tax_rate = rate;
        }
        if (b.tax_label !== undefined) changes.tax_label = optionalText(b.tax_label)?.slice(0, 20) || "GST";
        if (b.split_tax !== undefined) changes.split_tax = toBool(b.split_tax, true);
        if (b.service_charge_rate !== undefined) {
            const sc = Number(b.service_charge_rate);
            if (!(sc >= 0 && sc <= 0.25)) return fail(ResponseService.badRequest, "Service charge must be between 0 and 25%");
            changes.service_charge_rate = sc;
        }
        if (b.currency_code !== undefined) {
            const code = optionalText(b.currency_code)?.slice(0, 8)?.toUpperCase() || "INR";
            changes.currency_code = code;
            if (b.currency_symbol === undefined) {
                const symMap = { INR: "₹", USD: "$", EUR: "€", GBP: "£", AED: "AED" };
                if (symMap[code]) changes.currency_symbol = symMap[code];
            }
        }
        if (b.currency_symbol !== undefined) changes.currency_symbol = optionalText(b.currency_symbol)?.slice(0, 8) || "₹";
        if (b.google_rating !== undefined && Number(hotel.google_reviews_count || 0) === 0) {
            const gr = Number(b.google_rating);
            if (Number.isFinite(gr) && gr >= 1 && gr <= 5) changes.google_rating = Math.round(gr * 10) / 10;
        }
        if (b.default_lang !== undefined && ["en", "hi"].includes(String(b.default_lang))) changes.default_lang = String(b.default_lang);

        // Dynamic toggles
        if (b.require_qr_token !== undefined) changes.require_qr_token = toBool(b.require_qr_token, true);
        if (b.allow_customer_pay !== undefined) changes.allow_customer_pay = toBool(b.allow_customer_pay, false);
        if (b.allow_customer_edit !== undefined) changes.allow_customer_edit = toBool(b.allow_customer_edit, true);
        if (b.allow_customer_cancel !== undefined) changes.allow_customer_cancel = toBool(b.allow_customer_cancel, true);
        if (b.allow_customer_table_switch !== undefined) changes.allow_customer_table_switch = toBool(b.allow_customer_table_switch, true);

        // Geo
        if (b.latitude !== undefined || b.longitude !== undefined) {
            if (isBlank(b.latitude) && isBlank(b.longitude)) { changes.latitude = null; changes.longitude = null; }
            else {
                const la = Number(b.latitude), lo = Number(b.longitude);
                if (!(la >= -90 && la <= 90) || !(lo >= -180 && lo <= 180) || isBlank(b.latitude) || isBlank(b.longitude)) {
                    return fail(ResponseService.badRequest, "Latitude and longitude must both be valid numbers");
                }
                changes.latitude = la; changes.longitude = lo;
            }
        }
        if (b.geo_radius_m !== undefined) {
            const r = Number(b.geo_radius_m);
            if (!Number.isInteger(r) || r < 30 || r > 5000) return fail(ResponseService.badRequest, "Radius must be between 30 and 5000 metres");
            changes.geo_radius_m = r;
        }
        if (b.geo_mode !== undefined) {
            if (!["off", "warn", "block"].includes(b.geo_mode)) return fail(ResponseService.badRequest, "Location check must be off, warn or block");
            changes.geo_mode = b.geo_mode;
        }
        const nextMode = changes.geo_mode ?? hotel.geo_mode;
        const hasPoint = (changes.latitude ?? hotel.latitude) !== null && (changes.longitude ?? hotel.longitude) !== null;
        if (nextMode !== "off" && !hasPoint) return fail(ResponseService.badRequest, "Set the hotel location first before turning the location check on");

        // Dynamic theme & portal CMS content
        const rawTheme = b.theme_config ?? b.theme;
        if (rawTheme !== undefined) {
            changes.theme_config = JSON.stringify(parseTheme(rawTheme));
        }
        const rawContent = b.portal_content ?? b.content;
        if (rawContent !== undefined) {
            changes.portal_content = JSON.stringify(parseContent(rawContent));
        }

        const oldLogo = hotel.logo;
        const oldCover = hotel.cover_image;
        if (logo) changes.logo = logo.filename;
        if (cover) changes.cover_image = cover.filename;

        await hotel.update(changes);
        if (logo) removeFile(oldLogo);
        if (cover) removeFile(oldCover);
        const stages = await hotelStagesOf(hotel.pk_hotel_id, true);
        return ResponseService.success(res, "Hotel updated successfully", { ...hotelDto(hotel), stages: stages.map(stageDto) });
    } catch (error) {
        removeFile(logo?.filename);
        removeFile(cover?.filename);
        return ResponseService.error(res, error.message);
    }
};

/** Public: slug se hotel ki basic info */
const getBySlug = async (req, res) => {
    try {
        const hotel = await hotelModel.findOne({ where: { hotel_slug: req.params.slug, is_deleted: false, is_active: true } });
        if (!hotel) return ResponseService.notFound(res, "Hotel not found");
        return ResponseService.success(res, "Hotel retrieved successfully", hotelDto(hotel));
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

// ---------- Dynamic Order Stages CRUD ----------
const listStages = async (req, res) => {
    try {
        const stages = await hotelStagesOf(hotelIdOf(req), true);
        return ResponseService.success(res, "Stages retrieved", stages.map(stageDto));
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

const createStage = async (req, res) => {
    try {
        const hotelId = hotelIdOf(req);
        await seedDefaultStages(hotelId);
        const { label, hint, icon, color, customer_editable, is_terminal } = req.body;
        if (isBlank(label)) return ResponseService.badRequest(res, "Stage label is required");

        const baseKey = slugify(label).slice(0, 26) || "stage";
        let key = baseKey;
        for (let n = 2; await orderStageModel.findOne({ where: { fk_hotel_id: hotelId, stage_key: key } }); n++) {
            key = `${baseKey}-${n}`;
        }

        const maxSort = await orderStageModel.max("sort_order", { where: { fk_hotel_id: hotelId } });
        const row = await orderStageModel.create({
            fk_hotel_id: hotelId,
            stage_key: key,
            label: String(label).trim().slice(0, 40),
            hint: optionalText(hint)?.slice(0, 160) ?? "",
            icon: optionalText(icon)?.slice(0, 40) ?? "fa-circle-dot",
            color: optionalText(color)?.slice(0, 20) ?? "forest",
            sort_order: (maxSort ?? -1) + 1,
            is_initial: false,
            is_terminal: toBool(is_terminal, false),
            customer_editable: toBool(customer_editable, false),
            is_active: true,
        });
        if (row.is_terminal) {
            await orderStageModel.update({ is_terminal: false }, { where: { fk_hotel_id: hotelId, pk_stage_id: { [Op.ne]: row.pk_stage_id } } });
        }
        const stages = await hotelStagesOf(hotelId, true);
        return ResponseService.created(res, "Stage created", stages.map(stageDto));
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

const updateStage = async (req, res) => {
    try {
        const hotelId = hotelIdOf(req);
        const id = toId(req.params.id);
        if (!id) return ResponseService.badRequest(res, "Valid stage id is required");
        const stage = await orderStageModel.findOne({ where: { pk_stage_id: id, fk_hotel_id: hotelId } });
        if (!stage) return ResponseService.notFound(res, "Stage not found");

        const { label, hint, icon, color, customer_editable, is_active, is_initial, is_terminal } = req.body;
        const changes = {};
        if (label !== undefined) {
            if (isBlank(label)) return ResponseService.badRequest(res, "Stage label is required");
            changes.label = String(label).trim().slice(0, 40);
        }
        if (hint !== undefined) changes.hint = optionalText(hint)?.slice(0, 160) ?? "";
        if (icon !== undefined) changes.icon = optionalText(icon)?.slice(0, 40) || "fa-circle-dot";
        if (color !== undefined) changes.color = optionalText(color)?.slice(0, 20) || "forest";
        if (customer_editable !== undefined) changes.customer_editable = toBool(customer_editable, false);

        if (is_active !== undefined) {
            const nextActive = toBool(is_active, true);
            if (!nextActive) {
                const activeCount = await orderStageModel.count({ where: { fk_hotel_id: hotelId, is_active: true, pk_stage_id: { [Op.ne]: id } } });
                if (activeCount < 2) return ResponseService.badRequest(res, "Keep at least 2 active order stages");
            }
            changes.is_active = nextActive;
        }
        if (is_initial !== undefined && toBool(is_initial, false)) {
            await orderStageModel.update({ is_initial: false }, { where: { fk_hotel_id: hotelId } });
            changes.is_initial = true;
            changes.is_active = true;
        }
        if (is_terminal !== undefined && toBool(is_terminal, false)) {
            await orderStageModel.update({ is_terminal: false }, { where: { fk_hotel_id: hotelId } });
            changes.is_terminal = true;
            changes.is_active = true;
        }

        await stage.update(changes);
        const stages = await hotelStagesOf(hotelId, true);
        return ResponseService.success(res, "Stage updated", stages.map(stageDto));
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

const reorderStages = async (req, res) => {
    try {
        const hotelId = hotelIdOf(req);
        const ids = Array.isArray(req.body.ids) ? req.body.ids.map((x) => toId(x)).filter(Boolean) : [];
        if (!ids.length) return ResponseService.badRequest(res, "ids array is required");
        for (const [idx, sid] of ids.entries()) {
            await orderStageModel.update({ sort_order: idx }, { where: { pk_stage_id: sid, fk_hotel_id: hotelId } });
        }
        // First active becomes initial, last active becomes terminal
        const active = await orderStageModel.findAll({ where: { fk_hotel_id: hotelId, is_active: true }, order: [["sort_order", "ASC"], ["pk_stage_id", "ASC"]] });
        if (active.length >= 2) {
            await orderStageModel.update({ is_initial: false, is_terminal: false }, { where: { fk_hotel_id: hotelId } });
            await active[0].update({ is_initial: true });
            await active[active.length - 1].update({ is_terminal: true });
        }
        const stages = await hotelStagesOf(hotelId, true);
        return ResponseService.success(res, "Stages reordered", stages.map(stageDto));
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

const deleteStage = async (req, res) => {
    try {
        const hotelId = hotelIdOf(req);
        const id = toId(req.params.id);
        if (!id) return ResponseService.badRequest(res, "Valid stage id is required");
        const stage = await orderStageModel.findOne({ where: { pk_stage_id: id, fk_hotel_id: hotelId } });
        if (!stage) return ResponseService.notFound(res, "Stage not found");

        const activeLeft = await orderStageModel.count({ where: { fk_hotel_id: hotelId, is_active: true, pk_stage_id: { [Op.ne]: id } } });
        if (activeLeft < 2) return ResponseService.badRequest(res, "Keep at least 2 active order stages");

        const inUse = await orderModel.count({ where: { fk_hotel_id: hotelId, status: stage.stage_key, fk_bill_id: null, is_void: false } });
        if (inUse > 0) return ResponseService.badRequest(res, `There are ${inUse} active orders in "${stage.label}". Move them first or hide the stage instead.`);

        await stage.destroy();
        const active = await orderStageModel.findAll({ where: { fk_hotel_id: hotelId, is_active: true }, order: [["sort_order", "ASC"]] });
        if (active.length >= 2) {
            await orderStageModel.update({ is_initial: false, is_terminal: false }, { where: { fk_hotel_id: hotelId } });
            await active[0].update({ is_initial: true });
            await active[active.length - 1].update({ is_terminal: true });
        }
        const stages = await hotelStagesOf(hotelId, true);
        return ResponseService.success(res, "Stage deleted", stages.map(stageDto));
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

// ---------- Hotel Owner Dashboard & Plan ----------
const DASHBOARD_MAX_DAYS = 366;

/** SUM(amount) / COUNT(*) per business (IST) day, done in SQL. Returns [{ day: "YYYY-MM-DD", n, amount }] */
const sumPerDay = (table, amountCol, timeCol, where, replacements) => dbConnect.query(
    `SELECT to_char(("${timeCol}" AT TIME ZONE :tz), 'YYYY-MM-DD') AS day, COUNT(*)::int AS n, COALESCE(SUM("${amountCol}"), 0)::float AS amount
     FROM "${table}" WHERE ${where} GROUP BY 1`,
    { replacements: { tz: BUSINESS_TZ, ...replacements }, type: QueryTypes.SELECT },
);

const dashboard = async (req, res) => {
    try {
        const hotelId = hotelIdOf(req);
        const toKey = parseDayKey(req.query.to) ?? dayKey();
        const fromKey = parseDayKey(req.query.from) ?? addDays(toKey, -6);
        if (fromKey > toKey) return ResponseService.badRequest(res, "The start date must be before the end date");
        if (Math.round((Date.parse(toKey) - Date.parse(fromKey)) / 86400000) + 1 > DASHBOARD_MAX_DAYS) {
            return ResponseService.badRequest(res, `The dashboard can show at most ${DASHBOARD_MAX_DAYS} days at a time`);
        }
        const from = startOfDay(fromKey);
        const to = endOfDay(toKey);

        // Utne hi din pehle ka period
        const days = Math.round((Date.parse(toKey) - Date.parse(fromKey)) / 86400000) + 1;
        const prevFrom = startOfDay(addDays(fromKey, -days));
        const prevTo = new Date(from.getTime() - 1);

        // Sums / counts are aggregated in SQL per business day; only the 5 recent orders are loaded as rows
        const [{ hotel, plan, expired }, usage, billDays, prevBillSum, refundDays, orderStats, todayOrders, recentOrders, tables] = await Promise.all([
            effectivePlanOf(hotelId),
            usageOf(hotelId),
            sumPerDay("bill_master", "total", "paid_at", `"fk_hotel_id" = :hotelId AND "is_void" = false AND "paid_at" BETWEEN :from AND :to`, { hotelId, from, to }),
            billModel.sum("total", { where: { fk_hotel_id: hotelId, is_void: false, paid_at: { [Op.between]: [prevFrom, prevTo] } } }),
            sumPerDay("bill_refund", "amount", "refunded_at", `"fk_hotel_id" = :hotelId AND "refunded_at" BETWEEN :from AND :to`, { hotelId, from: prevFrom, to }),
            orderModel.findOne({
                where: { fk_hotel_id: hotelId, is_void: false, createdAt: { [Op.between]: [from, to] } },
                attributes: [[fn("COUNT", col("pk_order_id")), "orders"], [fn("COUNT", fn("DISTINCT", col("fk_guest_id"))), "guests"]],
                raw: true,
            }),
            orderModel.count({ where: { fk_hotel_id: hotelId, is_void: false, createdAt: { [Op.gte]: startOfToday() } } }),
            orderModel.findAll({
                where: { fk_hotel_id: hotelId, is_void: false },
                include: [{ model: orderItemModel, as: "items" }, { model: guestModel, as: "guest" }],
                order: [["pk_order_id", "DESC"]],
                limit: 5,
            }),
            tableModel.findAll({ where: { fk_hotel_id: hotelId } }),
        ]);

        const tableNo = new Map(tables.map((t) => [t.pk_table_id, t.table_number]));
        // Refund jis din diya usi din ki bikri se ghatta hai (day report jaisa hi). Day keys are IST days, so day >= fromKey <=> time >= from
        const refundIn = refundDays.filter((r) => r.day >= fromKey).reduce((s, r) => s + Number(r.amount), 0);
        const refundPrev = refundDays.filter((r) => r.day < fromKey).reduce((s, r) => s + Number(r.amount), 0);
        const revenue = billDays.reduce((s, d) => s + Number(d.amount), 0) - refundIn;
        const prevRevenue = Number(prevBillSum || 0) - refundPrev;
        const growthPct = prevRevenue > 0 ? Math.round(((revenue - prevRevenue) / prevRevenue) * 1000) / 10 : (revenue > 0 ? 100 : 0);
        const totalBills = billDays.reduce((s, d) => s + Number(d.n), 0);

        const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
        const dailyMap = new Map();
        for (const d of billDays) dailyMap.set(d.day, r2((dailyMap.get(d.day) ?? 0) + Number(d.amount)));
        for (const r of refundDays) {
            if (r.day < fromKey) continue;
            dailyMap.set(r.day, r2((dailyMap.get(r.day) ?? 0) - Number(r.amount)));
        }
        const series = [];
        for (let key = fromKey; key <= toKey; key = addDays(key, 1)) {
            series.push({ date: key, revenue: dailyMap.get(key) ?? 0 });
            if (series.length >= 60) break;
        }

        const lastOrders = recentOrders.map((o) => ({
            pk: o.pk_order_id,
            id: orderLabel(o.order_no),
            table: tableNo.get(o.fk_table_id) ?? 0,
            customer: o.guest?.guest_name || (o.guest?.seat ? `Seat ${o.guest.seat}` : "Guest"),
            items: (o.items ?? []).map((i) => `${i.qty}x ${i.dish_name}`).join(", "),
            amount: Math.round((o.items ?? []).reduce((s, i) => s + Number(i.price) * i.qty, 0) * 100) / 100,
            status: o.status,
            createdAt: o.createdAt,
        }));

        return ResponseService.success(res, "Dashboard retrieved", {
            from,
            to,
            usage,
            // Naye owner ke liye: kaunse kaam abhi baaki hain
            setup: {
                logo: !!hotel?.logo,
                banner: !!hotel?.cover_image,
                menu: usage.dishes > 0,
                tables: usage.tables > 0,
                staff: usage.staff > 0,
                firstOrder: recentOrders.length > 0,
            },
            plan: plan ? {
                id: plan.pk_plan_id,
                code: plan.plan_code,
                name: plan.plan_name,
                max_staff: plan.max_staff,
                max_tables: plan.max_tables,
                max_dishes: plan.max_dishes,
                expired,
            } : null,
            kpis: {
                todayOrders,
                totalOrders: Number(orderStats?.orders ?? 0),
                totalBills,
                customersServed: Number(orderStats?.guests ?? 0),
                revenue: Math.round(revenue * 100) / 100,
                prevRevenue: Math.round(prevRevenue * 100) / 100,
                growthPct,
            },
            series,
            lastOrders,
        });
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

const getPlans = async (req, res) => {
    try {
        const hotelId = hotelIdOf(req);
        const [{ hotel, plan, expired }, usage, plans, subs] = await Promise.all([
            effectivePlanOf(hotelId),
            usageOf(hotelId),
            planModel.findAll({ where: { is_active: true }, order: [["price", "ASC"]] }),
            subscriptionModel.findAll({ where: { fk_hotel_id: hotelId }, order: [["pk_sub_id", "DESC"]], limit: 10 }),
        ]);
        return ResponseService.success(res, "Plans retrieved", {
            current: plan,
            expired,
            expiresAt: hotel?.plan_expires_at ?? null,
            usage,
            plans,
            subscriptions: subs,
        });
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

const requestPlanUpgrade = async (req, res) => {
    try {
        const hotelId = hotelIdOf(req);
        const planId = toId(req.body.plan_id);
        const paymentRef = optionalText(req.body.payment_ref);
        const paymentMode = optionalText(req.body.payment_mode) || "upi";
        if (!planId) return ResponseService.badRequest(res, "Select a valid plan");

        const plan = await planModel.findOne({ where: { pk_plan_id: planId, is_active: true } });
        if (!plan) return ResponseService.notFound(res, "Plan not found");

        const now = new Date();
        const ends = plan.duration_days > 0 ? new Date(now.getTime() + plan.duration_days * 86400000) : null;
        const sub = await subscriptionModel.create({
            fk_hotel_id: hotelId,
            fk_plan_id: plan.pk_plan_id,
            amount_paid: plan.price,
            billing_cycle: plan.plan_code,
            payment_ref: paymentRef,
            payment_mode: paymentMode,
            starts_at: now,
            ends_at: ends,
            status: Number(plan.price) === 0 ? "active" : "pending",
        });

        if (Number(plan.price) === 0) {
            await hotelModel.update({ fk_plan_id: plan.pk_plan_id, plan_expires_at: ends }, { where: { pk_hotel_id: hotelId } });
        }
        return ResponseService.created(
            res,
            Number(plan.price) === 0 ? "Plan activated" : "Upgrade request submitted for approval",
            sub,
        );
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

export {
    getMine, updateMine, getBySlug,
    listStages, createStage, updateStage, reorderStages, deleteStage,
    dashboard, getPlans, requestPlanUpgrade,
};
