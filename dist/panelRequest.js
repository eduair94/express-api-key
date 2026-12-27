"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.portalSecretFrom = void 0;
exports.shownKey = shownKey;
exports.signedVisitor = signedVisitor;
const node_crypto_1 = require("node:crypto");
/** What an API tells apart in a request of the panel that shows its keys (see middleware/keyApi.ts). */
const SIGNATURE_LIVES_S = 300;
/** "wapi_…9f2c": enough for its holder to recognise it. */
function shownKey(key) {
    var _a;
    var _b;
    const prefix = (_b = (_a = /^[A-Za-z]{1,12}_/.exec(key)) === null || _a === void 0 ? void 0 : _a[0]) !== null && _b !== void 0 ? _b : '';
    return `${prefix}…${key.slice(-4)}`;
}
/**
 * The secret shared with the panel, made from the one the API already shares with its payment service, so neither keeps
 * one more. The panel gets only this value, which says nothing about the other.
 */
const portalSecretFrom = (internalSecret) => internalSecret ? (0, node_crypto_1.createHmac)('sha256', internalSecret).update('api key portal').digest('hex') : '';
exports.portalSecretFrom = portalSecretFrom;
/** The visitor the panel names, or null unless the panel signed that name recently. */
function signedVisitor(header, secret, now = Date.now()) {
    var _a, _b;
    const visitor = header('x-portal-visitor');
    const at = (_a = header('x-portal-ts')) !== null && _a !== void 0 ? _a : '';
    if (!secret || !visitor || !(Math.abs(now / 1000 - Number(at)) <= SIGNATURE_LIVES_S))
        return null;
    const given = Buffer.from((_b = header('x-portal-sig')) !== null && _b !== void 0 ? _b : '', 'hex');
    const expected = (0, node_crypto_1.createHmac)('sha256', secret).update(`${at}.${visitor}`).digest();
    return given.length === expected.length && (0, node_crypto_1.timingSafeEqual)(given, expected) ? visitor : null;
}
