import { Op, fn, col, literal } from "sequelize";
import ResponseService from "../utils/httpService.js";
import {
    hotelModel, planModel, subscriptionModel, billModel, orderModel,
    complaintModel, supportTicketModel, staffModel, tableModel, dishModel,
    platformConfigModel, demoRequestModel, roleModel,
} from "../model/index.js";
import { getPlatformConfig, platformConfigDto } from "../model/platformConfigModel.js";
import { createResetToken } from "../services/passwordReset.js";
import { toId, toBool, toInt, isBlank, slugify } from "../utils/hotelScope.js";

const DAY_MS = 86400000;

const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

/** COUNT(*) per fk_hotel_id in SQL -> Map(hotelId -> count) */
const countByHotel = async (model, where) => {
    const rows = await model.findAll({
        where, attributes: ["fk_hotel_id", [fn("COUNT", col("*")), "n"]], group: ["fk_hotel_id"], raw: true,
    });
    return new Map(rows.map((r) => [r.fk_hotel_id, Number(r.n)]));
};

const expiryInfo = (hotel, plan) => {
    const now = Date.now();
    if (!hotel.plan_expires_at || plan?.plan_code === "free") {
        return { days_left: null, is_expired: false, is_expiring_soon: false };
    }
    const diff = new Date(hotel.plan_expires_at).getTime() - now;
    const days_left = Math.ceil(diff / DAY_MS);
    return {
        days_left,
        is_expired: diff < 0,
        is_expiring_soon: diff >= 0 && days_left <= 7,
    };
};

