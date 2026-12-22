// ═════════════════ 𝐃𖭪𝐩 ᵈᵉᵛ 𝒁𝒆𝒂𝒏 — WhatsApp Ban Checker (Telegram bot) ═════════════════
// TELEGRAM
//   /start, /help, /menu   menu: photo + text + buttons in ONE message
//   ? +234xxxxxxxxxx        ban checker (multiple: ? +234xxxxxxxxxx, 55xxxxxxx)
//   +234xxxxxxxxxx          in a private chat you can just send the number (no ?)
//   /info  /id              bot info / your Telegram ID
//   /setversion X.X.X.X     (admins) WhatsApp version used by the checker (fixes "old_version")
//
// Install:  npm install
// Start:    BOT_TOKEN="123456:ABC..." ADMIN_IDS="123456789" node banchecker-telegram.js
'use strict'

const { Telegraf } = require('telegraf')
const core = require('./core')
const {
  MENU_PHOTO, TZ, fmtDT, errorReason, checkMulti, parseMulti,
  normalizePhone, MULTI_MAX, getWaVersion, setWaVersion, loadDeps, depsStatus
} = core

// ───────────────────────────── CONFIG ─────────────────────────────
const BOT_TOKEN = process.env.BOT_TOKEN || ''
// Allowed Telegram IDs, comma separated. Empty = everyone.
const ALLOWED_IDS = (process.env.ALLOWED_IDS || '').split(',').map(s => s.trim()).filter(Boolean)
// Admins who can use /setversion
const ADMIN_IDS = (process.env.ADMIN_IDS || '').split(',').map(s => s.trim()).filter(Boolean)

// Join gate: users must join this Telegram group/channel before using the bot.
// The bot must be ADMIN there. Set REQUIRED_CHAT="" to disable.
const REQUIRED_CHAT = process.env.REQUIRED_CHAT || '@Rimuru_Tech1'
const REQUIRED_LINK = process.env.REQUIRED_LINK || 'https://t.me/Rimuru_Tech1'
const GATE_RECHECK_MS = 60000

// ───────────────────────────── MESSAGE STYLE ─────────────────────────────
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const row = (label, value) => `▸ <b>${esc(label)}</b>  ${esc(value)}`
const BOT_NAME = '𝐃𖭪𝐩 ᵈᵉᵛ 𝒁𝒆𝒂𝒏'
const bq = (lines) => `<blockquote>${[].concat(lines).join('\n')}</blockquote>`
const ebq = (lines) => `<blockquote expandable>${[].concat(lines).join('\n')}</blockquote>`
const stamp = () => `<i>${BOT_NAME} · ${esc(fmtDT(new Date()))}</i>`
const card = (icon, title, subtitle, rows = []) => {
  const out = [`${icon} <b>${esc(title)}</b>`]
  if (subtitle) out.push(`<i>${esc(subtitle)}</i>`)
  if (rows.length) out.push('', bq(rows))
  return out.join('\n')
}
const HTML = { parse_mode: 'HTML' }
const say = (ctx, icon, title, subtitle, rows = []) => ctx.reply(card(icon, title, subtitle, rows), HTML)

// ───────────────────────────── RESULT TEXT ─────────────────────────────
const STATUS_LINE = {
  banned: ['🚫', 'BANNED'],
  active: ['✅', 'NOT BANNED'],
  blocked: ['⚠️', 'BLOCKED'],
  rate_limited: ['⏳', 'RATE LIMITED'],
  error: ['❌', 'ERROR']
}

