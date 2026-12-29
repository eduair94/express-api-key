# express-api-key

A robust, reusable Express middleware for API key authentication, role-based access control, and rate limiting. Includes a Discord bot for key generation and a flexible MongoDB schema for scalable API protection.

---
## Installation

```bash
npm install express-api-key
```

> **Peer dependencies:** Your project provides `express` and `mongoose` (8.16+ or 9).

---
## Quick Start

### 1. Configure MongoDB Models

Ensure your MongoDB instance is running and your models are set up as in `src/models/ApiKey.ts` and `src/models/Role.ts`.

### 2. Integrate Middleware

```typescript
import express from 'express';
import mongoose from 'mongoose';
import { createApiKeyMiddlewareWithConnection } from 'express-api-key';

const app = express();
app.use(express.json());

mongoose.connect('mongodb://localhost:27017/your-db');

app.use(createApiKeyMiddlewareWithConnection(mongoose, { headerName: 'x-api-key' }));

app.get('/protected', (req, res) => {
  res.json({ message: 'You are authenticated!', apiKey: (req as any).apiKeyDoc });
});
```

### 3. Customer dashboard, renewals and auto-renew (optional)

```typescript
app.use(createApiKeyMiddlewareWithConnection(mongoose, {
  headerName: 'x-api-key',
  exposeDashboard: true,              // GET /dashboard (login with the API key)
  docsUrl: '/docs',                   // "API Docs" button
  renewUrl: 'https://checkout.example.com/', // "Add credits" / "Renew now" links
  subscriptionsEnabled: true,         // "Auto-renew" panel (PayPal subscriptions)
  subscriptionApiBaseUrl: 'http://127.0.0.1:4011',
  subscriptionInternalSecret: process.env.SUBSCRIPTION_INTERNAL_SECRET,
}));
```

With `renewUrl` set, the dashboard links to `<renewUrl>?mode=renew&src=dashboard#key=<key>`
(and `&autorenew=1` for "Turn on auto-renew"). The key travels in the URL **fragment**, which
browsers never send to a server; the checkout reads it and removes it from the address bar.
`buildRenewUrl(renewUrl, key, { autoRenew })` builds the same link for your own pages.

The auto-renew panel reads `GET <subscriptionApiBaseUrl>/api/subscription/status`: a
subscription (`success` + `data`) is shown with change/turn-off controls; `code: "NO_SUBSCRIPTION"`
with `autoRenew: { available, message }` offers "Turn on auto-renew" (or says why it is not
available). Its change form uses the status's `requestBounds: { min, step }` (default 50,000 / 50,000).

With `subscriptionApiBaseUrl` set, the dashboard also shows **Purchases**: every payment on the
key from `GET <subscriptionApiBaseUrl>/api/purchases` (`{ success, data: { purchases: [{ invoiceId,
purchasedAt, description, amount, paymentMethod }] } }`), each with a PDF receipt served at
`<dashboardPath>/receipts/<invoiceId>` (proxied from `GET /api/purchases/<invoiceId>/receipt`, same
secret and key headers). `purchaseHistoryEnabled: false` turns it off. If the service cannot answer,
the section is left out.

### 4. Confirmed debit accounting (optional)

```typescript
app.use(createApiKeyMiddlewareWithConnection(mongoose, {
  countOnly200: true, // the existing billing policy; accounting does not change it
  usageAccounting: {
    categories: ['lookup', 'bulk', 'profile'],
    // Return a server-owned label, never a URL, key, number or customer identifier.
    category: (req) => req.path.startsWith('/profile/') ? 'profile' : 'lookup',
  },
}));
```

Omit `usageAccounting` to retain the original debit write without creating accounting
fields. Configuration accepts at most 31 category names (`[a-z][a-z0-9_-]{0,31}`),
plus the reserved `unknown` category. Invalid configuration fails at startup. The
classifier is synchronous; missing, invalid or throwing results become `unknown`.
Changing the allowlist folds retired labels into `unknown` when that day is next
updated, preserving the day's total.

