import assert from 'node:assert/strict'
import { createEndpointLabeller } from './endpointLabels'

const openapi = {
  paths: {
    '/tracks/{id}': { get: {} },
    '/tracks/top': { get: {} },
    '/reports/{id}/{page}': { get: {}, post: {} },
  },
}
const label = createEndpointLabeller(openapi, (path) => (path.startsWith('/osint/') ? 'osint' : undefined))
const labelOf = (method: string, path: string) => label({ method, path })

assert.equal(labelOf('GET', '/tracks/4uLU6hMCjMI75M1A2tKUQC'), 'GET /tracks/{id}')
assert.equal(labelOf('HEAD', '/Tracks/4uLU/?a=1'), 'GET /tracks/{id}')
assert.equal(labelOf('GET', '/tracks/top'), 'GET /tracks/top', 'a literal wins over a parameter')
assert.equal(labelOf('POST', '/reports/1/2'), 'POST /reports/{id}/{page}')
assert.equal(labelOf('POST', '/tracks/1'), undefined, 'a method the document does not list')
assert.equal(labelOf('GET', '/osint/someone@example.com'), 'GET /osint/*')
assert.equal(labelOf('GET', '/secret/59899123456'), undefined)
assert.equal(labelOf('OPTIONS', '/tracks/1'), undefined)
assert.equal(createEndpointLabeller(null)({ method: 'GET', path: '/tracks/1' }), undefined)
console.log('endpoint labels: ok')