function singleCard(r) {
  const [icon, label] = STATUS_LINE[r.status] || STATUS_LINE.error
  const out = [`${icon} <b><u>${esc(label)}</u></b>`, '<i>Ban check result</i>', '', `<code>${esc(r.number)}</code>`, '']
  const rows = []
  let detail = null
  if (r.status === 'banned') {
    const b = r.ban
    rows.push(row('Reason', b.violation.title))
    rows.push(row('Type', b.type === 'permanent' ? 'Permanent' : b.type === 'temporary' ? 'Temporary' : 'Unknown'))
    rows.push(row('Review', b.review))
    if (b.banDate) rows.push(row('Banned', fmtDT(b.banDate)))
    if (b.appealDate) rows.push(row('Appeal', fmtDT(b.appealDate)))
    detail = b.violation.description
  } else if (r.status === 'error') {
    rows.push(row('Detail', r.error || 'unknown error'))
  } else if (r.status === 'rate_limited') {
    rows.push(row('Info', 'Rate limited, try again in a moment'))
  } else if (r.status === 'blocked') {
    rows.push(row('Info', 'Blocked by a custom screen'))
  } else {
    rows.push(row('Status', 'No ban found on this number'))
  }
  out.push(bq(rows))
  if (detail) out.push(ebq([`<b>Detail</b>`, esc(detail)]))
  out.push('', stamp())
  return out.join('\n')
}

function multiCard(results) {
  const banned = results.filter(r => r.status === 'banned').length
  const clean = results.filter(r => r.status === 'active').length
  const other = results.length - banned - clean
  const lines = results.map(r => {
    const [icon, label] = STATUS_LINE[r.status] || STATUS_LINE.error
    const extra = r.status === 'banned' ? ` · ${r.ban.violation.title}` : ''
    return `${icon} <code>${esc(r.number)}</code>  ${esc(label)}${esc(extra)}`
  })
  return [
    `📋 <b><u>Results · ${results.length} numbers</u></b>`, '<i>Ban check result</i>', '',
    bq(lines), '',
    `<b>Banned</b> ${banned}  ·  <b>Clean</b> ${clean}  ·  <b>Other</b> ${other}`, '',
    stamp()
  ].join('\n')
}

function formatResults(results) {
  if (results.length === 1) return [singleCard(results[0])]
  const chunks = []
  for (let i = 0; i < results.length; i += 25) chunks.push(results.slice(i, i + 25))
  return chunks.map(c => multiCard(c))
}

// ───────────────────────────── MENU & INFO ─────────────────────────────
const menuText = () => [
  `🛡 <b>${BOT_NAME} · Ban Checker</b>`,
  '<i>Check if a WhatsApp number is banned.</i>',
  '',
  '🔎 <b>Check a number</b>',
  bq(['<code>? +234xxxxxxxxxx</code>', `<code>? +234xxxxxxxxxx, 55xxxxxxx</code>  <i>(up to ${MULTI_MAX})</i>`]),
  '<i>In private chat you can also just send the number.</i>',
  '',
  'ℹ️ <b>Commands</b>',
  ebq(['<code>/start</code>  menu', '<code>/info</code>  bot info', '<code>/id</code>  your Telegram ID'])
].join('\n')

const infoText = () => card('ℹ️', `${BOT_NAME} · Info`, 'Telegram bot to check if WhatsApp numbers are banned.', [
  row('Time zone', TZ),
  row('Check', '? +234xxxxxxxxxx'),
  row('Menu', '/start'),
  row('Your ID', '/id'),
  row('Version', getWaVersion())
])

const menuKeyboard = {
  reply_markup: { inline_keyboard: [[
    { text: 'ℹ️ Info', callback_data: 'info' },
    { text: '🆔 My ID', callback_data: 'myid' }
  ]] }
}

const isAdmin = (ctx) => ADMIN_IDS.includes(String(ctx.from?.id))
const recheckKb = (num) => ({ reply_markup: { inline_keyboard: [[{ text: '🔄 Recheck', callback_data: `rc:${num}` }]] } })

async function sendMenu(ctx) {
  try {
    return await ctx.replyWithPhoto(MENU_PHOTO, { caption: menuText(), ...HTML, ...menuKeyboard })
  } catch (e) {
    console.error('[menu photo]', e.message)
    return ctx.reply(menuText(), { ...HTML, ...menuKeyboard })
  }
}

async function replyResult(ctx, html, markup = {}) {
  try {
    if (html.length <= 1000) return await ctx.replyWithPhoto(MENU_PHOTO, { caption: html, ...HTML, ...markup })
    await ctx.replyWithPhoto(MENU_PHOTO)
  } catch (e) { console.error('[result photo]', e.message) }
  return ctx.reply(html, { ...HTML, ...markup })
}

