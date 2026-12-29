# Changelog

All notable changes to this project will be documented in this file.

## [1.17.0] - 2026-12-29
### Added
- `free` in the usage of a key (in total, by day and by endpoint; on the page, in the JSON and at `usagePath`): the
  calls that cost nothing.

### Fixed
- The usage page works out its free calls from the calls that were charged, not from their credits, so the count is
  right when a call costs several.

## [1.16.0] - 2026-12-29
### Added
- With `keyring`, `GET <dashboardPath>/api/key` answers `accessKeys: true`, so a panel knows that it can offer them.

## [1.15.0] - 2026-12-29
### Added
- `keyring`: up to 10 access keys for one balance, which the holder makes, sees and stops at
  `<dashboardPath>/api/access-keys`. They only make calls and read `usagePath`, and are stored as a hash.
- `keyring.mainKeys: 'hashed'`: the keys that are sold are not readable in the database either. The HTML dashboard is
  not served in this mode.
- `req.accessKeyId`: the access key that made the call. `req.apiKeyDoc` then never holds the main key.
- `createRenewalFunction(mongoose, { keyring })`, for hashed keys.
- `storedKey`, `shownKey` and `MAX_ACCESS_KEYS` are exported; `keyShown` in the key model.

### Changed
- With `keyring`, a key with `active: false` is refused. Without it nothing changes.

## [1.14.0] - 2026-12-29
### Added
- `chargeMode: 'reserve'`: the credits of a call are taken before it is served, in one atomic update, only if the
  balance covers them, and go back when its answer is not charged. The calls in flight count too, also across
  processes on one database. The default mode is unchanged.
- `charge.cost(req)` / `charge.settle(req, res)`: calls that cost more than one credit, or nothing.
- `returnExpiredReservations(model, keyId?)`, for a job that wants to return them itself.

### Changed
- `UsageAnalytics.watch` also takes the number of credits a call cost.

### Fixed
- `usageAccounting` works on MongoDB 4.2: it used `$isNumber`, which needs 4.4.

## [1.13.2] - 2026-12-27
### Fixed
- `<dashboardPath>/api/*`: one key may ask 60 times a minute (429 with `Retry-After`). Each request reads the
  database and asks the payment service, and a real key had no limit. Stopping the renewal counts apart.
- Stopping the renewal waits 28 seconds instead of 10 (PayPal can take 25), and says when the outcome is not known.
- `renewalUnread`: tells "no renewal" from "the payment service did not answer".
- An application's own routes under `<dashboardPath>/api` keep working, except `/key`, `/usage.csv`, `/receipts/:id`
  and `/renewal/cancel`.
- `issuedAt` is null for a key stored without a date, instead of the time of the request.
- `usagePath` reads the key from `headerName` first, and a stopped key always gets a 401.
- `portalSecretFrom` is exported.

## [1.13.1] - 2026-12-27
### Fixed
- `usagePath`: a program with a wrong key always gets a 401, however many others were wrong from the same address.
- `usagePath`: `recorded_since` and `charged_only_before` say when a key is older than its usage records.

## [1.13.0] - 2026-12-27
### Added
- `usagePath` (e.g. `/usage`): the balance of a key and its use per day and endpoint, for the holder's own
  programs. It costs nothing and also answers for a key that ended or is used up. `panelUrl` names the page
  for people in it. One key can read it 30 times a minute.

## [1.12.0] - 2026-12-27
### Added
- `<dashboardPath>/api/*`: what the dashboard shows, as JSON, for a panel that lives in another
  application: the key's balance and limits, usage and forecast, payments, receipts, the usage file and
  stopping the renewal. The key travels in `x-api-key` and no answer repeats it. Mounted with
  `exposeDashboard`. `soldPerSecond` is the speed a renewal is priced at, when the subscription service
  stored one; `perSecond` is the speed enforced.
- `portalSecret`: shared with that panel, so the limit of unknown keys (20 per 15 minutes) counts each of
  its visitors instead of the panel.
- `usage.recordedSince`, on the dashboard and in the JSON: the first recorded day, for a key that was in
  use before the application recorded anything. Those days used to read as zero calls.
- `createEndpointLabeller(openapi, family?)`: the usage labels of an API that has an OpenAPI document.
- `npm run pack:sites`: the usage counters in SQLite and the same sums and limits, packed without
  dependencies for sites that do not run on Express or MongoDB.

### Changed
- The note about calls refused for speed names the limit ("20 requests per second") instead of the time
  between two calls, which is not the rule where an application allows bursts.

## [1.11.1] - 2026-12-22
### Fixed
- A call may use its slot up to 500 ms early (was 250 ms), or half an interval if that is more. Over a
  home connection, 9 of 64 calls sent exactly at 2 per second were still refused, each 18 to 249 ms too
  early. The average rate of a key is unchanged.

## [1.11.0] - 2026-12-22
### Fixed
- A client sending exactly at its rate is no longer refused because one call arrived a little late and
  the next on time (7 of 16 calls at 2 per second in a measured run). Each key keeps a schedule
  (`nextSlotAt`), and a call may use its slot early by half an interval, or 250 ms if that is more. The
  average rate of a key is unchanged.
- The theme and show-key buttons of the dashboard login have a name for screen readers.

### Added
- The "too fast" 429 says how long to wait: `Retry-After` (seconds) and `retryAfterMs` in the body.

