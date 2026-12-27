/** "wapi_…9f2c": enough for its holder to recognise it. */
export declare function shownKey(key: string): string;
/**
 * The secret shared with the panel, made from the one the API already shares with its payment service, so neither keeps
 * one more. The panel gets only this value, which says nothing about the other.
 */
export declare const portalSecretFrom: (internalSecret: string) => string;
/** The visitor the panel names, or null unless the panel signed that name recently. */
export declare function signedVisitor(header: (name: string) => string | null | undefined, secret: string, now?: number): string | null;
