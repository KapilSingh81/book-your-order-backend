import { Op } from "sequelize";
import { hotelModel, planModel, staffModel, roleModel, tableModel, dishModel } from "../model/index.js";

/**
 * Resolve effective plan for a hotel (falls back to free plan if missing or expired).
 * opts.transaction + opts.lock=true ho to hotel ki row lock ho jati hai (SELECT ... FOR UPDATE),
 * taaki do request ek saath limit ke paar na ja sakein.
 */
export const effectivePlanOf = async (hotelId, { transaction = null, lock = false } = {}) => {
    const hotel = await hotelModel.findOne({
        where: { pk_hotel_id: hotelId, is_deleted: false },
        ...(transaction ? { transaction } : {}),
        ...(transaction && lock ? { lock: transaction.LOCK.UPDATE } : {}),
    });
    const tx = transaction ? { transaction } : {};
    const free = await planModel.findOne({ where: { plan_code: "free" }, ...tx });
    let plan = hotel?.fk_plan_id ? await planModel.findOne({ where: { pk_plan_id: hotel.fk_plan_id }, ...tx }) : free;
    if (!plan) plan = free;
    const expired = !!(hotel?.plan_expires_at && new Date(hotel.plan_expires_at).getTime() < Date.now() && plan?.plan_code !== "free");
    if (expired && free) plan = free;
    return { hotel, plan, expired };
};

/** Staff ginti me owner nahi aata. Inactive (status=false) staff bhi ginti me hai, isliye wapas active karne par limit nahi badhti */
export const usageOf = async (hotelId, { transaction = null } = {}) => {
    const tx = transaction ? { transaction } : {};
    const ownerRole = await roleModel.findOne({ where: { name: "owner" }, ...tx });
    const staffWhere = { fk_hotel_id: hotelId, is_deleted: false };
    if (ownerRole) staffWhere.fk_role_id = { [Op.ne]: ownerRole.id };

    const [staffCount, tableCount, dishCount] = await Promise.all([
        staffModel.count({ where: staffWhere, ...tx }),
        tableModel.count({ where: { fk_hotel_id: hotelId, is_deleted: false }, ...tx }),
        dishModel.count({ where: { fk_hotel_id: hotelId, is_deleted: false }, ...tx }),
    ]);
    return { staff: staffCount, tables: tableCount, dishes: dishCount };
};

/**
 * Limit check. Race-safe tabhi hai jab transaction diya ho: hotel row lock hoti hai, phir ginti,
 * aur create usi transaction me hona chahiye (lock commit tak rehta hai).
 */
export const checkLimit = async (hotelId, resource, adding = 1, { transaction = null } = {}) => {
    const { plan } = await effectivePlanOf(hotelId, { transaction, lock: !!transaction });
    if (!plan) return null;
    const usage = await usageOf(hotelId, { transaction });
    const map = {
        staff: { limit: plan.max_staff, current: usage.staff, label: "staff members" },
        table: { limit: plan.max_tables, current: usage.tables, label: "tables" },
        dish: { limit: plan.max_dishes, current: usage.dishes, label: "dishes" },
    };
    map.dishes = map.dish;
    map.tables = map.table;
    const info = map[resource];
    if (!info) return null;
    if (info.current + adding > info.limit) {
        return {
            code: "PLAN_LIMIT_REACHED",
            resource,
            limit: info.limit,
            current: info.current,
            plan: plan.plan_name,
            message: `Your ${plan.plan_name} plan allows up to ${info.limit} ${info.label}. Upgrade your plan to add more.`,
        };
    }
    return null;
};
