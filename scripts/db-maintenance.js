/**
 * One-off / occasional DB maintenance. NOT run on server boot.
 *   npm run db:maintain
 * - staff_master.fk_hotel_id -> nullable (Super Admin has no hotel)
 * - roles / plans / Super Admin (same as boot)
 * - backfill hotels missing a plan, and hotels missing default order stages
 */
import "../config/env.js";
import { dbConnect } from "../config/db.config.js";
import { hotelModel, planModel, orderStageModel } from "../model/index.js";
import { seedDefaultStages } from "../model/orderStageModel.js";
import { seedRoles } from "../seed/roles.js";

try {
    await dbConnect.authenticate();

    try {
        await dbConnect.query('ALTER TABLE "staff_master" ALTER COLUMN "fk_hotel_id" DROP NOT NULL;');
        console.log("staff_master.fk_hotel_id is nullable");
    } catch (e) {
        console.warn("skip staff_master alter:", e.message);
    }

    await seedRoles();

    const freePlan = await planModel.findOne({ where: { plan_code: "free" } });
    if (freePlan) {
        const [n] = await hotelModel.update({ fk_plan_id: freePlan.pk_plan_id }, { where: { fk_plan_id: null, is_deleted: false } });
        console.log(`hotels given the free plan: ${n}`);
    }

    // Only hotels that have no stages at all
    const withStages = (await orderStageModel.findAll({ attributes: ["fk_hotel_id"], group: ["fk_hotel_id"], raw: true }))
        .map((r) => r.fk_hotel_id);
    const hotels = await hotelModel.findAll({ attributes: ["pk_hotel_id"], where: { is_deleted: false }, raw: true });
    const missing = hotels.filter((h) => !withStages.includes(h.pk_hotel_id));
    for (const h of missing) await seedDefaultStages(h.pk_hotel_id);
    console.log(`hotels given default order stages: ${missing.length}`);

    await dbConnect.close();
    console.log("db:maintain done");
} catch (err) {
    console.error("db:maintain failed:", err.message);
    process.exit(1);
}
