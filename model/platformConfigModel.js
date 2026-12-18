import { DataTypes } from "sequelize";
import { dbConnect } from "../config/db.config.js";

export const platformConfigModel = dbConnect.define("platform_config", {
    pk_config_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    // unique neeche indexes me hai: unique + defaultValue saath me ho to sync({ alter }) galat SQL banata hai aur server start nahi hota
    config_key: { type: DataTypes.STRING(40), allowNull: false, defaultValue: "global" },
    platform_name: { type: DataTypes.STRING(80), allowNull: false, defaultValue: "Book Your Order" },
    platform_tagline: { type: DataTypes.STRING(160), allowNull: false, defaultValue: "Scan. Order. Split Bills. Track Live." },
    platform_currency_code: { type: DataTypes.STRING(8), allowNull: false, defaultValue: "INR" },
    platform_currency_symbol: { type: DataTypes.STRING(8), allowNull: false, defaultValue: "₹" },
    default_hotel_rating: { type: DataTypes.DECIMAL(2, 1), allowNull: false, defaultValue: 4.5 },
    currencies_json: { type: DataTypes.TEXT, allowNull: true },
    tints_json: { type: DataTypes.TEXT, allowNull: true },
    illustrations_json: { type: DataTypes.TEXT, allowNull: true },
    portion_presets_json: { type: DataTypes.TEXT, allowNull: true },
    guide_sections_json: { type: DataTypes.TEXT, allowNull: true },
    i18n_overrides_json: { type: DataTypes.TEXT, allowNull: true },
}, {
    tableName: "platform_config",
    freezeTableName: true,
    timestamps: true,
    indexes: [{ unique: true, fields: ["config_key"] }],
});

export const DEFAULT_CURRENCIES = [
    { code: "INR", symbol: "₹", label: "INR (₹)" },
    { code: "USD", symbol: "$", label: "USD ($)" },
    { code: "EUR", symbol: "€", label: "EUR (€)" },
    { code: "GBP", symbol: "£", label: "GBP (£)" },
    { code: "AED", symbol: "AED", label: "AED" },
];

export const DEFAULT_TINTS = [
    "#ffe9d2", "#ffe0d6", "#fff2c7", "#f6ecd6", "#fde1dc",
    "#f4e3d3", "#fff0c2", "#e3f1e0", "#e1edf5", "#efe3f4",
];

export const DEFAULT_ILLUSTRATIONS = [
    "paneer-tikka", "chicken-65", "spring-rolls", "hara-bhara-kabab", "crispy-corn",
    "paneer-butter-masala", "dal-makhani", "butter-chicken", "palak-paneer", "kadai-paneer",
    "chicken-biryani", "veg-biryani", "jeera-rice", "butter-naan", "garlic-naan",
    "tandoori-roti", "laccha-paratha", "margherita-pizza", "farmhouse-pizza", "hakka-noodles",
    "red-sauce-pasta", "gulab-jamun", "rasmalai", "brownie-sundae", "gajar-halwa",
    "mango-lassi", "lime-soda", "cold-coffee", "masala-chai",
];

export const DEFAULT_PORTION_PRESETS = [
    { name: "Half + Full", rows: [["Half", ""], ["Full", ""]] },
    { name: "Regular", rows: [["Regular", ""]] },
    { name: "Small, Medium, Large", rows: [["Small", ""], ["Medium", ""], ["Large", ""]] },
    { name: "1 pc + 6 pcs", rows: [["1 pc", ""], ["6 pcs", ""]] },
];