// ───────────────────────────── BAN CHECK COMMAND ─────────────────────────────
const bg = (fn) => { Promise.resolve().then(fn).catch(e => console.error('[error]', e)) }

function cmdCheck(ctx, raw, silent = false) {
  const numbers = parseMulti(raw)
  if (!numbers.length) {
    if (silent) return
    return say(ctx, '⚠️', 'Usage', null, [
      row('Single', '? +234xxxxxxxxxx'),
      row('Multiple', '? +234xxxxxxxxxx, 55xxxxxxx')
    ])
  }
  if (numbers.length > MULTI_MAX) return say(ctx, '⚠️', 'Too many numbers', null, [row('Max', `${MULTI_MAX} per message`)])
  bg(async () => {
    try {
      if (numbers.length > 1) await say(ctx, '🔎', 'Checking', `${numbers.length} numbers…`)
      const res = await checkMulti(numbers)
      const msgs = formatResults(res)
      for (let i = 0; i < msgs.length; i++) {
        const last = i === msgs.length - 1
        await replyResult(ctx, msgs[i], last && res.length === 1 ? recheckKb(res[0].number) : {})
      }
    } catch (e) { await say(ctx, '❌', 'Error', null, [row('Detail', errorReason(e))]) }
  })
}

// ───────────────────────────── VERSION (admins) ─────────────────────────────
function cmdSetVersion(ctx, raw) {
  if (!isAdmin(ctx)) return say(ctx, '⛔', 'Denied', 'Only admins can use /setversion.')
  const v = String(raw || '').trim()
  if (!/^\d+(\.\d+){2,3}$/.test(v)) return say(ctx, 'ℹ️', 'WhatsApp version', null, [
    row('Current', getWaVersion()),
    row('Set', '/setversion 2.xx.xx.xx')
  ])
  setWaVersion(v)
  return say(ctx, '✅', 'Version updated', null, [row('Version', v)])
}

// ───────────────────────────── JOIN GATE ─────────────────────────────
const GATE_TEXT = card('🔒', 'Access required', 'Join our Telegram group to use the bot.', [
  'Tap <b>Join Telegram</b>, then press <b>✅ I joined</b>.'
])
const gateKeyboard = () => ({ reply_markup: { inline_keyboard: [
  [{ text: '📢 Join Telegram', url: REQUIRED_LINK }],
  [{ text: '✅ I joined', callback_data: 'gate_verify' }]
] } })
const gateCache = new Map()

async function inRequiredChat(ctx) {
  const id = String(ctx.from?.id)
  const c = gateCache.get(id)
  if (c && Date.now() - c.t < GATE_RECHECK_MS) return c.ok
  let ok = false
  try {
    const m = await ctx.telegram.getChatMember(REQUIRED_CHAT, ctx.from.id)
    ok = ['creator', 'administrator', 'member', 'restricted'].includes(m.status)
  } catch (e) { console.error('[gate] getChatMember:', e.message) }
  gateCache.set(id, { t: Date.now(), ok })
  return ok
}

function installGate(bot) {
  bot.action('gate_verify', async (ctx) => {
    gateCache.delete(String(ctx.from.id))
    if (!(await inRequiredChat(ctx))) return ctx.answerCbQuery('❌ Join the Telegram group first', { show_alert: true })
    await ctx.answerCbQuery('✅ Verified')
    try { await ctx.deleteMessage() } catch {}
    return sendMenu(ctx)
  })

  bot.use(async (ctx, next) => {
    if (!REQUIRED_CHAT) return next()
    if (ctx.chat?.type !== 'private') return next()
    if (!ctx.from || isAdmin(ctx)) return next()
    if (await inRequiredChat(ctx)) return next()
    if (ctx.callbackQuery) return ctx.answerCbQuery('🔒 Join the group first', { show_alert: true }).catch(() => {})
    return ctx.reply(GATE_TEXT, { ...HTML, ...gateKeyboard() })
  })
}

