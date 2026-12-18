export function parseCadleOidcConfig(value: unknown) {
  if (value == null) return
  const config = value as { keepitUrl?: string; cadleUrl?: string }
  if (config.keepitUrl === '' && config.cadleUrl === '') return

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
  const cadle = secureUrl(config.cadleUrl, 'cadleUrl')
  if (issuer.pathname !== '/' || issuer.origin === cadle.origin) {
    throw new Error('Gebruik het Keepit-domein zonder pad en een aparte origin voor Cadle web.')
  }
  return { issuer, cadle, redirectUri: new URL('auth/keepit/callback', cadle.href.replace(/\/?$/, '/')).href }
}
