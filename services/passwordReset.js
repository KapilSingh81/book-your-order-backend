import crypto from "crypto";
import bcrypt from "bcrypt";
import { Op } from "sequelize";
import { dbConnect } from "../config/db.config.js";
import { passwordResetModel, staffModel } from "../model/index.js";

const hashOf = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");

export const createResetToken = async (staffId, { minutes, createdBy = null }) => {
    const token = crypto.randomBytes(32).toString("base64url");
    // Ek waqt me ek hi link chale: purane bina use hue link band
    await passwordResetModel.update({ used_at: new Date() }, { where: { fk_staff_id: staffId, used_at: null } });
    await passwordResetModel.create({
        fk_staff_id: staffId, token_hash: hashOf(token), fk_created_by: createdBy,
        expires_at: new Date(Date.now() + minutes * 60_000),
    });
    return token;
};

/** JWT ka iat poore second me hota hai, isliye time bhi second tak kaato (warna turant kiya login bhi purana lagega) */
export const passwordStamp = () => new Date(Math.floor(Date.now() / 1000) * 1000);

/** Password badalne se pehle bana token ab nahi chalega */
export const tokenIsStale = (decoded, staff) =>
    !!staff.password_changed_at && Number(decoded?.iat) * 1000 < new Date(staff.password_changed_at).getTime();

/** Return: staff ya null (link galat / purana / use ho chuka) */
export const consumeResetToken = async (token, newPassword) => {
    const password_hash = await bcrypt.hash(String(newPassword), 10);
    return dbConnect.transaction(async (t) => {
        // used_at: null ki shart update me hi hai, isliye do request ek saath aayein to bhi ek hi chalegi
        const [count, rows] = await passwordResetModel.update({ used_at: new Date() }, {
            where: { token_hash: hashOf(token), used_at: null, expires_at: { [Op.gt]: new Date() } },
            returning: true, transaction: t,
        });
        if (!count) return null;
        const staff = await staffModel.findOne({ where: { pk_staff_id: rows[0].fk_staff_id, is_deleted: false }, transaction: t });
        if (!staff) return null;
        await staff.update({ password_hash, password_changed_at: passwordStamp() }, { transaction: t });
        return staff;
    });
};
