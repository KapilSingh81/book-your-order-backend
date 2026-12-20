import jwt from "jsonwebtoken";
import ResponseService from "../utils/httpService.js";
import { staffModel, roleModel, hotelModel } from "../model/index.js";
import { tokenIsStale } from "../services/passwordReset.js";

/**
 * Login check. Header: Authorization: Bearer <token>
 * Pass hone par req.user me staff aur uska hotel (fk_hotel_id) aa jata hai.
 * super_admin ke liye fk_hotel_id null hota hai.
 */
const Auth = async (req, res, next) => {
    try {
        const header = req.headers["authorization"];
        if (!header) return ResponseService.unauthorized(res, "Unauthorized - Please login again");
        const token = header.startsWith("Bearer ") ? header.slice(7) : header;

        let decoded;
        try {
            decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
        } catch (err) {
            return ResponseService.unauthorized(
                res,
                err.name === "TokenExpiredError" ? "Session expired - Please login again" : "Unauthorized - Invalid token",
            );
        }
        // Refresh token ya SSE ticket se API nahi chalegi
        if (decoded?.kind === "refresh" || decoded?.typ === "sse") {
            return ResponseService.unauthorized(res, "Unauthorized - Invalid token");
        }

        const staff = await staffModel.findOne({
            where: { pk_staff_id: decoded.id, is_deleted: false },
            attributes: { exclude: ["password_hash"] },
            include: [{ model: roleModel, as: "role", attributes: ["id", "name"] }],
        });
        if (!staff) return ResponseService.unauthorized(res, "User not found");
        if (tokenIsStale(decoded, staff)) return ResponseService.unauthorized(res, "Your password was changed - Please login again");
        if (!staff.status) return ResponseService.unauthorized(res, "Your account is inactive, contact the owner");

        const role = String(staff.role?.name ?? "").toLowerCase();
        if (role !== "super_admin") {
            const hotel = await hotelModel.findOne({ where: { pk_hotel_id: staff.fk_hotel_id, is_deleted: false } });
            if (!hotel) return ResponseService.unauthorized(res, "Hotel not found");
            if (hotel.is_active === false) return ResponseService.forbidden(res, "Your hotel account is currently paused. Contact platform support.");
        }

        req.user = {
            pk_staff_id: staff.pk_staff_id,
            fk_hotel_id: staff.fk_hotel_id,
            fk_role_id: staff.fk_role_id,
            staff_name: staff.staff_name,
            email: staff.email,
            role,
        };
        next();
    } catch (error) {
        console.log(error);
        return ResponseService.error(res, error.message);
    }
};

/** Role check: router.use(Auth, allow("owner", "counter")). Owner ko hotel routes par hamesha ijazat hai */
export const allow = (...roles) => (req, res, next) => {
    const role = req.user?.role;
    if (role === "owner" || roles.includes(role)) return next();
    return ResponseService.forbidden(res, "You do not have permission to do this");
};

/** Strictly Super Admin only (owner bypass allowed nahi hai) */
export const onlySuperAdmin = (req, res, next) => {
    if (req.user?.role === "super_admin") return next();
    return ResponseService.forbidden(res, "Super Admin access required");
};

export default Auth;
