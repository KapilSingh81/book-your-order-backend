import fs from "fs";
import path from "path";
import "dotenv/config";

/** Where uploaded images live. On Render point this at a persistent disk, e.g. UPLOAD_DIR=/var/data/uploads */
export const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || "uploads");
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
