import { Document, Schema, model } from "mongoose";
import type { UsageAccountingRecord } from '../usageAccounting';

/** Credits taken for a call that has not been settled yet (see reservations.ts). */
export interface OpenReservation {
  id: string;
  cost: number;
  /** The key's `requestCountStart` when they were taken. */
  windowStart?: Date;
  expiresAt: Date;
  /** It expired and its credits went back; `expiresAt` then says until when it is remembered. */
  returned?: boolean;
}

export interface IApiKey extends Document {
  /** The key, or `storedKey()` of it where the application stores no readable key (keyring.ts). */
  key: string;
  /** What may be shown of a key stored that way: "wapi_…9f2c". */
  keyShown?: string;
  role: string;
  createdAt: Date;
  daysValid: number;
  lastUsedAt?: Date;
  nextSlotAt?: Date;                    // Next free slot of the key's pace (middleware/pacing.ts)
  requestCountMonth: number;
  requestCountStart?: Date;
  usageAccounting?: UsageAccountingRecord;
  openReservations?: OpenReservation[];

  // Per-key overrides (when set, these take priority over role defaults)
  maxMonthlyUsage?: number | null;      // Overrides role.maxMonthlyUsage
  minIntervalSeconds?: number | null;   // Overrides role.minIntervalSeconds
  expiresAt?: Date | null;              // Absolute expiration (overrides daysValid calculation)
}

export const ApiKeySchema = new Schema<IApiKey>({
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
  usageAccounting: { type: Schema.Types.Mixed, select: false },
  openReservations: { type: Schema.Types.Mixed, select: false },

  // Per-key overrides (when set, these take priority over role defaults)
  maxMonthlyUsage: { type: Number, default: null },
  minIntervalSeconds: { type: Number, default: null },
  expiresAt: { type: Date, default: null },
});

// Explicitly selecting an internal field for a job must not accidentally
// expose it when a document is later serialized for an API or dashboard.
const hideInternals = (_doc: unknown, value: { usageAccounting?: unknown; openReservations?: unknown }) => {
  delete value.usageAccounting;
  delete value.openReservations;
  return value;
};
ApiKeySchema.set('toJSON', { transform: hideInternals });
ApiKeySchema.set('toObject', { transform: hideInternals });

export const ApiKeyModel = model<IApiKey>("ApiKey", ApiKeySchema);
