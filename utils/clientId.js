/**
 * Guest ka client_id (browser me bana id). Yahi guest ki pehchaan hai (apna order edit / cancel), isliye:
 * - bahut chhota na ho (andaaza na lage), DB column 64 char ka hai
 * - frontend crypto.randomUUID() (36 char) banata hai; purane browsers ka fallback "g-" + 8 char time + random
 *   (kam se kam 10 char) hota hai, isliye min 10 rakha hai taaki asli guests reject na hon
 */
export const CLIENT_ID_RE = /^[A-Za-z0-9_-]{10,64}$/;

export const isValidClientId = (v) => typeof v === "string" && CLIENT_ID_RE.test(v.trim());

/** Valid ho to trimmed id, warna null */
export const cleanClientId = (v) => {
    if (v === undefined || v === null) return null;
    const s = String(v).trim();
    return CLIENT_ID_RE.test(s) ? s : null;
};
