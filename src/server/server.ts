import pubsub from './helpers/pubsub.js'
import Koa from 'koa'
import http from 'http'
import { dirname, resolve } from 'path'
import { fileURLToPath } from 'url'
import { WebSocketServer } from 'ws'
// external middleware
import statickoa from 'koa-static'
import cors from '@koa/cors'
import { bodyParser } from '@koa/bodyparser'
// internal middleware
import { isAuthenticated, isWebSocketAuthenticated } from './middleware/is-authenticated.js'
// routes
import companies from './routes/companies.js'
import invoices from './routes/invoices.js'
import job from './routes/job.js'
import jobs from './routes/jobs.js'
import users from './routes/users.js'
import roles from './routes/roles.js'
import register from './routes/register.js'
import places from './routes/places.js'
import settings from './routes/settings.js'
import isUser from './middleware/is-user.js'
import handshake from './routes/handshake.js'
import hours from './routes/hours.js'
import contact from './routes/contact.js'
import invoice from './routes/invoice.js'
import media, { publicMedia } from './routes/media.js'
import shop, { publicShopImages } from './routes/shop.js'
import timeline from './routes/timeline.js'
import planning from './routes/planning.js'
import notifications from './routes/notifications.js'
import quotes from './routes/quotes.js'
import backups from './routes/backups.js'
import search from './routes/search.js'
import control from './routes/control.js'
import reports from './routes/reports.js'
import { startAutomaticBackups } from './helpers/backups.js'
import { resumePlanningNotifications } from './helpers/planning-notifications.js'
import { handleWebSocketConnection } from './helpers/websocket.js'
import { readDescoCatalog } from './helpers/desco.js'
import { readAlelekCatalog } from './helpers/alelek.js'
import { warmShopSearchIndex } from './helpers/shop-search-index.js'
import { databasePath, databaseRoot } from './helpers/paths.js'
import { restoreGuard } from './helpers/restore-guard.js'
import { config } from './helpers/config.js'
import { users as registeredUsers } from './database/database.js'
import { googleClientId, verifyToken } from './helpers/auth.js'
import { parseCadleOidcConfig } from './helpers/cadle-oidc-config.js'

const api = new Koa()
// Resolve public files from the emitted server bundle, never from process.cwd().
// Services such as systemd commonly start Node from / or another working directory.
const applicationRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const publicRoot = resolve(applicationRoot, 'www')

// Route OIDC before Keepit's permissive API CORS and body parser.
const cadleOidc = parseCadleOidcConfig(config.oidc)
if (cadleOidc) {
  const { createCadleOidc } = await import('./helpers/cadle-oidc.js')
  api.use(await createCadleOidc(cadleOidc, {
    directory: databasePath('oidc'),
    googleClientId,
    verifyCredential: verifyToken,
    isActiveAccount: id => Object.hasOwn(registeredUsers, id) && registeredUsers[id].invited !== true
  }))
}

api.use(
  cors({
    origin: '*' // Allow all origins
  })
)
// static files server
api.use(async (ctx, next) => {
  if (['/', '/index.html', '/service-worker.js'].includes(ctx.path)) ctx.set('Cache-Control', 'no-cache')
  await next()
})
api.use(statickoa(publicRoot))

// A missing production frontend used to fall through to authentication and
// misleadingly return { error: 'Unauthorized' } for the public root URL.
api.use(async (ctx, next) => {
  if (ctx.method === 'GET' && ctx.path === '/') {
    ctx.status = 503
    ctx.body = {
      error: 'Frontend build unavailable',
      recovery: 'Start Keepit with npm start so the production build can be prepared.'
    }
    return
  }
  await next()
})

// middleware
api.use(bodyParser({ jsonLimit: '25mb' }))

api.use(async (ctx, next) => {
  if (!/^\/api(?:\/|$)/i.test(ctx.path) || (ctx.method === 'POST' && /^\/api\/backups\/restore\/?$/i.test(ctx.path))) {
    return next()
  }
  const leave = restoreGuard.enterRequest()
  if (!leave) {
    ctx.status = 503
    ctx.set('Retry-After', '5')
    ctx.body = { error: 'Keepit herstelt een back-up. Probeer het zo opnieuw.' }
    return
  }
  try {
    await next()
  } finally {
    leave()
  }
})

// contact form
api.use(contact)
api.use(publicMedia)
api.use(publicShopImages)

// internal middleware
// set/check the user id & see if the user is authenticated
api.use(isAuthenticated)

// this middleware is used to check if the user is registered
api.use(handshake)

// this middleware is used to register the user after authentication
api.use(register)

// Reverse geocoding is also needed while an invited employee is completing
// registration, so it must be available before the registered-user guard.
api.use(places)
api.use(settings)

// everything after this point requires a user account
api.use(isUser)

// main routes
api.use(hours)
api.use(timeline)
api.use(planning)
api.use(notifications)
api.use(quotes)
api.use(backups)
api.use(search)
api.use(control)
api.use(reports)
api.use(users)
api.use(roles)
api.use(companies)
api.use(invoices)
api.use(media)
api.use(invoice)
api.use(jobs)
api.use(job)
api.use(shop)

// create a native HTTP server so we can attach a WebSocket server to it
const server = http.createServer(api.callback())

// WebSocket server on the same HTTP server, mounted at /ws
const wss = new WebSocketServer({ server, path: '/ws' })

wss.on('connection', async (socket, req) => {
  handleWebSocketConnection(socket, req)
})

wss.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE') return
  console.error('WebSocket server error:', error.message)
})

const DEFAULT_PORT = 5678

const resolveStartPort = (): number => {
  const envPort = Number(process.env.PORT)
  if (Number.isInteger(envPort) && envPort > 0) return envPort
  return DEFAULT_PORT
}

const startServer = async (): Promise<void> => {
  const port = resolveStartPort()

  console.log(`Keepit data directory: ${databaseRoot}`)

  await new Promise<void>((resolvePromise, rejectPromise) => {
    const onError = (error: NodeJS.ErrnoException) => {
      server.off('listening', onListening)
      if (error.code === 'EADDRINUSE') {
        rejectPromise(new Error(`Poort ${port} is al in gebruik. Stop de oude Keepit/PM2-instantie voordat je opnieuw start.`))
        return
      }
      rejectPromise(error)
    }
    const onListening = () => {
      server.off('error', onError)
      resolvePromise()
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port)
  })

  try {
    resumePlanningNotifications()
    await startAutomaticBackups()
  } catch (error) {
    console.error('Backup initialization failed:', error instanceof Error ? error.message : String(error))
  }

  const [descoCatalog, alelekCatalog] = await Promise.all([readDescoCatalog(), readAlelekCatalog()])
  try {
    await warmShopSearchIndex([
      { source: 'desco', updatedAt: descoCatalog.updatedAt, items: descoCatalog.items },
      { source: 'alelek', updatedAt: alelekCatalog.updatedAt, items: alelekCatalog.items }
    ])
  } catch (error) {
    console.error('Shop search index warmup failed:', error instanceof Error ? error.message : String(error))
  }

  console.log(`Server (HTTP + WS) is running on http://localhost:${port}`)
}

startServer().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  console.error('Failed to start server:', message)
  process.exit(1)
})
