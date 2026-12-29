import type { NextFunction, Request, Response, Router } from "express";
import type { Model } from "mongoose";
import { MAX_ACCESS_KEYS, type FoundKey, type Keyring } from "../keyring";
import { parsePurchaseHistory, RECEIPT_ID } from "../dashboard/purchaseHistory";
import { parseSubscriptionStatus } from "../dashboard/subscriptionPanel";
import { forecastUsage, parseUsageRange, summarizeUsage, usageCsv, type SummaryInput } from "../dashboard/usageSummary";
import type { IApiKey } from "../models/ApiKey";
import type { IRole } from "../models/Role";
import { shownKey, signedVisitor } from "../panelRequest";
import { Attempts } from "./attempts";

/**
 * What a key's holder can see and do, as JSON, for a panel that lives in
 * another application (one panel for several APIs). The key comes in
 * `x-api-key`, whatever header the calls of this API use, or in that one. No
 * answer repeats it.
 *
 *   GET  <usagePath>?days=7|30|90   (for the holder's own programs)
 *   GET  <base>/key?days=7|30|90
 *   GET  <base>/usage.csv?days=
 *   GET  <base>/receipts/:id
 *   POST <base>/renewal/cancel
 *
 * With a keyring, the holder also manages the access keys (see keyring.ts).
 * These answer an access key with 403, except for `usagePath`:
 *
 *   GET    <base>/access-keys
 *   POST   <base>/access-keys       { label } → the new key, this once
 *   DELETE <base>/access-keys/:id
 *
 * 401 unknown key, 404 nothing there, 429 too many unknown keys or asked too often, 503 not now.
 */

const DAY_MS = 86_400_000;
const REFILL_DAYS = 30;
/** Unknown keys one visitor may send in a quarter of an hour. */
const WRONG_KEYS = 20;
/** Free reads of the balance that one key has each minute. */
const USAGE_READS = 30;
/** What the panel of one key may ask each minute. Every opening reads the database and asks the payment service. */
const PANEL_READS = 60;

type UsageRecords = Omit<SummaryInput, "range" | "now">;

/** How often one key may ask for something. */
type Allowance = { limit: number; asked: Attempts };
const perMinute = (limit: number): Allowance => ({ limit, asked: new Attempts(limit, 60_000, Date.now) });

/** The outcome of one call to the subscription service. */
export type ServiceAnswer = { status: number; body: unknown } | null;
export type Receipt = { pdf: Buffer; disposition: string } | "missing" | "unsold" | "unavailable";

export interface KeyApiOptions {
  base: string;
  /** Where the holder's own programs read balance and use. Absent when not offered. */
  usagePath?: string;
  /** The page of the key for a person, named in that answer. */
  panelUrl?: string;
  headerName: string;
  findKey: (sent: string) => Promise<FoundKey | null>;
  keyring?: Keyring;
  roles: Model<IRole>;
  /** Shared with the panel, which signs who its visitor is. */
  portalSecret: string;
  /** Absent when the application records no usage. */
  usage?: (keyId: unknown, now: Date) => Promise<UsageRecords>;
  /** The three below are absent when nothing is sold for these keys. */
  purchases?: (apiKey: string) => Promise<ServiceAnswer>;
  receipt?: (apiKey: string, invoiceId: string) => Promise<Receipt>;
  renewal?: {
    status: (apiKey: string) => Promise<ServiceAnswer>;
    cancel: (apiKey: string) => Promise<ServiceAnswer>;
  };
}


const iso = (date: Date | null | undefined): string | null => (date ? new Date(date).toISOString() : null);