A response that finishes with HTTP 200 still consumes exactly one credit when
`countOnly200` is true, including a bulk response. With `countOnly200: false`, every
finished response that reached the debit listener still counts. Rejected requests
before that listener and connections closed without `finish` do not count. This
feature does not add per-number billing or deduplicate repeated HTTP requests.

The existing quota counter and the accounting are updated in **one atomic MongoDB
document operation**. `finish` itself is not proof of a persisted debit: the database
write can fail. The middleware checks its acknowledgement/result, catches failures,
and emits only a fixed warning label (at most once per minute per middleware).
It never retries a debit after an error or a lost acknowledgement, and does not
delay or change the HTTP response. Existing driver/write-concern settings still
determine durability; acknowledgement does not imply majority persistence.

Internal storage, under the existing API-key document:

```typescript
usageAccounting: {
  version: 1,
  totalDebitedCredits: 12,       // never reset by quota renewal/reset
  firstRecordedDay: '2026-11-02',
  lastRecordedDay: '2026-11-02',
  outOfWindowDebits: 0,         // old clock date could not replace a newer slot
  daily: {
    // UTC epoch day modulo 90.
    '59': {
      day: '2026-11-02',
      debitedCredits: 12,
      categories: { lookup: 10, unknown: 2 },
    },
  },
}
```

Only numeric aggregates and fixed labels are added: no new identifiers, request
payloads, URLs, phone numbers or emails. Days use the server's response-completion
time in UTC. The ring has at most 90 slots and 32 categories per slot. Reusing a slot
replaces its older day atomically; a date older than an occupied slot increments
`outOfWindowDebits` and the lifetime total without overwriting that slot. Inactive
keys can retain old slots, so **always filter by `day` for the reporting window**;
the field is not a TTL index and never expires an API key. The test's worst-case
90-by-32 fixture is below 256 KiB, well below MongoDB's 16 MiB document limit.
Existing unrelated data still contributes to the full document size.

Normal library reads explicitly exclude the field, its schema uses `select: false`,
and document `toJSON()`/`toObject()` omit it even after an explicit selection.
Raw collection queries, aggregation and explicitly selected lean results bypass
those protections. Use them only for internal reporting and project aggregate
numbers without API keys or document IDs; no public accounting endpoint is added.

Accounting starts on activation; it does not backfill old usage or prove continuous
coverage when switched off. It measures direct debited HTTP requests, not live
checks, cache hits, revenue, or external marketplace billing. Counter resets do not
erase it. First-use and rolling quota resets compare the observed window, cap and
authorization fields before writing; a concurrent reset or renewal forces a fresh
quota check instead of overwriting its result. Quota admission is still checked
before the response and charged after it, so parallel accepted requests can exceed
the remaining quota; this accounting does not reserve credits in advance.
Three conflicting reset attempts return 503 if a fresh read still needs a reset,
without admitting or charging the request. Noncanonical legacy BSON types may
also require correcting the stored field before a reset can proceed; the
middleware never rewrites those types.
The additional bounded update has a per-request cost; validate it against the
deployment's traffic before enabling it broadly.

The opt-in uses MongoDB 4.2+ aggregation update expressions, as the renewal helper
already does. `npm run test:usage` exercises MongoDB 8.2.6 locally with Mongoose
9.10.3 and the minimum supported 8.16.5. It does not connect to production.
`npm run test:quota-reset` uses the same matrix for deterministic reset races,
concurrent renewals, expiration changes and legacy null/missing fields.

### Charging before serving, and calls that cost more than one credit (optional)

By default a call costs one credit, charged when its answer has finished. With `chargeMode: 'reserve'` its cost is
taken before it is served, so the calls in flight count too: the balance is a strict limit, also across processes.

```typescript
app.use(createApiKeyMiddlewareWithConnection(mongoose, {
  chargeMode: 'reserve',
  charge: { // optional: without it every call costs 1
    // A whole number; 0 = free, also with an empty balance. Express also serves /Report and /report/.
    cost: (req) => (/^\/report\/?$/i.test(req.path) ? 20 : 1),
    settle: (req, res) => res.locals.credits, // optional: what it cost in the end, at most `cost`
    refusalStatus: 402,                       // default 429
  },
}));
```

