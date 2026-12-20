import fs from "fs";
import path from "path";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import validator from "validator";
import { Op, fn, col, where as sqlWhere } from "sequelize";
import { dbConnect } from "../config/db.config.js";
import ResponseService from "../utils/httpService.js";
import { staffModel, roleModel, hotelModel, paymentMethodModel, planModel } from "../model/index.js";
import { DEFAULT_PAYMENT_METHODS } from "../model/paymentMethodModel.js";
import { seedDefaultStages } from "../model/orderStageModel.js";
import { getPlatformConfig } from "../model/platformConfigModel.js";
import { consumeResetToken, createResetToken, tokenIsStale, passwordStamp } from "../services/passwordReset.js";
import { mailReady, sendResetMail, siteUrl } from "../services/mailer.js";
import { isBlank, slugify } from "../utils/hotelScope.js";
import { UPLOAD_DIR } from "../config/uploads.js";

const SALT_ROUNDS = 10;
const MIN_PASSWORD = 8;
const ACCESS_TTL_SEC = Math.max(60, Number(process.env.JWT_ACCESS_TTL_SEC) || 3600); // 1 hour
const SESSION_TTL_MS = Math.max(300_000, (Number(process.env.JWT_SESSION_TTL_HOURS) || 24) * 3600_000); // 1 day max session
// JWT_REFRESH_SECRET .env me ho to wahi (alag secret behtar hai). Na ho to purana fallback, taaki chalu sessions na tootein
const refreshSecret = () => process.env.JWT_REFRESH_SECRET || `${process.env.JWT_SECRET}_refresh`;
const JWT_VERIFY = { algorithms: ["HS256"] };

// Email na mile tab bhi ek bcrypt compare chalao, taaki jawab ke samay se pata na chale ki account hai ya nahi
let dummyHash = null;
const dummyCompare = async (password) => {
    dummyHash ??= await bcrypt.hash("not-a-real-password-placeholder", SALT_ROUNDS);
    await bcrypt.compare(String(password), dummyHash);
    return false;
};
const removeFile = (filename) => { if (filename) fs.unlink(path.join(UPLOAD_DIR, filename), () => {}); };
const sameEmail = (email) => sqlWhere(fn("lower", col("email")), email.trim().toLowerCase());

const issueTokens = (staff, sessionEnd = Date.now() + SESSION_TTL_MS) => {
    const remainingSec = Math.floor((sessionEnd - Date.now()) / 1000);
    const accessSec = Math.max(1, Math.min(ACCESS_TTL_SEC, remainingSec));
    const refreshSec = Math.max(1, remainingSec);
    const token = jwt.sign({ id: staff.pk_staff_id, hotel: staff.fk_hotel_id, kind: "access" }, process.env.JWT_SECRET, {
        expiresIn: accessSec,
    });
    const refresh_token = jwt.sign({ id: staff.pk_staff_id, hotel: staff.fk_hotel_id, kind: "refresh", sessionEnd }, refreshSecret(), {
        expiresIn: refreshSec,
    });
    return { token, refresh_token };
};

/** Frontend ko jo chahiye: staff, role aur hotel ki chhoti info */
const userDto = (staff, role, hotel) => ({
    pk_staff_id: staff.pk_staff_id,
    staff_name: staff.staff_name,
    email: staff.email,
    role: String(role?.name ?? "").toLowerCase(),
    fk_hotel_id: staff.fk_hotel_id,
    hotel: hotel
        ? { pk_hotel_id: hotel.pk_hotel_id, hotel_name: hotel.hotel_name, hotel_slug: hotel.hotel_slug }
        : null,
});

