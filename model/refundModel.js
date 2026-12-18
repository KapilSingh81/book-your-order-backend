import { DataTypes } from "sequelize";
import { dbConnect } from "../config/db.config.js";

/** Paid bill ka paisa wapas. Ek bill par kai baar ho sakta hai, par kul milakar bill se zyada nahi */
export const refundModel = dbConnect.define("bill_refund", {
    pk_refund_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    fk_hotel_id: { type: DataTypes.INTEGER, allowNull: false },
    fk_bill_id: { type: DataTypes.INTEGER, allowNull: false },
    amount: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
    method_code: { type: DataTypes.STRING(30), allowNull: false },
    method_name: { type: DataTypes.STRING(60), allowNull: false },
    reason: { type: DataTypes.STRING(120), allowNull: false },
    fk_staff_id: { type: DataTypes.INTEGER, allowNull: false },
    refunded_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
}, {
    tableName: "bill_refund",
    freezeTableName: true,
    timestamps: false,
    indexes: [{ fields: ["fk_hotel_id", "refunded_at"] }, { fields: ["fk_bill_id"] }],
});
