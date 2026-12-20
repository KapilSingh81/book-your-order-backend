import { rateLimit } from "../middleware/rateLimit.js";
import express from "express";
import { ForgotPassword, ResetPassword, Login, Me, UpdateProfile, ChangePassword, RegisterHotel, Refresh } from "../controller/authController.js";
import Auth from "../middleware/auth.js";
import { upload } from "../middleware/upload.js";

const authRouter = express.Router();

/**
 * @swagger
 * tags:
 *   name: Auth
 *   description: Login, signup and password
 */

/**
 * @swagger
 * /api/auth/login:
 *   post:
 *     summary: Staff login (owner / counter / kitchen)
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password]
 *             properties:
 *               email: { type: string, example: owner@hotelsunrise.in }
 *               password: { type: string, example: Owner@123 }
 *     responses:
 *       200:
 *         description: Returns { user, token }
 *       400:
 *         description: Invalid credentials
 */
// Sirf galat koshish ginti hai: ek email par 10 (IP chahe koi bhi ho), ek jagah (IP) se kul 50, har 15 minute me
const wait = "Too many wrong attempts. Wait 15 minutes and try again";
const emailKey = (req) => String(req.body?.email ?? "").trim().toLowerCase().slice(0, 150);
const loginGuard = [
    rateLimit({ windowMs: 15 * 60_000, max: 50, failuresOnly: true, message: wait }),
    rateLimit({ windowMs: 15 * 60_000, max: 10, keyBy: emailKey, ipless: true, failuresOnly: true, message: wait }),
];
authRouter.post("/login", loginGuard, Login);
authRouter.post("/refresh", rateLimit({ windowMs: 15 * 60_000, max: 60 }), Refresh);

/**
 * @swagger
 * /api/auth/forgot-password:
 *   post:
 *     summary: Email a one-time password reset link
 *     tags: [Auth]
 * /api/auth/reset-password:
 *   post:
 *     summary: Set a new password with the token from the link
 *     tags: [Auth]
 */
authRouter.post("/forgot-password", rateLimit({ windowMs: 15 * 60_000, max: 5 }), ForgotPassword);
authRouter.post("/reset-password", rateLimit({ windowMs: 15 * 60_000, max: 20 }), ResetPassword);

/**
 * @swagger
 * /api/auth/register-hotel:
 *   post:
 *     summary: Register a new hotel with its owner login
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [hotel_name, phone_number, hotel_address, owner_name, email, password]
 *             properties:
 *               hotel_name: { type: string, example: Hotel Sunrise }
 *               phone_number: { type: string, example: "9876543210" }
 *               hotel_address: { type: string, example: MG Road, Pune }
 *               owner_name: { type: string, example: Ramesh }
 *               email: { type: string, example: owner@hotelsunrise.in }
 *               password: { type: string, example: Owner@123 }
 *     responses:
 *       201:
 *         description: Hotel and owner created, returns { user, token }
 *       409:
 *         description: Email already exists
 */
authRouter.post(
    "/register-hotel",
    rateLimit({ windowMs: 60 * 60_000, max: 10, message: "Too many sign-ups from this network. Please try again later" }),
    upload.fields([{ name: "logo", maxCount: 1 }, { name: "cover_image", maxCount: 1 }]),
    RegisterHotel,
);

/**
 * @swagger
 * /api/auth/me:
 *   get:
 *     summary: Current logged-in user
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: User with role and hotel
 *       401:
 *         description: Not logged in
 */
authRouter.get("/me", Auth, Me);
authRouter.put("/profile", Auth, UpdateProfile);

/**
 * @swagger
 * /api/auth/change-password:
 *   post:
 *     summary: Change own password
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [current_password, new_password]
 *             properties:
 *               current_password: { type: string }
 *               new_password: { type: string, description: Minimum 8 characters }
 *     responses:
 *       200:
 *         description: Password changed
 */
authRouter.post("/change-password", Auth, rateLimit({ windowMs: 15 * 60_000, max: 10 }), ChangePassword);

export default authRouter;
