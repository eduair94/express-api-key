"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ApiKeyModel = exports.ApiKeySchema = void 0;
const mongoose_1 = require("mongoose");
exports.ApiKeySchema = new mongoose_1.Schema({
    key: { type: String, required: true, unique: true },
    keyShown: { type: String },
    role: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
    daysValid: { type: Number, default: 30 }, // Default to 30 days
    lastUsedAt: { type: Date },
    nextSlotAt: { type: Date },
    requestCountMonth: { type: Number, default: 0 },
    requestCountStart: { type: Date },
    // Internal, bounded aggregates. No defaults: opt-out keys stay untouched.
    usageAccounting: { type: mongoose_1.Schema.Types.Mixed, select: false },
    openReservations: { type: mongoose_1.Schema.Types.Mixed, select: false },
    // Per-key overrides (when set, these take priority over role defaults)
    maxMonthlyUsage: { type: Number, default: null },
    minIntervalSeconds: { type: Number, default: null },
    expiresAt: { type: Date, default: null },
});
// Explicitly selecting an internal field for a job must not accidentally
// expose it when a document is later serialized for an API or dashboard.
const hideInternals = (_doc, value) => {
    delete value.usageAccounting;
    delete value.openReservations;
    return value;
};
exports.ApiKeySchema.set('toJSON', { transform: hideInternals });
exports.ApiKeySchema.set('toObject', { transform: hideInternals });
exports.ApiKeyModel = (0, mongoose_1.model)("ApiKey", exports.ApiKeySchema);
