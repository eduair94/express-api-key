/**
 * Usage labels from an OpenAPI document: `usageAnalytics` needs one fixed label
 * per endpoint, and the documented path templates are exactly that.
 */

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const

export interface LabelledRequest {
  method: string
  path: string
}

interface EndpointTemplate {
  label: string
  /** Lower-cased path segments; null for a parameter. */
  segments: (string | null)[]
}

const pathSegments = (path: string): string[] =>
  path.split(/[?#]/, 1)[0].split('/').filter(Boolean)

/** Literal segments win over parameters: `/number/no_picture` is not a number. */
function byMostLiteral(a: EndpointTemplate, b: EndpointTemplate): number {
  const at = a.segments.findIndex((segment, i) => (segment === null) !== (b.segments[i] === null))
  if (at < 0) return 0
  return a.segments[at] === null ? 1 : -1
}

/**
 * The label of a request: its documented path template ("GET /number/{number}"),
 * else its route family when `family` names one ("GET /osint/*"), else undefined,
 * which is counted under "Other endpoints". Never anything the request carries.
 */
export function createEndpointLabeller(
  openapi: object | null | undefined,
  family?: (path: string) => string | undefined | null,
): (req: LabelledRequest) => string | undefined {
  /** Templates by method and number of segments. */
  const templates = new Map<string, EndpointTemplate[]>()
  const paths = (openapi as { paths?: Record<string, object> } | null | undefined)?.paths
  for (const [path, operations] of Object.entries(paths ?? {})) {
    const segments = pathSegments(path).map((segment) => (segment.startsWith('{') ? null : segment.toLowerCase()))
    for (const method of METHODS) {
      if (!(method in operations)) continue
      const slot = `${method} ${segments.length}`
      const label = `${method.toUpperCase()} ${path}`
      templates.set(slot, [...(templates.get(slot) ?? []), { label, segments }])
    }
  }
  for (const list of templates.values()) list.sort(byMostLiteral)

  return (req) => {
    const method = req.method === 'HEAD' ? 'get' : req.method.toLowerCase()
    if (!METHODS.some((known) => known === method)) return undefined
    const segments = pathSegments(req.path).map((segment) => segment.toLowerCase())
    const documented = templates
      .get(`${method} ${segments.length}`)
      ?.find((template) => template.segments.every((segment, i) => segment === null || segment === segments[i]))
    if (documented) return documented.label
    const group = family?.(req.path)
    return group ? `${method.toUpperCase()} /${group}/*` : undefined
  }
}