/** The limits of a key as the middleware applies them to its next call. */
function factsOf(key: IApiKey, role: IRole | null, now: Date) {
  const start = key.requestCountStart ? new Date(key.requestCountStart) : null;
  const requests = key.maxMonthlyUsage ?? role?.maxMonthlyUsage ?? 10000;
  const refills = !key.maxMonthlyUsage;
  const refillsAt = refills && start ? new Date(start.getTime() + REFILL_DAYS * DAY_MS) : null;
  // A window that is over is emptied by the next call: its count is history.
  const used = refillsAt && refillsAt <= now ? 0 : key.requestCountMonth ?? 0;
  const endsAt = key.expiresAt
    ? new Date(key.expiresAt)
    : start && typeof key.daysValid === "number"
      ? new Date(start.getTime() + key.daysValid * DAY_MS)
      : null;
  const interval = key.minIntervalSeconds ?? role?.minIntervalSeconds ?? 2;
  // Written by the subscription service, like `active`. A renewal is priced by it
  // and not by the speed enforced, which an owner can raise by hand.
  const sold = Number(key.get("rateLimitPerSecond"));
  return {
    remaining: Math.max(0, requests - used),
    endsAt,
    refillsAt: refillsAt && refillsAt > now ? refillsAt : null,
    view: {
      shown: key.keyShown || shownKey(key.key),
      plan: key.role,
      requests,
      used,
      perSecond: Math.round(1000 / Math.max(interval, 0.001)) / 1000,
      soldPerSecond: sold > 0 ? sold : null,
      // Mongoose fills in "now" for a key stored without a date.
      issuedAt: key.$isDefault("createdAt") ? null : iso(key.createdAt),
      endsAt: iso(endsAt),
      lastUsedAt: iso(key.lastUsedAt),
      // Not a field this package declares or enforces; read as stored.
      revoked: key.get("active") === false,
      refills,
    },
  };
}

type Facts = ReturnType<typeof factsOf>;

/** How the balance of a key goes on at its present pace. */
const forecastOf = (facts: Facts, records: UsageRecords | null, now: Date) =>
  records && forecastUsage({ ...records, now, remaining: facts.remaining, endsAt: facts.refillsAt ?? facts.endsAt });

/** Balance and use in the flat form that every API of the family answers, with stable names. */
function publicUsage(facts: Facts, records: UsageRecords | null, days: unknown, now: Date, panelUrl?: string) {
  const { plan, requests, used, perSecond, lastUsedAt } = facts.view;
  const range = parseUsageRange(days);
  const summary = records && summarizeUsage({ ...records, range, now });
  const forecast = forecastOf(facts, records, now);
  return {
    plan,
    status: facts.endsAt && facts.endsAt <= now ? "ended" : facts.remaining > 0 ? "active" : "used_up",
    requests: { total: requests, used, left: facts.remaining },
    per_second: perSecond,
    ends_at: iso(facts.endsAt),
    refills_at: iso(facts.refillsAt),
    last_used_on: lastUsedAt && lastUsedAt.slice(0, 10),
    forecast: forecast && { per_day: forecast.perDay, runs_out_on: forecast.runsOutOn },
    usage: summary && {
      days: range,
      requests: summary.calls,
      charged: summary.charged,
      free: summary.free,
      // Zeros before these days are unknown, not nothing.
      recorded_since: summary.recordedSince,
      charged_only_before: summary.chargedOnlyBefore,
      by_day: summary.days.map(({ day, calls, charged, free }) => ({ day, requests: calls, charged, free })),
      by_endpoint: summary.endpoints.map((row) => ({
        endpoint: row.endpoint,
        requests: row.calls,
        charged: row.charged,
        free: row.free,
        // Unknown where only the charges were recorded.
        nothing_found: row.detailed ? row.notFound : null,
        invalid: row.detailed ? row.badRequests : null,
        failed: row.detailed ? row.failed : null,
        average_ms: row.avgMs,
      })),
      refused: { too_fast: summary.refused.rate, used_up: summary.refused.quota, ended: summary.refused.expired },
    },
    panel: panelUrl ?? null,
  };
}

const RENEWAL_STATES: Record<string, "on" | "paused" | "stopped" | undefined> = {
  active: "on",
  suspended: "paused",
  cancelled: "stopped",
  expired: "stopped",
};

/** Whether the service said something about the renewal, also that there is none. */
const renewalRead = (answer: ServiceAnswer): boolean =>
  !!answer &&
  // A key the service never sold has no renewal.
  (answer.status === 401 ||
    answer.status === 403 ||
    (answer.body as { code?: unknown } | null)?.code === "NO_SUBSCRIPTION" ||
    parseSubscriptionStatus(answer.body) !== null);