// ───────────────────────────── BOT ─────────────────────────────
function buildBot() {
  const bot = new Telegraf(BOT_TOKEN)

  bot.command('id', (ctx) => say(ctx, '🆔', 'Your ID', null, [row('Telegram ID', String(ctx.from.id))]))

  installGate(bot)

  bot.use((ctx, next) => {
    if (!ALLOWED_IDS.length || ALLOWED_IDS.includes(String(ctx.from?.id))) return next()
    if (ctx.callbackQuery) return ctx.answerCbQuery('⛔ Not authorized', { show_alert: true }).catch(() => {})
    return say(ctx, '⛔', 'Denied', 'You are not authorized to use this bot.')
  })

  bot.action(/^rc:(\+\d{7,15})$/, async (ctx) => {
    const num = ctx.match[1]
    await ctx.answerCbQuery('🔄 Checking...').catch(() => {})
    try {
      const [r] = await checkMulti([num])
      const html = formatResults([r])[0]
      const opts = { ...HTML, ...recheckKb(num) }
      if (ctx.callbackQuery.message.photo) await ctx.editMessageCaption(html, opts)
      else await ctx.editMessageText(html, opts)
    } catch (e) {
      if (/not modified/i.test(e.message || '')) return ctx.answerCbQuery('✅ No changes').catch(() => {})
      console.error('[recheck]', e.message)
    }
  })

  bot.action('info', (ctx) => ctx.answerCbQuery().then(() => ctx.reply(infoText(), HTML)).catch(() => {}))
  bot.action('myid', (ctx) => ctx.answerCbQuery().then(() => say(ctx, '🆔', 'Your ID', null, [row('Telegram ID', String(ctx.from.id))])).catch(() => {}))

  bot.start(sendMenu)
  bot.help(sendMenu)
  bot.command('menu', sendMenu)
  bot.command('info', (ctx) => ctx.reply(infoText(), HTML))
  bot.command('setversion', (ctx) => cmdSetVersion(ctx, ctx.message.text.replace(/^\/\S+\s*/, '')))

  bot.hears(/^\?\s*([\s\S]+)$/, (ctx) => cmdCheck(ctx, ctx.match[1]))

  bot.on('text', (ctx, next) => {
    const t = ctx.message.text.trim()
    if (ctx.chat?.type === 'private' && !t.startsWith('/') && /^\+?[\d\s().,;-]+$/.test(t)) {
      return cmdCheck(ctx, t, true)
    }
    return next()
  })

  bot.catch((err) => console.error('[bot]', err))
  return bot
}

async function start() {
  if (!BOT_TOKEN) {
    console.error('❌ Missing token. Start with:  BOT_TOKEN="123456:ABC..." node banchecker-telegram.js')
    process.exit(1)
  }
  await loadDeps()
  const deps = depsStatus()
  if (!deps.phone) console.log('⚠️  libphonenumber-js is missing  →  npm install')
  if (!deps.creds) console.log('⚠️  plogme is missing  →  npm install')
  if (!ADMIN_IDS.length) console.log('⚠️  ADMIN_IDS is empty: nobody can use /setversion')
  console.log(`📱 WhatsApp version: ${getWaVersion()}`)
  console.log(`🕒 Time zone: ${TZ}`)
  const bot = buildBot()
  try {
    const me = await bot.telegram.getMe()
    console.log(`✅ Bot started as @${me.username}`)
    if (REQUIRED_CHAT) {
      try {
        const mm = await bot.telegram.getChatMember(REQUIRED_CHAT, me.id)
        if (!['administrator', 'creator'].includes(mm.status)) console.log(`⚠️  the bot is NOT admin in ${REQUIRED_CHAT}: the gate will block everybody`)
      } catch (e) { console.log(`⚠️  gate: cannot read ${REQUIRED_CHAT} (${e.message})`) }
    }
    await bot.telegram.setMyCommands([
      { command: 'start', description: 'Show the menu' },
      { command: 'info', description: 'Bot info' },
      { command: 'id', description: 'Show your Telegram ID' }
    ])
  } catch (e) {
    console.error('❌ Invalid token or Telegram unreachable:', e.message)
    process.exit(1)
  }
  process.once('SIGINT', () => bot.stop('SIGINT'))
  process.once('SIGTERM', () => bot.stop('SIGTERM'))
  process.on('unhandledRejection', (e) => console.error('[unhandled]', e))
  bot.launch()
}

if (require.main === module) start()
module.exports = { normalizePhone, formatResults, parseMulti }