- The cost is taken in one atomic update, only if the balance covers all of it. Otherwise the call is refused with
  `{ error, cost, remaining, topUpUrl }` (`topUpUrl` is your `renewUrl`, without the key).
- When the answer ends, the credits go back if it is not charged: `countOnly200` and `usageExempt` decide as in the
  default mode, and an answer with status 5xx is always free. A caller that hangs up pays nothing before the answer
  starts, and the answer once it did.
- An open reservation is an entry of the key's document (`openReservations`, never serialized). If the process dies, its
  credits go back after `holdMs` (default 10 minutes; set it above your slowest answer). An answer that takes longer is
  charged when it ends, up to a day later. Every process returns the expired ones once a minute.
- Going back to the default mode: run `returnExpiredReservations(ApiKeyModel)` once `holdMs` has passed, because nothing
  returns the open ones there.
- If the database does not answer, the call gets a 503 and is not served. If `cost` throws or returns something that is
  not a whole number, it gets a 500 and is not served. If `settle` does, the whole `cost` is charged (with a warning,
  except for `undefined`). Both are synchronous.
- `usageAccounting` records the final cost, in the update that settles the call. On the usage page "charged" then means
  credits, and `free` counts the calls that cost nothing.
- One more write per call than the default mode. It needs MongoDB 4.2 or later (or what your driver asks for), and creates a sparse index on
  `openReservations.expiresAt`. Code that changes `requestCountMonth` on its own does not see the reservations.

`npm run test:reserve` proves it on an isolated `mongodb-memory-server`, with two processes and a killed one.

### 5. Usage analytics on the dashboard (optional)

```typescript
const usage = createUsageAnalytics(mongoose, {
  // A label from a fixed set. Never a raw path: it becomes a stored field name.
  endpoint: (req) => (req.path.startsWith('/number/') ? 'GET /number/{number}' : undefined),
  // What only your application knows about the answer (all optional).
  details: (req, res) => ({ source: 'live', positive: 1, region: 'UY' }),
  labels: { positive: 'On WhatsApp', items: 'numbers' },
});
app.use(createApiKeyMiddlewareWithConnection(mongoose, { exposeDashboard: true, usageAnalytics: usage }));
process.once('SIGTERM', () => usage.close().finally(() => process.exit(0)));
```

With an OpenAPI document, `endpoint: createEndpointLabeller(openapi)` gives each call its documented
path template as the label. A documented path with a dot in it is counted under "Other endpoints".

The dashboard gets a "Usage" section (`?days=7|30|90`) and `<dashboardPath>/usage.csv`: calls and
charges per day and endpoint, not-found and failed answers, response times, stored or live source,
verdicts per country, busiest hours, refused calls, and how long the balance lasts at the current pace.

Counters are added up in memory and written every 5 s, one document per key and UTC day, to
`apikey_usage_daily` (kept 190 days). It is reporting, not billing: a crash can lose the last seconds,
and a failed write is dropped, never retried. No path, parameter or key is stored. With
`usageAccounting` also on, `accountingCategory` / `accountingLabel` map its categories to endpoint
labels, so charges recorded before analytics was enabled are shown as well. Without it, a key older than
the first recorded day is told since when its usage is recorded, instead of being shown zeros.

### 6. The key as JSON, for a panel in another application (optional)

`exposeDashboard` also answers, for the key in `x-api-key` (or in the header the calls use):

