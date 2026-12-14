import { Op } from "sequelize";
import { hotelModel, planModel, staffModel, roleModel, tableModel, dishModel } from "../model/index.js";

/** Resolve effective plan for a hotel (falls back to free plan if missing or expired) */
export const effectivePlanOf = async (hotelId) => {
    const hotel = await hotelModel.findOne({ where: { pk_hotel_id: hotelId, is_deleted: false } });
    const free = await planModel.findOne({ where: { plan_code: "free" } });
    let plan = hotel?.fk_plan_id ? await planModel.findOne({ where: { pk_plan_id: hotel.fk_plan_id } }) : free;
    if (!plan) plan = free;
    const expired = !!(hotel?.plan_expires_at && new Date(hotel.plan_expires_at).getTime() < Date.now() && plan?.plan_code !== "free");
    if (expired && free) plan = free;
    return { hotel, plan, expired };
};

export const usageOf = async (hotelId) => {
    const ownerRole = await roleModel.findOne({ where: { name: "owner" } });
    const staffWhere = { fk_hotel_id: hotelId, is_deleted: false };
    if (ownerRole) staffWhere.fk_role_id = { [Op.ne]: ownerRole.id };

    const [staffCount, tableCount, dishCount] = await Promise.all([
        staffModel.count({ where: staffWhere }),
        tableModel.count({ where: { fk_hotel_id: hotelId, is_deleted: false } }),
        dishModel.count({ where: { fk_hotel_id: hotelId, is_deleted: false } }),
    ]);
    return { staff: staffCount, tables: tableCount, dishes: dishCount };
};

export const checkLimit = async (hotelId, resource, adding = 1) => {
    const { plan } = await effectivePlanOf(hotelId);
    if (!plan) return null;
    const usage = await usageOf(hotelId);
    const map = {
        staff: { limit: plan.max_staff, current: usage.staff, label: "staff members" },
        table: { limit: plan.max_tables, current: usage.tables, label: "tables" },
        dish: { limit: plan.max_dishes, current: usage.dishes, label: "dishes" },
    };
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
