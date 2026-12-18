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
const profile = await mkdtemp(join(tmpdir(), 'keepit-browser-'))
const posts = []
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
    }).end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0}</style><main></main>')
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
    if (path === '/api/notifications') return json(200, [])
    if (path === '/api/register') return json(200, { invitationRequired: false })
    if (path === '/api/backups') return json(200, { backups: [{ id: 'keepit-uitgebreide-bestandsnaam-voor-back-up.tar', createdAt: now, sizeBytes: 12345, reason: 'manual', includesAttachments: true }], automaticRetention: 30, backupMirrorEnabled: true })
    if (path === '/api/reports/hours') return json(200, { from: searchParams.get('from'), to: searchParams.get('to'), rows: [{
      userId: 'admin', jobId: 'job', prestationId: 'hour', checkin: Date.now() - 50_000_000, checkout: Date.now() - 50_000,
      duration: 49_950_000, unusual: true
    }] })
    if (path === '/api/hours/me') return json(200, [{
      id: 'hour', jobId: 'job', checkin: Date.now() - 50_000_000, checkout: Date.now() - 50_000,
      checkinLocation: { latitude: 50, longitude: 4 }, checkoutLocation: { latitude: 50, longitude: 4 }, duration: 49_950_000
    }])
    if (path === '/api/jobs') return json(200, { job, closed: { name: 'Oude job' } })
    if (path === '/api/shop/products') {
      const offset = Number(searchParams.get('offset')) || 0
      const size = Number(searchParams.get('limit')) || 12
      const products = Array.from({ length: 60 }, (_, i) => ({ id: `product-${i}`, name: `Product ${i + 1}`, price: 12, source: 'alelek' }))
      return json(200, { total: products.length, products: products.slice(offset, offset + size) })
    }
    if (path === '/api/job/job/billing-review') return json(200, {
      hours: { registeredMs: 7_200_000, draftMs: 1_800_000, invoicedMs: 1_800_000, remainingMs: 3_600_000, openCount: 0 },
      materials: { remainingCount: 1, remainingNet: 35 },
      warnings: [{ invoiceId: 'old', name: 'Oude factuur', durationMs: 3_600_000 }]
    })
    if (path === '/api/hours/job/job') return json(200, searchParams.has('billableOnly') ? {
      admin: [{ id: 'existing-hours', checkin: 0, checkout: 3_600_000, duration: 3_600_000 }]
    } : {})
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
    const placement = list.querySelector('.placement-editor')
    check(placement && !placement.open && !list.querySelector('.packing-row input'), 'Meeneemlijst mag niet als afvinklijst ogen')
    placement.open = true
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

    await import('/invoices-view.js')
    const creation = attach('invoices-view', { jobs: { job }, user: { id: 'admin', roles: ['admin'] }, companies: {} })
    creation.addingInvoice = true
    creation.billingJob = 'job'
    creation.billableHours = { admin: [{ id: 'existing-hours', checkin: 0, checkout: 3_600_000, duration: 3_600_000 }] }
    const invoiceRoot = creation.shadowRoot
    const selectAll = await until(() => find(invoiceRoot, 'Alles selecteren'), 'Urenkeuze ontbreekt')
    selectAll.click()
    await until(() => invoiceRoot.querySelector('#invoice-hourly-rate'), 'Uurtarief verschijnt niet na de urenkeuze')
    check(invoiceRoot.querySelector('.billing-summary').textContent.includes('Blijft open'), 'Samenvatting vermeldt open uren niet')
    await creation.refreshBillableHours()
    check(creation.selectedHours.length === 1, 'Ongewijzigde uren raken geselecteerd af bij vernieuwen')
    creation.remove()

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
    const mobileNav = await until(() => shell.shadowRoot.querySelector('.mobile-bottom-nav'), 'Mobiele navigatie ontbreekt')
    check([...mobileNav.querySelectorAll('a,button')].every((item) => item.getBoundingClientRect().height >= 44), 'Mobiele navigatie heeft te kleine tikvlakken')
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
  for (const width of [320, 390]) {
    await page('Emulation.setDeviceMetricsOverride', { width, height: width === 320 ? 568 : 720, deviceScaleFactor: 1, mobile: true })
    const audit = await run(async ({ job, now }) => {
      document.querySelector('main').replaceChildren()
      window.scrollTo(0, 0)
      const user = { id: 'admin', name: 'Beheerder met een langere naam', email: 'admin@example.test', roles: ['admin'] }
      const company = { name: 'Een langere bedrijfsnaam voor de mobiele test', place: job.place }
      const invoice = { name: 'Een langere factuurtitel voor de mobiele test', company: 'customer', job: 'job', createdAt: now, updatedAt: now, status: 'draft', materials: job.materials, invoiceImages: [] }
      const quote = { id: 'q', name: 'Een langere offertenaam voor de mobiele test', jobId: 'job', createdAt: now, updatedAt: now, status: 'approved', materials: job.materials }
      const shared = { user, jobs: { job }, users: { admin: user }, companies: { customer: company, supplier: { ...company, relationshipType: 'supplier' } } }
      const failures = []
      const measure = (view, state) => {
        const bounds = view.getBoundingClientRect()
        const controls = 'button,a[href],input,select,textarea,[role="button"],[role="dialog"],.material-row,.row'
        const bad = [...view.shadowRoot.querySelectorAll(controls)].filter((element) => {
          if (!element.getClientRects().length || element.closest('[inert]') || getComputedStyle(element).visibility === 'hidden') return false
          const rect = element.getBoundingClientRect()
          return rect.width > 0 && (rect.left < bounds.left - 2 || rect.right > bounds.right + 2)
        }).map((node) => (node.className || node.tagName).toString())
        if (view.shadowRoot.children.length === 0 || !view.shadowRoot.textContent.trim()) bad.push('leeg scherm')
        if (view.scrollWidth > view.clientWidth + 2) bad.push(`scrollbreedte ${view.scrollWidth}>${view.clientWidth}`)
        if (bad.length) failures.push(`${view.localName}/${state}: ${[...new Set(bad)].join(', ')}`)
      }
      const draw = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      for (const [name, props, expand] of [
        ['home', {}], ['jobs', {}], ['job', { job }, (v) => v.selectJobSection('materials')],
        ['planning', {}, (v) => v.openNew()], ['quotes', { quotes: { q: quote } }, (v) => { v.convertQuoteId = 'q' }],
        ['quote', { quote }, (v) => { v.pickerOpen = true }],
        ['invoices', { invoices: { inv: invoice } }, (v) => { v.addingInvoice = true; v.openMaterials = true; v.materials = job.materials }],
        ['invoice', { invoice }], ['companies', {}, (v) => v.startEditingCompany('customer', company)],
        ['suppliers', {}], ['users', { teamUsers: { admin: user } }, (v) => { v.inviteOpen = true }],
        ['backups', {}, (v) => v.selectStoredBackup(v.backups[0])], ['reports', {}],
        ['timeline', {}, (v) => v.startEditing(v.entries[0])], ['register', {}],
        ['checkin', {}, (v) => {
          const time = v.shadowRoot.querySelector('.session-time-options')
          if (time.open) throw new Error('Start werk moet standaard de huidige tijd gebruiken')
          time.open = true
        }],
        ['checkout', { user: { ...user, currentJob: 'job' } }, (v) => {
          const time = v.shadowRoot.querySelector('.session-time-options')
          if (time.open) throw new Error('Stop werk moet standaard de huidige tijd gebruiken')
          time.open = true
        }],
        ['sync', {}, (v) => { v.parked = [{ id: 'parked', job: 'job', type: 'checkin', timestamp: Date.now() }] }]
      ]) {
        history.replaceState(null, '', name === 'job' ? '#!/job?selected=job' : '#!/' + name)
        await import('/' + name + '-view.js')
        const view = document.createElement(name + '-view')
        Object.assign(view, shared, props)
        document.querySelector('main').append(view)
        await draw()
        if (['backups', 'reports', 'timeline', 'register'].includes(name)) {
          for (let i = 0; i < 80 && (view.loading || view.setupState === 'checking'); i++) await draw()
          if (view.error || view.setupState === 'unavailable') throw new Error(`${name}: testdata niet geladen`)
        }
        measure(view, 'pagina')
        if (expand) { expand(view); await draw(); measure(view, 'bediening') }
        view.remove()
      }
      return failures
    }, { job, now })
    assert.deepEqual(audit, [], `Mobiele overflow op ${width}px`)
  }
  for (const width of [390, 1280]) {
    await page('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: width < 720 })
    await run(async () => {
      const assert = (condition, message) => { if (!condition) throw new Error(message) }
      const until = async (condition, message) => {
        for (let i = 0; i < 80; i++) {
          if (condition()) return
          await new Promise(resolve => setTimeout(resolve, 20))
        }
        throw new Error(message)
      }
      await import('/shop-view.js')
      document.querySelector('invoice-view')?.remove()
      window.scrollTo(0, 0)
      const shop = document.createElement('shop-view')
      shop.style.height = '560px'
      document.querySelector('main').append(shop)
      const root = shop.shadowRoot
      await until(() => root.querySelector('.products-grid') && root.querySelector('.products-scroll').scrollHeight >
        root.querySelector('.products-scroll').clientHeight, 'Shop toont geen scrollbare producten')
      const controls = root.querySelector('.controls')
      const filters = root.querySelector('#shop-filters')
      const toggle = root.querySelector('.filter-trigger')
      const search = root.querySelector('.search-input')
      const list = root.querySelector('.products-scroll')
      const height = controls.getBoundingClientRect().height
      const top = search.getBoundingClientRect().top
      assert(height < 80 && filters.hidden, 'Shopbediening moet compact en ingeklapt starten')
      toggle.click()
      await until(() => !filters.hidden && root.activeElement === filters.querySelector('select'), 'Filters openen niet met toetsenbordfocus')
      assert(controls.getBoundingClientRect().height === height, 'Filterpaneel mag de producten niet omlaag duwen')
      root.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await until(() => filters.hidden && root.activeElement === toggle, 'Escape moet de filters sluiten en focus teruggeven')
      list.scrollTop = 100
      assert(list.scrollTop > 0 && search.getBoundingClientRect().top === top, 'Enkel de producten mogen scrollen')
      shop.remove()
    })
  }
  console.log('Browser: mobiele breedte-audit op 320 en 390 px en compacte Shop op mobiel en desktop geslaagd.')
  console.log('Browser: planning bewaren en kopiëren, Mijn werkdag, materialen, offline herstel en klantafdruk geslaagd.')
} finally {
  if (chrome?.pid && chrome.exitCode === null && chrome.signalCode === null) {
    const stopped = once(chrome, 'exit')
    chrome.kill()
    await stopped
  }
  if (server.listening) await new Promise((resolve) => server.close(resolve))
  await rm(profile, { recursive: true, force: true })
}
