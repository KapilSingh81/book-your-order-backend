const staffClients = new Map();
const tableClients = new Map();

const writeSse = (res, event, data) => {
    try {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    } catch { /* client disconnected */ }
};

export const subscribeStaff = (hotelId, res) => {
    const key = String(hotelId);
    const set = staffClients.get(key) ?? new Set();
    set.add(res);
    staffClients.set(key, set);

    const ping = setInterval(() => writeSse(res, "ping", { t: Date.now() }), 25_000);
    return () => {
        clearInterval(ping);
        set.delete(res);
        if (!set.size) staffClients.delete(key);
    };
};

export const subscribeTable = (hotelId, tableNo, res) => {
    const key = `${hotelId}:${tableNo}`;
    const set = tableClients.get(key) ?? new Set();
    set.add(res);
    tableClients.set(key, set);

    const ping = setInterval(() => writeSse(res, "ping", { t: Date.now() }), 25_000);
    return () => {
        clearInterval(ping);
        set.delete(res);
        if (!set.size) tableClients.delete(key);
    };
};

/** Notify staff screens (and optionally a specific table) to refresh immediately. */
export const emitHotelUpdate = (hotelId, tableNo = null, reason = "update") => {
    const payload = { reason, table: tableNo, at: Date.now() };
    const sSet = staffClients.get(String(hotelId));
    if (sSet) for (const res of sSet) writeSse(res, "refresh", payload);

    if (tableNo !== null && tableNo !== undefined) {
        const tSet = tableClients.get(`${hotelId}:${tableNo}`);
        if (tSet) for (const res of tSet) writeSse(res, "refresh", payload);
    } else {
        const prefix = `${hotelId}:`;
        for (const [k, tSet] of tableClients.entries()) {
            if (k.startsWith(prefix)) {
                for (const res of tSet) writeSse(res, "refresh", payload);
            }
        }
    }
};

/** Graceful shutdown: end every open SSE stream (clients reconnect to the next instance). Returns how many were closed. */
export const closeAllStreams = () => {
    let n = 0;
    for (const map of [staffClients, tableClients]) {
        for (const set of map.values()) {
            for (const res of set) {
                try { res.end(); n++; } catch { /* already gone */ }
            }
        }
        map.clear();
    }
    return n;
};
