/*
 * The simulated backend of Azure, in a container: HTTPS on 443 with the certificate that belongs to the name in TLS. It writes one
 * line of JSON for each connection and for each request, and reads a token only as far as the real one does: issuer, audience, role.
 */
const {createServer} = require('node:https');
const {createSecureContext} = require('node:tls');

const {certificates, issuer, audience, policy, silent} = JSON.parse(process.env.REMOTE);
const contexts = Object.fromEntries(Object.entries(certificates).map(([name, one]) => [name, createSecureContext(one)]));
const write = (line) => console.log(JSON.stringify(line));

function claimsOf(authorization) {
  try {
    return JSON.parse(Buffer.from(/^Bearer [\w-]+\.([\w-]+)\.[\w-]+$/.exec(authorization)[1], 'base64url'));
  } catch {
    return undefined;
  }
}

function answerTo(method, path, authorization) {
  if (path === '/api/v1/health') {
    return [200, {status: 'UP'}];
  }
  const problem = (status, code, title) => [status, {
    type: `urn:northgate:error:${code}`, title, status, detail: 'From the simulated backend.', code, params: {}}];
  const claims = claimsOf(authorization);
  if (claims?.iss !== issuer || claims?.aud !== audience || claims?.exp * 1000 < Date.now()) {
    return problem(401, 'UNAUTHENTICATED', 'Unauthorized');
  }
  if (!claims.roles?.includes('agent')) {
    return problem(403, 'FORBIDDEN', 'Forbidden');
  }
  if (path === '/api/v1/policies' && method === 'GET') {
    return [200, {items: [policy], page: 0, size: 20, totalItems: 1, totalPages: 1}];
  }
  if (path === '/api/v1/quotes' && method === 'GET') {
    return [200, {items: [], page: 0, size: 20, totalItems: 0, totalPages: 0}];
  }
  if (path === '/api/v1/reference-data') {
    return [200, {
      businessTypes: [{code: 'RETAIL_SHOP', name: 'Retail shop', ratePerThousand: '2.10'}], minInsuredValue: '10000.00',
      maxInsuredValue: '2000000.00', maxStartDaysAhead: 60, quoteValidityDays: 30, businessTimeZone: 'Europe/Madrid',
    }];
  }
  if (path === '/api/v1/agent') {
    return [200, {id: claims.sub, name: claims.name}];
  }
  return problem(404, 'NOT_FOUND', 'Not Found');
}

const server = createServer({SNICallback: (name, done) => done(null, contexts[name])}, (request, response) => {
  const {method, url, headers, socket} = request;
  request.resume().on('end', () => {
    write({event: 'request', servername: socket.servername || null, method, url, headers});
    // As a backend that is frozen: it took the request, and nobody gets an answer.
    if (url === silent) {
      return;
    }
    const [status, body] = answerTo(method, url.split('?')[0], headers.authorization);
    const id = headers['x-correlation-id'] ?? 'none';
    response.writeHead(status, {
      'Content-Type': status < 400 ? 'application/json' : 'application/problem+json', 'Cache-Control': 'no-store', 'X-Correlation-Id': id,
    }).end(JSON.stringify(status < 400 ? body : {...body, correlationId: id}));
  });
});
// Nginx closes the connection when it refuses the certificate. That is no request.
server.on('tlsClientError', (error) => write({event: 'refused', code: error.code ?? 'closed'}));
server.listen(443, () => write({event: 'started'}));
process.on('SIGTERM', () => process.exit(0));
