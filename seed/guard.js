// Imported first by demo seeds: refuse to write demo data into production by accident.
import "dotenv/config";

if ((process.env.NODE_ENV || "").trim() === "production" && String(process.env.FORCE_SEED).toLowerCase() !== "true") {
    console.error("Refusing to run a demo seed with NODE_ENV=production. Set FORCE_SEED=true if you really mean it.");
    process.exit(1);
}
