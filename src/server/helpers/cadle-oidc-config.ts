export function parseCadleOidcConfig(value: unknown) {
  if (value == null) return
  const config = value as { keepitUrl?: string; cadleUrl?: string; assetsUrl?: string }
  if (!config.keepitUrl && !config.cadleUrl && !config.assetsUrl) return

  const secureUrl = (value: unknown, name: string) => {
    if (typeof value !== 'string' || value.includes('#') || value.includes('?')) {
      throw new Error(`oidc.${name}: geef een vaste HTTPS-URL op zonder query of fragment.`)
    }
    const url = URL.parse(value)
    if (url?.protocol !== 'https:' || url.username || url.password) {
      throw new Error(`oidc.${name}: geef een vaste HTTPS-URL op zonder gebruikersgegevens.`)
    }
    return url
  }
  const issuer = secureUrl(config.keepitUrl, 'keepitUrl')
  if (issuer.pathname !== '/') throw new Error('Gebruik het Keepit-domein zonder pad.')
  const clients = [
    { clientId: 'cadle-web', name: 'Cadle', base: config.cadleUrl, setting: 'cadleUrl', callback: 'auth/keepit/callback' },
    { clientId: 'dimac-assets-web', name: 'Dimac Assets', base: config.assetsUrl, setting: 'assetsUrl', callback: 'api/keepit/callback' }
  ].filter(({ base }) => Boolean(base)).map(({ clientId, name, base, setting, callback }) => {
    const url = secureUrl(base, setting)
    if (url.origin === issuer.origin) throw new Error(`Gebruik een aparte origin voor ${name}.`)
    return { clientId, name, origin: url.origin, redirectUri: new URL(callback, url.href.replace(/\/?$/, '/')).href }
  })
  if (!clients.length) return
  return { issuer, clients }
}