const Login = async (req, res) => {
    try {
        const { email, password } = req.body;
        if (isBlank(email) || isBlank(password)) return ResponseService.badRequest(res, "Email and password are required");
        if (!validator.isEmail(String(email).trim())) return ResponseService.badRequest(res, "Please enter a valid email");

        const staff = await staffModel.findOne({
            where: { is_deleted: false, [Op.and]: [sameEmail(email)] },
            include: [{ model: roleModel, as: "role", attributes: ["id", "name"] }],
        });
        // Pehle password, phir "inactive". Warna bina password ke pata chal jata ki email registered hai
        const isMatch = staff ? await bcrypt.compare(String(password), staff.password_hash) : await dummyCompare(password);
        if (!isMatch) return ResponseService.badRequest(res, "Invalid email or password");
        if (!staff.status) return ResponseService.badRequest(res, "Your account is inactive, contact the owner");

        const roleName = String(staff.role?.name ?? "").toLowerCase();
        let hotel = null;
        if (roleName !== "super_admin") {
            hotel = await hotelModel.findOne({ where: { pk_hotel_id: staff.fk_hotel_id, is_deleted: false } });
            if (!hotel) return ResponseService.badRequest(res, "Your hotel is not active");
            if (hotel.is_active === false) return ResponseService.forbidden(res, "Your hotel account is paused. Please contact support.");
        }

        return ResponseService.success(res, "Login successfully", { user: userDto(staff, staff.role, hotel), ...issueTokens(staff) });
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

/** Token se wapas user (page refresh par session wapas banane ke liye) */
const Me = async (req, res) => {
    try {
        const hotel = req.user.fk_hotel_id ? await hotelModel.findOne({ where: { pk_hotel_id: req.user.fk_hotel_id } }) : null;
        const staff = await staffModel.findOne({ where: { pk_staff_id: req.user.pk_staff_id } });
        return ResponseService.success(res, "Success", userDto(staff, { name: req.user.role }, hotel));
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

const UpdateProfile = async (req, res) => {
    try {
        const { staff_name } = req.body;
        if (isBlank(staff_name)) return ResponseService.badRequest(res, "Name is required");
        const staff = await staffModel.findOne({ where: { pk_staff_id: req.user.pk_staff_id, is_deleted: false } });
        if (!staff) return ResponseService.notFound(res, "User not found");
        await staff.update({ staff_name: staff_name.trim().slice(0, 100) });
        const hotel = req.user.fk_hotel_id ? await hotelModel.findOne({ where: { pk_hotel_id: req.user.fk_hotel_id } }) : null;
        return ResponseService.success(res, "Profile updated successfully", userDto(staff, { name: req.user.role }, hotel));
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

const ChangePassword = async (req, res) => {
    try {
        const { current_password, new_password } = req.body;
        if (isBlank(current_password) || isBlank(new_password)) {
            return ResponseService.badRequest(res, "Current and new password are required");
        }
        if (String(new_password).length < MIN_PASSWORD) {
            return ResponseService.badRequest(res, `New password must be at least ${MIN_PASSWORD} characters`);
        }
        const staff = await staffModel.findOne({ where: { pk_staff_id: req.user.pk_staff_id } });
        if (!(await bcrypt.compare(String(current_password), staff.password_hash))) {
            return ResponseService.badRequest(res, "Current password is wrong");
        }
        // password_changed_at set: baaki sab devices ke purane token / refresh token band.
        // Is device ke liye naya token pair wapas bhejte hain (iat >= stamp, isliye ye stale nahi hoga)
        await staff.update({ password_hash: await bcrypt.hash(String(new_password), SALT_ROUNDS), password_changed_at: passwordStamp() });
        return ResponseService.success(res, "Password changed successfully", issueTokens(staff));
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

const RESET_MINUTES = 30;

/**
 * Password bhool gaye. Account ho ya na ho, jawab hamesha ek jaisa (koi ye na jaan sake ki kaunsi email registered hai).
 * Email ki setting (.env SMTP_*) na ho to saaf bata do, warna user intezaar karta rahega.
 */
const ForgotPassword = async (req, res) => {
    try {
        const email = String(req.body.email ?? "").trim();
        if (!validator.isEmail(email)) return ResponseService.badRequest(res, "Please enter a valid email");
        if (!mailReady()) {
            return ResponseService.success(res, "Password emails are not set up yet", { emailed: false });
        }
        // Jawab email bhejne ka intezaar nahi karta: warna samay dekh kar pata chal jata ki account hai
        void (async () => {
            const staff = await staffModel.findOne({ where: { is_deleted: false, status: true, [Op.and]: [sameEmail(email)] } });
            if (!staff) return;
            const token = await createResetToken(staff.pk_staff_id, { minutes: RESET_MINUTES });
            await sendResetMail(staff.email, `${siteUrl()}/staff/reset-password#${token}`, RESET_MINUTES);
        })().catch((e) => console.log("reset mail failed:", e.message));
        return ResponseService.success(res, "If this email has an account, a reset link is on its way", { emailed: true });
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

const ResetPassword = async (req, res) => {
    try {
        const { token, new_password } = req.body;
        if (isBlank(token)) return ResponseService.badRequest(res, "This link is not valid. Ask for a new one");
        if (isBlank(new_password) || String(new_password).length < MIN_PASSWORD) {
            return ResponseService.badRequest(res, `New password must be at least ${MIN_PASSWORD} characters`);
        }
        const staff = await consumeResetToken(token, new_password);
        if (!staff) return ResponseService.badRequest(res, "This link has expired or was already used. Ask for a new one");
        return ResponseService.success(res, "Password changed. Sign in with your new password");
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

/** Naya hotel + uska owner login ek saath (SaaS signup) */
const RegisterHotel = async (req, res) => {
    const logo = req.files?.logo?.[0] ?? null;
    const cover = req.files?.cover_image?.[0] ?? null;
    const fail = (fn_, message) => { removeFile(logo?.filename); removeFile(cover?.filename); return fn_(res, message); };
    try {
        const { hotel_name, phone_number, hotel_address, owner_name, email, password, city, whatsapp_number, latitude, longitude } = req.body;
        if (isBlank(hotel_name)) return fail(ResponseService.badRequest, "Hotel name is required");
        if (isBlank(phone_number)) return fail(ResponseService.badRequest, "Phone number is required");
        if (isBlank(hotel_address)) return fail(ResponseService.badRequest, "Hotel address is required");
        if (isBlank(owner_name)) return fail(ResponseService.badRequest, "Owner name is required");
        if (isBlank(email) || !validator.isEmail(String(email).trim())) return fail(ResponseService.badRequest, "Please enter a valid email");
        if (isBlank(password) || String(password).length < MIN_PASSWORD) {
            return fail(ResponseService.badRequest, `Password must be at least ${MIN_PASSWORD} characters`);
        }

        if (await staffModel.findOne({ where: { [Op.and]: [sameEmail(email)] } })) {
            return fail(ResponseService.conflict, "Email already exists");
        }

        const ownerRole = await roleModel.findOne({ where: { name: "owner", is_deleted: false } });
        if (!ownerRole) return fail(ResponseService.error, "Roles are not set up. Run: npm run seed");

        const [freePlan, cfg] = await Promise.all([
            planModel.findOne({ where: { plan_code: "free" } }),
            getPlatformConfig(),
        ]);
        const base = slugify(hotel_name);
        let slug = base;
        for (let n = 2; await hotelModel.findOne({ where: { hotel_slug: slug } }); n++) slug = `${base}-${n}`;

        const la = !isBlank(latitude) && Number.isFinite(Number(latitude)) ? Number(latitude) : null;
        const lo = !isBlank(longitude) && Number.isFinite(Number(longitude)) ? Number(longitude) : null;

        const { hotel, staff } = await dbConnect.transaction(async (t) => {
            const hotel = await hotelModel.create({
                hotel_name: hotel_name.trim(),
                owner_name: owner_name.trim(),
                city: isBlank(city) ? null : String(city).trim().slice(0, 80),
                whatsapp_number: isBlank(whatsapp_number) ? null : String(whatsapp_number).trim().slice(0, 20),
                phone_number: String(phone_number).trim(),
                hotel_address: hotel_address.trim(),
                hotel_slug: slug,
                logo: logo?.filename ?? null,
                cover_image: cover?.filename ?? null,
                latitude: la,
                longitude: lo,
                google_rating: cfg.default_hotel_rating ?? 0,
                fk_plan_id: freePlan?.pk_plan_id ?? null,
            }, { transaction: t });

            await seedDefaultStages(hotel.pk_hotel_id, t);
            await paymentMethodModel.bulkCreate(
                DEFAULT_PAYMENT_METHODS.map((m, i) => ({ ...m, fk_hotel_id: hotel.pk_hotel_id, sort_order: i })),
                { transaction: t },
            );
            const staff = await staffModel.create({
                fk_hotel_id: hotel.pk_hotel_id,
                fk_role_id: ownerRole.id,
                staff_name: owner_name.trim(),
                email: String(email).trim().toLowerCase(),
                password_hash: await bcrypt.hash(String(password), SALT_ROUNDS),
            }, { transaction: t });
            return { hotel, staff };
        });

        return ResponseService.created(res, "Hotel registered successfully", {
            user: userDto(staff, ownerRole, hotel),
            ...issueTokens(staff),
        });
    } catch (error) {
        return fail(ResponseService.error, error.message);
    }
};

const Refresh = async (req, res) => {
    try {
        const raw = String(req.body?.refresh_token ?? "").trim();
        if (!raw) return ResponseService.unauthorized(res, "Refresh token is required");

        let decoded;
        try {
            decoded = jwt.verify(raw, refreshSecret(), JWT_VERIFY);
        } catch {
            return ResponseService.unauthorized(res, "Session expired - Please login again");
        }
        if (decoded?.kind !== "refresh" || !decoded?.sessionEnd || Number(decoded.sessionEnd) <= Date.now()) {
            return ResponseService.unauthorized(res, "Session expired - Please login again");
        }

        const staff = await staffModel.findOne({
            where: { pk_staff_id: decoded.id, is_deleted: false },
            include: [{ model: roleModel, as: "role", attributes: ["id", "name"] }],
        });
        if (!staff || !staff.status) return ResponseService.unauthorized(res, "Account is inactive");
        if (tokenIsStale(decoded, staff)) return ResponseService.unauthorized(res, "Session expired - Please login again");

        const roleName = String(staff.role?.name ?? "").toLowerCase();
        let hotel = null;
        if (roleName !== "super_admin") {
            hotel = await hotelModel.findOne({ where: { pk_hotel_id: staff.fk_hotel_id, is_deleted: false } });
            if (!hotel || hotel.is_active === false) return ResponseService.forbidden(res, "Hotel account is inactive or paused");
        }

        return ResponseService.success(res, "Token refreshed", {
            user: userDto(staff, staff.role, hotel),
            ...issueTokens(staff, Number(decoded.sessionEnd)),
        });
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

export { ForgotPassword, ResetPassword, Login, Me, UpdateProfile, ChangePassword, RegisterHotel, Refresh };
