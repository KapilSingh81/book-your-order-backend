import { DataTypes } from "sequelize";
import { dbConnect } from "../config/db.config.js";

/** Owner ke banaye coupon. Counter payment lete waqt code dalta hai */
export const couponModel = dbConnect.define("coupon_master", {
    pk_coupon_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    fk_hotel_id: { type: DataTypes.INTEGER, allowNull: false },
    // Hamesha CAPITAL me
    code: { type: DataTypes.STRING(20), allowNull: false },
    type: { type: DataTypes.STRING(8), allowNull: false, validate: { isIn: [["percent", "flat"]] } },
    value: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
    min_amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
    // percent coupon ki zyada se zyada chhoot. null = koi seema nahi
    max_discount: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    starts_on: { type: DataTypes.DATEONLY, allowNull: true },
    ends_on: { type: DataTypes.DATEONLY, allowNull: true },
    // null = jitni baar chaho
    usage_limit: { type: DataTypes.INTEGER, allowNull: true },
    used_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
}, {
    tableName: "coupon_master",
    freezeTableName: true,
    timestamps: true,
    indexes: [{ unique: true, fields: ["fk_hotel_id", "code"] }],
});
