"use strict";
/**
 * Usage labels from an OpenAPI document: `usageAnalytics` needs one fixed label
 * per endpoint, and the documented path templates are exactly that.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createEndpointLabeller = createEndpointLabeller;
const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
const pathSegments = (path) => path.split(/[?#]/, 1)[0].split('/').filter(Boolean);
/** Literal segments win over parameters: `/number/no_picture` is not a number. */
function byMostLiteral(a, b) {
    const at = a.segments.findIndex((segment, i) => (segment === null) !== (b.segments[i] === null));
    if (at < 0)
        return 0;
    return a.segments[at] === null ? 1 : -1;
}
/**
 * The label of a request: its documented path template ("GET /number/{number}"),
 * else its route family when `family` names one ("GET /osint/*"), else undefined,
 * which is counted under "Other endpoints". Never anything the request carries.
 */
function createEndpointLabeller(openapi, family) {
    var _a;
    /** Templates by method and number of segments. */
    const templates = new Map();
    const paths = openapi === null || openapi === void 0 ? void 0 : openapi.paths;
    for (const [path, operations] of Object.entries(paths !== null && paths !== void 0 ? paths : {})) {
        const segments = pathSegments(path).map((segment) => (segment.startsWith('{') ? null : segment.toLowerCase()));
        for (const method of METHODS) {
            if (!(method in operations))
                continue;
            const slot = `${method} ${segments.length}`;
            const label = `${method.toUpperCase()} ${path}`;
            templates.set(slot, [...((_a = templates.get(slot)) !== null && _a !== void 0 ? _a : []), { label, segments }]);
        }
    }
    for (const list of templates.values())
        list.sort(byMostLiteral);
    return (req) => {
        var _a;
        const method = req.method === 'HEAD' ? 'get' : req.method.toLowerCase();
        if (!METHODS.some((known) => known === method))
            return undefined;
        const segments = pathSegments(req.path).map((segment) => segment.toLowerCase());
        const documented = (_a = templates
            .get(`${method} ${segments.length}`)) === null || _a === void 0 ? void 0 : _a.find((template) => template.segments.every((segment, i) => segment === null || segment === segments[i]));
        if (documented)
            return documented.label;
        const group = family === null || family === void 0 ? void 0 : family(req.path);
        return group ? `${method.toUpperCase()} /${group}/*` : undefined;
    };
}
