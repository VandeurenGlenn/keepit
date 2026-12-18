import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import ts from 'typescript'

// Keep production's .js import specifiers while exercising the actual Koa handlers
// directly against disposable data, without a network listener or provider credentials.
const loader = registerHooks({
  resolve(specifier, context, next) {
    try { return next(specifier, context) }
    catch (error) {
      if (error.code !== 'ERR_MODULE_NOT_FOUND' || !specifier.startsWith('.') || !specifier.endsWith('.js') ||
        !context.parentURL?.startsWith(new URL('../', import.meta.url).href)) throw error
      return next(specifier.slice(0, -3) + '.ts', context)
    }
  },
  load(url, context, next) {
    const result = next(url, context)
    if (!url.startsWith(new URL('../', import.meta.url).href) || !url.endsWith('.ts')) return result
    return {
      format: 'module',
      source: ts.transpileModule(String(result.source), {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
      }).outputText
    }
  }
})

test('planning, registratie en administratie op een aparte databank', async (t) => {
  const previousDirectory = process.cwd()
  const root = await mkdtemp(join(tmpdir(), 'keepit-workflow-'))
  process.chdir(root)
  process.env.KEEPIT_DATA_DIR = root
  process.env.KEEPIT_PLANNING_NOTIFICATION_DELAY_MS = '600000'
  delete process.env.KEEPIT_GOOGLE_PLACES_API_KEY
  await writeFile(join(root, 'server.config.json'), JSON.stringify({ email: { auth: { user: 'test', pass: 'test' } } }))
  let clearNotifications
  t.after(async () => {
    clearNotifications?.()
    loader.deregister()
    process.chdir(previousDirectory)
    await rm(root, { recursive: true, force: true })
  })
  const db = await import('../server/database/database.ts')
  const planningNotifications = await import('../server/helpers/planning-notifications.ts')
  clearNotifications = planningNotifications.clearScheduledPlanningNotifications

  const routes = await Promise.all(['planning', 'job', 'jobs', 'companies', 'hours', 'quotes', 'invoice', 'invoices'].map(async (name) =>
    (await import(`../server/routes/${name}.ts`)).default
  ))
  const request = async (method, path, body, actor = 'admin', query = {}) => {
    const ctx = { method, path, url: path, request: { body }, query, state: { userid: actor }, set() {} }
    let chain = () => Promise.resolve()
    for (const route of [...routes].reverse()) {
      const next = chain
      chain = () => route(ctx, next)
    }
    await chain()
    return { status: ctx.status ?? (ctx.body === undefined ? 404 : 200), body: structuredClone(ctx.body) }
  }
  const now = new Date().toISOString()
  const place = { id: 'local', formattedAddress: 'Testwerf', location: { latitude: 50, longitude: 4 } }
  db.jobs.job = { name: 'Werf', place, createdAt: now, updatedAt: now, materials: [{ name: 'Kabel', quantity: 10, unitPrice: 3 }], materialDiscountPercent: 10 }
  db.companies.customer = { name: 'Klant', place, createdAt: now, updatedAt: now }
  db.users.admin = { name: 'Beheerder', roles: ['admin'], preferences: { planningEmailNotifications: false } }
  db.users.worker = { name: 'Medewerker', roles: ['user'], preferences: { planningEmailNotifications: false } }
  db.users.other = { name: 'Andere medewerker', roles: ['user'], preferences: { planningEmailNotifications: false } }

  await t.test('gps-punt is geldig voor een werf, maar niet als klant- of factuuradres', async () => {
    const gps = { id: 'gps-point:50, 4', location: { latitude: 50, longitude: 4 } }
    const invalid = { ...gps, location: { latitude: 91, longitude: 4 } }
    assert.equal((await request('POST', '/api/jobs', { name: 'Werf zonder adres', place: invalid })).status, 400)
    const created = await request('POST', '/api/jobs', { name: 'Werf zonder adres', place: gps })
    assert.equal(created.status, 201)
    assert.deepEqual(created.body.content.place.location, gps.location)
    assert.match(created.body.content.place.formattedAddress, /^Gps-punt/)
    const jobPath = '/api/job/' + created.body.uuid
    assert.equal((await request('PATCH', jobPath, { place: invalid })).status, 400)
    const moved = { ...gps, location: { latitude: 51, longitude: 4 } }
    assert.equal((await request('PATCH', jobPath, { place: moved })).status, 200)
    assert.deepEqual(db.jobs[created.body.uuid].place.location, moved.location)
    assert.equal((await request('POST', '/api/companies', { name: 'Klant', place: created.body.content.place })).status, 400)
    assert.equal((await request('PATCH', '/api/companies/customer', { place: created.body.content.place })).status, 400)
    db.companies.noAddress = { ...db.companies.customer, place: undefined }
    const invoice = { name: 'Factuur', description: 'Werk', invoiceImages: [], company: 'noAddress', job: created.body.uuid, user: 'admin' }
    const noAddress = await request('POST', '/api/invoices', invoice)
    assert.equal(noAddress.status, 400)
    assert.match(noAddress.body.error, /adres.*klantenfiche/)
    db.companies.noAddress.place = created.body.content.place
    assert.equal((await request('POST', '/api/invoices', invoice)).status, 400)
    delete db.companies.noAddress
  })

  await t.test('medewerker kan eigen werktijd zien, maar geen financiële gegevens of werkuren van collega’s', async () => {
    for (const path of ['/api/invoices', '/api/quotes', '/api/invoice/a', '/api/invoice/a/attachment/0', '/api/invoices/billable/job']) {
      assert.equal((await request('GET', path, undefined, 'worker')).status, 403, path)
    }
    assert.equal((await request('GET', '/api/invoices/materials', undefined, 'worker')).status, 200)
    assert.equal((await request('GET', '/api/hours/job/job', undefined, 'worker', { billableOnly: 'true' })).status, 403)
  })

  await t.test('bewaren en opnieuw proberen maakt één planning, en wijzigingsmeldingen hervatten vanaf schijf', async () => {
    const requestId = crypto.randomUUID()
    const input = {
      requestId, jobId: 'job', userIds: ['worker'],
      start: new Date(Date.now() + 86_400_000).toISOString(),
      end: new Date(Date.now() + 90_000_000).toISOString()
    }
    assert.equal((await request('POST', '/api/planning', input, 'worker')).status, 403)
    assert.equal((await request('POST', '/api/planning', input)).status, 201)
    assert.equal((await request('POST', '/api/planning', input)).body.id, requestId)
    assert.equal(Object.keys(db.planning).length, 1)
    const query = { from: now, to: input.end }
    assert.equal((await request('GET', '/api/planning', undefined, 'other', query)).body.length, 0)
    assert.equal((await request('GET', '/api/planning', undefined, 'worker', query)).body.length, 1)
    assert.equal((await request('DELETE', `/api/planning/${requestId}`, undefined, 'worker')).status, 403)
    const waitFor = async (condition) => {
      for (let i = 0; i < 80 && !condition(); i++) await delay(15)
      assert.ok(condition(), 'de melding moet verwerkt zijn')
    }
    await waitFor(() => db.notifications.worker?.length === 1 && !db.planning[requestId].pendingNotification)
    assert.equal((await request('PATCH', `/api/planning/${requestId}`, { notes: 'Nieuwe instructie' })).status, 200)
    planningNotifications.clearScheduledPlanningNotifications()
    const stored = JSON.parse(await readFile(join(root, 'planning.json'), 'utf8'))
    assert.equal(stored[requestId].pendingNotification.previous.id, requestId)
    stored[requestId].pendingNotification.dueAt = Date.now()
    db.planning[requestId] = stored[requestId]
    planningNotifications.resumePlanningNotifications()
    await waitFor(() => db.notifications.worker?.length === 2 && !db.planning[requestId].pendingNotification)
    assert.equal(db.notifications.worker.at(-1).type, 'planning-updated')
  })

  await t.test('uren offline herhalen, offerte omzetten en enkel gekozen prestaties factureren', async () => {
    const start = Date.now() - 10_800_000
    const locations = { latitude: 50, longitude: 4, accuracy: 10, capturedAt: start }
    const checkin = { job: 'job', checkin: start, source: 'offline-sync', clientRequestId: crypto.randomUUID(), location: locations }
    const open = await request('POST', '/api/hours/checkin', checkin, 'worker')
    assert.equal(open.status, 200)
    assert.equal((await request('POST', '/api/hours/checkin', checkin, 'worker')).body.id, open.body.id)
    const checkout = { job: 'job', checkout: start + 3_600_000, prestationId: open.body.id, clientRequestId: crypto.randomUUID() }
    assert.equal((await request('POST', '/api/hours/checkout', checkout, 'worker')).status, 200)
    assert.equal((await request('POST', '/api/hours/checkout', checkout, 'worker')).status, 200)
    assert.deepEqual((await request('GET', '/api/hours/job/job', undefined, 'other')).body, {})
    assert.ok((await request('GET', '/api/hours/job/job', undefined, 'worker')).body.worker[0].checkinLocation)

    db.quotes.quote = { id: 'quote', jobId: 'job', name: 'Materiaalofferte', status: 'draft', materials: [], createdAt: now, updatedAt: now }
    const quote = { quoteId: 'quote', company: 'customer' }
    assert.equal((await request('POST', '/api/invoices', quote)).status, 409)
    db.quotes.quote.status = 'approved'
    const converted = await request('POST', '/api/invoices', quote)
    assert.deepEqual(converted.body.content.hours, [])
    assert.equal((await request('POST', '/api/invoices', quote)).body.uuid, converted.body.uuid)
    assert.equal(db.hours.worker[open.body.id].invoiceId, undefined)

    db.hours.worker.later = { ...db.hours.worker[open.body.id], checkin: start + 3_600_000, checkout: start + 7_200_000 }
    const selected = { userId: 'worker', id: open.body.id, checkin: start, checkout: checkout.checkout, duration: 3_600_000 }
    const input = { name: 'Tussenfactuur', description: 'Werk', invoiceImages: [], company: 'customer', job: 'job',
      user: 'admin', kind: 'interim', hourlyRate: 60, materials: [{ name: 'Kabel', quantity: 3, unitPrice: 3 }] }
    assert.equal((await request('POST', '/api/invoices', { ...input, hourSelection: [{ ...selected, duration: 0 }] })).status, 409)
    const invoice = await request('POST', '/api/invoices', { ...input, hourSelection: [selected] })
    assert.equal(invoice.body.content.laborAmount, 60)
    assert.equal(db.hours.worker[open.body.id].invoiceId, invoice.body.uuid)
    assert.equal(db.hours.worker.later.invoiceId, undefined)
    const url = `/api/invoice/${invoice.body.uuid}`
    const edited = await request('PATCH', url, { materials: [{ name: 'Kabel', quantity: 4, unitPrice: 3 }] })
    assert.equal(edited.body.content.jobMaterialDiscountAmount, 1.2)
    assert.equal((await request('PATCH', url, { status: 'finalized' })).status, 200)
    assert.equal((await request('PATCH', url, { materials: [] })).status, 409)
  })

  await t.test('facturatiecheck signaleert oude nulbedragen zonder facturen of registraties te wijzigen', async () => {
    const closed = { jobId: 'job', checkin: 100, checkout: 3_600_100, duration: 3_600_000 }
    db.hours.other = { legacy: closed, free: { ...closed, invoiceId: 'free' }, open: { ...closed, checkout: undefined } }
    const snapshot = (prestatieId) => [{ userId: 'other', prestationIds: [prestatieId], totalDuration: 3_600_000 }]
    db.invoices.legacy = { job: 'job', name: 'Oude offertefactuur', createdAt: now, hours: snapshot('legacy') }
    db.invoices.free = { job: 'job', name: 'Nul bewust gekozen', createdAt: now, hours: snapshot('free'), hourlyRate: 0 }
    const before = JSON.stringify([db.invoices, db.hours])
    assert.equal((await request('GET', '/api/job/job/billing-review', undefined, 'worker')).status, 403)
    const review = (await request('GET', '/api/job/job/billing-review')).body
    assert.deepEqual(review.hours, { registeredMs: 14_400_000, invoicedMs: 10_800_000, remainingMs: 3_600_000, openCount: 1 })
    assert.equal(review.materials.remainingCount, 1)
    assert.deepEqual(review.warnings.map((row) => row.invoiceId), ['legacy'])
    const billable = await request('GET', '/api/hours/job/job', undefined, 'admin', { billableOnly: 'true' })
    assert.equal(billable.body.other, undefined, 'Ook een oudere factuursnapshot zonder markering blijft gefactureerd')
    assert.equal(JSON.stringify([db.invoices, db.hours]), before)
  })
})
