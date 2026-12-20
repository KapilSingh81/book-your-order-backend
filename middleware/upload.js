import multer from "multer";
import path from "path";
import fs from "fs";
import crypto from "crypto";

import { UPLOAD_DIR as uploadDir } from "../config/uploads.js";

const MAX_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/jpeg", "image/jpg", "image/pjpeg", "image/png", "image/webp"]);
const ALLOWED_EXT = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const REJECT = "Only image files are allowed"; // errorHandler isi message ko 400 banata hai

/**
 * Client ka mimetype / naam bharosa layak nahi. File ke pehle bytes (magic bytes) dekh kar asli type nikalo.
 * Sirf JPEG, PNG, WEBP. Return: extension ya null
 */
export const sniffImage = (buf) => {
    if (!buf || buf.length < 12) return null;
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return ".jpg";
    if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ".png";
    if (buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") return ".webp";
    return null;
};

// Pehle memory me (max 2MB), phir check karke hi disk par likhte hain. Bina check ke kuch disk par nahi jata
const base = multer({
    storage: multer.memoryStorage(),
    fileFilter: (req, file, cb) => {
        const ext = path.extname(String(file.originalname ?? "")).toLowerCase();
        if (ALLOWED_MIME.has(String(file.mimetype).toLowerCase()) && (!ext || ALLOWED_EXT.has(ext))) cb(null, true);
        else cb(new Error(REJECT));
    },
    limits: { fileSize: MAX_BYTES, files: 4 },
});

const filesOf = (req) => {
    if (req.file) return [req.file];
    if (Array.isArray(req.files)) return req.files;
    if (req.files && typeof req.files === "object") return Object.values(req.files).flat();
    return [];
};

const removeWritten = (files) => {
    for (const f of files) if (f.path) fs.unlink(f.path, () => {});
};

/** Har file ka type check, phir random naam + server ka chuna extension ke saath disk par likho */
const persist = async (req) => {
    const files = filesOf(req);
    for (const f of files) {
        if (!sniffImage(f.buffer)) return false;
    }
    const written = [];
    try {
        for (const f of files) {
            const ext = sniffImage(f.buffer);
            const filename = `${crypto.randomBytes(16).toString("hex")}${ext}`;
            const full = path.join(uploadDir, filename);
            await fs.promises.writeFile(full, f.buffer, { flag: "wx" });
            Object.assign(f, { filename, destination: uploadDir, path: full, mimetype: ext === ".jpg" ? "image/jpeg" : `image/${ext.slice(1)}` });
            written.push(f);
            delete f.buffer;
        }
    } catch (e) {
        removeWritten(written);
        throw e;
    }
    return true;
};

const wrap = (mw) => (req, res, next) => {
    mw(req, res, (err) => {
        if (err) return next(err);
        persist(req).then((ok) => (ok ? next() : next(new Error(REJECT))), next);
    });
};

/** Purane jaisa API: upload.single("image"), upload.fields([...]). Controllers req.file.filename / req.files[x][0].filename padhte hain */
export const upload = {
    single: (name) => wrap(base.single(name)),
    fields: (spec) => wrap(base.fields(spec)),
    array: (name, max) => wrap(base.array(name, max)),
};
