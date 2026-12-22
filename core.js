// ═════════════════ 𝐃𖭪𝐩 ᵈᵉᵛ 𝒁𝒆𝒂𝒏 — shared core (WhatsApp ban checker) ═════════════════
// Used by the Telegram bot (banchecker-telegram.js).
'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

// Menu photo (used by the Telegram menu and check results)
const MENU_PHOTO = 'https://i.ibb.co/jPS64DWL/9fe3ce68b0a591d4a8c9dc42ad344758.jpg'

// Timezone used for ban dates: Nigeria (Lagos, WAT, UTC+1)
const TZ = 'Africa/Lagos'
const COUNTRY_CODE_NG = '234'

const DATA_DIR = process.env.DATA_DIR || __dirname
try { fs.mkdirSync(DATA_DIR, { recursive: true }) } catch {}
const dataPath = (f) => path.join(DATA_DIR, f)

// reads a JSON file; if it is missing/corrupted it tries the .bak copy, then the fallback
function loadJSON(file, fallback) {
  for (const f of [file, file + '.bak']) {
    try { return JSON.parse(fs.readFileSync(f, 'utf8')) }
    catch (e) { if (e.code !== 'ENOENT') console.error('[load]', f, e.message) }
  }
  return fallback
}
// writes to a temp file first, keeps a .bak of the previous version, then swaps
function saveJSON(file, data) {
  const tmp = file + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(data))
  try { if (fs.existsSync(file)) fs.copyFileSync(file, file + '.bak') } catch {}
  fs.renameSync(tmp, file)
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms))

// ───────────────────────────── DEPENDENCIES ─────────────────────────────
// initAuthCreds comes from plogme (the Baileys fork); @whiskeysockets/baileys is only a fallback if installed.
let parsePhone = null
let initCreds = null
async function loadDeps() {
  try { parsePhone = require('libphonenumber-js').parsePhoneNumberWithError } catch {}
  for (const name of ['plogme', '@whiskeysockets/baileys']) {
    if (initCreds) break
    try { const m = await import(name); initCreds = m.initAuthCreds || m.default?.initAuthCreds || null } catch {}
  }
}
const depsStatus = () => ({ phone: !!parsePhone, creds: !!initCreds })

// ───────────────────────────── DATES (Lagos time) ─────────────────────────────
const lagosFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hour12: false
})
const fmtDT = (d) => d ? `${lagosFmt.format(d).replace(',', '')} WAT` : null

// ───────────────────────────── WHATSAPP CHECKER ─────────────────────────────
// WhatsApp version used in the requests. If WhatsApp answers "old_version", update it with /setversion.
// The value is saved in wa_version.json and survives restarts.
const VERSION_FILE = dataPath('wa_version.json')
let WA_VERSION = loadJSON(VERSION_FILE, {}).version || process.env.WA_VERSION || '2.26.32.84'
let MOBILE_TOKEN, MOBILE_UA
const applyVersion = (v) => {
  WA_VERSION = v
  MOBILE_TOKEN = Buffer.from(`0a1mLfGUIBVrMKF1RdvLI5lkRBvof6vn0fD2QRSM${crypto.createHash('md5').update(v).digest('hex')}`)
  MOBILE_UA = `WhatsApp/${v} Android/14 Device/Samsung-SM-S911B`
}
applyVersion(WA_VERSION)
const REG_ENDPOINT = 'https://v.whatsapp.net/v2'
const GQL_ENDPOINT = 'https://graph.whatsapp.com/graphql'
const GQL_ACCESS_TOKEN = 'WA|1015890928915437|3201f239340c1c8ec6262a6dad04200e'
const GQL_BAN_STATUS_DOC_ID = '25573756098908502'

const MULTI_DELAY_MS = 1000
const MULTI_CONCURRENCY = 3
const MULTI_MAX = 30

