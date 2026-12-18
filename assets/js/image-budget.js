// A local, rolling allowance for normal image use in this browser.
// It does not measure the project's total Firestore usage.
export const IMAGE_UPLOADS_PER_HOUR = 3;
export const IMAGE_BUDGET_WINDOW_MS = 60 * 60 * 1000;

export function createImageBudget(getStorage = () => globalThis.localStorage) {
    const memory = new Map();
    let sequence = 0;
    let storageAvailable = true;
    const keyFor = uid => `chatloop.imageBudget.${uid}`;
    function read(uid, now) {
        const key = keyFor(uid);
        let rows = memory.get(key) || [];
        if (storageAvailable) {
            try {
                const storage = getStorage();
                if (!storage) storageAvailable = false;
                const stored = storage?.getItem(key);
                if (stored != null) rows = JSON.parse(stored);
            } catch { storageAvailable = false; }
        }
        return (Array.isArray(rows) ? rows : []).filter(row => row && typeof row.id === 'string'
            && Number.isFinite(row.time) && row.time <= now && row.time > now - IMAGE_BUDGET_WINDOW_MS);
    }
    function write(uid, rows) {
        const key = keyFor(uid);
        memory.set(key, rows);
        if (storageAvailable) {
            try { getStorage()?.setItem(key, JSON.stringify(rows)); } catch { storageAvailable = false; }
        }
    }
    function status(uid, now = Date.now()) {
        const rows = uid ? read(uid, now) : [];
        return {
            remaining: Math.max(0, IMAGE_UPLOADS_PER_HOUR - rows.length),
            resetAt: rows.length ? Math.min(...rows.map(row => row.time)) + IMAGE_BUDGET_WINDOW_MS : null
        };
    }
    function reserve(uid, now = Date.now()) {
        if (!uid) return null;
        const rows = read(uid, now);
        if (rows.length >= IMAGE_UPLOADS_PER_HOUR) return null;
        const id = `${now}-${++sequence}-${Math.random().toString(36).slice(2)}`;
        write(uid, [...rows, { id, time: now }]);
        return id;
    }
    function release(uid, id, now = Date.now()) {
        if (uid && id) write(uid, read(uid, now).filter(row => row.id !== id));
    }
    return { status, reserve, release };
}
