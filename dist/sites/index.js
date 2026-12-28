"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.usageCsv = exports.summarizeUsage = exports.parseUsageRange = exports.forecastUsage = exports.signedVisitor = exports.shownKey = exports.portalSecretFrom = exports.Attempts = exports.SqliteUsage = void 0;
/**
 * What a site needs to answer the key API (see middleware/keyApi.ts) when it does not run on Express or keep its keys in
 * MongoDB: the counters in SQLite, and the same sums, limits and signature check. Packed alone, without dependencies, by
 * `npm run pack:sites`.
 */
var sqliteUsage_1 = require("./sqliteUsage");
Object.defineProperty(exports, "SqliteUsage", { enumerable: true, get: function () { return sqliteUsage_1.SqliteUsage; } });
var attempts_1 = require("../middleware/attempts");
Object.defineProperty(exports, "Attempts", { enumerable: true, get: function () { return attempts_1.Attempts; } });
var panelRequest_1 = require("../panelRequest");
Object.defineProperty(exports, "portalSecretFrom", { enumerable: true, get: function () { return panelRequest_1.portalSecretFrom; } });
Object.defineProperty(exports, "shownKey", { enumerable: true, get: function () { return panelRequest_1.shownKey; } });
Object.defineProperty(exports, "signedVisitor", { enumerable: true, get: function () { return panelRequest_1.signedVisitor; } });
var usageSummary_1 = require("../dashboard/usageSummary");
Object.defineProperty(exports, "forecastUsage", { enumerable: true, get: function () { return usageSummary_1.forecastUsage; } });
Object.defineProperty(exports, "parseUsageRange", { enumerable: true, get: function () { return usageSummary_1.parseUsageRange; } });
Object.defineProperty(exports, "summarizeUsage", { enumerable: true, get: function () { return usageSummary_1.summarizeUsage; } });
Object.defineProperty(exports, "usageCsv", { enumerable: true, get: function () { return usageSummary_1.usageCsv; } });