function renewalOf(answer: ServiceAnswer) {
  const parsed = answer && parseSubscriptionStatus(answer.body);
  if (!parsed || parsed.kind !== "subscription") return null;
  const { status, price, requestsAmount, currentPeriodEnd } = parsed.data;
  const state = RENEWAL_STATES[status];
  if (!state) return null; // the first payment is not confirmed yet
  const cycle = Number((answer.body as { cycleDays?: unknown }).cycleDays);
  return {
    state,
    usd: price,
    requests: requestsAmount,
    everyDays: cycle > 0 ? cycle : 30,
    nextPaymentAt: state === "on" ? currentPeriodEnd : null,
  };
}

function purchasesOf(answer: ServiceAnswer, receipts: boolean) {
  // A key the service never sold has no payments; any other refusal is "unknown now".
  if (answer?.status === 401 || answer?.status === 403) return [];
  const rows = answer && parsePurchaseHistory(answer.body);
  return rows
    ? rows.map((row) => ({
        id: row.invoiceId,
        at: row.purchasedAt,
        what: row.description,
        usd: row.amount,
        method: row.paymentMethod,
        receipt: receipts && RECEIPT_ID.test(row.invoiceId),
      }))
    : null;
}

/** What an access key hears where only the main key may ask. */
export const ACCESS_KEY_REFUSED = { error: "This key can only make calls", code: "ACCESS_KEY" };

