import bcrypt from "bcrypt";
import validator from "validator";
import { Op, fn, col, where as sqlWhere } from "sequelize";
import ResponseService from "../utils/httpService.js";
import { dbConnect } from "../config/db.config.js";
import { staffModel, roleModel } from "../model/index.js";
import { hotelIdOf, toId, isBlank } from "../utils/hotelScope.js";
import { passwordStamp } from "../services/passwordReset.js";
import { checkLimit } from "../services/planLimits.js";

const SALT_ROUNDS = 10;
const MIN_PASSWORD = 8;

/** password_hash kabhi response me nahi jayega */
const SAFE = { exclude: ["password_hash"] };
const safe = (staff) => {
    const { password_hash, ...rest } = staff.toJSON();
    return rest;
};

/** Owner sirf ye roles de sakta hai. owner / super_admin kabhi request se assign nahi hote */
const ASSIGNABLE_ROLES = ["counter", "kitchen"];
const roleNameOf = (role) => String(role?.name ?? "").trim().toLowerCase();
const limitError = (message) => Object.assign(new Error(message), { code: "PLAN_LIMIT" });

const sameEmail = (email) => sqlWhere(fn("lower", col("email")), email.trim().toLowerCase());

/** Phone khali ho sakta hai. Return: { phone } ya { error } */
const readPhone = (v) => {
    if (isBlank(v)) return { phone: null };
    const phone = String(v).trim();
    return /^\+?[\d][\d\s-]{5,18}$/.test(phone) ? { phone } : { error: "Please enter a valid phone number" };
};

const create = async (req, res) => {
    try {
        const hotelId = hotelIdOf(req);
        const { staff_name, email, password, status } = req.body;
        const roleId = toId(req.body.fk_role_id);

        if (!hotelId) return ResponseService.badRequest(res, "Hotel id is required");
        if (isBlank(staff_name)) return ResponseService.badRequest(res, "Staff name is required");
        if (isBlank(email)) return ResponseService.badRequest(res, "Email is required");
        if (!validator.isEmail(String(email).trim())) return ResponseService.badRequest(res, "Please enter a valid email address");
        if (!roleId) return ResponseService.badRequest(res, "Role is required");
        if (isBlank(password) || String(password).length < MIN_PASSWORD) {
            return ResponseService.badRequest(res, `Password must be at least ${MIN_PASSWORD} characters`);
        }

        const { phone, error: phoneError } = readPhone(req.body.phone);
        if (phoneError) return ResponseService.badRequest(res, phoneError);

        const role = await roleModel.findOne({ where: { id: roleId, is_deleted: false, status: true } });
        if (!role) return ResponseService.notFound(res, "Role not found");
        // Privilege escalation rokne ke liye: naya staff sirf counter / kitchen ban sakta hai
        if (!ASSIGNABLE_ROLES.includes(roleNameOf(role))) {
            return ResponseService.forbidden(res, "You can only add counter or kitchen staff");
        }

        // Email poori system me ek hi baar (login isi se hoga), deleted staff ka bhi count hota hai
        const exists = await staffModel.findOne({ where: { [Op.and]: [sameEmail(email)] } });
        if (exists) return ResponseService.conflict(res, "Email already exists");

        const password_hash = await bcrypt.hash(String(password), SALT_ROUNDS);
        // Limit check + create ek hi transaction me (hotel row lock), taaki do request ek saath limit paar na karein
        const staff = await dbConnect.transaction(async (t) => {
            const limitErr = await checkLimit(hotelId, "staff", 1, { transaction: t });
            if (limitErr) throw limitError(limitErr.message);
            return staffModel.create({
                fk_hotel_id: hotelId,
                fk_role_id: roleId,
                staff_name: staff_name.trim(),
                email: String(email).trim().toLowerCase(),
                password_hash,
                phone,
                status: status ?? true,
            }, { transaction: t });
        });
        return ResponseService.created(res, "Staff created successfully", safe(staff));
    } catch (error) {
        if (error.code === "PLAN_LIMIT") return ResponseService.forbidden(res, error.message);
        if (error.name === "SequelizeUniqueConstraintError") return ResponseService.conflict(res, "Email already exists");
        return ResponseService.error(res, error.message);
    }
};

