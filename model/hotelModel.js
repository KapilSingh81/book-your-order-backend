import { DataTypes } from "sequelize";
import { dbConnect } from "../config/db.config.js";

export const hotelModel = dbConnect.define("hotel_master", {
    pk_hotel_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    hotel_name: { type: DataTypes.STRING, allowNull: false },
    phone_number: { type: DataTypes.STRING, allowNull: false },
    logo: { type: DataTypes.STRING, allowNull: true },
    GSTIN: { type: DataTypes.STRING, allowNull: true },
    hotel_address: { type: DataTypes.STRING, allowNull: false },
    is_deleted: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    // QR me chhapta hai, isliye banne ke baad kabhi nahi badalta
    hotel_slug: { type: DataTypes.STRING, allowNull: false, unique: true },
    tagline: { type: DataTypes.STRING, allowNull: true },
    website: { type: DataTypes.STRING, allowNull: true },
    // Total GST, bill me CGST + SGST me barabar bat jata hai. 0.05 = 5%
    tax_rate: { type: DataTypes.DECIMAL(5, 4), allowNull: false, defaultValue: 0.05 },
    // Location guard: hotel ke andar baithe customer hi order kar saken. off = band, warn = order aata hai par "location door" ka nishan lagta hai, block = order nahi jata
    latitude: { type: DataTypes.DECIMAL(9, 6), allowNull: true },
    longitude: { type: DataTypes.DECIMAL(9, 6), allowNull: true },
    geo_radius_m: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 150 },
    geo_mode: { type: DataTypes.STRING(6), allowNull: false, defaultValue: "off", validate: { isIn: [["off", "warn", "block"]] } },
    // Order / bill number ke counters (har hotel ke apne)
    order_seq: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1000 },
    bill_seq: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1000 },

    // SaaS & Onboarding fields
    owner_name: { type: DataTypes.STRING(100), allowNull: true },
    city: { type: DataTypes.STRING(80), allowNull: true },
    cover_image: { type: DataTypes.STRING, allowNull: true },
    is_active: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    whatsapp_number: { type: DataTypes.STRING(20), allowNull: true },
    whatsapp_notify_enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    // 0 = no rating yet (frontend hides it). Real value comes from guest ratings / owner input
    google_rating: { type: DataTypes.DECIMAL(2, 1), allowNull: false, defaultValue: 0 },
    google_reviews_count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    fk_plan_id: { type: DataTypes.INTEGER, allowNull: true },
    plan_expires_at: { type: DataTypes.DATE, allowNull: true },

    // Per-hotel dynamic feature toggles & customization
    require_qr_token: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    allow_customer_pay: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    allow_customer_edit: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    allow_customer_cancel: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    allow_customer_table_switch: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    default_lang: { type: DataTypes.STRING(5), allowNull: false, defaultValue: "en" },
    currency_code: { type: DataTypes.STRING(8), allowNull: false, defaultValue: "INR" },
    currency_symbol: { type: DataTypes.STRING(8), allowNull: false, defaultValue: "₹" },
    tax_label: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "GST" },
    split_tax: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    service_charge_rate: { type: DataTypes.DECIMAL(5, 4), allowNull: false, defaultValue: 0 },
    // Counter bina owner ke itne % tak chhoot de sakta hai
    counter_discount_max: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 20 },
    theme_config: { type: DataTypes.TEXT, allowNull: true },
    portal_content: { type: DataTypes.TEXT, allowNull: true },
}, {
    // tableName jaan boojh kar nahi diya: pehle ki tarah "hotel_masters" hi rahe, purana data na chhute
    timestamps: true,
});
