import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { readFile, access, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'

// Local smoke test for the production bundles; the fixture never uses Keepit accounts or its database.
const web = new URL('../www/', import.meta.url)
const browser = process.env.KEEPIT_TEST_CHROME || (process.platform === 'darwin'
  ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'chromium')
await access(new URL('shell.js', web))
const builtIndex = await readFile(new URL('index.html', web), 'utf8')
const installMetadata = builtIndex.match(/<(?:meta\s+name="viewport"|link\s+rel="(?:manifest|apple-touch-icon|icon)")[^>]*>/g)?.join('') || ''
const profile = await mkdtemp(join(tmpdir(), 'keepit-browser-'))
const posts = []
let workerRevision = 1
let workspaceSettings = { addressCountry: 'BE' }
let reverseRequests = 0
const now = new Date().toISOString()
let job = { name: 'Testwerf', createdAt: now, updatedAt: now, place: { formattedAddress: 'Teststraat 1' },
  notes: [{ text: 'Sleutel ligt klaar' }], materials: [{ name: 'Kabel', quantity: 10, unit: 'stuk' }] }
const date = new Date()
date.setDate(date.getDate() + 42)
date.setHours(8, 15, 0, 0)
const copyDate = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((value) => String(value).padStart(2, '0')).join('-')
const copyConflict = {
  id: 'existing', jobId: 'other', userIds: ['worker'], start: date.toISOString(), end: new Date(date.getTime() + 3_600_000).toISOString()
}
const employeeSlot = {
  id: 'day', jobId: 'job', userIds: ['day-worker'], notes: 'Breng de werfsleutel mee',
  start: new Date(Date.now() + 900_000).toISOString(), end: new Date(Date.now() + 4_500_000).toISOString()
}
const server = createServer(async (req, res) => {
  const json = (status, data) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
  const { pathname: path, searchParams } = new URL(req.url, 'http://localhost')
  const body = async () => {
    let data = ''
    for await (const chunk of req) data += chunk
    return JSON.parse(data)
  }
  try {
    if (path === '/') return res.writeHead(200, {
      'Content-Type': 'text/html',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:"
    }).end(`<!doctype html>${installMetadata}<style>body{margin:0}app-shell{height:100dvh}</style><main></main>`)
    if (/^\/assets\/keepit\.(?:webmanifest)$/.test(path) || /^\/assets\/keepit-icon-(180|192|512)\.png$/.test(path)) {
      return res.writeHead(200, { 'Content-Type': path.endsWith('.png') ? 'image/png' : 'application/manifest+json' })
        .end(await readFile(new URL(path.slice(1), web)))
    }
    if (path === '/assets/keepit-icon.svg') {
      return res.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end(await readFile(new URL(path.slice(1), web)))
    }
    if (path === '/assets/keepit-theme.css') return res.writeHead(200, { 'Content-Type': 'text/css' }).end('/* fixture */')
    if (path === '/fixture/worker-update' && req.method === 'POST') {
      workerRevision++
      return res.writeHead(204).end()
    }
    if (path === '/service-worker.js') return res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-cache' })
      .end((await readFile(new URL('service-worker.js', web), 'utf8')) + `\n// fixture revision ${workerRevision}\n`)
    if (path === '/api/planning') {
      if (req.method === 'GET') {
        const from = Date.parse(searchParams.get('from'))
        const to = Date.parse(searchParams.get('to'))
        const saved = [...new Map(posts.map(({ requestId, ...entry }) => [requestId, { ...entry, id: requestId }])).values()]
        return json(200, [...saved, copyConflict, employeeSlot].filter((entry) => Date.parse(entry.start) < to && Date.parse(entry.end) > from))
      }
      posts.push(await body())
      return posts.length === 1 ? json(502, { error: 'Test: antwoord verloren' }) : json(201, { id: posts.at(-1).requestId })
    }
    if (path === '/api/handshake') return res.writeHead(200, { 'Content-Type': 'text/plain' }).end('local-fixture')
    if (path === '/api/users/test-worker') return json(200, { id: 'test-worker', name: 'Medewerker', roles: ['user'] })
    if (path === '/api/users/other-worker') return json(200, { id: 'other-worker', name: 'Tweede medewerker', roles: ['user'] })
    if (path === '/api/notifications') return json(200, [])
    if (path === '/api/settings') {
      if (req.method === 'PATCH') workspaceSettings = await body()
      return json(200, workspaceSettings)
    }
    if (path === '/api/users/me/preferences') return json(200, await body())
    if (path === '/api/places/reverse') {
      const { latitude, longitude } = await body()
      if ([1, 4].includes(++reverseRequests)) return json(502, { error: 'Geen adres beschikbaar' })
      return json(200, { content: { id: 'geo', displayName: 'Teststraat 1',
        formattedAddress: 'Teststraat 1, 3290 Diest, België', location: { latitude, longitude } } })
    }
    if (path === '/api/jobs') return json(200, { job, closed: { name: 'Oude job' } })
    if (path === '/api/shop/products') {
      const offset = Number(searchParams.get('offset')) || 0
      const limit = Number(searchParams.get('limit')) || 12
      const products = Array.from({ length: 60 }, (_, i) => ({ id: `product-${i}`, name: `Product ${i + 1}`, price: 12, source: 'alelek' }))
      return json(200, { total: products.length, products: products.slice(offset, offset + limit) })
    }
    if (path === '/api/job/job/billing-review') return json(200, {
      hours: { registeredMs: 7_200_000, invoicedMs: 3_600_000, remainingMs: 3_600_000, openCount: 0 },
      materials: { remainingCount: 1, remainingNet: 35 },
      warnings: [{ invoiceId: 'old', name: 'Oude factuur', durationMs: 3_600_000 }]
    })
    if (path === '/api/hours/job/job') return json(200, {})
    if (['/api/invoices/materials', '/api/invoices/preferences/favorites', '/api/invoices/preferences/history'].includes(path)) return json(200, [])
    if (path === '/api/job/job/material-placement') {
      const { placedQuantity } = await body()
      job = { ...job, updatedAt: new Date().toISOString(), materials: [{ ...job.materials[0], placedQuantity }] }
      return json(200, job)
    }
    if (path === '/api/hours/checkin') {
      const data = await body()
      return data.job === 'closed' ? json(409, { error: 'Deze job is niet meer actief.' }) : json(200, { id: 'synced' })
    }
    if (path === '/api/hours/checkout') return json(200, { id: 'synced' })
    if (/^\/[\w.-]+\.js$/.test(path) && !path.includes('..')) {
      return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(await readFile(new URL(path.slice(1), web)))
    }
    return json(404, { error: 'Fixture heeft dit pad niet nodig.' })
  } catch {
    if (!res.headersSent) json(500, { error: 'Fixturefout' })
    else res.end()
  }
})

let chrome
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  chrome = spawn(browser, [
    '--headless', '--remote-debugging-pipe', '--disable-background-networking', '--disable-component-update',
    '--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-gpu', `--user-data-dir=${profile}`
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
  const [, , , toChrome, fromChrome] = chrome.stdio
  let remaining = ''
  let seq = 0
  const pending = new Map()
  const failPending = (error) => { for (const response of pending.values()) response.reject(error); pending.clear() }
  chrome.on('error', failPending)
  chrome.on('exit', (code) => failPending(new Error(`Chrome is afgesloten (${code})`)))
  fromChrome.setEncoding('utf8')
  fromChrome.on('data', (chunk) => {
    const messages = (remaining + chunk).split('\0')
    remaining = messages.pop()
    for (const message of messages) {
      if (!message) continue
      const { id, result, error } = JSON.parse(message)
      const response = pending.get(id)
      if (!response) continue
      pending.delete(id)
      if (error) response.reject(new Error(error.message))
      else response.resolve(result)
    }
  })
  const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++seq
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`Chrome-timeout: ${method}`)) }, 10000)
    pending.set(id, { resolve: (value) => { clearTimeout(timeout); resolve(value) }, reject: (error) => { clearTimeout(timeout); reject(error) } })
    toChrome.write(JSON.stringify({ id, method, params, sessionId }) + '\0')
  })
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true })
  const page = (method, params) => cdp(method, params, sessionId)
  const run = async (fn, input) => {
    const { exceptionDetails, result } = await page('Runtime.evaluate', {
      expression: `(${fn})(${JSON.stringify(input)})`, awaitPromise: true, returnByValue: true
    })
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text)
    return result.value
  }
  await page('Page.enable')
  await page('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` })
  await page('Emulation.setDeviceMetricsOverride', { width: 390, height: 840, deviceScaleFactor: 1, mobile: true })
  await run(async ({ job, now, copyDate }) => {
    const check = (condition, message) => { if (!condition) throw new Error(message) }
    const until = async (condition, message) => {
      for (let i = 0; i < 80; i++) {
        const result = condition()
        if (result) return result
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      throw new Error(message)
    }
    const attach = (name, values) => {
      const node = document.createElement(name)
      Object.assign(node, values)
      document.querySelector('main').append(node)
      return node
    }
    const manifestLink = document.querySelector('link[rel="manifest"]')
    check(manifestLink, 'App-manifest ontbreekt in de productie-HTML')
    const manifestResponse = await fetch(manifestLink.href)
    check(manifestResponse.ok, 'App-manifest is niet bereikbaar')
    const manifest = await manifestResponse.json()
    check(manifest.display === 'standalone' && manifest.start_url === '/', 'Keepit moet als zelfstandige app openen')
    const imageSize = async (url, size) => {
      const icon = new Image()
      icon.src = url
      await icon.decode()
      check(icon.naturalWidth === size && icon.naturalHeight === size, `Verkeerde app-icoongrootte: ${size}`)
    }
    for (const size of [192, 512]) await imageSize(manifest.icons.find(icon => icon.sizes === `${size}x${size}`).src, size)
    await imageSize(document.querySelector('link[rel="apple-touch-icon"]').href, 180)
    await imageSize(document.querySelector('link[rel="icon"]').href, 512)
    const viewport = document.querySelector('meta[name="viewport"]').content
    check(viewport.includes('user-scalable=no') && viewport.includes('maximum-scale=1.0'), 'Mobiele zoom staat niet uit in de productie-HTML')
    const select = (el, value) => { el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })) }
    const find = (root, name) => [...root.querySelectorAll('button')].find((item) => item.textContent.trim() === name)
    let planningWarnings = 0
    window.addEventListener('keepit-confirm', (event) => {
      if (event.detail.title === 'Planning sluiten?') event.detail.resolve(false)
      if (event.detail.title === 'Planning bevat conflicten') {
        planningWarnings++
        event.detail.resolve(true)
      }
    })

    await import('/planning-view.js')
    const planner = attach('planning-view', { jobs: { job, other: { name: 'Andere werf' } }, users: { worker: { name: 'Collega' } }, user: { roles: ['admin'] } })
    await until(() => planner.shadowRoot?.querySelector('[aria-label="Nieuwe planning"]'), 'Planning heeft geen aanmaakknop')
    planner.shadowRoot.querySelector('[aria-label="Nieuwe planning"]').click()
    const pane = await until(() => planner.shadowRoot.querySelector('.editor'), 'Planning opent niet')
    const jobSelect = pane.querySelector('select')
    check(jobSelect.value === '', 'Planning mag niet vooraf een job kiezen')
    select(jobSelect, 'job')
    const list = await until(() => pane.querySelector('.job-materials'), 'Meeneemlijst ontbreekt')
    check(Boolean(pane.querySelector('.date-field').compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING),
      'Datum moet op mobiel vóór de meeneemlijst staan')
    list.open = true
    const amount = list.querySelector('.partial-placement input')
    select(amount, '7')
    await until(() => list.textContent.includes('3 stuk'), 'Gedeeltelijke plaatsing wordt niet bijgewerkt')
    pane.querySelector('.editor-head button').click()
    await new Promise((resolve) => setTimeout(resolve, 30))
    check(planner.editorOpen, 'Een geweigerde bevestiging mag planning niet sluiten')
    pane.querySelector('.employee input').click()
    const note = pane.querySelector('textarea')
    note.value = 'Materiaal klaarzetten'
    note.dispatchEvent(new Event('input'))
    find(pane, 'Bewaren').click()
    await until(() => planner.error.includes('antwoord verloren'), 'Fout bij bewaren wordt niet getoond')
    find(pane, 'Bewaren').click()
    await until(() => !planner.editorOpen, 'Opnieuw bewaren sluit de planning niet')
    check(planningWarnings === 0, 'Opnieuw proberen mag geen conflict met de eigen aanvraag geven')
    const original = await until(() => planner.shadowRoot.querySelector('.agenda-entry'), 'Opgeslagen planning ontbreekt')
    original.click()
    const copy = await until(() => find(planner.shadowRoot, 'Kopiëren'), 'Kopieeractie ontbreekt')
    copy.click()
    await until(() => planner.shadowRoot.querySelector('.editor h2')?.textContent === 'Planning kopiëren', 'Kopieerformulier opent niet')
    const newDate = planner.shadowRoot.querySelector('.date-field input')
    check(newDate.value === '' && planner.selectedJob === 'job' && planner.notes === 'Materiaal klaarzetten' &&
      planner.selectedUsers.includes('worker'), 'Kopie moet gegevens meenemen maar om een nieuwe datum vragen')
    newDate.value = copyDate
    newDate.dispatchEvent(new Event('input'))
    find(planner.shadowRoot, 'Bewaren').click()
    await until(() => !planner.editorOpen, 'Kopie bewaren mislukt')
    check(planningWarnings === 1, 'Conflict op een datum buiten de huidige maand niet gemeld')
    planner.remove()

    await import('/home-view.js')
    const home = attach('home-view', { jobs: { job }, user: { id: 'day-worker', name: 'Collega', roles: ['user'] } })
    const workday = await until(() => home.shadowRoot?.querySelector('.workday-main a[href="#!/checkin?job=job"]'),
      'Mijn werkdag maakt de geplande werf niet direct startbaar')
    check(workday.textContent.includes('Werk starten') && home.shadowRoot.textContent.includes('Breng de werfsleutel mee') &&
      home.shadowRoot.querySelector('.workday-links a[rel]'), 'Werfinformatie ontbreekt bij Mijn werkdag')
    home.user = { ...home.user, currentJob: 'job' }
    await until(() => home.shadowRoot.querySelector('.workday-main a[href="#!/checkout"]'), 'Actieve werkdag biedt geen stopknop')
    home.remove()

    history.replaceState(null, '', '#!/job?selected=job')
    await import('/job-view.js')
    const dossier = attach('job-view', { job, user: { id: 'admin', roles: ['admin'] } })
    const billing = await until(() => dossier.shadowRoot?.querySelector('#tab-billing'), 'Facturatie ontbreekt op jobdetail')
    billing.click()
    const warning = await until(() => dossier.shadowRoot.querySelector('#job-billing:not([hidden]) a[href="#!/invoice?selected=old"]'),
      'De oude factuur verschijnt niet in de facturatiecheck')
    check(warning.textContent === 'Oude factuur' && dossier.shadowRoot.querySelector('.billing-metrics').textContent.includes('Geregistreerd'),
      'Facturatiecheck toont de verwachte totalen en waarschuwingen niet')
    dossier.remove()

    const addressField = attach('data-input', { type: 'place', currentLocation: true, allowGpsOnly: true })
    const originalGoogle = window.google
    const locationLookup = navigator.geolocation.getCurrentPosition
    navigator.geolocation.getCurrentPosition = resolve => resolve({ coords: { latitude: 50.98, longitude: 5.05, accuracy: 18 }, timestamp: Date.now() })
    window.google = { maps: { importLibrary: async () => ({
      AutocompleteSessionToken: class {},
      AutocompleteSuggestion: { fetchAutocompleteSuggestions: async () => ({ suggestions: [{ placePrediction: {
        mainText: 'Mechelsesteenweg 147', secondaryText: '1933 Zaventem, Vlaams-Brabant, België',
        toPlace: () => ({ fetchFields: async () => ({ place: { id: 'suggestion', displayName: 'Mechelsesteenweg 147',
          formattedAddress: 'Mechelsesteenweg 147, 1933 Zaventem, België' } }) })
      } }] }) }
    }) } }
    const addressRoot = addressField.shadowRoot
    const inputAddress = (element, value) => { element.value = value; element.dispatchEvent(new Event('input')) }
    inputAddress(addressRoot.querySelector('.address-input'), 'Mechelsesteenweg 147')
    const suggestion = await until(() => addressRoot.querySelector('.address-result'), 'Adresvoorstellen ontbreken')
    check(suggestion.textContent.includes('Vlaams-Brabant') && getComputedStyle(suggestion).overflow !== 'hidden',
      'Straat en gemeente moeten leesbaar zijn in het voorstel')
    suggestion.click()
    await until(() => addressField.place?.id === 'suggestion', 'Adresvoorstel wordt niet geselecteerd')
    addressRoot.querySelector('.current-location').click()
    const gpsPoint = await until(() => addressRoot.querySelector('.use-gps-point'), 'Gps zonder adres ontbreekt voor een werf')
    check(addressField.place?.id === 'suggestion', 'Gps wordt toegepast zonder bevestiging')
    gpsPoint.click()
    await until(() => addressField.place?.id.startsWith('gps-point:'), 'Gps-punt wordt niet geselecteerd')
    check(addressField.place.location.latitude === 50.98, 'Gps-punt verliest zijn coördinaten')
    addressRoot.querySelector('.current-location').click()
    await until(() => addressRoot.querySelector('.confirm-gps-address'), 'Adres bij gps kan niet bevestigd worden')
    check(addressRoot.querySelector('.gps-preview').textContent.includes('Teststraat 1') &&
      addressField.place?.id.startsWith('gps-point:'), 'Adres moet getoond worden zonder de bestaande locatie te wijzigen')
    addressRoot.querySelector('.cancel-gps-address').click()
    await until(() => !addressRoot.querySelector('.confirm-gps-address'), 'Adresvoorstel blijft open na annuleren')
    check(addressField.place?.id.startsWith('gps-point:'), 'Annuleren wijzigt de bestaande locatie')
    addressRoot.querySelector('.current-location').click()
    const confirmAddress = await until(() => addressRoot.querySelector('.confirm-gps-address'), 'Adresvoorstel ontbreekt na opnieuw proberen')
    confirmAddress.click()
    await until(() => addressField.place?.id === 'geo', 'Huidige locatie selecteert het bevestigde adres niet')

    const customerAddress = attach('data-input', { type: 'place', currentLocation: true })
    const customerAddressRoot = customerAddress.shadowRoot
    customerAddressRoot.querySelector('.current-location').click()
    const textAddress = await until(() => customerAddressRoot.querySelector('.manual-address input'), 'Gps zonder adres biedt geen handmatige invulling')
    check(!customerAddressRoot.querySelector('.use-gps-point'), 'Een klant mag geen gps-punt als adres bewaren')
    inputAddress(textAddress, 'Teststraat 1, 3290 Diest')
    const useGps = await until(() => {
      const button = customerAddressRoot.querySelector('.confirm-manual-address')
      return button && !button.disabled && button
    }, 'Handmatig gps-adres kan niet bevestigd worden')
    useGps.click()
    await until(() => customerAddress.place?.id.startsWith('gps:'), 'Gps-coördinaten worden niet behouden')
    check(customerAddress.place.location.latitude === 50.98, 'Gps-coördinaten ontbreken bij het handmatige adres')
    navigator.geolocation.getCurrentPosition = locationLookup
    window.google = originalGoogle
    addressField.remove()
    customerAddress.remove()

    // Let the real app initialize the local queue for an account on the fixture server.
    const key = 'keepit.offlineActions.test-worker'
    localStorage.setItem(key, JSON.stringify([
      { type: 'checkin', job: 'closed', timestamp: 100, id: 'stuck' },
      { type: 'checkout', job: 'closed', timestamp: 200, prestationId: 'pending:stuck', id: 'dependent' },
      { type: 'checkin', job: 'job', timestamp: 300, id: 'later' }
    ]))
    localStorage.setItem('token', 'fixture.' + btoa(JSON.stringify({
      sub: 'test-worker', name: 'Medewerker', email: 'worker@example.test', exp: Math.floor(Date.now() / 1000) + 3600
    })) + '.test')
    history.replaceState(null, '', '#!/sync')
    await import('/shell.js')
    const shell = attach('app-shell', {})
    const sync = await until(() => shell.shadowRoot?.querySelector('sync-view'), 'Synchronisatie opent niet')
    const park = await until(() => find(sync.shadowRoot, 'Apart zetten voor beheerder'), 'Herstelactie ontbreekt')
    park.click()
    const approve = await until(() => [...shell.shadowRoot.querySelectorAll('button')]
      .find((button) => button.textContent.trim() === 'Apart zetten'), 'Bevestiging voor apart zetten ontbreekt')
    approve.click()
    await until(() => {
      const entries = JSON.parse(localStorage.getItem(key))
      return entries.length === 2 && entries.every((item) => item.parked)
    },
      'De start en stop moeten samen apart, terwijl de volgende registratie synchroniseert')
    const nav = shell.shadowRoot.querySelector('.mobile-bottom-nav')
    const main = shell.shadowRoot.querySelector('main')
    const topMenu = shell.shadowRoot.querySelector('.menu-toggle')
    check(!topMenu || !topMenu.getClientRects().length, 'De bovenste menuknop mag niet zichtbaar zijn naast de onderbalk')
    const more = nav.querySelector('button[aria-controls="app-navigation"]')
    more.click()
    await until(() => more.getAttribute('aria-expanded') === 'true', 'Meer opent het menu niet')
    shell.shadowRoot.querySelector('.drawer-close').click()
    await until(() => more.getAttribute('aria-expanded') === 'false', 'Het menu sluit niet meer')
    const aboveNav = (element) => element.getBoundingClientRect().bottom <= nav.getBoundingClientRect().top + 1
    check(aboveNav(main), 'Het mobiele scrollgebied loopt onder de navigatiebalk')
    sync.parked = Array.from({ length: 14 }, (_, i) => ({ id: String(i), job: 'job', type: 'checkin', timestamp: i + 1 }))
    await until(() => sync.shadowRoot.querySelectorAll('.row').length === 14, 'Testlijst met registraties is niet gevuld')
    main.scrollTop = main.scrollHeight
    const lastAction = [...sync.shadowRoot.querySelectorAll('.row')].at(-1).querySelector('button')
    check(main.scrollTop > 0 && aboveNav(lastAction), 'Laatste actie van de pagina zit onder de navigatiebalk')

    location.hash = '#!/shop'
    const products = await until(() => shell.shadowRoot.querySelector('shop-view')?.shadowRoot?.querySelector('.products-scroll'), 'Shop-scrollgebied ontbreekt')
    await until(() => products.scrollHeight > products.clientHeight && products.clientHeight > 30, 'Shop heeft geen zelfstandig scrollbare producten')
    check(aboveNav(products), 'Het productraster loopt onder de navigatiebalk')
    products.scrollTop = products.scrollHeight
    check(products.scrollTop > 0, 'De producten moeten tot het einde kunnen scrollen')
    check(shell.shadowRoot.querySelector('a[href="#!/settings"]'), 'Instellingen ontbreken in het menu')
    location.hash = '#!/settings'
    const settings = await until(() => shell.shadowRoot.querySelector('settings-view'), 'Instellingen openen niet')
    await until(() => settings.shadowRoot?.querySelector('#appearance-title'), 'Persoonlijke instellingen laden niet')
    check(!settings.shadowRoot.querySelector('#workspace-title'), 'Medewerker mag werkruimte-instellingen niet zien')
    select(settings.shadowRoot.querySelector('select'), 'dark')
    await until(() => document.documentElement.dataset.appearance === 'dark', 'Thema instellen werkt niet')
    settings.shadowRoot.querySelector('[role=switch]').click()
    await until(() => shell.user.preferences?.planningNotifications === false, 'Persoonlijke voorkeur wordt niet toegepast')
    shell.user = { ...shell.user, roles: ['admin'] }
    location.hash = '#!/shop'
    await until(() => shell.shadowRoot.querySelector('shop-view'), 'Shop heropenen mislukt')
    location.hash = '#!/settings'
    const country = await until(() => shell.shadowRoot.querySelector('settings-view')?.shadowRoot?.querySelector('.workspace-fields select'), 'Werkruimte-instellingen ontbreken voor admin')
    check(country.value === 'BE', 'Bewaarde adresinstelling wordt niet getoond')
    select(country, 'NL')
    const workspace = () => shell.shadowRoot.querySelector('settings-view').shadowRoot.querySelector('[aria-labelledby="workspace-title"]')
    const saveWorkspace = await until(() => {
      const button = find(workspace(), 'Opslaan')
      return button && !button.disabled && button
    }, 'Opslaan wordt niet beschikbaar na wijziging van het adresland')
    saveWorkspace.click()
    await until(() => workspace().textContent.includes('opgeslagen'), 'Werkruimte-instellingen kunnen niet opgeslagen worden')
    check(find(shell.shadowRoot.querySelector('settings-view').shadowRoot, 'Van gebruiker wisselen'), 'Accountwissel ontbreekt in Instellingen')
    shell.shadowRoot.querySelector('.mobile-bottom-nav button[aria-controls="app-navigation"]').click()
    const switchAccount = await until(() => shell.isMenuOpen && shell.shadowRoot.querySelector('button.drawer-profile'),
      'Het profiel in de drawer is niet aanklikbaar')
    switchAccount.click()
    await until(() => shell.shadowRoot.querySelector('h1')?.textContent === 'Kies een ander account', 'Accountwissel toont de Google-aanmelding niet')
    check(!localStorage.getItem('token') && shell.googlePromptAttempted, 'De oude sessie mag niet automatisch terugkomen')
    await shell.setUser('fixture.' + btoa(JSON.stringify({
      sub: 'other-worker', name: 'Tweede medewerker', email: 'other@example.test', exp: Math.floor(Date.now() / 1000) + 3600
    })) + '.test')
    check(shell.user?.id === 'other-worker' && shell.syncPending === 0, 'Het nieuwe account mag de offline wachtrij van het vorige account niet overnemen')
    location.hash = '#!/settings'
    const signOut = await until(() => {
      const currentSettings = shell.shadowRoot.querySelector('settings-view')?.shadowRoot
      return currentSettings && find(currentSettings, 'Uitloggen')
    }, 'Uitloggen ontbreekt na het wisselen van gebruiker')
    check(signOut, 'Uitloggen ontbreekt in Instellingen')
    signOut.click()
    const logo = await until(() => shell.shadowRoot.querySelector('.signed-out-logo'), 'Keepit-logo ontbreekt op het aanmeldscherm')
    check(!localStorage.getItem('token') && !localStorage.getItem('ticket'), 'Uitloggen verwijdert de sessie niet')
    check(JSON.parse(localStorage.getItem(key)).length === 2, 'Uitloggen mag bewaarde offline uren niet verwijderen')
    await logo.decode()
    check(logo.getAttribute('src') === '/assets/keepit-icon.svg' && logo.getBoundingClientRect().width <= 56, 'Het logo op mobiel moet zichtbaar en compact zijn')
    shell.remove()

    history.replaceState(null, '', '#!/invoice?selected=inv')
    await import('/invoice-view.js')
    const invoice = attach('invoice-view', { invoice: {
      name: 'Testfactuur', createdAt: now, updatedAt: now, status: 'draft', invoiceImages: [],
      billingCustomer: { name: 'Testklant' }, materials: job.materials, notes: 'NIET OP KLANTAFDRUK', laborAmount: 60
    } })
    const preview = await until(() => find(invoice.shadowRoot, 'Klantpreview'), 'Geen klantpreview')
    preview.click()
    const printed = await until(() => invoice.shadowRoot.querySelector('.customer-document.preview'), 'Klantpreview niet zichtbaar')
    check(getComputedStyle(printed).display !== 'none' && printed.textContent.includes('Testklant'), 'Klantgegevens ontbreken')
    check(!printed.textContent.includes('NIET OP KLANTAFDRUK'), 'Interne notitie op klantdocument')
    preview.click()
    await until(() => !invoice.shadowRoot.querySelector('.customer-document.preview'), 'Klantpreview sluit niet')
  }, { job, now, copyDate })
  assert.equal(posts.length, 3)
  assert.equal(posts[0].requestId, posts[1].requestId)
  assert.notEqual(posts[0].requestId, posts[2].requestId)
  await page('Emulation.setEmulatedMedia', { media: 'print' })
  assert.equal(await run(() => {
    const root = document.querySelector('invoice-view').shadowRoot
    return getComputedStyle(root.querySelector('.screen')).display === 'none' &&
      getComputedStyle(root.querySelector('.customer-document')).display !== 'none'
  }), true, 'De printweergave toont enkel het klantdocument')
  await page('Emulation.setEmulatedMedia', { media: 'screen' })
  const beforeReload = await run(async () => {
    const until = async (condition, message) => {
      for (let i = 0; i < 120; i++) {
        if (condition()) return
        await new Promise(resolve => setTimeout(resolve, 25))
      }
      throw new Error(message)
    }
    const shell = document.createElement('app-shell')
    document.querySelector('main').append(shell)
    const registration = await navigator.serviceWorker.ready
    await until(() => navigator.serviceWorker.controller, 'Eerste service worker activeert niet')
    if (shell.shadowRoot.querySelector('.app-update')) throw new Error('Toont ten onrechte een update bij eerste installatie')
    await fetch('/fixture/worker-update', { method: 'POST' })
    await registration.update()
    await until(() => registration.waiting && shell.shadowRoot.querySelector('.app-update'), 'Er verschijnt geen toast voor de wachtende update')
    const invoice = document.querySelector('invoice-view')
    const original = invoice.name
    invoice.name = 'Niet opgeslagen'
    await until(() => invoice.shadowRoot.querySelector('.dirty'), 'Testwijziging is niet gemarkeerd')
    shell.shadowRoot.querySelector('.app-update button').click()
    await until(() => shell.shadowRoot.querySelector('.app-update').textContent.includes('wijzigingen op'), 'Waarschuwing vóór herladen ontbreekt')
    if (!registration.waiting) throw new Error('De update werd toegepast met open wijzigingen')
    invoice.name = original
    await until(() => !invoice.shadowRoot.querySelector('.dirty'), 'Testwijziging is niet gewist')
    const openedAt = performance.timeOrigin
    setTimeout(() => shell.shadowRoot.querySelector('.app-update button').click(), 50)
    return openedAt
  })
  for (let i = 0; i < 100; i++) {
    const activeSince = await run(() => performance.timeOrigin).catch(() => 0)
    if (activeSince > beforeReload) break
    if (i === 99) throw new Error('Herladen na activering van de update is niet gebeurd')
    await new Promise(resolve => setTimeout(resolve, 30))
  }
  console.log('Browser: Keepit-appmanifest, iconen, mobiele viewport en bestaande werkflows geslaagd.')
} finally {
  if (chrome?.pid && chrome.exitCode === null && chrome.signalCode === null) {
    const stopped = once(chrome, 'exit')
    chrome.kill()
    await stopped
  }
  if (server.listening) await new Promise((resolve) => server.close(resolve))
  await rm(profile, { recursive: true, force: true })
}
