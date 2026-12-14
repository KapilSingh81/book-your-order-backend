import { DataTypes } from "sequelize";
import { dbConnect } from "../config/db.config.js";

export const supportTicketModel = dbConnect.define("support_ticket", {
    pk_ticket_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    ticket_no: { type: DataTypes.STRING(24), allowNull: false, unique: true },
    source_type: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "customer" },
    fk_hotel_id: { type: DataTypes.INTEGER, allowNull: true },
    fk_staff_id: { type: DataTypes.INTEGER, allowNull: true },
    contact_name: { type: DataTypes.STRING(80), allowNull: false },
    contact_info: { type: DataTypes.STRING(120), allowNull: true },
    subject: { type: DataTypes.STRING(140), allowNull: false },
    description: { type: DataTypes.TEXT, allowNull: false },
    priority: { type: DataTypes.STRING(15), allowNull: false, defaultValue: "medium" },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "open" },
    admin_reply: { type: DataTypes.TEXT, allowNull: true },
    resolved_at: { type: DataTypes.DATE, allowNull: true },
}, {
    tableName: "support_ticket",
    freezeTableName: true,
    timestamps: true,
    indexes: [{ fields: ["status"] }, { fields: ["fk_hotel_id"] }],
});
