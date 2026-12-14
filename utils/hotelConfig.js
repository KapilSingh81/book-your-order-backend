export const DEFAULT_THEME = {
    primary: "#0c3530",
    primaryDark: "#072622",
    accent: "#ffbf3c",
    accentDark: "#f5a300",
    paper: "#f5f7f3",
    danger: "#e5384f",
    success: "#1f9d55",
};

export const DEFAULT_STEPS = [
    { icon: "fa-qrcode", title: "Scan the QR on your table", text: "Open your phone camera and point it at the code. The menu for this hotel opens in the browser." },
    { icon: "fa-utensils", title: "Pick your dishes", text: "Browse by category, filter vegetarian dishes and add what you like with the prices in front of you." },
    { icon: "fa-bell-concierge", title: "Send the order", text: "The counter is notified straight away with your table number and the kitchen starts cooking." },
    { icon: "fa-receipt", title: "Eat, then pay", text: "Order more any time on the same bill. When you are done, pay by UPI, card or cash and get the bill." },
];

export const DEFAULT_PORTAL_CONTENT = {
    welcomeTitle: "Welcome to",
    heroTitle: "Order from your table.",
    heroHighlight: "We bring it over.",
    heroSubtitle: "Pick your dishes from the menu, send the order to the counter and track it until it reaches you. Pay when you are done.",
    heroCtaText: "View the menu",
    heroSecondaryCtaText: "How it works",
    categoriesTitle: "What are you in the mood for?",
    categoriesSubtitle: "Pick a category and jump straight to those dishes.",
    popularTitle: "Most ordered at this hotel",
    popularSubtitle: "The dishes guests add again and again.",
    howTitle: "From scan to bill in four steps",
    howSteps: DEFAULT_STEPS,
    ctaTitle: "Ready when you are.",
    ctaSubtitle: "Start with a drink while you decide.",
    ctaButtonText: "Open the menu",
    footerBrand: "",
    footerDesc: "Scan the QR on your table, pick your dishes and order. The counter gets it instantly and the kitchen starts cooking.",
    footerNote: "",
    billFooterNote: "Thank you for dining with us.",
    openingHours: "",
};

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export const parseTheme = (raw) => {
    try {
        const parsed = typeof raw === "string" ? JSON.parse(raw) : (raw || {});
        const out = { ...DEFAULT_THEME };
        for (const key of Object.keys(DEFAULT_THEME)) {
            if (typeof parsed[key] === "string" && HEX_RE.test(parsed[key].trim())) {
                out[key] = parsed[key].trim().toLowerCase();
            }
        }
        return out;
    } catch {
        return { ...DEFAULT_THEME };
    }
};

const cleanStr = (v, fallback, max = 200) => {
    if (typeof v !== "string") return fallback;
    const t = v.trim();
    return t ? t.slice(0, max) : "";
};

export const parseContent = (raw) => {
    try {
        const parsed = typeof raw === "string" ? JSON.parse(raw) : (raw || {});
        const steps = Array.isArray(parsed.howSteps) && parsed.howSteps.length
            ? parsed.howSteps.slice(0, 8).map((s, i) => ({
                icon: cleanStr(s?.icon, DEFAULT_STEPS[i % DEFAULT_STEPS.length].icon, 40) || "fa-circle-check",
                title: cleanStr(s?.title, `Step ${i + 1}`, 80) || `Step ${i + 1}`,
                text: cleanStr(s?.text, "", 240),
            }))
            : DEFAULT_STEPS.map((s) => ({ ...s }));
        return {
            welcomeTitle: cleanStr(parsed.welcomeTitle, DEFAULT_PORTAL_CONTENT.welcomeTitle, 60) || DEFAULT_PORTAL_CONTENT.welcomeTitle,
            heroTitle: cleanStr(parsed.heroTitle, DEFAULT_PORTAL_CONTENT.heroTitle, 80) || DEFAULT_PORTAL_CONTENT.heroTitle,
            heroHighlight: cleanStr(parsed.heroHighlight, DEFAULT_PORTAL_CONTENT.heroHighlight, 80) || DEFAULT_PORTAL_CONTENT.heroHighlight,
            heroSubtitle: cleanStr(parsed.heroSubtitle, DEFAULT_PORTAL_CONTENT.heroSubtitle, 240) || DEFAULT_PORTAL_CONTENT.heroSubtitle,
            heroCtaText: cleanStr(parsed.heroCtaText, DEFAULT_PORTAL_CONTENT.heroCtaText, 40) || DEFAULT_PORTAL_CONTENT.heroCtaText,
            heroSecondaryCtaText: cleanStr(parsed.heroSecondaryCtaText, DEFAULT_PORTAL_CONTENT.heroSecondaryCtaText, 40) || DEFAULT_PORTAL_CONTENT.heroSecondaryCtaText,
            categoriesTitle: cleanStr(parsed.categoriesTitle, DEFAULT_PORTAL_CONTENT.categoriesTitle, 80) || DEFAULT_PORTAL_CONTENT.categoriesTitle,
            categoriesSubtitle: cleanStr(parsed.categoriesSubtitle, DEFAULT_PORTAL_CONTENT.categoriesSubtitle, 160),
            popularTitle: cleanStr(parsed.popularTitle, DEFAULT_PORTAL_CONTENT.popularTitle, 80) || DEFAULT_PORTAL_CONTENT.popularTitle,
            popularSubtitle: cleanStr(parsed.popularSubtitle, DEFAULT_PORTAL_CONTENT.popularSubtitle, 160),
            howTitle: cleanStr(parsed.howTitle, DEFAULT_PORTAL_CONTENT.howTitle, 80) || DEFAULT_PORTAL_CONTENT.howTitle,
            howSteps: steps,
            ctaTitle: cleanStr(parsed.ctaTitle, DEFAULT_PORTAL_CONTENT.ctaTitle, 80) || DEFAULT_PORTAL_CONTENT.ctaTitle,
            ctaSubtitle: cleanStr(parsed.ctaSubtitle, DEFAULT_PORTAL_CONTENT.ctaSubtitle, 160),
            ctaButtonText: cleanStr(parsed.ctaButtonText, DEFAULT_PORTAL_CONTENT.ctaButtonText, 40) || DEFAULT_PORTAL_CONTENT.ctaButtonText,
            footerBrand: cleanStr(parsed.footerBrand, "", 60),
            footerDesc: cleanStr(parsed.footerDesc, DEFAULT_PORTAL_CONTENT.footerDesc, 260),
            footerNote: cleanStr(parsed.footerNote, "", 200),
            billFooterNote: cleanStr(parsed.billFooterNote, DEFAULT_PORTAL_CONTENT.billFooterNote, 160) || DEFAULT_PORTAL_CONTENT.billFooterNote,
            openingHours: cleanStr(parsed.openingHours, "", 100),
        };
    } catch {
        return { ...DEFAULT_PORTAL_CONTENT, howSteps: DEFAULT_STEPS.map((s) => ({ ...s })) };
    }
};
