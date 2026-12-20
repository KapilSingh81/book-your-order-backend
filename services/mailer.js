import nodemailer from "nodemailer";

let transport = null;

/** Link hamesha .env wale address se banta hai. Request ke Host header se kabhi nahi (koi nakli link bhijwa sakta hai) */
export const siteUrl = () => (process.env.PUBLIC_SITE_URL || "").trim().replace(/\/+$/, "");

export const mailReady = () => !!(process.env.SMTP_HOST && process.env.SMTP_FROM && siteUrl());

const getTransport = () => {
    transport ??= nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT) || 587,
        secure: Number(process.env.SMTP_PORT) === 465,
        auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined,
        // Slow / dead SMTP server must never hang a request
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 10_000,
    });
    return transport;
};

/** Called once at boot: say clearly if password emails are off */
let warned = false;
export const warnIfMailOff = () => {
    if (warned || mailReady()) return;
    warned = true;
    console.warn("Password reset emails are OFF (set SMTP_HOST, SMTP_FROM and PUBLIC_SITE_URL to enable)");
};

/** Never throws: returns true when the mail was accepted by the SMTP server, false otherwise (error is logged) */
export const sendResetMail = async (to, link, minutes) => {
    if (!mailReady()) return false;
    try {
        await sendRaw(to, link, minutes);
        return true;
    } catch (e) {
        console.error("reset mail failed:", e?.code || "", e?.message);
        return false;
    }
};

const sendRaw = (to, link, minutes) =>
    getTransport().sendMail({
        from: process.env.SMTP_FROM,
        to,
        subject: "Reset your password - Book Your Order",
        text: `Someone asked to reset the password for this account.\n\nOpen this link to choose a new password. It works once, for ${minutes} minutes:\n${link}\n\nIf this was not you, ignore this email. Your password has not changed.`,
        html: `<p>Someone asked to reset the password for this account.</p><p><a href="${link}">Choose a new password</a></p><p>The link works once, for ${minutes} minutes.</p><p>If this was not you, ignore this email. Your password has not changed.</p>`,
    });

