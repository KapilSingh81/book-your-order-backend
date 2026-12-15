import bcrypt from "bcrypt";
import { dbConnect } from "../config/db.config.js";
import { roleModel, planModel, staffModel, hotelModel } from "../model/index.js";
import { DEFAULT_PLANS } from "../model/planModel.js";
import { seedDefaultStages } from "../model/orderStageModel.js";
import { getPlatformConfig } from "../model/platformConfigModel.js";

export const ROLES = ["super_admin", "owner", "counter", "kitchen"];

/** Roles, default plans, Super Admin aur existing hotels ke default order stages ensure karo */
export const seedRoles = async () => {
    // Existing DB me staff_master.fk_hotel_id pehle NOT NULL tha -> super_admin ke liye NULL allow karo
    try {
        await dbConnect.query('ALTER TABLE "staff_master" ALTER COLUMN "fk_hotel_id" DROP NOT NULL;');
    } catch { /* already nullable or table just created */ }

    for (const name of ROLES) {
        const [role] = await roleModel.findOrCreate({ where: { name }, defaults: { name } });
        if (role.is_deleted || !role.status) await role.update({ is_deleted: false, status: true });
    }

    for (const p of DEFAULT_PLANS) {
        await planModel.findOrCreate({ where: { plan_code: p.plan_code }, defaults: p });
    }
    await getPlatformConfig();

    // Default Super Admin (reads .env SUPER_ADMIN_EMAIL & SUPER_ADMIN_PASSWORD)
    const superRole = await roleModel.findOne({ where: { name: "super_admin", is_deleted: false } });
    const superEmail = (process.env.SUPER_ADMIN_EMAIL || "superadmin@bookyourorder.in").trim().toLowerCase();
    const superPassword = process.env.SUPER_ADMIN_PASSWORD || "SuperAdmin@123";
    if (superRole) {
        const existingSuper = await staffModel.findOne({ where: { email: superEmail } });
        if (!existingSuper) {
            await staffModel.create({
                fk_hotel_id: null,
                fk_role_id: superRole.id,
                staff_name: "Platform Super Admin",
                email: superEmail,
                password_hash: await bcrypt.hash(superPassword, 10),
            });
            console.log(`Super Admin created in DB: ${superEmail}`);
        } else {
            await existingSuper.update({
                fk_hotel_id: null,
                fk_role_id: superRole.id,
                status: true,
                is_deleted: false,
            });
        }
    }

    // Backfill existing hotels with default plan & order stages if missing
    const freePlan = await planModel.findOne({ where: { plan_code: "free" } });
    const hotels = await hotelModel.findAll({ where: { is_deleted: false } });
    for (const h of hotels) {
        if (!h.fk_plan_id && freePlan) {
            await h.update({ fk_plan_id: freePlan.pk_plan_id });
        }
        await seedDefaultStages(h.pk_hotel_id);
    }
};
