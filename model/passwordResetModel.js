import { DataTypes } from "sequelize";
import { dbConnect } from "../config/db.config.js";

/** Ek baar chalne wala reset link. Asli token kabhi save nahi hota, sirf uska hash */
export const passwordResetModel = dbConnect.define("password_reset", {
    pk_reset_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    fk_staff_id: { type: DataTypes.INTEGER, allowNull: false },
    token_hash: { type: DataTypes.STRING(64), allowNull: false },
    expires_at: { type: DataTypes.DATE, allowNull: false },
    used_at: { type: DataTypes.DATE, allowNull: true },
    // Super Admin ne banaya ho to uski id, khud maanga ho to null
    fk_created_by: { type: DataTypes.INTEGER, allowNull: true },
}, {
    tableName: "password_reset",
    freezeTableName: true,
    timestamps: true,
    indexes: [{ fields: ["token_hash"] }, { fields: ["fk_staff_id"] }],
});
