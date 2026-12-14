import { DataTypes } from "sequelize";
import { dbConnect } from "../config/db.config.js";

export const orderStageModel = dbConnect.define("hotel_order_stage", {
    pk_stage_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    fk_hotel_id: { type: DataTypes.INTEGER, allowNull: false },
    stage_key: { type: DataTypes.STRING(32), allowNull: false },
    label: { type: DataTypes.STRING(40), allowNull: false },
    hint: { type: DataTypes.STRING(160), allowNull: true },
    icon: { type: DataTypes.STRING(40), allowNull: false, defaultValue: "fa-circle-dot" },
    color: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "forest" },
    sort_order: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    is_initial: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    is_terminal: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    customer_editable: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
}, {
    tableName: "hotel_order_stage",
    freezeTableName: true,
    timestamps: true,
    indexes: [{ fields: ["fk_hotel_id", "sort_order"] }, { unique: true, fields: ["fk_hotel_id", "stage_key"] }],
});

export const DEFAULT_ORDER_STAGES = [
    {
        stage_key: "placed",
        label: "Order sent",
        hint: "The kitchen has your order",
        icon: "fa-paper-plane",
        color: "neutral",
        sort_order: 0,
        is_initial: true,
        is_terminal: false,
        customer_editable: true,
        is_active: true,
    },
    {
        stage_key: "preparing",
        label: "Preparing",
        hint: "The kitchen is cooking your food",
        icon: "fa-fire-burner",
        color: "amber",
        sort_order: 1,
        is_initial: false,
        is_terminal: false,
        customer_editable: false,
        is_active: true,
    },
    {
        stage_key: "shipped",
        label: "Ready",
        hint: "Your order is ready and coming to your table",
        icon: "fa-bell-concierge",
        color: "sky",
        sort_order: 2,
        is_initial: false,
        is_terminal: false,
        customer_editable: false,
        is_active: true,
    },
    {
        stage_key: "served",
        label: "Served",
        hint: "Enjoy your meal",
        icon: "fa-utensils",
        color: "emerald",
        sort_order: 3,
        is_initial: false,
        is_terminal: true,
        customer_editable: false,
        is_active: true,
    },
];

export const seedDefaultStages = async (hotelId, transaction = undefined) => {
    const existing = await orderStageModel.count({ where: { fk_hotel_id: hotelId }, transaction });
    if (existing > 0) return;
    await orderStageModel.bulkCreate(
        DEFAULT_ORDER_STAGES.map((s) => ({ ...s, fk_hotel_id: hotelId })),
        { transaction },
    );
};
