/**
 * Usage labels from an OpenAPI document: `usageAnalytics` needs one fixed label
 * per endpoint, and the documented path templates are exactly that.
 */
export interface LabelledRequest {
    method: string;
    path: string;
}
/**
 * The label of a request: its documented path template ("GET /number/{number}"),
 * else its route family when `family` names one ("GET /osint/*"), else undefined,
 * which is counted under "Other endpoints". Never anything the request carries.
 */
export declare function createEndpointLabeller(openapi: object | null | undefined, family?: (path: string) => string | undefined | null): (req: LabelledRequest) => string | undefined;