const dashboard = async (req, res) => {
    try {
        const soonDays = Math.min(90, Math.max(1, toInt(req.query.expiringDays, 7)));
        const now = new Date();
        const soonCutoff = new Date(now.getTime() + soonDays * DAY_MS);

        const [
            totalHotels, activeHotels, totalOrders, gmvRow, planRevenueRow, pendingSubs,
            openComplaints, openTickets, openDemoRequests, allHotels, plans,
        ] = await Promise.all([
            hotelModel.count({ where: { is_deleted: false } }),
            hotelModel.count({ where: { is_deleted: false, is_active: true } }),
            orderModel.count({ where: { is_void: false } }),
            // Sums in SQL, not by loading every bill / subscription into memory
            billModel.findOne({ where: { is_void: false }, attributes: [[literal('COALESCE(SUM("total" - "refunded_amount"), 0)'), "gmv"]], raw: true }),
            subscriptionModel.findOne({ where: { status: "active" }, attributes: [[fn("COALESCE", fn("SUM", col("amount_paid")), 0), "revenue"]], raw: true }),
            subscriptionModel.count({ where: { status: "pending" } }),
            complaintModel.count({ where: { status: { [Op.ne]: "resolved" } } }),
            supportTicketModel.count({ where: { status: { [Op.in]: ["open", "in_progress"] } } }),
            demoRequestModel.count({ where: { status: { [Op.in]: ["new", "contacted", "demo_scheduled"] } } }),
            hotelModel.findAll({
                where: { is_deleted: false },
                include: [{ model: planModel, as: "plan", attributes: ["pk_plan_id", "plan_name", "plan_code", "price"] }],
                order: [["pk_hotel_id", "DESC"]],
            }),
            planModel.findAll({ order: [["price", "ASC"]] }),
        ]);

        let expiringSoonCount = 0;
        let expiredCount = 0;
        const expiringHotels = [];
        for (const h of allHotels) {
            const info = expiryInfo(h, h.plan);
            if (info.is_expired) expiredCount++;
            else if (info.is_expiring_soon) expiringSoonCount++;

            if (h.plan_expires_at && (info.is_expired || new Date(h.plan_expires_at) <= soonCutoff)) {
                expiringHotels.push({
                    pk_hotel_id: h.pk_hotel_id,
                    hotel_name: h.hotel_name,
                    hotel_slug: h.hotel_slug,
                    owner_name: h.owner_name,
                    phone_number: h.phone_number,
                    whatsapp_number: h.whatsapp_number,
                    city: h.city,
                    is_active: h.is_active,
                    fk_plan_id: h.fk_plan_id,
                    plan_name: h.plan?.plan_name ?? "Free",
                    plan_expires_at: h.plan_expires_at,
                    ...info,
                });
            }
        }
        expiringHotels.sort((a, b) => new Date(a.plan_expires_at).getTime() - new Date(b.plan_expires_at).getTime());

        const gmv = round2(gmvRow?.gmv);
        const planRevenue = round2(planRevenueRow?.revenue);

        // Plan-wise hotel count breakdown (one pass instead of filter per plan)
        const perPlan = new Map();
        for (const h of allHotels) perPlan.set(h.fk_plan_id, (perPlan.get(h.fk_plan_id) ?? 0) + 1);
        const planCounts = plans.map((p) => ({
            pk_plan_id: p.pk_plan_id,
            plan_name: p.plan_name,
            plan_code: p.plan_code,
            hotels: perPlan.get(p.pk_plan_id) ?? 0,
        }));

        return ResponseService.success(res, "Super admin dashboard", {
            kpis: {
                totalHotels,
                activeHotels,
                inactiveHotels: totalHotels - activeHotels,
                expiringSoonCount,
                expiredCount,
                pendingUpgrades: pendingSubs,
                totalOrders,
                gmv,
                planRevenue,
                openComplaints,
                openTickets,
                openDemoRequests,
            },
            expiringHotels,
            planCounts,
            recentHotels: allHotels.slice(0, 8),
        });
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const listHotels = async (req, res) => {
    try {
        const q = String(req.query.q ?? "").trim();
        const where = { is_deleted: false };
        if (q) {
            where[Op.or] = [
                { hotel_name: { [Op.iLike]: `%${q}%` } },
                { city: { [Op.iLike]: `%${q}%` } },
                { hotel_slug: { [Op.iLike]: `%${q}%` } },
                { owner_name: { [Op.iLike]: `%${q}%` } },
            ];
        }
        if (req.query.active !== undefined && req.query.active !== "") where.is_active = toBool(req.query.active, true);
        if (req.query.plan_id) where.fk_plan_id = toId(req.query.plan_id);

        const hotels = await hotelModel.findAll({
            where,
            include: [{ model: planModel, as: "plan", attributes: ["pk_plan_id", "plan_name", "plan_code", "price", "duration_days"] }],
            order: [["pk_hotel_id", "DESC"]],
        });
        const ids = hotels.map((h) => h.pk_hotel_id);
        // Counts and revenue are aggregated in SQL (GROUP BY fk_hotel_id)
        const [sc, tc, dc, billRows] = ids.length ? await Promise.all([
            countByHotel(staffModel, { fk_hotel_id: ids, is_deleted: false }),
            countByHotel(tableModel, { fk_hotel_id: ids, is_deleted: false }),
            countByHotel(dishModel, { fk_hotel_id: ids, is_deleted: false }),
            billModel.findAll({
                where: { fk_hotel_id: ids, is_void: false },
                attributes: ["fk_hotel_id", [fn("COUNT", col("*")), "n"], [literal('COALESCE(SUM("total" - "refunded_amount"), 0)'), "revenue"]],
                group: ["fk_hotel_id"], raw: true,
            }),
        ]) : [new Map(), new Map(), new Map(), []];

        const revMap = new Map(billRows.map((b) => [b.fk_hotel_id, Number(b.revenue)]));
        const billCountMap = new Map(billRows.map((b) => [b.fk_hotel_id, Number(b.n)]));

        const expiryFilter = String(req.query.expiry ?? "");
        const result = hotels.map((h) => {
            const info = expiryInfo(h, h.plan);
            return {
                ...h.toJSON(),
                ...info,
                staff_count: sc.get(h.pk_hotel_id) ?? 0,
                table_count: tc.get(h.pk_hotel_id) ?? 0,
                dish_count: dc.get(h.pk_hotel_id) ?? 0,
                total_bills: billCountMap.get(h.pk_hotel_id) ?? 0,
                total_revenue: round2(revMap.get(h.pk_hotel_id) ?? 0),
            };
        }).filter((h) => {
            if (expiryFilter === "expiring_soon") return h.is_expiring_soon;
            if (expiryFilter === "expired") return h.is_expired;
            if (expiryFilter === "free") return h.plan?.plan_code === "free" || !h.plan;
            return true;
        });

        return ResponseService.success(res, "Hotels retrieved", result);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const toggleHotelStatus = async (req, res) => {
    try {
        const id = toId(req.params.id);
        if (!id) return ResponseService.badRequest(res, "Valid hotel id is required");
        const hotel = await hotelModel.findOne({ where: { pk_hotel_id: id, is_deleted: false } });
        if (!hotel) return ResponseService.notFound(res, "Hotel not found");
        const next = req.body.is_active === undefined ? !hotel.is_active : toBool(req.body.is_active, true);
        await hotel.update({ is_active: next });
        return ResponseService.success(res, next ? "Hotel activated" : "Hotel paused", hotel);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const RESET_HOURS = 24;

/** Owner apne account me nahi ja pa raha: ek baar chalne wala link banao jo Super Admin use khud bhej de */
const ownerResetLink = async (req, res) => {
    try {
        const owner = await staffModel.findOne({
            where: { fk_hotel_id: toId(req.params.id) ?? 0, is_deleted: false, status: true },
            include: [{ model: roleModel, as: "role", where: { name: "owner" } }],
            order: [["pk_staff_id", "ASC"]],
        });
        if (!owner) return ResponseService.notFound(res, "This hotel has no active owner account");
        const token = await createResetToken(owner.pk_staff_id, { minutes: RESET_HOURS * 60, createdBy: req.user.pk_staff_id });
        return ResponseService.created(res, "Reset link created", { token, name: owner.staff_name, email: owner.email, hours: RESET_HOURS });
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const assignHotelPlan = async (req, res) => {
    try {
        const id = toId(req.params.id);
        const planId = toId(req.body.plan_id);
        if (!id || !planId) return ResponseService.badRequest(res, "Hotel id and plan id are required");

        const [hotel, plan] = await Promise.all([
            hotelModel.findOne({ where: { pk_hotel_id: id, is_deleted: false } }),
            planModel.findOne({ where: { pk_plan_id: planId } }),
        ]);
        if (!hotel || !plan) return ResponseService.notFound(res, "Hotel or plan not found");

        const days = toInt(req.body.custom_days, plan.duration_days);
        const extend = toBool(req.body.extend, false);
        const now = new Date();
        const baseTime = extend && hotel.plan_expires_at && new Date(hotel.plan_expires_at).getTime() > now.getTime()
            ? new Date(hotel.plan_expires_at).getTime()
            : now.getTime();
        const ends = days > 0 ? new Date(baseTime + days * DAY_MS) : null;

        await hotel.update({ fk_plan_id: plan.pk_plan_id, plan_expires_at: ends });
        await subscriptionModel.update(
            { status: "active", approved_by: req.user.pk_staff_id },
            { where: { fk_hotel_id: hotel.pk_hotel_id, status: "pending" } },
        );
        await subscriptionModel.create({
            fk_hotel_id: hotel.pk_hotel_id,
            fk_plan_id: plan.pk_plan_id,
            amount_paid: req.body.amount_paid ?? plan.price,
            billing_cycle: plan.plan_code,
            payment_mode: req.body.payment_mode || "manual",
            payment_ref: req.body.payment_ref || (extend ? "Renewed by Super Admin" : "Assigned by Super Admin"),
            starts_at: now,
            ends_at: ends,
            status: "active",
            approved_by: req.user.pk_staff_id,
        });
        return ResponseService.success(res, `${extend ? "Renewed" : "Assigned"} ${plan.plan_name} for ${hotel.hotel_name}`, hotel);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const listSubscriptions = async (req, res) => {
    try {
        const rows = await subscriptionModel.findAll({
            include: [
                { model: hotelModel, as: "hotel", attributes: ["pk_hotel_id", "hotel_name", "hotel_slug", "city"] },
                { model: planModel, as: "plan", attributes: ["pk_plan_id", "plan_name", "plan_code", "duration_days", "price"] },
            ],
            order: [["pk_sub_id", "DESC"]],
            limit: 150,
        });
        return ResponseService.success(res, "Subscriptions retrieved", rows);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const approveSubscription = async (req, res) => {
    try {
        const id = toId(req.params.id);
        if (!id) return ResponseService.badRequest(res, "Valid subscription id is required");
        const sub = await subscriptionModel.findOne({ where: { pk_sub_id: id } });
        if (!sub) return ResponseService.notFound(res, "Subscription not found");

        const plan = await planModel.findOne({ where: { pk_plan_id: sub.fk_plan_id } });
        const now = new Date();
        const ends = plan && plan.duration_days > 0 ? new Date(now.getTime() + plan.duration_days * DAY_MS) : null;

        await sub.update({ status: "active", starts_at: now, ends_at: ends, approved_by: req.user.pk_staff_id });
        await hotelModel.update({ fk_plan_id: sub.fk_plan_id, plan_expires_at: ends }, { where: { pk_hotel_id: sub.fk_hotel_id } });
        return ResponseService.success(res, "Subscription approved & hotel plan activated", sub);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const listPlans = async (req, res) => {
    try {
        const rows = await planModel.findAll({ order: [["price", "ASC"], ["pk_plan_id", "ASC"]] });
        return ResponseService.success(res, "Plans retrieved", rows);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const savePlan = async (req, res) => {
    try {
        const id = toId(req.params.id);
        const {
            plan_name, plan_code, description, duration_days, price,
            currency_code, currency_symbol,
            max_staff, max_tables, max_dishes, whatsapp_enabled, custom_theme_enabled, is_active,
        } = req.body;
        if (isBlank(plan_name)) return ResponseService.badRequest(res, "Plan name is required");

        const symMap = { INR: "₹", USD: "$", EUR: "€", GBP: "£", AED: "AED" };
        const curCode = isBlank(currency_code) ? "INR" : String(currency_code).trim().toUpperCase().slice(0, 8);
        const curSym = isBlank(currency_symbol) ? (symMap[curCode] || "₹") : String(currency_symbol).trim().slice(0, 8);

        const payload = {
            plan_name: String(plan_name).trim().slice(0, 60),
            description: isBlank(description) ? null : String(description).trim().slice(0, 200),
            duration_days: Math.max(0, toInt(duration_days, 30)),
            price: Math.max(0, Number(price ?? 0)),
            currency_code: curCode,
            currency_symbol: curSym,
            max_staff: Math.max(1, toInt(max_staff, 1)),
            max_tables: Math.max(1, toInt(max_tables, 1)),
            max_dishes: Math.max(1, toInt(max_dishes, 3)),
            whatsapp_enabled: toBool(whatsapp_enabled, false),
            custom_theme_enabled: toBool(custom_theme_enabled, true),
            is_active: toBool(is_active, true),
        };

        if (id) {
            const plan = await planModel.findOne({ where: { pk_plan_id: id } });
            if (!plan) return ResponseService.notFound(res, "Plan not found");
            await plan.update(payload);
            return ResponseService.success(res, "Plan updated", plan);
        }

        const code = slugify(plan_code || plan_name).replace(/-/g, "_").slice(0, 30);
        const exists = await planModel.findOne({ where: { plan_code: code } });
        if (exists) return ResponseService.conflict(res, "Plan code already exists");
        const created = await planModel.create({ ...payload, plan_code: code });
        return ResponseService.created(res, "Plan created", created);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const listComplaints = async (req, res) => {
    try {
        const rows = await complaintModel.findAll({
            include: [{ model: hotelModel, as: "hotel", attributes: ["hotel_name", "hotel_slug"] }],
            order: [["pk_complaint_id", "DESC"]],
            limit: 150,
        });
        return ResponseService.success(res, "Complaints retrieved", rows);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const updateComplaint = async (req, res) => {
    try {
        const id = toId(req.params.id);
        if (!id) return ResponseService.badRequest(res, "Valid complaint id is required");
        const row = await complaintModel.findOne({ where: { pk_complaint_id: id } });
        if (!row) return ResponseService.notFound(res, "Complaint not found");
        const changes = {};
        if (req.body.status !== undefined && ["open", "in_review", "resolved"].includes(req.body.status)) {
            changes.status = req.body.status;
        }
        if (req.body.resolution_note !== undefined) {
            changes.resolution_note = isBlank(req.body.resolution_note) ? null : String(req.body.resolution_note).trim().slice(0, 1000);
        }
        await row.update(changes);
        return ResponseService.success(res, "Complaint updated", row);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const listSupport = async (req, res) => {
    try {
        const rows = await supportTicketModel.findAll({
            include: [{ model: hotelModel, as: "hotel", attributes: ["hotel_name", "hotel_slug"] }],
            order: [["pk_ticket_id", "DESC"]],
            limit: 150,
        });
        return ResponseService.success(res, "Support tickets retrieved", rows);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const updateSupport = async (req, res) => {
    try {
        const id = toId(req.params.id);
        if (!id) return ResponseService.badRequest(res, "Valid ticket id is required");
        const row = await supportTicketModel.findOne({ where: { pk_ticket_id: id } });
        if (!row) return ResponseService.notFound(res, "Ticket not found");

        const { status, admin_reply } = req.body;
        const changes = {};
        if (status !== undefined) {
            if (!["open", "in_progress", "resolved", "closed"].includes(status)) return ResponseService.badRequest(res, "Invalid status");
            changes.status = status;
            if (status === "resolved" || status === "closed") changes.resolved_at = new Date();
        }
        if (admin_reply !== undefined) changes.admin_reply = isBlank(admin_reply) ? null : String(admin_reply).trim().slice(0, 2000);
        await row.update(changes);
        return ResponseService.success(res, "Ticket updated", row);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const updateHotelRating = async (req, res) => {
    try {
        const id = toId(req.params.id);
        if (!id) return ResponseService.badRequest(res, "Valid hotel id is required");
        const hotel = await hotelModel.findOne({ where: { pk_hotel_id: id, is_deleted: false } });
        if (!hotel) return ResponseService.notFound(res, "Hotel not found");

        const rating = Number(req.body.google_rating);
        if (!Number.isFinite(rating) || (rating !== 0 && (rating < 1 || rating > 5))) {
            return ResponseService.badRequest(res, "Rating must be 0 (no rating) or between 1 and 5");
        }
        const changes = { google_rating: Math.round(rating * 10) / 10 };
        if (req.body.google_reviews_count !== undefined) {
            changes.google_reviews_count = Math.max(0, toInt(req.body.google_reviews_count, hotel.google_reviews_count));
        }
        await hotel.update(changes);
        return ResponseService.success(res, "Hotel rating updated", hotel);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const getPlatformSettings = async (req, res) => {
    try {
        return ResponseService.success(res, "Platform config retrieved", await getPlatformConfig());
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const updatePlatformSettings = async (req, res) => {
    try {
        await getPlatformConfig();
        const row = await platformConfigModel.findOne({ where: { config_key: "global" } });
        const b = req.body;
        const changes = {};

        if (!isBlank(b.platform_name)) changes.platform_name = String(b.platform_name).trim().slice(0, 80);
        if (!isBlank(b.platform_tagline)) changes.platform_tagline = String(b.platform_tagline).trim().slice(0, 160);
        if (!isBlank(b.platform_currency_code)) changes.platform_currency_code = String(b.platform_currency_code).trim().toUpperCase().slice(0, 8);
        if (!isBlank(b.platform_currency_symbol)) changes.platform_currency_symbol = String(b.platform_currency_symbol).trim().slice(0, 8);
        if (b.default_hotel_rating !== undefined) {
            const r = Number(b.default_hotel_rating);
            // 0 = new hotels start unrated (frontend hides it)
            if (Number.isFinite(r) && (r === 0 || (r >= 1 && r <= 5))) changes.default_hotel_rating = Math.round(r * 10) / 10;
        }
        if (Array.isArray(b.currencies) && b.currencies.length) {
            changes.currencies_json = JSON.stringify(b.currencies.slice(0, 30));
        }
        if (Array.isArray(b.tints) && b.tints.length) {
            changes.tints_json = JSON.stringify(b.tints.slice(0, 30));
        }
        if (Array.isArray(b.illustrations) && b.illustrations.length) {
            changes.illustrations_json = JSON.stringify(b.illustrations.slice(0, 60));
        }
        if (Array.isArray(b.portion_presets) && b.portion_presets.length) {
            changes.portion_presets_json = JSON.stringify(b.portion_presets.slice(0, 20));
        }
        if (Array.isArray(b.guide_sections)) {
            changes.guide_sections_json = JSON.stringify(b.guide_sections.slice(0, 20));
        }
        if (b.i18n_overrides && typeof b.i18n_overrides === "object" && !Array.isArray(b.i18n_overrides)) {
            changes.i18n_overrides_json = JSON.stringify(b.i18n_overrides);
        }

        await row.update(changes);
        return ResponseService.success(res, "Platform settings updated", platformConfigDto(row));
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const listDemoRequests = async (req, res) => {
    try {
        const rows = await demoRequestModel.findAll({
            order: [["pk_demo_id", "DESC"]],
            limit: 200,
        });
        return ResponseService.success(res, "Demo requests retrieved", rows);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

const updateDemoRequest = async (req, res) => {
    try {
        const id = toId(req.params.id);
        if (!id) return ResponseService.badRequest(res, "Valid demo request id is required");
        const row = await demoRequestModel.findOne({ where: { pk_demo_id: id } });
        if (!row) return ResponseService.notFound(res, "Demo request not found");

        const { status, admin_notes } = req.body;
        const changes = {};
        if (status !== undefined) {
            if (!["new", "contacted", "demo_scheduled", "converted", "closed"].includes(status)) {
                return ResponseService.badRequest(res, "Invalid status");
            }
            changes.status = status;
        }
        if (admin_notes !== undefined) {
            changes.admin_notes = isBlank(admin_notes) ? null : String(admin_notes).trim().slice(0, 2000);
        }
        await row.update(changes);
        return ResponseService.success(res, "Demo request updated", row);
    } catch (e) {
        return ResponseService.error(res, e.message);
    }
};

export {
    ownerResetLink, dashboard, listHotels, toggleHotelStatus, assignHotelPlan, updateHotelRating,
    listSubscriptions, approveSubscription,
    listPlans, savePlan, listComplaints, updateComplaint, listSupport, updateSupport,
    getPlatformSettings, updatePlatformSettings, listDemoRequests, updateDemoRequest,
};