| Request | Answer |
|---|---|
| `GET <dashboardPath>/api/key?days=7\|30\|90` | Balance, limits, usage, forecast, payments and renewal. A part that cannot be read now is `null`; for the renewal `null` is "none" (or a first payment that is not confirmed yet), and `renewalUnread: true` says that it could not be read. `accessKeys: true` when the key can have [access keys](#7-access-keys-and-keys-stored-as-a-hash-optional) |
| `GET <dashboardPath>/api/usage.csv?days=` | The usage file |
| `GET <dashboardPath>/api/receipts/<invoiceId>` | The PDF receipt |
| `POST <dashboardPath>/api/renewal/cancel` | Stops the automatic renewal |

`401` unknown key, `404` nothing there, `429` more than 20 unknown keys in 15 minutes or more than
60 requests of one key in a minute, `503` not now. Stopping the renewal has its own 60, and
waits up to 28 seconds for the payment service. Your own routes under `<dashboardPath>/api` keep working, except
these four, and except for requests that the panel signed: those get a 404.
None of these uses the balance. No answer holds the key, only its last characters.
With [access keys](#7-access-keys-and-keys-stored-as-a-hash-optional) there are three more.

Call it from the panel's server, never from a browser. That server names each visitor, so one person
guessing keys does not lock out the rest (an unsigned address is only refused its unknown keys): `x-portal-visitor`, `x-portal-ts` (unix seconds) and
`x-portal-sig`, the hex HMAC-SHA256 of `<ts>.<visitor>` with the `portalSecret` both sides share
(by default `portalSecretFrom(subscriptionInternalSecret)`).

### Balance and use for the holder's own programs

`usagePath: "/usage"` adds `GET /usage?days=7|30|90` (30 by default), with the key in the usual header. It costs
nothing, is not counted as a call, and also answers for a key that ended or is used up. One key can read it 30
times a minute; a key that was stopped or does not exist gets a 401:

```json
{
  "plan": "pro",
  "status": "active",
  "requests": { "total": 1000, "used": 1, "left": 999 },
  "per_second": 2,
  "ends_at": "2027-02-05T00:00:00.000Z",
  "refills_at": null,
  "last_used_on": "2026-12-27",
  "forecast": { "per_day": 40, "runs_out_on": "2027-01-21" },
  "usage": {
    "days": 30,
    "requests": 1,
    "charged": 1,
    "free": 0,
    "recorded_since": null,
    "charged_only_before": null,
    "by_day": [{ "day": "2026-12-27", "requests": 1, "charged": 1, "free": 0 }],
    "by_endpoint": [
      { "endpoint": "GET /item/{id}", "requests": 1, "charged": 1, "free": 0, "nothing_found": 0, "invalid": 0, "failed": 0, "average_ms": 120 }
    ],
    "refused": { "too_fast": 0, "used_up": 0, "ended": 0 }
  },
  "panel": "https://key.example.com"
}
```

`status` is `active`, `used_up` or `ended`. `usage` is null when it cannot be read now or is not recorded, and
`forecast` before a full day of use. A key can be older than its records: before `recorded_since` nothing was
recorded, and before `charged_only_before` only the charged requests, so the zeros of those days are unknown.

A site that keeps its keys in SQLite can answer the same with the counters and sums of
`npm run pack:sites` (see `src/sites/index.ts`).

### 7. Access keys, and keys stored as a hash (optional)

An assistant, a script or a colleague should not hold the key that was bought. With `keyring` its holder makes up
to 10 access keys, which spend the same balance at the same pace, and stops one without touching the others:

```ts
createApiKeyMiddlewareWithConnection(mongoose, {
  exposeDashboard: true,
  keyring: { secret: process.env.KEYRING_SECRET!, accessPrefix: "abca" }, // 32 characters or more
});
```

| Request, with the main key | Answer |
|---|---|
| `GET <dashboardPath>/api/access-keys` | `{ limit, keys: [{ id, label, shown, createdAt, lastUsedAt }] }` |
| `POST <dashboardPath>/api/access-keys` with `{ "label": "Claude" }` | `201` with the same fields and `key`, **this once**; `409` when there are 10, or the main key was stopped |
| `DELETE <dashboardPath>/api/access-keys/<id>` | Stops it from the next call on; `404` when this key has no such one |

- An access key makes calls and reads `usagePath`. The panel and the stats endpoint answer it with `403` and
  `code: "ACCESS_KEY"`: it cannot see payments, stop the renewal or make more keys.
- In your routes, `req.accessKeyId` is set when an access key made the call, and `req.apiKeyDoc.key` is then only what
  may be shown of the main key (with `mainKeys: "hashed"`, on every call). Find the document by `_id`, not by `key`, and
  never write it back whole with an update: that would store the shown text. `save()` is safe. Refuse access keys in
  account pages of your own.
- With `keyring`, a key whose document has `active: false` gets a `401`, and so do all of its access keys.
- Access keys are stored as a keyed hash in the collection `access_keys`. Whoever reads the database cannot use them.
- `accessPrefix` is 1 to 12 letters, and must not be the beginning (up to the `_`) of the keys you sell.
- Keep the secret outside the database. If it changes, every hashed key stops working.

`mainKeys: "hashed"` does the same for the keys you sell: `key` holds `storedKey(secret, key)` and `keyShown` what may
be shown of it (`shownKey(key)`). Both functions are exported, for the code that creates the keys. Do not create them
with the CLI or the Discord bot: they write readable keys, which this mode does not accept. Renew with
`createRenewalFunction(mongoose, { keyring })`. Every process on that database needs the same `keyring`: one without
it takes the stored text for a key. It is meant for a new service: the readable keys of an existing one stop working
until each document is rewritten. The HTML dashboard is not served in this mode, because its session keeps the key
that was typed; use the JSON of section 6.

## CLI Usage

This package provides a CLI for managing roles and generating API keys.

### Create or Update a Role

```bash
npx api_key_express role <name> <minIntervalSeconds> <maxMonthlyUsage>
# Example:
npx api_key_express role premium 1 5000
```

### Generate API Keys

```bash
npx api_key_express genkeys <role> <daysValid> <count>
# Example:
npx api_key_express genkeys premium 30 10
```

> **Note:** Requires `MONGODB_URI` in your environment.

---
## API Key Generation (Discord Bot)

1. Set up your Discord bot token and authorized user IDs as environment variables:
   - `DISCORD_TOKEN=your-bot-token`
   - `AUTHORIZED_USER_IDS=comma,separated,discord,ids`
2. Run the bot:
   ```bash
   node dist/discord/bot.js
   ```
3. Use the command in Discord:
   ```
   !genkeys <count> <role> <daysValid> <endpoints>
   # Example: !genkeys 5 premium 30 /api/data,/api/other
   ```
4. The bot will DM you a `.txt` file with the generated keys.

---
## Roles & Restrictions

- Define roles in MongoDB (`RoleModel`). Example:
  ```js
  {
    name: 'premium',
    minIntervalSeconds: 1,
    maxMonthlyUsage: 5000
  }
  ```
- Assign roles to API keys. Restrictions (rate limits, endpoints, etc.) are enforced dynamically per role.

---
## Error Responses

- `401 { error: 'API key missing' }`
- `401 { error: 'Invalid API key' }`
- `401 { error: 'API key expired' }`
- `429 { error: 'Requests must be at least X seconds apart', retryAfterMs }` with a `Retry-After` header
- `429 { error: 'Monthly quota exceeded' }`
- `429` or `402 { error, cost, remaining, topUpUrl? }`, `500` (no price) and `503` (no database) with `chargeMode: 'reserve'`
- `401 { error: 'Endpoint not allowed for your role' }`
- `401 { error: 'Insufficient permissions' }`

---
## How to Sell API Keys

You can sell API keys generated by this package using platforms like [Sellpass](https://sellpass.io), [Gumroad](https://gumroad.com), or [LemonSqueezy](https://lemonsqueezy.com):

1. **Generate keys** using the CLI or Discord bot and save the `.txt` file.
2. **Upload the keys** as "license keys" or "digital products" to your chosen platform.
3. **Configure automatic delivery** so buyers receive a key upon purchase.
4. **Rotate and replenish** your key stock as needed.

> **Tip:** Never expose your MongoDB or backend credentials to buyers. Only deliver the API key string.

---
## Best Practices

- **Store keys securely**: Never expose API keys in client-side code.
- **Rotate keys**: Expire and regenerate keys regularly.
- **Use roles**: Assign roles to group users and manage restrictions centrally.
- **Monitor usage**: Track and alert on suspicious or excessive usage.
- **Keep dependencies updated**: Regularly update this package and its peer dependencies.

---
## Example Usage

```typescript
// See example.ts for a full working demo
import { createApiKeyMiddlewareWithConnection, allowRoles } from 'express-api-key';
app.use(createApiKeyMiddlewareWithConnection(mongoose));
app.get('/data', (req, res) => res.json({ ok: true }));
app.get('/admin', allowRoles(['mega']), (req, res) => res.json({ admin: true }));
```
## License
MIT

---

# express-api-key

A robust, reusable Express middleware for API key authentication, role-based access control, and rate limiting. Includes a Discord bot for key generation and a flexible MongoDB schema for scalable API protection.

---

## Installation

```bash
npm install express-api-key
```

> **Peer dependencies:** Your project provides `express` and `mongoose` (8.16+ or 9).

---

## Quick Start

### 1. Configure MongoDB Models

Ensure your MongoDB instance is running and your models are set up as in `src/models/ApiKey.ts` and `src/models/Role.ts`.

### 2. Integrate Middleware

```typescript
import express from 'express';
import mongoose from 'mongoose';
import { createApiKeyMiddleware } from 'express-api-key';

const app = express();
app.use(express.json());

mongoose.connect('mongodb://localhost:27017/your-db');

app.use(createApiKeyMiddleware({ headerName: 'x-api-key' }));

app.get('/protected', (req, res) => {
  res.json({ message: 'You are authenticated!', apiKey: (req as any).apiKeyDoc });
});
```

---

## API Key Generation (Discord Bot)

1. Set up your Discord bot token and authorized user IDs as environment variables:
   - `DISCORD_TOKEN=your-bot-token`
   - `AUTHORIZED_USER_IDS=comma,separated,discord,ids`
2. Run the bot:
   ```bash
   node dist/discord/bot.js
   ```
3. Use the command in Discord:
   ```
   !genkeys <count> <role> <daysValid> <endpoints>
   # Example: !genkeys 5 premium 30 /api/data,/api/other
   ```
4. The bot will DM you a `.txt` file with the generated keys.

---

## Roles & Restrictions

- Define roles in MongoDB (`RoleModel`). Example:
  ```js
  {
    name: 'premium',
    allowedEndpoints: ['/data', '/premium'],
    minIntervalSeconds: 1,
    maxMonthlyUsage: 5000,
    permissions: [{ endpoint: '/premium', method: 'GET' }]
  }
  ```
- Assign roles to API keys. Restrictions (rate limits, endpoints, etc.) are enforced dynamically per role.

---

## Error Responses

- `401 { error: 'API key missing' }`
- `401 { error: 'Invalid API key' }`
- `401 { error: 'API key expired' }`
- `429 { error: 'Requests must be at least X seconds apart', retryAfterMs }` with a `Retry-After` header
- `429 { error: 'Monthly quota exceeded' }`
- `401 { error: 'Endpoint not allowed for your role' }`
- `401 { error: 'Insufficient permissions' }`

---

## Best Practices

- **Store keys securely**: Never expose API keys in client-side code.
- **Rotate keys**: Expire and regenerate keys regularly.
- **Use roles**: Assign roles to group users and manage restrictions centrally.
- **Monitor usage**: Track and alert on suspicious or excessive usage.
- **Keep dependencies updated**: Regularly update this package and its peer dependencies.

---

## Example Usage

```typescript
// See example.ts for a full working demo
app.use(createApiKeyMiddleware());
app.get('/data', (req, res) => res.json({ ok: true }));
```

---

## License
MIT
# Response billing exemptions (1.8.2)

`usageExempt(req, res)` is an optional, trusted synchronous predicate evaluated
on response finish. Return `true` to skip both the quota debit and its accounting
entry. With no predicate, status-based billing is unchanged. A thrown predicate
keeps the normal billing policy and emits a bounded fixed-label warning.
Use server-owned state for exemptions, never a client header. This avoids racing
a compensating refund against an asynchronous debit or quota renewal. The
predicate must return a boolean and must not perform asynchronous work.
