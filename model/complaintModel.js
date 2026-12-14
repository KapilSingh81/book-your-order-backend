import { DataTypes } from "sequelize";
import { dbConnect } from "../config/db.config.js";

export const complaintModel = dbConnect.define("complaint_master", {
    pk_complaint_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    fk_hotel_id: { type: DataTypes.INTEGER, allowNull: false },
    fk_table_id: { type: DataTypes.INTEGER, allowNull: true },
    fk_order_id: { type: DataTypes.INTEGER, allowNull: true },
    client_id: { type: DataTypes.STRING(64), allowNull: true },
    customer_name: { type: DataTypes.STRING(80), allowNull: true },
    customer_phone: { type: DataTypes.STRING(20), allowNull: true },
    category: { type: DataTypes.STRING(30), allowNull: false, defaultValue: "other" },
    rating: { type: DataTypes.SMALLINT, allowNull: true },
    message: { type: DataTypes.TEXT, allowNull: false },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "open" },
    resolution_note: { type: DataTypes.TEXT, allowNull: true },
}, {
    tableName: "complaint_master",
    freezeTableName: true,
    timestamps: true,
    indexes: [{ fields: ["fk_hotel_id", "status"] }],
});
