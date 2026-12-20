import bcrypt from "bcrypt";
import { roleModel, planModel, staffModel } from "../model/index.js";
import { DEFAULT_PLANS } from "../model/planModel.js";
import { getPlatformConfig } from "../model/platformConfigModel.js";

export const ROLES = ["super_admin", "owner", "counter", "kitchen"];

/**
 * Boot-time seeding: only cheap, idempotent inserts (roles, default plans, platform config row,
 * first Super Admin). Schema fixes and per-hotel backfills live in scripts/db-maintenance.js
 * (npm run db:maintain) so they never run on every boot.
 */
export const seedRoles = async () => {
    for (const name of ROLES) {
        const [role] = await roleModel.findOrCreate({ where: { name }, defaults: { name } });
        if (role.is_deleted || !role.status) await role.update({ is_deleted: false, status: true });
    }

    for (const p of DEFAULT_PLANS) {
        await planModel.findOrCreate({ where: { plan_code: p.plan_code }, defaults: p });
    }
    await getPlatformConfig();

    // First Super Admin from env. No hardcoded fallback credentials.
    const superEmail = (process.env.SUPER_ADMIN_EMAIL || "").trim().toLowerCase();
    const superPassword = process.env.SUPER_ADMIN_PASSWORD || "";
    if (!superEmail || !superPassword) {
        console.warn("SUPER_ADMIN_EMAIL / SUPER_ADMIN_PASSWORD not set: skipping Super Admin creation");
        return;
    }
    const superRole = await roleModel.findOne({ where: { name: "super_admin", is_deleted: false } });
    if (!superRole) return;
    const existingSuper = await staffModel.findOne({ where: { email: superEmail } });
    if (!existingSuper) {
        await staffModel.create({
            fk_hotel_id: null,
            fk_role_id: superRole.id,
            staff_name: "Platform Super Admin",
            email: superEmail,
            password_hash: await bcrypt.hash(superPassword, 10),
        });
        console.log("Super Admin account created from SUPER_ADMIN_EMAIL");
    }
    // Existing account is left as-is: a disabled / deleted Super Admin stays disabled.
};
