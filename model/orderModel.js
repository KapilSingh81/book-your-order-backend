import { DataTypes } from "sequelize";
import { dbConnect } from "../config/db.config.js";

/** Default statuses (hotel_order_stage table me customize ho sakte hain) */
export const ORDER_STATUS = ["placed", "preparing", "shipped", "served"];

export const orderModel = dbConnect.define("order_master", {
    pk_order_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    order_no: { type: DataTypes.INTEGER, allowNull: false },
    fk_hotel_id: { type: DataTypes.INTEGER, allowNull: false },
    fk_table_id: { type: DataTypes.INTEGER, allowNull: false },
    fk_session_id: { type: DataTypes.INTEGER, allowNull: false },
    fk_guest_id: { type: DataTypes.INTEGER, allowNull: false },
    round: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    note: { type: DataTypes.STRING(200), allowNull: true },
    status: { type: DataTypes.STRING(32), allowNull: false, defaultValue: "placed" },
    status_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    via_qr: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    // Phone ek hi order do baar bheje (retry / network toot jaye) to bhi order ek hi bane
    client_request_id: { type: DataTypes.STRING(64), allowNull: true },
    // Counter / kitchen ne jab pehli baar ye order apni screen par dekha
    seen_at: { type: DataTypes.DATE, allowNull: true },
    // "Kitni der se koi nahi dekh raha" ka push ek hi baar jaye
    stale_notified_at: { type: DataTypes.DATE, allowNull: true },
    // Customer ki location: na (check band) / ok / outside (hotel se door) / unknown (location nahi mili)
    geo_state: { type: DataTypes.STRING(8), allowNull: false, defaultValue: "na" },
    geo_distance_m: { type: DataTypes.INTEGER, allowNull: true },
    // Counter ne order hata diya (galat / hotel ke bahar se / duplicate). Bill me nahi judta
    is_void: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    void_reason: { type: DataTypes.STRING(120), allowNull: true },
    // Staff ne guest ki taraf se order liya ho to uski id. Guest ne khud kiya ho to null
    fk_staff_id: { type: DataTypes.INTEGER, allowNull: true },
    // Bill banne par bhar jata hai
    fk_bill_id: { type: DataTypes.INTEGER, allowNull: true },
}, {
    tableName: "order_master",
    freezeTableName: true,
    timestamps: true,
    // Production: sync(alter) is off, the same indexes are created by migrations/001_indexes.sql
    indexes: [
        { fields: ["fk_hotel_id", "client_request_id"], unique: true },
        { fields: ["fk_hotel_id", "status"] },
        { fields: ["fk_session_id"] },
        { fields: ["fk_hotel_id", "order_no"] },
        { name: "order_master_hotel_order_no_uq", unique: true, fields: ["fk_hotel_id", "order_no"] },
        { name: "order_master_fk_bill_id", fields: ["fk_bill_id"] },
        { name: "order_master_hotel_created", fields: ["fk_hotel_id", "createdAt"] },
        // Stale-order push job: only fresh, unbilled, not-yet-notified orders
        {
            name: "order_master_stale_pending",
            fields: ["createdAt"],
            where: { stale_notified_at: null, fk_bill_id: null, is_void: false },
        },
    ],
});

/** Order ke waqt ka snapshot: baad me dish ka naam ya price badle to purana bill nahi badalta */
export const orderItemModel = dbConnect.define("order_item", {
    pk_item_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    fk_order_id: { type: DataTypes.INTEGER, allowNull: false },
    fk_dish_id: { type: DataTypes.INTEGER, allowNull: false },
    fk_portion_id: { type: DataTypes.INTEGER, allowNull: false },
    dish_name: { type: DataTypes.STRING(120), allowNull: false },
    portion_label: { type: DataTypes.STRING(40), allowNull: false },
    price: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
    qty: { type: DataTypes.INTEGER, allowNull: false },
    is_veg: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
}, {
    tableName: "order_item",
    freezeTableName: true,
    timestamps: false,
    indexes: [{ fields: ["fk_order_id"] }],
});
