import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { request as httpRequest } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Koa from 'koa'
import { jwtVerify, createLocalJWKSet } from 'jose'

// Keep production's .js import specifiers with Node's TypeScript test runtime.
const helpers = new URL('../src/server/helpers/', import.meta.url)
const loader = registerHooks({
  resolve(specifier, context, next) {
    try { return next(specifier, context) }
    catch (error) {
      if (error.code !== 'ERR_MODULE_NOT_FOUND' || !specifier.startsWith('./') || !specifier.endsWith('.js') ||
        !context.parentURL?.startsWith(helpers.href)) throw error
      return next(specifier.slice(0, -3) + '.ts', context)
    }
  }
})

const { parseCadleOidcConfig } = await import('../src/server/helpers/cadle-oidc-config.ts')
const { createCadleOidc } = await import('../src/server/helpers/cadle-oidc.ts')
assert.equal(parseCadleOidcConfig(undefined), undefined)
assert.throws(() => parseCadleOidcConfig({ keepitUrl: 'https://keepit.example', cadleUrl: 'http://cadle.example' }))
assert.throws(() => parseCadleOidcConfig({ keepitUrl: 'https://keepit.example', cadleUrl: 'https://keepit.example/cadle' }))
const settings = parseCadleOidcConfig({ keepitUrl: 'https://keepit.example', cadleUrl: 'https://cadle.example/app' })
assert.equal(settings.redirectUri, 'https://cadle.example/app/auth/keepit/callback')
const directory = await mkdtemp(join(tmpdir(), 'keepit-oidc-'))
let server
try {
  const app = new Koa()
  let active = true
  app.use(await createCadleOidc(settings, {
    directory,
    googleClientId: 'test-client',
    isActiveAccount: sub => active && sub === 'test-user',
    verifyCredential: async nonce => ({ userid: 'test-user', payload: { nonce } })
  }))
  server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const issuer = settings.issuer.origin
  const browser = new Map()
  const request = async (target, { form, origin, headers = {}, cookies = browser } = {}) => {
    const url = new URL(target, issuer)
    assert.equal(url.origin, issuer)
    const body = form ? new URLSearchParams(form).toString() : undefined
    const result = await new Promise((resolve, reject) => {
      const req = httpRequest('http://127.0.0.1:' + server.address().port + url.pathname + url.search, {
        method: form ? 'POST' : 'GET',
        headers: {
          host: settings.issuer.host, 'x-forwarded-proto': 'https',
          cookie: [...cookies].map(([key, value]) => key + '=' + value).join('; '),
          ...(origin ? { origin } : {}),
          ...(form ? { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body) } : {}),
          ...headers
        }
      }, async res => {
        try {
          const parts = []
          for await (const part of res) parts.push(part)
          resolve({
            status: res.statusCode,
            headers: new Headers(res.headersDistinct ? Object.entries(res.headersDistinct).flatMap(([name, values]) =>
              values.map(value => [name, value])) : []),
            json: () => JSON.parse(Buffer.concat(parts).toString())
          })
        } catch (error) { reject(error) }
      })
      req.on('error', reject).end(body)
    })
    for (const cookie of result.headers.getSetCookie()) {
      const [pair] = cookie.split(';')
      const at = pair.indexOf('=')
      cookies.set(pair.slice(0, at), pair.slice(at + 1))
    }
    return result
  }
  const metadata = await (await request('/.well-known/openid-configuration', {
    headers: { 'x-forwarded-host': 'wrong.example' }
  })).json()
  assert.equal(metadata.issuer, issuer)
  assert.deepEqual(metadata.code_challenge_methods_supported, ['S256'])
  assert.deepEqual(metadata.grant_types_supported, ['authorization_code'])
  assert.equal(metadata.authorization_endpoint, issuer + '/oidc/authorize')
  assert.equal((await request('/.well-known/openid-configuration', { headers: { 'x-forwarded-proto': 'http' } })).status, 400)
  const verifier = randomBytes(32).toString('base64url')
  const nonce = randomBytes(16).toString('hex')
  const authorization = {
    client_id: 'cadle-web', scope: 'openid', response_type: 'code', nonce, state: 'test-state',
    code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    redirect_uri: settings.redirectUri
  }
  const authorize = (params = {}) => request('/oidc/authorize?' + new URLSearchParams({ ...authorization, ...params }))
  const wrongRedirect = await authorize({ redirect_uri: 'https://wrong.example/callback' })
  assert.equal(wrongRedirect.status, 400)
  assert.equal(wrongRedirect.headers.get('location'), null)
  const missingPkce = await authorize({ code_challenge_method: '', code_challenge: '' })
  assert.equal(new URL(missingPkce.headers.get('location')).searchParams.get('error'), 'invalid_request')

  const authorizeResult = await authorize()
  assert.ok(authorizeResult.headers.getSetCookie().every(cookie =>
    /; secure/i.test(cookie) && /; httponly/i.test(cookie)))
  const login = authorizeResult.headers.get('location')
  const screen = await request(login)
  assert.equal(screen.status, 200)
  assert.match(screen.headers.get('cache-control'), /no-store/)
  assert.equal(screen.headers.get('referrer-policy'), 'same-origin')
  const challenge = new URL(login, issuer).pathname.split('/').pop()
  assert.equal((await request(login, { form: { credential: challenge }, origin: 'https://wrong.example' })).status, 403)
  assert.equal((await request(login, { form: { credential: 'wrong-nonce' }, origin: issuer })).status, 403)
  active = false
  assert.equal((await request(login, { form: { credential: challenge }, origin: issuer })).status, 403)
  active = true
  const loginResult = await request(login, { form: { credential: challenge }, origin: issuer })
  assert.equal(loginResult.status, 303)
  const consentInteraction = await request(loginResult.headers.get('location'))
  const consent = consentInteraction.headers.get('location')
  assert.equal((await request(consent)).status, 200)
  const consentResult = await request(consent, { form: { decision: 'allow' }, origin: issuer })
  const resumed = await request(consentResult.headers.get('location'))
  const callback = new URL(resumed.headers.get('location'))
  assert.equal(callback.origin + callback.pathname, settings.redirectUri)
  assert.equal(callback.searchParams.get('state'), 'test-state')
  const form = {
    grant_type: 'authorization_code', client_id: 'cadle-web', code: callback.searchParams.get('code'),
    redirect_uri: settings.redirectUri, code_verifier: verifier
  }
  assert.ok(form.code)
  assert.equal((await request(metadata.token_endpoint, {
    form: { ...form, code_verifier: randomBytes(32).toString('base64url') }
  })).status, 400)
  const tokenResult = await request(metadata.token_endpoint, { form, origin: settings.cadle.origin })
  assert.equal(tokenResult.status, 200)
  assert.equal(tokenResult.headers.get('access-control-allow-origin'), settings.cadle.origin)
  const token = await tokenResult.json()
  assert.equal(token.refresh_token, undefined)
  const keys = await (await request(metadata.jwks_uri)).json()
  assert.ok(keys.keys.every(key => !key.d))
  const { payload } = await jwtVerify(token.id_token, createLocalJWKSet(keys), { issuer, audience: 'cadle-web' })
  assert.equal(payload.sub, 'test-user')
  assert.equal(payload.nonce, nonce)
  assert.equal(payload.email, undefined)
  assert.equal(payload.roles, undefined)
  assert.equal((await request(metadata.token_endpoint, { form })).status, 400)
  console.log('Cadle OIDC: discovery, PKCE, Google nonce, consent, CORS, token en bescherming tegen hergebruik geslaagd.')
} finally {
  if (server) await new Promise(resolve => server.close(resolve))
  loader.deregister()
  await rm(directory, { force: true, recursive: true })
}
