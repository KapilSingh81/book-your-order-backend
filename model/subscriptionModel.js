import { DataTypes } from "sequelize";
import { dbConnect } from "../config/db.config.js";

export const subscriptionModel = dbConnect.define("hotel_subscription", {
    pk_sub_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    fk_hotel_id: { type: DataTypes.INTEGER, allowNull: false },
    fk_plan_id: { type: DataTypes.INTEGER, allowNull: false },
    amount_paid: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
    billing_cycle: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "free" },
    payment_ref: { type: DataTypes.STRING(100), allowNull: true },
    payment_mode: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "manual" },
    starts_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    ends_at: { type: DataTypes.DATE, allowNull: true },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "active" },
    approved_by: { type: DataTypes.INTEGER, allowNull: true },
}, {
    tableName: "hotel_subscription",
    freezeTableName: true,
    timestamps: true,
    indexes: [{ fields: ["fk_hotel_id", "status"] }],
});