export const DEFAULT_GUIDE_SECTIONS = [
    {
        audience: "customer",
        icon: "fa-utensils",
        title_en: "For Dining Customers",
        title_hi: "ग्राहकों के लिए (Dining Guide)",
        items: [
            {
                title_en: "Scan Table QR:",
                title_hi: "टेबल QR स्कैन करें:",
                text_en: "Open your camera, scan the table QR code and browse the live menu.",
                text_hi: "अपने फोन से टेबल पर लगा QR स्कैन करें और लाइव मेनू देखें।",
            },
            {
                title_en: "Order & Add More Anytime:",
                title_hi: "ऑर्डर करें और बाद में और जोड़ें:",
                text_en: "Order starters or meals first (e.g., Dal + Chawal), then add Lassi + Roti later — everything merges onto your single running bill.",
                text_hi: "पहले जो चाहिए ऑर्डर करें, बाद में और आइटम जोड़ें — सब एक ही बिल में जुड़ता जाएगा।",
            },
            {
                title_en: "Edit or Cancel Before Cooking:",
                title_hi: "खाना बनने से पहले बदलें/रद्द करें:",
                text_en: "On My Orders, you can change item quantity, note, or cancel while the order is in the initial editable stage.",
                text_hi: "My Orders पर जाकर खाना बनने से पहले आप मात्रा बदल सकते हैं या ऑर्डर रद्द कर सकते हैं।",
            },
            {
                title_en: "Change Name / Seat / Table:",
                title_hi: "नाम, सीट या टेबल बदलें:",
                text_en: "Tap the Table pill in the top bar anytime to update your name, seat, or switch table.",
                text_hi: "ऊपर टेबल बटन पर टैप करके कभी भी अपना नाम, सीट या टेबल बदल सकते हैं।",
            },
            {
                title_en: "Split Bill & PDF Invoice:",
                title_hi: "बिल बांटें और PDF डाउनलोड करें:",
                text_en: "Choose 'My bill' for your share or 'Whole table', pay via UPI/Cash, and download your PDF invoice.",
                text_hi: "अपना अलग बिल या पूरे टेबल का बिल चुनें, UPI/Cash से भुगतान करें और PDF बिल डाउनलोड करें।",
            },
        ],
    },
    {
        audience: "staff",
        icon: "fa-store",
        title_en: "For Hotel Owners & Staff",
        title_hi: "होटल मालिक और स्टाफ के लिए",
        items: [
            {
                title_en: "Dynamic Workflow & Theme:",
                title_hi: "सब कुछ डायनामिक कस्टमाइज़ करें:",
                text_en: "In Hotel Studio, customize order stages, brand colors, portal texts, payment methods, GST/service charge, and customer permissions.",
                text_hi: "Hotel Studio में जाकर आप ऑर्डर स्टेजेस, थीम कलर, पोर्टल टेक्स्ट, पेमेंट मेथड और ग्राहक की अनुमतियां खुद बदल सकते हैं।",
            },
            {
                title_en: "Counter & Kitchen Live Board:",
                title_hi: "काउंटर और किचन लाइव स्क्रीन:",
                text_en: "Orders arrive with sound, push & real-time alerts. Move orders across your custom stages and manage table split bills.",
                text_hi: "नए ऑर्डर आवाज़ और लाइव नोटिफिकेशन के साथ आते हैं। उन्हें अपनी स्टेजेस में आगे बढ़ाएं और बिल सेटल करें।",
            },
        ],
    },
];

const tryJson = (raw, fallback) => {
    if (!raw) return fallback;
    try {
        const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
        return parsed ?? fallback;
    } catch {
        return fallback;
    }
};

export const platformConfigDto = (row) => {
    const currencies = tryJson(row?.currencies_json, DEFAULT_CURRENCIES);
    const tints = tryJson(row?.tints_json, DEFAULT_TINTS);
    const illustrations = tryJson(row?.illustrations_json, DEFAULT_ILLUSTRATIONS);
    const portionPresets = tryJson(row?.portion_presets_json, DEFAULT_PORTION_PRESETS);
    const guideSections = tryJson(row?.guide_sections_json, DEFAULT_GUIDE_SECTIONS);
    const i18nOverrides = tryJson(row?.i18n_overrides_json, {});
    return {
        platform_name: row?.platform_name || "Book Your Order",
        platform_tagline: row?.platform_tagline || "Scan. Order. Split Bills. Track Live.",
        platform_currency_code: row?.platform_currency_code || "INR",
        platform_currency_symbol: row?.platform_currency_symbol || "₹",
        default_hotel_rating: Number(row?.default_hotel_rating ?? 4.5),
        currencies: Array.isArray(currencies) && currencies.length ? currencies : DEFAULT_CURRENCIES,
        tints: Array.isArray(tints) && tints.length ? tints : DEFAULT_TINTS,
        illustrations: Array.isArray(illustrations) && illustrations.length ? illustrations : DEFAULT_ILLUSTRATIONS,
        portion_presets: Array.isArray(portionPresets) && portionPresets.length ? portionPresets : DEFAULT_PORTION_PRESETS,
        guide_sections: Array.isArray(guideSections) && guideSections.length ? guideSections : DEFAULT_GUIDE_SECTIONS,
        i18n_overrides: i18nOverrides && typeof i18nOverrides === "object" && !Array.isArray(i18nOverrides) ? i18nOverrides : {},
    };
};

export const getPlatformConfig = async () => {
    const [row] = await platformConfigModel.findOrCreate({
        where: { config_key: "global" },
        defaults: {
            config_key: "global",
            platform_name: "Book Your Order",
            platform_tagline: "Scan. Order. Split Bills. Track Live.",
            platform_currency_code: "INR",
            platform_currency_symbol: "₹",
            default_hotel_rating: 4.5,
            currencies_json: JSON.stringify(DEFAULT_CURRENCIES),
            tints_json: JSON.stringify(DEFAULT_TINTS),
            illustrations_json: JSON.stringify(DEFAULT_ILLUSTRATIONS),
            portion_presets_json: JSON.stringify(DEFAULT_PORTION_PRESETS),
            guide_sections_json: JSON.stringify(DEFAULT_GUIDE_SECTIONS),
            i18n_overrides_json: JSON.stringify({}),
        },
    });
    return platformConfigDto(row);
};
