export async function apiErrorMessage(response: Response): Promise<string> {
  const { status } = response
  const fallback = status >= 500
    ? `Keepit is tijdelijk niet bereikbaar (${status}). Probeer het zo opnieuw.`
    : `De aanvraag is mislukt (${status}).`
  const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (contentType !== 'application/json' && !contentType?.endsWith('+json')) return fallback

  const body: unknown = await response.json().catch(() => undefined)
  if (!body || typeof body !== 'object') return fallback
  const { message, error } = body as { message?: unknown; error?: unknown }
  for (const candidate of [message, error]) {
    if (typeof candidate !== 'string') continue
    const value = candidate.trim()
    if (value && value.length <= 240 && !/[<>\r\n]/.test(value)) return value
  }
  return fallback
}
