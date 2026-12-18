import type { Context, Next } from 'koa'
import { hasRole } from './roles.js'

export async function requireAdmin(ctx: Context, next: Next) {
  if (!hasRole(ctx.state.userid, 'admin')) {
    ctx.status = 403
    ctx.body = { error: 'Je hebt geen beheerdersrechten voor deze actie.' }
    return
  }
  await next()
}