const list = async (req, res) => {
    try {
        const hotelId = hotelIdOf(req);
        if (!hotelId) return ResponseService.badRequest(res, "Hotel id is required");

        const filter = { fk_hotel_id: hotelId, is_deleted: false };
        const roleId = toId(req.query.fk_role_id);
        if (roleId) filter.fk_role_id = roleId;
        if (req.query.status !== undefined) filter.status = req.query.status === "true";

        const staff = await staffModel.findAll({ where: filter, attributes: SAFE, order: [["pk_staff_id", "DESC"]] });
        return ResponseService.success(res, "Staff retrieved successfully", staff);
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

/** Staff ek doosre ko call kar sake: sirf naam, role aur number. Counter aur kitchen bhi dekh sakte hain */
const contacts = async (req, res) => {
    try {
        const rows = await staffModel.findAll({
            where: { fk_hotel_id: hotelIdOf(req), is_deleted: false, status: true },
            attributes: ["pk_staff_id", "staff_name", "phone"],
            include: [{ model: roleModel, as: "role", attributes: ["name"] }],
            order: [["staff_name", "ASC"]],
        });
        return ResponseService.success(res, "Contacts retrieved", rows
            .filter((s) => s.pk_staff_id !== req.user.pk_staff_id)
            .map((s) => ({ id: s.pk_staff_id, name: s.staff_name, role: s.role?.name ?? "", phone: s.phone ?? "" })));
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

const getById = async (req, res) => {
    try {
        const id = toId(req.params.id);
        if (!id) return ResponseService.badRequest(res, "Valid staff id is required");

        const staff = await staffModel.findOne({ where: { pk_staff_id: id, fk_hotel_id: hotelIdOf(req), is_deleted: false }, attributes: SAFE });
        if (!staff) return ResponseService.notFound(res, "Staff not found");

        return ResponseService.success(res, "Staff retrieved successfully", staff);
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

const update = async (req, res) => {
    try {
        const id = toId(req.params.id);
        if (!id) return ResponseService.badRequest(res, "Valid staff id is required");

        const staff = await staffModel.findOne({ where: { pk_staff_id: id, fk_hotel_id: hotelIdOf(req), is_deleted: false } });
        if (!staff) return ResponseService.notFound(res, "Staff not found");

        const { staff_name, email, password, status } = req.body;
        if (isBlank(staff_name)) return ResponseService.badRequest(res, "Staff name is required");

        let nextEmail = staff.email;
        if (email !== undefined) {
            if (isBlank(email) || !validator.isEmail(String(email).trim())) {
                return ResponseService.badRequest(res, "Please enter a valid email address");
            }
            nextEmail = String(email).trim().toLowerCase();
            const taken = await staffModel.findOne({ where: { pk_staff_id: { [Op.ne]: id }, [Op.and]: [sameEmail(nextEmail)] } });
            if (taken) return ResponseService.conflict(res, "Email already exists");
        }

        let nextRole = staff.fk_role_id;
        if (req.body.fk_role_id !== undefined && toId(req.body.fk_role_id) !== staff.fk_role_id) {
            // Role badalna: khud ka nahi, owner ka nahi, aur naya role sirf counter / kitchen
            if (req.user?.pk_staff_id === id) return ResponseService.forbidden(res, "You cannot change your own role");
            const current = await roleModel.findOne({ where: { id: staff.fk_role_id } });
            if (!ASSIGNABLE_ROLES.includes(roleNameOf(current))) {
                return ResponseService.forbidden(res, "The role of this account cannot be changed");
            }
            nextRole = toId(req.body.fk_role_id);
            const role = nextRole && (await roleModel.findOne({ where: { id: nextRole, is_deleted: false, status: true } }));
            if (!role) return ResponseService.notFound(res, "Role not found");
            if (!ASSIGNABLE_ROLES.includes(roleNameOf(role))) {
                return ResponseService.forbidden(res, "You can only assign the counter or kitchen role");
            }
            // counter <-> kitchen se staff ginti nahi badalti (owner ginti me nahi, aur owner ka role badal nahi sakta),
            // inactive staff bhi ginti me hai, isliye status wapas true karne par bhi limit dobara check ki zarurat nahi
        }

        const changes = { staff_name: staff_name.trim(), email: nextEmail, fk_role_id: nextRole, status: status ?? staff.status };

        if (req.body.phone !== undefined) {
            const { phone, error } = readPhone(req.body.phone);
            if (error) return ResponseService.badRequest(res, error);
            changes.phone = phone;
        }

        // Password sirf tab badlega jab naya bheja ho
        if (!isBlank(password)) {
            if (String(password).length < MIN_PASSWORD) {
                return ResponseService.badRequest(res, `Password must be at least ${MIN_PASSWORD} characters`);
            }
            changes.password_hash = await bcrypt.hash(String(password), SALT_ROUNDS);
            // Kisi aur ka password badla to uske purane login band. Khud ka badla to apna login chalta rahe
            if (req.user.pk_staff_id !== id) changes.password_changed_at = passwordStamp();
        }

        // Khud ko inactive nahi kar sakte, warna hotel ka aakhri login band ho sakta hai
        if (req.user?.pk_staff_id === id && changes.status === false) {
            return ResponseService.badRequest(res, "You cannot deactivate your own account");
        }

        await staff.update(changes);
        return ResponseService.success(res, "Staff updated successfully", safe(staff));
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

const remove = async (req, res) => {
    try {
        const id = toId(req.params.id);
        if (!id) return ResponseService.badRequest(res, "Valid staff id is required");

        if (req.user?.pk_staff_id === id) {
            return ResponseService.badRequest(res, "You cannot delete your own account");
        }

        const staff = await staffModel.findOne({ where: { pk_staff_id: id, fk_hotel_id: hotelIdOf(req), is_deleted: false } });
        if (!staff) return ResponseService.notFound(res, "Staff not found");

        await staff.update({ is_deleted: true, status: false });
        return ResponseService.success(res, "Staff deleted successfully");
    } catch (error) {
        return ResponseService.error(res, error.message);
    }
};

export { create, list, contacts, getById, update, remove };
