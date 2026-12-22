/**
 * Dashboard data types for API Key statistics
 */
export interface DashboardData {
    key: string;
    role: string | null;
    requestCountMonth: number | null;
    requestCountStart: Date | null;
    lastUsedAt: Date | null;
    keyExpiresAt: Date | string | null;
    roleInfo: RoleInfo | null;
    daysValid: number | null;
    createdAt: Date | null;
    /** True when the key has a per-key maxMonthlyUsage override (no automatic quota reset) */
    hasPerKeyQuota?: boolean;
    /** The application revoked the key (`active: false`): no renewal links, a banner instead. */
    revoked?: boolean;
    /** Pre-rendered subscription section HTML (empty string when none). */
    subscriptionSection?: string;
    /** Pre-rendered purchase history section HTML (empty string when none). */
    purchaseSection?: string;
    /** Pre-rendered usage analytics section HTML (empty string when none). */
    usageSection?: string;
}
export interface RoleInfo {
    name: string;
    maxMonthlyUsage?: number;
    minIntervalSeconds?: number;
    allowedEndpoints?: string[];
    responseLatency?: number;
    timeout?: number;
    concurrency?: number;
    batchLimit?: number;
    batchTTL?: number;
    [key: string]: any;
}
export interface ComputedDashboardData {
    key: string;
    role: string;
    requestCountMonth: number;
    requestCountStart: Date | null;
    lastUsedAt: Date | null;
    keyExpiresAt: Date | string | null;
    roleInfo: RoleInfo | null;
    daysValid: number | null;
    createdAt: Date | null;
    hasPerKeyQuota: boolean;
    /** The application revoked the key (`active: false`). */
    revoked?: boolean;
    monthlyCap: number;
    usagePercent: string;
    remaining: number;
    renewalDays: number | null;
    renewalDate: string | null;
    keyExpiresDays: number | null;
    usageStatus: 'healthy' | 'warning' | 'critical';
    keyStatus: 'healthy' | 'warning' | 'critical';
    /** Pre-rendered usage analytics section HTML (empty string when none). */
    usageSection?: string;
    /** Pre-rendered subscription section HTML (empty string when none). */
    subscriptionSection?: string;
    /** Pre-rendered purchase history section HTML (empty string when none). */
    purchaseSection?: string;
}
