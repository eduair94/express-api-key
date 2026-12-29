"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.USAGE_ACCOUNTING_RETENTION_DAYS = void 0;
exports.configureUsageAccounting = configureUsageAccounting;
exports.ignoreRejection = ignoreRejection;
exports.usageCategory = usageCategory;
exports.accountingAfter = accountingAfter;
exports.usageDebitPipeline = usageDebitPipeline;
exports.persistUsageDebit = persistUsageDebit;
exports.USAGE_ACCOUNTING_RETENTION_DAYS = 90;
const DAY_MS = 86400000;
const CATEGORY = /^[a-z][a-z0-9_-]{0,31}$/;
function configureUsageAccounting(options) {
    if (options === undefined)
        return undefined;
    if (!options || typeof options !== 'object' || !Array.isArray(options.categories) ||
        options.categories.length > 31 ||
        options.categories.some((name) => typeof name !== 'string' || !CATEGORY.test(name)) ||
        (options.category !== undefined && typeof options.category !== 'function')) {
        throw new Error('usageAccounting requires at most 31 fixed categories and an optional synchronous classifier');
    }
    const categories = Object.freeze([...new Set([...options.categories, 'unknown'])]);
    return Object.freeze({ categories, category: options.category });
}
/** A callback that is async by mistake cannot create an unhandled rejection. */
function ignoreRejection(value) {
    if (value && typeof value.then === 'function') {
        void Promise.resolve(value).catch(() => { });
    }
}
function usageCategory(config, req, res) {
    var _a;
    try {
        const value = (_a = config.category) === null || _a === void 0 ? void 0 : _a.call(config, req, res);
        if (typeof value === 'string' && config.categories.includes(value))
            return value;
        ignoreRejection(value);
    }
    catch (_b) {
        // Never log a request, a returned value or the classifier's exception.
    }
    return 'unknown';
}
const objectOrEmpty = (value) => ({
    $cond: [{ $eq: [{ $type: value }, 'object'] }, value, {}],
});
// $isNumber needs MongoDB 4.4.
const isNumber = (value) => ({ $in: [{ $type: value }, ['int', 'long', 'double', 'decimal']] });
const nonNegativeCounter = (value) => ({
    $cond: [{ $and: [isNumber(value), { $gte: [value, 0] }] }, value, 0],
});
/**
 * The `usageAccounting` value after charging `credits` to a category.
 * MongoDB 4.2+ expressions only. All increments read the current document,
 * including under concurrent calls; there is no read/modify/write in JS.
 */
function accountingAfter(config, category, completedAt, credits) {
    const time = completedAt.getTime();
    if (!Number.isFinite(time) || completedAt.getUTCFullYear() < 0 || completedAt.getUTCFullYear() > 9999) {
        throw new Error('Invalid usage accounting date');
    }
    const day = completedAt.toISOString().slice(0, 10);
    const epochDay = Math.floor(time / DAY_MS);
    const slot = String(((epochDay % exports.USAGE_ACCOUNTING_RETENTION_DAYS) + exports.USAGE_ACCOUNTING_RETENTION_DAYS) % exports.USAGE_ACCOUNTING_RETENTION_DAYS);
    const field = '$usageAccounting';
    const bucket = `${field}.daily.${slot}`;
    const sameDay = { $eq: [`${bucket}.day`, day] };
    const newerSlot = { $gt: [{ $ifNull: [`${bucket}.day`, ''] }, day] };
    const chosen = config.categories.includes(category) ? category : 'unknown';
    const namedCategories = config.categories.filter((name) => name !== 'unknown');
    const previousCategories = {
        $cond: [sameDay, { $objectToArray: objectOrEmpty(`${bucket}.categories`) }, []],
    };
    // Retired labels fold into unknown. Even configuration changes cannot grow
    // a bucket beyond the configured labels plus unknown, or lose its total.
    const categories = {
        $arrayToObject: {
            $filter: {
                input: config.categories.map((name) => ({
                    k: name,
                    v: {
                        $add: [
                            {
                                $sum: {
                                    $map: {
                                        input: {
                                            $filter: {
                                                input: previousCategories,
                                                as: 'entry',
                                                cond: name === 'unknown'
                                                    ? { $not: [{ $in: ['$$entry.k', namedCategories] }] }
                                                    : { $eq: ['$$entry.k', name] },
                                            },
                                        },
                                        as: 'entry',
                                        in: nonNegativeCounter('$$entry.v'),
                                    },
                                },
                            },
                            name === chosen ? credits : 0,
                        ],
                    },
                })),
                as: 'entry',
                cond: { $gt: ['$$entry.v', 0] },
            },
        },
    };
    const daily = {
        $arrayToObject: {
            $filter: {
                input: { $objectToArray: objectOrEmpty(`${field}.daily`) },
                as: 'entry',
                cond: { $in: ['$$entry.k', Array.from({ length: exports.USAGE_ACCOUNTING_RETENTION_DAYS }, (_, i) => String(i))] },
            },
        },
    };
    return {
        version: 1,
        totalDebitedCredits: { $add: [nonNegativeCounter(`${field}.totalDebitedCredits`), credits] },
        firstRecordedDay: { $ifNull: [`${field}.firstRecordedDay`, day] },
        lastRecordedDay: { $max: [{ $ifNull: [`${field}.lastRecordedDay`, day] }, day] },
        outOfWindowDebits: { $add: [nonNegativeCounter(`${field}.outOfWindowDebits`), { $cond: [newerSlot, credits, 0] }] },
        daily: {
            $mergeObjects: [daily, {
                    [slot]: {
                        $cond: [newerSlot, bucket, {
                                day,
                                debitedCredits: { $add: [{ $cond: [sameDay, nonNegativeCounter(`${bucket}.debitedCredits`), 0] }, credits] },
                                categories,
                            }],
                    },
                }],
        },
    };
}
/** One credit charged when its answer has finished, with its accounting. */
function usageDebitPipeline(config, category, completedAt) {
    return [{
            $set: {
                // Match $inc: a missing counter starts at zero; null/non-numeric values
                // still fail the whole write instead of silently repairing billing.
                requestCountMonth: {
                    $add: [{
                            $cond: [
                                { $eq: [{ $type: '$requestCountMonth' }, 'missing'] },
                                0,
                                { $cond: [isNumber('$requestCountMonth'), '$requestCountMonth', 'invalid-counter'] },
                            ],
                        }, 1],
                },
                usageAccounting: accountingAfter(config, category, completedAt, 1),
            },
        }];
}
/** One attempt only. A lost acknowledgement must never trigger another debit. */
async function persistUsageDebit(model, key, config, category, completedAt) {
    try {
        const result = config
            ? await model.updateOne({ key }, usageDebitPipeline(config, category, completedAt), { updatePipeline: true })
            : await model.updateOne({ key }, { $inc: { requestCountMonth: 1 } });
        if (!result.acknowledged)
            return 'unacknowledged';
        return result.matchedCount === 1 && result.modifiedCount === 1 ? 'confirmed' : 'not_applied';
    }
    catch (_a) {
        return 'failed';
    }
}
