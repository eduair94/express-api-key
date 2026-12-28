"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SqliteUsage = void 0;
const usageAnalytics_1 = require("../usageAnalytics");
const DAY_MS = 86400000;
/**
 * The counters of `usageAnalytics` for sites whose keys are in SQLite: one row per key, day and counter. Like there, only
 * counters: never an address, a parameter or the key. Written with each call, inside one transaction, in the file that
 * already counts the request.
 */
class SqliteUsage {
    constructor(db, now = Date.now) {
        this.db = db;
        this.now = now;
        this.since = () => (0, usageAnalytics_1.utcDay)(this.now() - usageAnalytics_1.USAGE_ANALYTICS_RETENTION_DAYS * DAY_MS);
        db.exec(`CREATE TABLE IF NOT EXISTS usage_counters (
      key_id INTEGER NOT NULL, day TEXT NOT NULL, counter TEXT NOT NULL, n INTEGER NOT NULL,
      PRIMARY KEY (key_id, day, counter)
    ) STRICT, WITHOUT ROWID`);
        this.add = db.prepare('INSERT INTO usage_counters VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET n = n + excluded.n');
        this.days = db.prepare('SELECT day, counter, n FROM usage_counters WHERE key_id = ? AND day > ? ORDER BY day');
        this.old = db.prepare('DELETE FROM usage_counters WHERE day <= ?');
    }
    /** One answered call. Reporting never breaks an answer: a failed write is logged and dropped. */
    record(keyId, call) {
        const at = new Date(this.now());
        this.write(keyId, (0, usageAnalytics_1.utcDay)(at), (0, usageAnalytics_1.callIncrements)({ ...call, at }));
    }
    /** A call turned away before it reached an endpoint. */
    refuse(keyId, reason) {
        this.write(keyId, (0, usageAnalytics_1.utcDay)(this.now()), { [`ref.${reason}`]: 1 });
    }
    write(keyId, day, counters) {
        try {
            this.db.exec('SAVEPOINT usage_counters');
            try {
                for (const [counter, n] of Object.entries(counters))
                    this.add.run(keyId, day, counter, n);
            }
            catch (error) {
                this.db.exec('ROLLBACK TO usage_counters');
                throw error;
            }
            finally {
                this.db.exec('RELEASE usage_counters');
            }
        }
        catch (error) {
            console.error('[usage] a call was not added to the statistics:', error.message);
        }
    }
    /** The recorded days of a key, oldest first. */
    read(keyId) {
        var _a;
        const days = new Map();
        for (const row of this.days.all(keyId, this.since())) {
            if (!days.has(row.day))
                days.set(row.day, { day: row.day, e: {} });
            const path = row.counter.split('.');
            const last = path.pop();
            let at = days.get(row.day);
            for (const name of path)
                at = (_a = at[name]) !== null && _a !== void 0 ? _a : (at[name] = {});
            at[last] = row.n;
        }
        return [...days.values()];
    }
    /** Forgets the days past the retention. */
    prune() {
        return Number(this.old.run(this.since()).changes);
    }
    forget(keyId) {
        this.db.prepare('DELETE FROM usage_counters WHERE key_id = ?').run(keyId);
    }
}
exports.SqliteUsage = SqliteUsage;
