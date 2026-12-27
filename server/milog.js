import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { transaction, live, workspace } from './db.js'
export function secret(file) {
  try {
    return readFileSync('/run/secrets/' + file, 'utf8').trim()
  } catch {
    return ''
  }
}
const field = (...values) =>
  String(values.find((x) => ['number', 'string'].includes(typeof x) && String(x).trim()) ?? '')
    .trim()
    .slice(0, 210)
export function normalizeQuote(row) {
  const reference = field(
    row.reference,
    row.sender_reference,
    row.custom_fields?.quotation_reference,
    row.shipment_number,
    row.quote_number,
    row.number,
    row.code,
    row.ref,
  )
  return [
    field(row.id, row.uuid, row.quote_id, reference) || createHash('sha256').update(JSON.stringify(row)).digest('hex'),
    reference,
    field(row.name, row.client_name, row.company, row.customer?.name),
    field(row.email, row.customer?.email).toLowerCase(),
    field(row.from_city, row.origin, row.from_country, row.from),
    field(row.to_city, row.destination, row.to_country, row.to),
    field(row.status, row.stage),
    field(row.shipment_type, row.mode),
    field(row.eta, row.arrival_date),
  ]
}
const record =
  "INSERT INTO sync_status(name,checked_at,success,message) VALUES ('milog',now(),$1,$2) ON CONFLICT(name) DO UPDATE SET checked_at=now(),success=excluded.success,message=excluded.message"
// Scope creates and reads to the same project, including when the portal shows all projects.
export function quotesURL(path='', project=process.env.MILOG_PROJECT) {
  if (path && !/^\/[a-zA-Z0-9_-]{1,100}(?:\/attachments)?$/.test(path)) throw Error('Invalid quote path')
  const url = new URL('https://portal.milog.org/api/quotes'+path)
  if (project) {
    if(!/^[a-f0-9]{32}$/.test(project)) throw Error('Invalid project')
    url.searchParams.set('project_id',project)
  }
  return url.href
}
// Keep reads in the same workspace as portal links. The widget key is the
// public form identifier, never a replacement for the employee API key.
export function projectURL(path='',creating=false,config=process.env){
  const {MILOG_PROJECT:project,MILOG_REGION:region,MILOG_WIDGET_KEY:widget}=config
  if(!project)throw Error('MiLog project missing')
  const url=new URL(quotesURL(path,project))
  if(region){
    if(!/^[a-z]{2,8}$/.test(region))throw Error('Invalid MiLog region')
    url.searchParams.set('region',region)
    url.searchParams.set('project',project)
  }
  if(creating&&widget){
    if(path||!/^[a-zA-Z0-9_-]{6,64}$/.test(widget))throw Error('Invalid MiLog form')
    url.searchParams.set('widget_key',widget)
  }
  return url.href
}
export async function listQuotes() {
  const key = secret('milog')
  const res = await fetch(process.env.MILOG_PROJECT?projectURL():quotesURL(), {
    headers: { Authorization: 'Bearer ' + key, ...(process.env.MILOG_PROJECT ? {'X-Project-Id':process.env.MILOG_PROJECT} : {}) },
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  })
  if (!res.ok) throw Error('MiLog returned HTTP ' + res.status)
  const json = await res.json()
  const rows = Array.isArray(json) ? json : json.quotes || json.data || json.items
  if (!Array.isArray(rows)) throw Error('Unexpected MiLog response')
  return rows
}
let running
export function sync() {
  if (!running)
    running = workspace(false, async () => {
      const key = secret('milog')
      if (!key) return { ok: false, error: 'MiLog is not paired.' }
      try {
        const rows = await listQuotes()
        await transaction(async (c) => {
          for (const r of rows)
            await c.query(
              `INSERT INTO milog_requests(external_id,reference,customer,email,origin,destination,status,mode,eta)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(external_id) DO UPDATE SET
        reference=excluded.reference,customer=excluded.customer,email=excluded.email,origin=excluded.origin,destination=excluded.destination,
        status=excluded.status,mode=excluded.mode,eta=excluded.eta,synced_at=now()`,
              normalizeQuote(r),
            )
          await c.query(record, [true, rows.length + ' requests returned'])
        })
        return { ok: true, count: rows.length }
      } catch (e) {
        const error = e.message.startsWith('MiLog returned')
          ? e.message
          : 'Unable to read MiLog requests'
        await live.query(record, [false, error])
        return { ok: false, error }
      }
    }).finally(() => (running = null))
  return running
}