const APPEAL_INFO = {
  NO_APPEAL_OPENED: { review: 'available', banType: 'temporary' },
  APPEAL_OPENED: { review: 'appeal sent, waiting', banType: 'temporary' },
  IN_REVIEW: { review: 'in review', banType: 'temporary' },
  UNBANNED: { review: 'unbanned', banType: null },
  BANNED: { review: 'appeal rejected', banType: 'permanent' }
}
const SPAM = ['Spam', 'Unwanted bulk or promotional messages.']
const VIOLATIONS = {
  1: SPAM,
  2: ['Suspicious activity', 'Abnormal account behavior, e.g. sending messages too fast.'],
  3: ['Harassment / abuse', 'Harassment, threats or abusive behavior toward other users.'],
  4: ['Inappropriate content', 'Content against WhatsApp rules.'],
  5: ['Scam', 'Scam, phishing or deceiving other users.'],
  6: ['Illegal activity', 'Use tied to illegal offers or actions.'],
  7: ['Impersonation', 'Impersonating a person or an organization.'],
  8: ['Child safety', 'Violation of child protection rules.'],
  9: ['Violence / safety', 'Threats of violence or dangerous behavior.'],
  10: ['Unofficial apps / mods', 'Use of GBWhatsApp, mods or other unofficial clients.'],
  11: ['Multiple accounts / abuse', 'Abusive creation or use of multiple accounts.'],
  12: ['Automation', 'Bot/script behavior or heavily automated messages.'],
  13: ['Privacy', 'Violation of the privacy rules of other users.'],
  14: ['Terms of service / automation', 'Typical of bots, mass sending, unofficial clients or other ToS violations.'],
  15: ['Repeated violation', 'New violation after a previous enforcement.']
}
const appealInfo = (st) => {
  if (!st) return { review: 'unavailable', banType: null }
  return APPEAL_INFO[st] || { review: String(st).toLowerCase().replace(/_/g, ' '), banType: st === 'BANNED' ? 'permanent' : 'temporary' }
}
// codes WhatsApp does not publish are shown as Spam
const violationInfo = (v) => {
  if (v === null || v === undefined || v === '') return { code: null, title: 'Unknown', description: 'WhatsApp did not give a reason.' }
  const code = String(v).trim(); const i = VIOLATIONS[Number(code)] || SPAM
  return { code, title: i[0], description: i[1] }
}

const urlencode = (s) => s.replace(/-/g, '%2d').replace(/_/g, '%5f').replace(/~/g, '%7e')
const toUrlHex = (buf) => { let id = ''; for (const x of buf) id += `%${x.toString(16).padStart(2, '0')}`; return id }

function createCreds() {
  const creds = initCreds()
  return {
    ...creds,
    deviceId: Buffer.from(crypto.randomUUID().replace(/-/g, ''), 'hex').toString('base64url'),
    phoneId: crypto.randomUUID(),
    identityId: crypto.randomBytes(20),
    backupToken: crypto.randomBytes(20)
  }
}

function registrationParams(p) {
  const eRegid = Buffer.alloc(4); eRegid.writeInt32BE(p.registrationId)
  const cc = String(p.phoneNumberCountryCode).replace('+', '').trim()
  const national = String(p.phoneNumberNationalNumber).replace(/[/\-\s)(]/g, '').trim()
  return {
    cc, in: national, Rc: '0', lg: 'en', lc: 'NG', mistyped: '6',
    authkey: Buffer.from(p.noiseKey.public).toString('base64url'),
    e_regid: eRegid.toString('base64url'),
    e_keytype: 'BQ',
    e_ident: Buffer.from(p.signedIdentityKey.public).toString('base64url'),
    e_skey_id: 'AAAA',
    e_skey_val: Buffer.from(p.signedPreKey.keyPair.public).toString('base64url'),
    e_skey_sig: Buffer.from(p.signedPreKey.signature).toString('base64url'),
    fdid: p.phoneId,
    network_ratio_type: '1',
    expid: p.deviceId,
    simnum: '1',
    hasinrc: '1',
    pid: Math.floor(Math.random() * 1000).toString(),
    id: toUrlHex(p.identityId),
    backup_token: toUrlHex(p.backupToken),
    token: crypto.createHash('md5').update(Buffer.concat([MOBILE_TOKEN, Buffer.from(national)])).digest('hex')
  }
}

async function mobileFetch(pathUrl, params) {
  const parts = []
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined) parts.push(`${k}=${urlencode(String(v))}`)
  const r = await fetch(`${REG_ENDPOINT}${pathUrl}?${parts.join('&')}`, { headers: { 'User-Agent': MOBILE_UA } })
  let json
  try { json = await r.json() } catch { throw { reason: 'invalid_response' } }
  if (r.status > 300 || json.reason) throw json
  if (json.status && !['ok', 'sent'].includes(json.status)) throw json
  return json
}

