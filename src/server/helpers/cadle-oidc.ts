import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Context, Middleware } from 'koa'
import { bodyParser } from '@koa/bodyparser'
import { Provider, errors } from 'oidc-provider'
import { parseCadleOidcConfig } from './cadle-oidc-config.js'
import { createOidcAdapter } from './oidc-adapter.js'

const interactionPrefix = '/oidc/interaction/'
const discovery = '/.well-known/openid-configuration'
const loginScript = '/oidc/google-login.js'

type Options = {
  directory: string
  googleClientId: string
  verifyCredential: (credential: string) => Promise<{ userid: string; payload: { nonce?: string } } | null>
  isActiveAccount: (id: string) => boolean
}

async function loadKeys(directory: string) {
  const file = join(directory, 'keys.json')
  try { return JSON.parse(await readFile(file, 'utf8')) }
  catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...privateKey.export({ format: 'jwk' }), kid: randomBytes(16).toString('hex'), use: 'sig', alg: 'RS256' }
  const keys = { jwks: { keys: [jwk] }, cookieKey: randomBytes(32).toString('hex') }
  await writeFile(file, JSON.stringify(keys), { mode: 0o600, flag: 'wx' })
  return keys
}

const escape = (value: string) => value.replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])

function renderInteraction(ctx: Context, uid: string, prompt: string, googleClientId: string, clientName: string, error = '') {
  const action = interactionPrefix + encodeURIComponent(uid)
  const login = prompt === 'login'
  ctx.type = 'html'
  ctx.body = `<!doctype html><html lang="nl"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Aanmelden bij ${escape(clientName)} · Keepit</title>
    <style>body{font:1rem system-ui;max-width:29rem;margin:10vh auto;padding:1.25rem}
    h1{font-size:1.65rem}button{font:inherit;padding:.65rem;margin:.5rem .5rem 0 0}</style>
    <main><h1>Aanmelden bij ${escape(clientName)}</h1>
    ${error ? `<p role="alert">${escape(error)}</p>` : ''}
    ${login ? `<p>Gebruik het Google-account waarmee je bij dit bedrijf in Keepit geregistreerd bent.</p>
      <form method="post" action="${action}" id="keepit-google" data-client="${escape(googleClientId)}" data-nonce="${escape(uid)}">
      <input type="hidden" name="credential"></form><div id="google-button"></div>
      <script src="${loginScript}" defer></script><script src="https://accounts.google.com/gsi/client" defer></script>`
      : `<p>${escape(clientName)} ontvangt je unieke account-ID voor de aanmelding.</p>`}
    <form method="post" action="${action}">
      ${login ? '' : `<button type="submit" name="decision" value="allow">Verder naar ${escape(clientName)}</button>`}
      <button type="submit" name="decision" value="cancel">Annuleren</button>
    </form></main></html>`
}

const googleLogin = `document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('keepit-google');
  const button = document.getElementById('google-button');
  if (!globalThis.google?.accounts?.id) {
    button.textContent = 'De Google-aanmelding kon niet laden. Vernieuw de pagina om opnieuw te proberen.';
    return;
  }
  google.accounts.id.initialize({
    client_id: form.dataset.client,
    nonce: form.dataset.nonce,
    callback: ({ credential }) => {
      if (!credential) return;
      form.elements.namedItem('credential').value = credential;
      form.requestSubmit();
    }
  });
  google.accounts.id.renderButton(button, { type: 'standard', theme: 'outline', text: 'signin_with' });
});`

