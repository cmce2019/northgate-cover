/*
 * Logs in as a demo agent, as a browser does, and sends one request to the API with the token.
 *   node as-agent.mjs <address> <agent-a|agent-b|none> <method> <path> [JSON body] [Name:value of a header]...
 *   node as-agent.mjs <address> <agent-a|agent-b> run <command> [argument]...
 * The first prints the status and the body of the answer. The second runs a command that finds the token in its variable TOKEN.
 * It never prints a password or a token.
 * The password comes from the environment: AGENT_PASSWORD.
 */
import {spawnSync} from 'node:child_process';
import {createHash, randomBytes} from 'node:crypto';

const [address, agent, method, path, body, ...headers] = process.argv.slice(2);
if (path === undefined || !['agent-a', 'agent-b', 'none'].includes(agent)) {
  console.error('Usage: node as-agent.mjs <address> <agent-a|agent-b|none> <method> <path> [JSON body] [Name:value]...');
  process.exit(2);
}
const url = new URL(address).origin;
const oidc = `${url}/auth/realms/northgate/protocol/openid-connect`;

function must(works, step, status) {
  if (!works) {
    console.error(`The login failed: ${step}, status ${status}`);
    process.exit(1);
  }
}

async function token() {
  const verifier = randomBytes(48).toString('base64url');
  const page = await fetch(`${oidc}/auth?${new URLSearchParams({
    client_id: 'northgate-web', response_type: 'code', scope: 'openid profile', state: 'by-hand', redirect_uri: `${url}/`,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
  })}`, {redirect: 'manual'});
  const action = /<form[^>]*\saction="([^"]+)"/.exec(await page.text())?.[1].replaceAll('&amp;', '&');
  must(action !== undefined, 'the login page has no form', page.status);
  const answer = await fetch(new URL(action, url), {
    method: 'POST', redirect: 'manual', body: new URLSearchParams({username: agent, password: process.env.AGENT_PASSWORD ?? ''}),
    headers: {Cookie: page.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; ')},
  });
  const code = answer.status === 302 ? new URL(answer.headers.get('location'), url).searchParams.get('code') : null;
  must(code !== null, 'the password was refused', answer.status);
  const tokens = await fetch(`${oidc}/token`, {method: 'POST', body: new URLSearchParams({
    grant_type: 'authorization_code', client_id: 'northgate-web', code, redirect_uri: `${url}/`, code_verifier: verifier,
  })});
  must(tokens.ok, 'no tokens for the code', tokens.status);
  return (await tokens.json()).access_token;
}

if (method === 'run') {
  const {AGENT_PASSWORD: _, ...env} = process.env;
  const {status} = spawnSync(path, process.argv.slice(6), {stdio: 'inherit', env: {...env, TOKEN: await token()}});
  process.exit(status ?? 1);
}

const sent = new Headers(headers.map((header) => [header.slice(0, header.indexOf(':')), header.slice(header.indexOf(':') + 1).trim()]));
if (agent !== 'none') sent.set('Authorization', `Bearer ${await token()}`);
if (body) sent.set('Content-Type', 'application/json');
const answer = await fetch(new URL(path, url), {method, headers: sent, body: body || undefined});
console.log(answer.status);
console.log(await answer.text());