async function getBanDetails(token) {
  const r = await fetch(GQL_ENDPOINT, {
    method: 'POST',
    headers: { 'User-Agent': MOBILE_UA, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      variables: JSON.stringify({ app_id: 'dev.app.id', request_token: token }),
      access_token: GQL_ACCESS_TOKEN,
      doc_id: GQL_BAN_STATUS_DOC_ID,
      lang: 'en_NG'
    })
  })
  const data = await r.json()
  if (data?.errors?.length) throw new Error(data.errors[0].summary || data.errors[0].message || 'GraphQL error')
  return data?.data?.whatsapp_support_ban_appeal_status || null
}

// "+234 803 123 4567" / "08031234567" / "2348031234567" -> "+2348031234567" (null if invalid)
function normalizePhone(input) {
  let n = String(input || '').trim()
  if (n.includes('@')) n = n.split('@')[0]
  if (n.includes(':')) n = n.split(':')[0]
  let d = n.replace(/\D/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  // Nigerian local format: 080xxxxxxxx -> 23480xxxxxxxx (leading 0 replaced by 234)
  if (d.length === 11 && d.startsWith('0')) d = COUNTRY_CODE_NG + d.slice(1)
  return d.length >= 7 ? '+' + d : null
}

async function checkStatus(number) {
  if (!parsePhone) throw new Error('libphonenumber-js is missing: run npm install')
  if (!initCreds) throw new Error('initAuthCreds not found: run npm install')
  let parsed
  try { parsed = parsePhone(number) } catch { throw new Error('invalid number') }
  const creds = createCreds()
  try {
    await mobileFetch('/exist', registrationParams({ ...creds, phoneNumberCountryCode: parsed.countryCallingCode, phoneNumberNationalNumber: parsed.nationalNumber }))
    return { number, status: 'active' }
  } catch (err) {
    if (err?.appeal_token) {
      let det = null
      try { det = await getBanDetails(err.appeal_token) } catch {}
      const st = det?.status || null
      const ai = appealInfo(st)
      const v = violationInfo(err.violation_type)
      return {
        number, status: 'banned',
        ban: {
          type: det ? ai.banType : null,
          violation: v,
          review: ai.review,
          banDate: det?.ban_time ? new Date(det.ban_time * 1000) : null,
          appealDate: det?.appeal_creation_time ? new Date(det.appeal_creation_time * 1000) : null
        }
      }
    }
    if (err?.custom_block_screen) return { number, status: 'blocked' }
    if (err?.reason === 'incorrect') return { number, status: 'active' }
    if (err?.reason === 'temporarily_unavailable') return { number, status: 'rate_limited' }
    if (err?.reason === 'old_version') throw new Error(`old_version: WhatsApp rejected version ${WA_VERSION} (admin: /setversion X.X.X.X)`)
    throw err
  }
}

const errorReason = (e) => e?.message || e?.reason || 'unknown error'

async function checkMulti(numbers) {
  const results = new Array(numbers.length)
  let next = 0
  const one = async (number) => {
    try {
      let r = await checkStatus(number)
      if (r.status === 'rate_limited') { await sleep(3000); r = await checkStatus(number) }
      return r
    } catch (e) { return { number, status: 'error', error: errorReason(e) } }
  }
  const worker = async () => {
    while (true) {
      const i = next++
      if (i >= numbers.length) return
      results[i] = await one(numbers[i])
      if (next < numbers.length) await sleep(MULTI_DELAY_MS)
    }
  }
  await Promise.all(Array.from({ length: Math.min(MULTI_CONCURRENCY, numbers.length) }, worker))
  return results
}

// "+39 333, 373xxx, 55xxx" -> ["+39333...", "+373...", "+55..."]
function parseMulti(raw) {
  let parts = String(raw || '').split(/[,;\n]+/).map(s => s.trim()).filter(Boolean)
  // no commas: "393331111111 393332222222" -> separate numbers when every token is long enough
  if (parts.length === 1) {
    const toks = parts[0].split(/\s+/)
    if (toks.length > 1 && toks.every(t => t.replace(/\D/g, '').length >= 7)) parts = toks
  }
  const seen = new Set(), list = []
  for (const a of parts) {
    const n = normalizePhone(a)
    if (n && !seen.has(n)) { seen.add(n); list.push(n) }
  }
  return list
}

const getWaVersion = () => WA_VERSION
const setWaVersion = (v) => {
  applyVersion(v)
  try { saveJSON(VERSION_FILE, { version: v }) } catch (e) { console.error('[version]', e.message) }
}

module.exports = {
  MENU_PHOTO, TZ, fmtDT, errorReason,
  checkMulti, parseMulti, normalizePhone, MULTI_MAX,
  getWaVersion, setWaVersion, loadDeps, depsStatus
}