export function mountKeyApi(router: Router, options: KeyApiOptions): void {
  const { base, usagePath, panelUrl, headerName, findKey, keyring, roles, portalSecret, usage, purchases, receipt, renewal } = options;
  /** Null when they cannot be read now: the holder is told so, and sees the rest. */
  const readUsage = (keyId: unknown, now: Date): Promise<UsageRecords | null> =>
    usage!(keyId, now).catch((error: Error) => {
      console.error("[express-api-key] the usage of a key could not be read:", error.message);
      return null;
    });
  const wrongKeys = new Attempts(WRONG_KEYS, 15 * 60_000, Date.now);
  const panelReads = perMinute(PANEL_READS);

  /**
   * Answers for the key of the request, or refuses it. `forPrograms`: callers that
   * no panel names share their address with everybody behind the same proxy, and
   * must always hear that their key is wrong. A key that was stopped (a refund, a
   * replacement) is no key any more for them.
   */
  const withKey =
    (
      answer: (key: IApiKey, req: Request, res: Response, sent: string) => Promise<unknown>,
      { forPrograms = false, allowance = panelReads } = {},
    ) =>
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        res.setHeader("Cache-Control", "no-store");
        const tooMany = () => res.status(429).json({ error: "Too many unknown keys" });
        // The visitor the panel names is one person, who waits after too many. An
        // address can be everybody (a proxy in front): there, a real key still passes.
        const named = signedVisitor((name) => req.header(name), portalSecret);
        const visitor = named ? `portal ${named}` : `address ${req.ip}`;
        if (named && wrongKeys.spent(visitor)) return tooMany();
        const [first, second] = forPrograms ? [headerName, "x-api-key"] : ["x-api-key", headerName];
        const typed = req.header(first) || req.header(second) || "";
        const found = typed && typed.length <= 200 ? await findKey(typed) : null;
        if (!found) {
          if ((named || !forPrograms) && wrongKeys.tooMany(visitor)) return tooMany();
          return res.status(401).json({ error: typed ? "Invalid API key" : "API key missing" });
        }
        const { key, accessId } = found;
        if (accessId && !forPrograms) return res.status(403).json(ACCESS_KEY_REFUSED);
        if (forPrograms && key.get("active") === false) return res.status(401).json({ error: "Invalid API key" });
        if (allowance.asked.tooMany(String(key._id))) {
          res.setHeader("Retry-After", "60");
          return res.status(429).json({ error: `This can be asked ${allowance.limit} times a minute. It was not counted.` });
        }
        return await answer(key, req, res, typed);
      } catch (error) {
        return next(error);
      }
    };

  const readFacts = async (key: IApiKey, now: Date) =>
    factsOf(key, key.role ? await roles.findOne({ name: key.role }) : null, now);

  if (usagePath) {
    router.get(
      usagePath,
      withKey(async (key, req, res) => {
        const now = new Date();
        const [facts, records] = await Promise.all([readFacts(key, now), usage ? readUsage(key._id, now) : null]);
        return res.json(publicUsage(facts, records, req.query.days, now, panelUrl));
      }, { forPrograms: true, allowance: perMinute(USAGE_READS) }),
    );
  }

  router.get(
    `${base}/key`,
    withKey(async (key, req, res, sent) => {
      const now = new Date();
      const facts = await readFacts(key, now);
      // One part that cannot be read now is null; the rest is still true.
      const [records, paid, subscription] = await Promise.all([
        usage ? readUsage(key._id, now) : null,
        purchases ? purchases(sent) : null,
        renewal ? renewal.status(sent) : null,
      ]);
      return res.json({
        version: 1,
        key: facts.view,
        refillsAt: iso(facts.refillsAt),
        usage: records && summarizeUsage({ ...records, range: parseUsageRange(req.query.days), now }),
        forecast: forecastOf(facts, records, now),
        purchases: purchases ? purchasesOf(paid, !!receipt) : [],
        renewal: renewalOf(subscription),
        // Null above is "none". This tells it from "not known now", when a renewal may well be on.
        renewalUnread: !!renewal && !renewalRead(subscription),
        packs: [],
        ...(keyring && { accessKeys: true }),
      });
    }),
  );

  if (usage) {
    router.get(
      `${base}/usage.csv`,
      withKey(async (key, req, res) => {
        const now = new Date();
        const records = await readUsage(key._id, now);
        if (!records) return res.status(503).json({ error: "Usage could not be read" });
        return res.type("text/csv").send(usageCsv({ ...records, range: parseUsageRange(req.query.days), now }));
      }),
    );
  }

  if (receipt) {
    router.get(
      `${base}/receipts/:invoiceId`,
      withKey(async (_key, req, res, sent) => {
        const found = await receipt(sent, String(req.params.invoiceId));
        if (found === "unavailable") return res.status(503).json({ error: "The receipt could not be prepared" });
        if (found === "missing" || found === "unsold") return res.status(404).json({ error: "No such receipt" });
        res.setHeader("Content-Disposition", found.disposition);
        res.setHeader("X-Content-Type-Options", "nosniff");
        return res.type("application/pdf").send(found.pdf);
      }),
    );
  }

  if (renewal) {
    // Its own allowance: reading a lot never keeps a holder from ending the payments.
    const cancels = perMinute(PANEL_READS);
    router.post(
      `${base}/renewal/cancel`,
      withKey(async (_key, _req, res, sent) => {
        const answer = await renewal.cancel(sent);
        // The service may have stopped it and answered too late.
        if (!answer) return res.status(503).json({ error: "It is not known whether the renewal was stopped. Read the key again in a minute." });
        if (answer?.status !== 200) return res.status(503).json({ error: "The renewal could not be stopped" });
        return res.json({ ok: true });
      }, { allowance: cancels }),
    );
  }

  if (keyring) {
    router.get(
      `${base}/access-keys`,
      withKey(async (key, _req, res) => res.json({ limit: MAX_ACCESS_KEYS, keys: await keyring.list(key._id) })),
    );
    router.post(
      `${base}/access-keys`,
      withKey(async (key, req, res) => {
        if (key.get("active") === false) return res.status(409).json({ error: "This key was stopped" });
        const made = await keyring.create(key._id, req.body?.label);
        if (made === "full") return res.status(409).json({ error: `A key has up to ${MAX_ACCESS_KEYS} access keys` });
        return res.status(201).json(made);
      }),
    );
    // Its own allowance: reading a lot never keeps a holder from stopping a key that leaked.
    router.delete(
      `${base}/access-keys/:id`,
      withKey(async (key, req, res) =>
        (await keyring.revoke(key._id, String(req.params.id)))
          ? res.json({ ok: true })
          : res.status(404).json({ error: "No such access key" }),
      { allowance: perMinute(PANEL_READS) }),
    );
  }

  // The panel signs who its visitor is, and hears here that something is not offered. Anybody else goes on to
  // the routes that the application itself may have under this path.
  router.use(base, (req: Request, res: Response, next: NextFunction) =>
    signedVisitor((name) => req.header(name), portalSecret) ? res.status(404).json({ error: "Not found" }) : next(),
  );
}
