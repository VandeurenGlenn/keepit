import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apiErrorMessage } from '../frontend/helpers/api-error-message.ts'

test('een HTML-foutpagina van de proxy wordt niet in het formulier getoond', async () => {
  const response = new Response('<!DOCTYPE html><html>Cloudflare Bad Gateway</html>', {
    status: 502, headers: { 'Content-Type': 'text/html; charset=utf-8' }
  })
  assert.equal(await apiErrorMessage(response), 'Keepit is tijdelijk niet bereikbaar (502). Probeer het zo opnieuw.')
  assert.equal(response.bodyUsed, false)
})

test('bruikbare JSON-foutmeldingen blijven zichtbaar', async () => {
  const response = Response.json({ error: 'Invalid location', message: 'Kies een geldig adres.' }, { status: 400 })
  assert.equal(await apiErrorMessage(response), 'Kies een geldig adres.')
})

test('ongeldige en ongeschikte JSON-foutmeldingen krijgen een veilige standaardmelding', async () => {
  for (const body of ['invalid JSON', JSON.stringify({ message: ['tekst'] }), JSON.stringify({ error: '<html>fout</html>' })]) {
    const response = new Response(body, {
      status: 503, headers: { 'Content-Type': 'application/problem+json' }
    })
    assert.match(await apiErrorMessage(response), /^Keepit is tijdelijk niet bereikbaar \(503\)/)
  }
})
