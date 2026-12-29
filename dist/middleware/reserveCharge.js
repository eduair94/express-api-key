"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.configureCharge = configureCharge;
const reservations_1 = require("../reservations");
const usageAccounting_1 = require("../usageAccounting");
const isCredits = (value) => Number.isSafeInteger(value) && value >= 0;
/** undefined in `finish` mode. Throws on options that cannot work, at start-up. */
function configureCharge(mode, charge, warn) {
    if (mode !== undefined && mode !== 'finish' && mode !== 'reserve')
        throw new Error("chargeMode must be 'finish' or 'reserve'");
    if (mode !== 'reserve') {
        if (charge)
            throw new Error("charge needs chargeMode: 'reserve'");
        return undefined;
    }
    const { cost, settle, refusalStatus = 429, holdMs = reservations_1.RESERVATION_HOLD_MS } = charge !== null && charge !== void 0 ? charge : { cost: () => 1 };
    if (typeof cost !== 'function' || (settle !== undefined && typeof settle !== 'function') ||
        (refusalStatus !== 402 && refusalStatus !== 429) || !Number.isSafeInteger(holdMs) || holdMs <= 0) {
        throw new Error('charge requires a cost function, an optional settle function, refusalStatus 402 or 429 and a positive holdMs');
    }
    return {
        refusal: { status: refusalStatus, error: refusalStatus === 402 ? 'Not enough credits' : 'Monthly quota exceeded' },
        holdMs,
        costOf(req) {
            try {
                const credits = cost(req);
                if (isCredits(credits))
                    return credits;
                (0, usageAccounting_1.ignoreRejection)(credits);
            }
            catch (_a) { /* no price */ }
            warn('call not served: its cost could not be worked out');
            return null;
        },
        finalCost(req, res, reserved) {
            if (!settle)
                return reserved;
            try {
                const credits = settle(req, res);
                if (isCredits(credits))
                    return Math.min(credits, reserved);
                if (credits === undefined)
                    return reserved;
                (0, usageAccounting_1.ignoreRejection)(credits);
            }
            catch (_a) { /* a broken policy must not give calls away */ }
            warn('settle gave no whole number; the whole cost was charged');
            return reserved;
        },
    };
}
