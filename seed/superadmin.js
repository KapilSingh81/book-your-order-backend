import "dotenv/config";
import { dbConnect, syncSchemaOnBoot } from "../config/db.config.js";
import "../model/index.js";
import { seedRoles } from "./roles.js";

try {
    await dbConnect.authenticate();
    await syncSchemaOnBoot();
    await seedRoles();
    console.log("DB synced & Super Admin / roles / plans ready.");
    await dbConnect.close();
} catch (err) {
    console.error("Failed:", err.message);
    process.exit(1);
}
