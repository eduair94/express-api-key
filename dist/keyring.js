"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Keyring = exports.storedKey = exports.MAX_ACCESS_KEYS = void 0;
/**
 * More than one key for one balance, and keys that the database cannot give away.
 *
 * The document of a key is its balance. Its `key` field is what finds it: the
 * key itself (`mainKeys: 'plain'`, as always) or a keyed hash of it
 * (`'hashed'`). Access keys are always hashed, live in a collection of their
 * own and point to that document: they spend its balance and nothing else.
 */
const node_crypto_1 = require("node:crypto");
const panelRequest_1 = require("./panelRequest");
exports.MAX_ACCESS_KEYS = 10;
const COLLECTION = 'access_keys';
const MAX_KEY_LENGTH = 200;
const MAX_LABEL_LENGTH = 40;
/** How often `lastUsedAt` is written for one access key. */
const TOUCH_EVERY_MS = 60000;
const DUPLICATE = 11000;
const STORED = 'hk1_';
/** The form a hashed key has in the database. Sent as a key where `keyring` is on, it is an unknown one. */
const storedKey = (secret, key) => `${STORED}${(0, node_crypto_1.createHmac)('sha256', secret).update(key).digest('hex')}`;
exports.storedKey = storedKey;
/** One line of plain text, or "" for anything else. */
const labelOf = (value) => typeof value === 'string'
    ? [...value.replace(/[\p{C}\p{Z}]+/gu, ' ').trim()].slice(0, MAX_LABEL_LENGTH).join('').trim()
    : '';
class Keyring {
    constructor(mongoose, keys, options) {
        this.mongoose = mongoose;
        this.keys = keys;
        this.touched = new Map();
        const { secret, accessPrefix, mainKeys = 'plain' } = options;
        if (typeof secret !== 'string' || secret.length < 32)
            throw new Error('keyring.secret needs at least 32 characters');
        if (typeof accessPrefix !== 'string' || !/^[A-Za-z]{1,12}$/.test(accessPrefix)) {
            throw new Error('keyring.accessPrefix must be 1 to 12 letters');
        }
        if (mainKeys !== 'plain' && mainKeys !== 'hashed')
            throw new Error("keyring.mainKeys must be 'plain' or 'hashed'");
        this.secret = secret;
        this.prefix = `${accessPrefix}_`;
        this.hashed = mainKeys === 'hashed';
    }
    get records() {
        return this.mongoose.connection.collection(COLLECTION);
    }
    /** The key a caller sent, or null when it is unknown, revoked or stopped. */
    async find(sent) {
        if (typeof sent !== 'string' || !sent || sent.length > MAX_KEY_LENGTH || sent.startsWith(STORED))
            return null;
        if (sent.startsWith(this.prefix)) {
            const access = await this.records.findOne({
                keyHash: (0, exports.storedKey)(this.secret, sent), revokedAt: { $exists: false },
            });
            const key = access && await this.keys.findOne({ _id: access.ownerId }).select('-usageAccounting');
            return key && key.get('active') !== false ? { key, accessId: access._id } : null;
        }
        const key = await this.keys.findOne({ key: this.hashed ? (0, exports.storedKey)(this.secret, sent) : sent }).select('-usageAccounting');
        return key && { key };
    }
    async list(ownerId) {
        const records = await this.records
            .find({ ownerId, slot: { $exists: true } }).sort({ createdAt: 1 }).toArray();
        return records.map(({ _id, label, shown, createdAt, lastUsedAt }) => { var _a; return ({
            id: String(_id), label, shown, createdAt: createdAt.toISOString(), lastUsedAt: (_a = lastUsedAt === null || lastUsedAt === void 0 ? void 0 : lastUsedAt.toISOString()) !== null && _a !== void 0 ? _a : null,
        }); });
    }
    /** A new access key. `key` is given this once and stored nowhere. */
    async create(ownerId, label) {
        await this.ensureIndexes();
        const key = `${this.prefix}${(0, node_crypto_1.randomBytes)(32).toString('hex')}`;
        const record = {
            keyHash: (0, exports.storedKey)(this.secret, key), ownerId, label: labelOf(label), shown: (0, panelRequest_1.shownKey)(key), createdAt: new Date(),
        };
        const taken = new Set((await this.records.find({ ownerId, slot: { $exists: true } }).toArray()).map(({ slot }) => slot));
        for (let slot = 0; slot < exports.MAX_ACCESS_KEYS; slot++) {
            if (taken.has(slot))
                continue;
            try {
                const { insertedId } = await this.records.insertOne({ ...record, slot });
                return {
                    id: String(insertedId), key, label: record.label, shown: record.shown,
                    createdAt: record.createdAt.toISOString(), lastUsedAt: null,
                };
            }
            catch (error) {
                // Somebody took this place meanwhile: try the next one.
                if (error.code !== DUPLICATE)
                    throw error;
            }
        }
        return 'full';
    }
    /** False when this owner has no such active key. */
    async revoke(ownerId, id) {
        if (!/^[0-9a-f]{24}$/.test(id))
            return false;
        const { modifiedCount } = await this.records.updateOne({ _id: new this.mongoose.Types.ObjectId(id), ownerId, slot: { $exists: true } }, { $set: { revokedAt: new Date() }, $unset: { slot: '' } });
        return modifiedCount === 1;
    }
    /** Note that an access key was used, at most once a minute. Never fails a call. */
    touch(accessId, now = new Date()) {
        var _a;
        const id = String(accessId);
        if (now.getTime() - ((_a = this.touched.get(id)) !== null && _a !== void 0 ? _a : 0) < TOUCH_EVERY_MS)
            return;
        if (this.touched.size > 10000)
            this.touched.clear();
        this.touched.set(id, now.getTime());
        void this.records.updateOne({ _id: accessId }, { $max: { lastUsedAt: now } }).catch(() => { });
    }
    /** The limit is a unique index, so it is there before the first key is. */
    ensureIndexes() {
        var _a;
        (_a = this.indexes) !== null && _a !== void 0 ? _a : (this.indexes = this.records.createIndexes([
            { key: { keyHash: 1 }, unique: true },
            { key: { ownerId: 1, slot: 1 }, unique: true, partialFilterExpression: { slot: { $exists: true } } },
        ]).catch((error) => {
            this.indexes = undefined;
            throw error;
        }));
        return this.indexes;
    }
}
exports.Keyring = Keyring;
