import { Sequelize } from "sequelize";
import { IS_PROD, bool } from "./env.js";

const ssl = bool(process.env.DB_SSL)
  ? {
      ssl: {
        require: true,
        // Verify the server certificate by default. Only set DB_SSL_REJECT_UNAUTHORIZED=false for a DB with a self-signed cert.
        rejectUnauthorized: bool(process.env.DB_SSL_REJECT_UNAUTHORIZED, true),
      },
    }
  : {};

export const dbConnect = new Sequelize(
  process.env.DB_NAME,
  process.env.DB_USER,
  process.env.DB_PASSWORD,
  {
    host: process.env.DB_HOST,
    port: process.env.DB_PORT || 5432,
    dialect: "postgres",
    // Set DB_LOGGING=true to print SQL (never in production)
    logging: !IS_PROD && bool(process.env.DB_LOGGING) ? console.log : false,
    pool: {
      max: Number(process.env.DB_POOL_MAX) || 10,
      min: Number(process.env.DB_POOL_MIN) || 0,
      acquire: 30_000,
      idle: 10_000,
    },
    dialectOptions: ssl,
  }
);

/**
 * sync({ alter }) policy. Development: on by default (DB_SYNC_ALTER=false to turn off).
 * Production: OFF unless DB_SYNC_ALTER=true is set explicitly (use migrations/ instead).
 */
export const syncAlterEnabled = () => {
  const raw = process.env.DB_SYNC_ALTER;
  if (IS_PROD) {
    const on = bool(raw, false);
    if (on) console.warn("WARNING: DB_SYNC_ALTER=true in production. sequelize.sync({ alter: true }) will modify the live schema. Turn it off after this deploy.");
    return on;
  }
  // Dev me bhi default OFF: local .env aksar production DB ki taraf hota hai
  return bool(raw, false);
};

/**
 * Boot-time schema step.
 * NOTE: even sync() WITHOUT alter creates every missing model index (blocking, and a UNIQUE index fails
 * on duplicate rows), so production does not call sync() at all unless asked:
 *   DB_SYNC_ALTER=true -> sync({ alter: true })   (loud warning)
 *   DB_SYNC=true       -> sync()                  (create missing tables + indexes only)
 * Development keeps the old behaviour (sync with alter unless DB_SYNC_ALTER=false).
 */
export const syncSchemaOnBoot = async () => {
  if (IS_PROD) {
    if (syncAlterEnabled()) {
      await dbConnect.sync({ alter: true });
      return "synced (alter)";
    }
    if (bool(process.env.DB_SYNC, false)) {
      await dbConnect.sync();
      return "synced (create missing only)";
    }
    return "schema sync skipped (production: apply migrations/*.sql)";
  }
  // Dev: sirf tab sync jab saaf maanga ho (DB_SYNC=true ya DB_SYNC_ALTER=true), kyunki sync() bhi indexes bana deta hai
  const alter = syncAlterEnabled();
  if (!alter && !bool(process.env.DB_SYNC, false)) return "schema sync skipped (set DB_SYNC=true for a fresh local DB)";
  await dbConnect.sync({ alter });
  return alter ? "synced (alter)" : "synced (no alter)";
};
