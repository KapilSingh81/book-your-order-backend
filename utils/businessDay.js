/**
 * Hotel ka "aaj" server ke timezone par depend nahi karna chahiye (Render/Neon UTC me chalte hain).
 * Saare reports, dashboard aur aaj ke bills isi timezone ke din se kat-te hain.
 */
const DEFAULT_TZ = "Asia/Kolkata";

const validTz = (tz) => {
    try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
};

const wanted = (process.env.BUSINESS_TIMEZONE || "").trim();
export const BUSINESS_TZ = wanted && validTz(wanted) ? wanted : DEFAULT_TZ;
if (wanted && wanted !== BUSINESS_TZ) console.warn(`BUSINESS_TIMEZONE "${wanted}" is not valid, using ${DEFAULT_TZ}`);

const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: BUSINESS_TZ, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

const partsOf = (date) => Object.fromEntries(formatter.formatToParts(new Date(date)).map((p) => [p.type, p.value]));

/** Date -> "YYYY-MM-DD" (hotel ke din me) */
export const dayKey = (date = new Date()) => {
    const p = partsOf(date);
    return `${p.year}-${p.month}-${p.day}`;
};

/** Date -> 0..23 (hotel ki ghadi me) */
export const hourOf = (date) => Number(partsOf(date).hour);

/** "YYYY-MM-DD" sahi hai to wahi, warna null ("2026-02-31" bhi null) */
export const parseDayKey = (value) => {
    const s = String(value ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    const d = new Date(`${s}T00:00:00Z`);
    return !isNaN(d) && d.toISOString().slice(0, 10) === s ? s : null;
};

export const addDays = (key, n) => {
    const d = new Date(`${key}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
};

const offsetMs = (date) => {
    const p = partsOf(date);
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(date.getTime() / 1000) * 1000;
};

/** Us din ki shuruaat ka asli (UTC) samay */
export const startOfDay = (key) => {
    const guess = new Date(`${key}T00:00:00Z`).getTime();
    const first = guess - offsetMs(new Date(guess));
    return new Date(guess - offsetMs(new Date(first))); // DST wale timezone ke liye dobara
};

/** Us din ka aakhri millisecond */
export const endOfDay = (key) => new Date(startOfDay(addDays(key, 1)).getTime() - 1);

export const startOfToday = () => startOfDay(dayKey());
