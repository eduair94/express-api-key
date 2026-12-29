import type { Model, Mongoose } from 'mongoose';
import type { IApiKey } from './models/ApiKey';
export declare const MAX_ACCESS_KEYS = 10;
export interface KeyringOptions {
    /** At least 32 characters. Whoever has it and the database can test keys, never read them. Changing it stops every hashed key. */
    secret: string;
    /** What access keys begin with ("abca" gives "abca_…"). No main key may begin with it. */
    accessPrefix: string;
    /**
     * How the keys that are sold are stored in `ApiKey.key`. `hashed`: as
     * `storedKey(secret, key)`, written by the application that creates them,
     * with `keyShown` for what may be shown. Default: `plain`.
     */
    mainKeys?: 'plain' | 'hashed';
}
/** The form a hashed key has in the database. Sent as a key where `keyring` is on, it is an unknown one. */
export declare const storedKey: (secret: string, key: string) => string;
export interface FoundKey {
    key: IApiKey;
    /** Set when the caller used an access key of it. */
    accessId?: unknown;
}
export interface AccessKeyView {
    id: string;
    label: string;
    /** "abca_…9f2c". */
    shown: string;
    createdAt: string;
    lastUsedAt: string | null;
}
export declare class Keyring {
    private readonly mongoose;
    private readonly keys;
    readonly hashed: boolean;
    private readonly secret;
    private readonly prefix;
    private indexes?;
    private touched;
    constructor(mongoose: Mongoose, keys: Model<IApiKey>, options: KeyringOptions);
    private get records();
    /** The key a caller sent, or null when it is unknown, revoked or stopped. */
    find(sent: string): Promise<FoundKey | null>;
    list(ownerId: unknown): Promise<AccessKeyView[]>;
    /** A new access key. `key` is given this once and stored nowhere. */
    create(ownerId: unknown, label: unknown): Promise<(AccessKeyView & {
        key: string;
    }) | 'full'>;
    /** False when this owner has no such active key. */
    revoke(ownerId: unknown, id: string): Promise<boolean>;
    /** Note that an access key was used, at most once a minute. Never fails a call. */
    touch(accessId: unknown, now?: Date): void;
    /** The limit is a unique index, so it is there before the first key is. */
    private ensureIndexes;
}