export async function createCadleOidc(settings: ReturnType<typeof parseCadleOidcConfig>, options: Options): Promise<Middleware> {
  if (!settings) return (_ctx, next) => next()
  await mkdir(options.directory, { recursive: true, mode: 0o700 })
  const { jwks, cookieKey } = await loadKeys(options.directory)
  const issuer = settings.issuer.origin
  const adapter = createOidcAdapter(join(options.directory, 'sessions.sqlite'))
  const clients = new Map(settings.clients.map((client) => [client.clientId, client]))
  const provider = new Provider(issuer, {
    adapter, jwks,
    clients: settings.clients.map(({ clientId, redirectUri }) => ({
      client_id: clientId,
      application_type: 'web',
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code'],
      response_types: ['code'],
      redirect_uris: [redirectUri]
    })),
    clientBasedCORS: (_ctx, origin, client) => clients.get(client.clientId)?.origin === origin,
    responseTypes: ['code'],
    pkce: { required: () => true },
    scopes: ['openid'],
    features: {
      devInteractions: { enabled: false },
      rpInitiatedLogout: { enabled: false },
      resourceIndicators: { enabled: false }
    },
    cookies: {
      keys: [cookieKey],
      names: { session: '_keepit_sso', interaction: '_keepit_sso_interaction', resume: '_keepit_sso_resume' },
      short: { signed: true, httpOnly: true, secure: true, sameSite: 'lax' },
      long: { signed: true, httpOnly: true, secure: true, sameSite: 'lax' }
    },
    routes: { authorization: '/oidc/authorize', token: '/oidc/token', jwks: '/oidc/jwks', userinfo: '/oidc/userinfo' },
    ttl: { AccessToken: 300, AuthorizationCode: 60, IdToken: 300, Interaction: 300, Grant: 3600, Session: 3600 },
    interactions: { url: (_ctx, interaction) => interactionPrefix + encodeURIComponent(interaction.uid) },
    findAccount: async (_ctx, sub) => options.isActiveAccount(sub)
      ? { accountId: sub, claims: async () => ({ sub }) }
      : undefined
  })
  provider.proxy = true // The outer middleware only accepts forwarded HTTPS from local nginx.
  const protocol = provider.callback()
  const parseForm = bodyParser({ enableTypes: ['form'], formLimit: '16kb' })
  const handleInteraction: Middleware = async (ctx) => {
    const uid = ctx.path.slice(interactionPrefix.length)
    if (!/^[\w-]{1,128}$/.test(uid)) ctx.throw(404)
    // Keep Origin on native same-origin form posts, but do not disclose the
    // interaction URL to Google or across the redirect to Cadle.
    ctx.set('Referrer-Policy', 'same-origin')
    ctx.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups')

    let interaction
    try { interaction = await provider.interactionDetails(ctx.req, ctx.res) }
    catch (error) {
      if (!(error instanceof errors.SessionNotFound)) throw error
      ctx.throw(400, 'Aanmelding verlopen. Start opnieuw vanuit de app.')
    }
    const clientId = interaction.params.client_id
    const client = typeof clientId === 'string' ? clients.get(clientId) : undefined
    if (interaction.uid !== uid || !client) ctx.throw(400)
    ctx.set('Content-Security-Policy', "default-src 'none'; script-src 'self' https://accounts.google.com; style-src 'unsafe-inline' https://accounts.google.com; frame-src https://accounts.google.com; connect-src https://accounts.google.com; form-action 'self' " + client.origin + "; frame-ancestors 'none'; base-uri 'none'")
    const prompt = interaction.prompt.name
    if (prompt !== 'login' && prompt !== 'consent') ctx.throw(400)
    if (ctx.method === 'GET') return renderInteraction(ctx, uid, prompt, options.googleClientId, client.name)
    if (ctx.method !== 'POST') ctx.throw(405)
    if (ctx.get('origin') !== issuer || !ctx.is('application/x-www-form-urlencoded')) ctx.throw(403)

    await parseForm(ctx, async () => {
      const { decision, credential } = (ctx.request.body || {}) as Record<string, unknown>
      const finish = async (result: object) => {
        await provider.interactionFinished(ctx.req, ctx.res, result)
        ctx.respond = false
      }
      if (decision === 'cancel') return finish({ error: 'access_denied' })
      if (prompt === 'login') {
        const verified = typeof credential === 'string' && credential.length <= 12_000
          ? await options.verifyCredential(credential) : null
        if (!verified || verified.payload.nonce !== uid || !options.isActiveAccount(verified.userid)) {
          ctx.status = 403
          return renderInteraction(ctx, uid, prompt, options.googleClientId, client.name,
            'Aanmelden mislukt. Kies een Google-account dat bij dit bedrijf in Keepit geregistreerd is.')
        }
        return finish({ login: { accountId: verified.userid } })
      }
      const accountId = interaction.session?.accountId
      if (decision !== 'allow' || !accountId || !options.isActiveAccount(accountId)) ctx.throw(403)
      const existing = interaction.grantId ? await provider.Grant.find(interaction.grantId) : undefined
      const grant = existing || new provider.Grant({ accountId, clientId: client.clientId })
      grant.addOIDCScope('openid')
      return finish({ consent: { grantId: await grant.save() } })
    })
  }

  return async (ctx, next) => {
    if (ctx.path !== discovery && !ctx.path.startsWith('/oidc/')) return next()
    // Keep host-derived URLs and secure-cookie decisions tied to the configured issuer.
    const address = ctx.req.socket.remoteAddress
    const localProxy = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address)
    const tls = 'encrypted' in ctx.req.socket && ctx.req.socket.encrypted
    if (ctx.get('host') !== settings.issuer.host || !(tls || (localProxy && ctx.get('x-forwarded-proto') === 'https'))) {
      ctx.throw(400, 'Gebruik de ingestelde HTTPS-URL van Keepit.')
    }
    delete ctx.req.headers['x-forwarded-host']
    if (tls) ctx.req.headers['x-forwarded-proto'] = 'https'
    ctx.set('Cache-Control', 'no-store')
    ctx.set('Referrer-Policy', 'no-referrer')
    ctx.set('X-Content-Type-Options', 'nosniff')
    if (ctx.path.startsWith(interactionPrefix)) return handleInteraction(ctx, next)
    if (ctx.path === loginScript && ctx.method === 'GET') {
      ctx.type = 'application/javascript'
      ctx.body = googleLogin
      return
    }
    ctx.respond = false
    protocol(ctx.req, ctx.res)
  }
}
