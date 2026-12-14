import "dotenv/config";
import { dbConnect } from "../config/db.config.js";
import "../model/index.js";
import { seedRoles } from "./roles.js";

try {
    await dbConnect.authenticate();
    await dbConnect.sync({ alter: String(process.env.DB_SYNC_ALTER ?? "true") === "true" });
    await seedRoles();
    console.log("DB synced & Super Admin / roles / plans ready.");
    await dbConnect.close();
} catch (err) {
    console.error("Failed:", err.message);
    process.exit(1);
}
