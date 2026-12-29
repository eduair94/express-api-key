import type { Router } from "express";
import type { Model } from "mongoose";
import { type FoundKey, type Keyring } from "../keyring";
import { type SummaryInput } from "../dashboard/usageSummary";
import type { IRole } from "../models/Role";
type UsageRecords = Omit<SummaryInput, "range" | "now">;
/** The outcome of one call to the subscription service. */
export type ServiceAnswer = {
    status: number;
    body: unknown;
} | null;
export type Receipt = {
    pdf: Buffer;
    disposition: string;
} | "missing" | "unsold" | "unavailable";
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
/** What an access key hears where only the main key may ask. */
export declare const ACCESS_KEY_REFUSED: {
    error: string;
    code: string;
};
export declare function mountKeyApi(router: Router, options: KeyApiOptions): void;
export {};