## [1.10.1] - 2026-12-22
### Fixed
- Usage section on phones and tablets: the endpoint table no longer scrolls sideways; not found, failed
  and response time move to a line under the endpoint.
- Forecast dates ten months away or more include the year.

## [1.10.0] - 2026-12-22
### Added
- Usage analytics (`usageAnalytics: createUsageAnalytics(mongoose, options)`): every authenticated
  call is counted per key, UTC day and endpoint, with its outcome, charge, stored/live source, country
  and response time, plus the calls refused for rate, quota or expiry. The dashboard shows them in a
  new "Usage" section (7, 30 or 90 days) with the pace of the balance, and as a CSV at
  `<dashboardPath>/usage.csv`. Days recorded only by `usageAccounting` appear too, with charges alone.
  Counters are buffered and written every 5 s to `apikey_usage_daily` (190-day TTL); no path,
  parameter or key is stored, and billing is unaffected. Off unless configured.

### Fixed
- `<dashboardPath>/css` is served: the dashboard and login pages linked to it but the request fell
  through to the key check (401), so they were missing their gradients and usage bar colours.
- The status badges and the usage bar get their colour classes, which were never filled in.
- Counts are formatted the same whatever the server's locale is.

## [1.9.1] - 2026-12-11
### Fixed
- Receipt download for a key the subscription service does not know (it answers 401/403, e.g. an
  internal key it never sold): a 404 "No receipts for this key" page instead of the 502 "try again
  in a minute", which could never succeed.

## [1.9.0] - 2026-12-11
### Added
- Dashboard "Purchases" section: the key's payments (first purchase and renewals) read from the
  subscription service's `GET /api/purchases`, each with a PDF receipt downloaded through
  `<dashboardPath>/receipts/:invoiceId` (server-side proxy with the shared secret; the signed-in
  key only). On whenever `subscriptionApiBaseUrl` is set; `purchaseHistoryEnabled: false` turns it off.

### Changed
- One helper makes every call to the subscription service (status, change, cancel, purchases,
  receipts); the dashboard's HTML helpers are shared by its sections. Output unchanged.

## [1.7.3] - 2026-10-18
### Changed
- Dependency ranges for the CLI-only packages relaxed so host apps dedupe them: `discord.js`
  `^14.21.0` (the Discord bot), `dotenv` `^16.0.0 || ^17.0.0 || ^18.0.0` (`dotenv/config` in the CLI).
  The middleware and dashboard import neither. No code changes.

## [1.7.2] - 2026-10-18
### Added
- The auto-renew panel's "Requests per cycle" form takes its `min` / `step` from the
  subscription service's status (`requestBounds: { min, step }`), so each service offers its
  own amounts (Spotify sells from 20,000 in steps of 10,000). An older service that does not
  send them keeps the previous 50,000 / 50,000.

## [1.7.1] - 2026-10-17
### Security
- The dashboard login only looks up a plain-string API key (≤ 200 characters). The form and
  JSON body parsers turned `apiKey[$regex]=…` into an operator object that matched stored keys;
  the 500-when-a-key-matches / 401-when-none difference let anyone read keys out one character
  at a time. Non-strings are now refused with 400 before any database call.

### Added
- A key the application revoked (`active: false`, a field this package does not declare) gets a
  "This API key was revoked" banner and no "Add credits" / renewal / auto-renew links.

## [1.7.0] - 2026-10-17
### Added
- `renewUrl` option: the dashboard shows an "Add credits" button, "Renew now" / "Add credits"
  links in the expiring-key and high-usage insights, and a banner for an expired key or a spent
  per-key balance, all opening `<renewUrl>?mode=renew&src=dashboard#key=<key>`. The key rides in
  the URL fragment, which is never sent to a server.
- Auto-renew panel states: a key without a subscription is offered "Turn on auto-renew"
  (`&autorenew=1`) or told why it cannot have one; a cancelled one can be turned back on; a
  suspended one is shown as paused.
- `buildRenewUrl()` and `parseSubscriptionStatus()` exports.

### Changed
- The subscription panel is restyled with the dashboard's own light/dark card styles, and reads
  "Auto-renew" with On / Paused / Off. Dates are shown in UTC.
- The dashboard page is served with `Cache-Control: no-store` (it contains the key).
- `dotenv` range relaxed to `^18.0.0` so host apps on any dotenv 18 dedupe it.

## [1.6.0] - 2026-09-30
### Changed
- `mongoose` is now a peer dependency (`^8.16.5 || ^9.0.0`), so the middleware always shares the
  host application's Mongoose instance and connection instead of installing its own copy.
- Supports Mongoose 9: the atomic key-renewal pipeline opts in with `updatePipeline: true`, and
  `findOneAndUpdate` calls use `returnDocument: "after"` instead of the deprecated `new` flag.
- Dependencies updated (discord.js 14.27, express 5.2, dotenv 18); built with TypeScript 7.

### Removed
- Unused `rate-limiter-flexible`, `uuid` and `uuid4` dependencies (keys use `crypto.randomUUID`).

## [1.5.1] - 2026-07-23
### Added
- Configurable API documentation link in the authenticated customer dashboard.

## [1.0.5] - 2025-07-27
### Added
- Improved documentation for CLI and key selling
- Added LICENSE, CONTRIBUTING.md, and CHANGELOG.md

### Changed
- Clarified exports and usage in README

### Fixed
- Minor validation and help output improvements
