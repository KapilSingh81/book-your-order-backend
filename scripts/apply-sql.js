/**
 * Apply a SQL migration file statement by statement, outside any transaction
 * (required for CREATE INDEX CONCURRENTLY).
 *   npm run db:migrate -- migrations/001_indexes.sql
 * Statements are split on ";" at end of line; "--" comment lines are ignored.
 */
import fs from "fs";
import "../config/env.js";
import { dbConnect } from "../config/db.config.js";

const file = process.argv[2];
if (!file || !fs.existsSync(file)) {
    console.error("Usage: npm run db:migrate -- migrations/<file>.sql");
    process.exit(1);
}

const statements = fs.readFileSync(file, "utf8")
    .split("\n").filter((l) => !l.trim().startsWith("--")).join("\n")
    .split(/;\s*(?:\n|$)/).map((s) => s.trim()).filter(Boolean);

try {
    await dbConnect.authenticate();
    for (const sql of statements) {
        const head = sql.replace(/\s+/g, " ").slice(0, 110);
        process.stdout.write(`-> ${head} ... `);
        await dbConnect.query(sql);
        console.log("ok");
    }
    await dbConnect.close();
    console.log(`Applied ${statements.length} statement(s) from ${file}`);
} catch (err) {
    console.log("FAILED");
    console.error(err.message);
    console.error("If an index build failed, it may be left INVALID: DROP INDEX CONCURRENTLY \"<name>\"; fix the data, re-run.");
    process.exit(1);
}
