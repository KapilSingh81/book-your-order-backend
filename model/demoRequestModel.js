import { DataTypes } from "sequelize";
import { dbConnect } from "../config/db.config.js";

export const demoRequestModel = dbConnect.define("demo_request", {
    pk_demo_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    reference_no: { type: DataTypes.STRING(24), allowNull: false },
    business_name: { type: DataTypes.STRING(120), allowNull: false },
    contact_name: { type: DataTypes.STRING(80), allowNull: false },
    phone_or_email: { type: DataTypes.STRING(120), allowNull: false },
    city: { type: DataTypes.STRING(80), allowNull: true },
    business_type: { type: DataTypes.STRING(40), allowNull: true },
    tables_count: { type: DataTypes.INTEGER, allowNull: true },
    message: { type: DataTypes.TEXT, allowNull: true },
    source: { type: DataTypes.STRING(40), allowNull: false, defaultValue: "landing_demo" },
    utm_source: { type: DataTypes.STRING(80), allowNull: true },
    utm_medium: { type: DataTypes.STRING(80), allowNull: true },
    utm_campaign: { type: DataTypes.STRING(80), allowNull: true },
    referral_code: { type: DataTypes.STRING(60), allowNull: true },
    consent: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    status: { type: DataTypes.STRING(30), allowNull: false, defaultValue: "new" },
    admin_notes: { type: DataTypes.TEXT, allowNull: true },
}, {
    tableName: "demo_request",
    freezeTableName: true,
    timestamps: true,
});
