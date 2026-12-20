import "dotenv/config";

/**
 * Central env reading + boot-time validation.
 * In production the server refuses to start with weak / placeholder secrets.
 */
export const NODE_ENV = (process.env.NODE_ENV || "development").trim();
export const IS_PROD = NODE_ENV === "production";

// Values documented in .env.example / old seed fallbacks. Never allowed in production.
const PLACEHOLDER_JWT = "change-this-to-a-long-random-string";
const DEFAULT_SUPER_EMAILS = ["superadmin@bookyourorder.in", "superadmin@example.com"];
const DEFAULT_SUPER_PASSWORDS = ["SuperAdmin@123", "change-me-strong-password"];

export const bool = (v, def = false) => {
    if (v === undefined || v === null || String(v).trim() === "") return def;
    return ["1", "true", "yes", "on"].includes(String(v).trim().toLowerCase());
};

export const corsOrigins = () =>
    (process.env.CORS_ORIGINS || "").split(",").map((o) => o.trim().replace(/\/+$/, "")).filter(Boolean);

/** Returns list of problems; empty = ok. */
export const envProblems = () => {
    const problems = [];
    const jwt = process.env.JWT_SECRET || "";
    if (!jwt) problems.push("JWT_SECRET is missing");

    if (IS_PROD) {
        if (jwt && jwt.length < 32) problems.push("JWT_SECRET must be at least 32 characters in production");
        if (jwt === PLACEHOLDER_JWT) problems.push("JWT_SECRET is still the .env.example placeholder");

        const email = (process.env.SUPER_ADMIN_EMAIL || "").trim().toLowerCase();
        const pass = process.env.SUPER_ADMIN_PASSWORD || "";
        if (!email) problems.push("SUPER_ADMIN_EMAIL is missing");
        else if (DEFAULT_SUPER_EMAILS.includes(email)) problems.push("SUPER_ADMIN_EMAIL is still the documented default");
        if (!pass) problems.push("SUPER_ADMIN_PASSWORD is missing");
        else if (DEFAULT_SUPER_PASSWORDS.includes(pass)) problems.push("SUPER_ADMIN_PASSWORD is still the documented default");

        if (!corsOrigins().length) problems.push("CORS_ORIGINS must list the allowed frontend origin(s) in production");
    }
    return problems;
};

export const validateEnv = () => {
    const problems = envProblems();
    if (problems.length) {
        console.error(`Refusing to start (NODE_ENV=${NODE_ENV}). Fix these environment variables:`);
        for (const p of problems) console.error(`  - ${p}`);
        process.exit(1);
    }
    if (!IS_PROD) console.warn(`NODE_ENV=${NODE_ENV} (not production): relaxed checks, API docs enabled`);
};
