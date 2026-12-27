"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Attempts = void 0;
/** How often each visitor may try. In memory: it slows guessing down, and a restart forgiving everybody is fine. */
class Attempts {
    constructor(limit, windowMs, now) {
        this.limit = limit;
        this.windowMs = windowMs;
        this.now = now;
        this.seen = new Map();
    }
    /** Whether there are none left, without counting this one. */
    spent(visitor) {
        const entry = this.seen.get(visitor);
        return !!entry && entry.until > this.now() && entry.count >= this.limit;
    }
    /** Counts one more. True when it is one too many. */
    tooMany(visitor) {
        const now = this.now();
        if (this.seen.size > 10000) {
            for (const [name, { until }] of this.seen)
                if (until <= now)
                    this.seen.delete(name);
            if (this.seen.size > 10000)
                this.seen.clear();
        }
        const entry = this.seen.get(visitor);
        if (!entry || entry.until <= now) {
            this.seen.set(visitor, { count: 1, until: now + this.windowMs });
            return false;
        }
        entry.count += 1;
        return entry.count > this.limit;
    }
}
exports.Attempts = Attempts;
