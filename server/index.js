import {guestAgent,staffAgent,step} from './agents.js'
import {chatRoute,trackingStep} from './tracking.js'
import {guest,staff,handle} from './tickets.js'
import express from 'express'
import helmet from 'helmet'
import cookieParser from 'cookie-parser'
import { accountRoutes } from './accounts.js'
import { z } from 'zod'
import { live, pool, one, all, init, log, demo, delivery, transaction } from './db.js'
import { dispatch, callback, ensure, shipment } from './actions.js'
import { sync } from './milog.js'
import { publish,testDelivery,attachQuote,reconcile,earlyCheck } from './milog-publication.js'

import { writeConfig } from './milog-write.js'
import { gmailConfig, eligibleGmail } from './gmail.js'

import {
  publicRoutes,
  employeeRoutes,
  mailbox,
  deskCallback,
  quoteDraft,
  deskQueries,
  deskMail,
  cover,
} from './desk.js'
await init()
const app = express(),
  internal = express(),
  env = process.env
const hosts = [
  'localhost:' + env.WEB_PORT, '127.0.0.1:' + env.WEB_PORT,
  'localhost:4340',
  '127.0.0.1:4340',
  '127.0.0.1:4337',
  'localhost:4337',
  '127.0.0.1:5173',
  'localhost:5173',
]
app.use(
  helmet({
    contentSecurityPolicy: { directives: { upgradeInsecureRequests: null, connectSrc:["'self'",'https://api.bolna.ai','wss:'],mediaSrc:["'self'",'blob:'] } },
    strictTransportSecurity: false,
  }),
  cookieParser(),
)
app.use((req, res, next) => {
  if (
    !hosts.includes(req.headers.host) ||
    (req.method !== 'GET' &&
      (!hosts.some((h) => req.headers.origin === 'http://' + h) || !req.is('application/json')))
  )
    return res.sendStatus(403)
  next()
})
app.get('/health', async (req, res) => {
  await live.query('SELECT 1')
  res.json({ ok: true })
})
app.use(express.json({ limit: '6mb' }))
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})
publicRoutes(app)
guest(app)
guestAgent(app)
chatRoute(app)
accountRoutes(app)
staff(app)
staffAgent(app)
employeeRoutes(app)
const queries = {
  ...deskQueries,
  runs:'SELECT * FROM agent_runs ORDER BY created DESC LIMIT 30',
  tickets:`SELECT t.*,r.synced_at AS registered_at FROM client_tickets t
    LEFT JOIN milog_requests r ON t.crm='LINKED · '||r.external_id
      AND r.synced_at=(SELECT checked_at FROM sync_status WHERE name='milog' AND success)
    ORDER BY t.created DESC`,
  users: 'SELECT id,name,role FROM users ORDER BY id',
  shipments:
    'SELECT s.*,c.name AS customer,c.email FROM shipments s JOIN customers c ON c.id=s.customer_id ORDER BY updated_at DESC,s.id DESC',
  emails: `SELECT e.*,a.category,a.urgency,a.summary,a.requested_action,a.engine,a.customer,COALESCE(s.reference,a.reference) AS reference,d.id AS draft_id
  FROM emails e LEFT JOIN email_classifications a ON a.email_id=e.id LEFT JOIN shipments s ON s.id=e.shipment_id LEFT JOIN ai_drafts d ON d.email_id=e.id ORDER BY e.received_at DESC`,
  drafts: `SELECT d.*,e.subject,e.sender,e.sender_name,e.shipment_id,s.reference,a.reason,a.decision,u.name AS reviewer,o.gmail_id,
 (SELECT json_agg(v ORDER BY version DESC) FROM draft_versions v WHERE v.draft_id=d.id) AS versions
  FROM ai_drafts d JOIN emails e ON e.id=d.email_id LEFT JOIN shipments s ON s.id=e.shipment_id
 LEFT JOIN emails o ON o.id=d.outgoing_id
 LEFT JOIN approvals a ON a.draft_id=d.id AND a.version=d.version LEFT JOIN users u ON u.id=a.user_id ORDER BY d.updated_at DESC`,
  tasks: `SELECT t.*,u.name AS employee,s.reference,f.status AS reminder FROM tasks t JOIN users u ON u.id=t.assignee
 LEFT JOIN shipments s ON s.id=t.shipment_id LEFT JOIN follow_ups f ON f.task_id=t.id ORDER BY t.due_at`,
  history:
    "SELECT a.*,COALESCE(u.name,'Automation') AS actor FROM activity_logs a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.created_at DESC,a.id DESC LIMIT 500",
  approvals:
    'SELECT a.*,u.name AS employee FROM approvals a JOIN users u ON a.user_id=u.id ORDER BY a.created_at DESC',
  links: `SELECT l.*,s.reference,c.name AS customer,r.synced_at AS registered_at
    FROM milog_links l JOIN shipments s ON s.id=l.shipment_id
    JOIN customers c ON c.id=s.customer_id
    LEFT JOIN milog_requests r ON r.external_id=l.external_id
      AND r.synced_at=(SELECT checked_at FROM sync_status WHERE name='milog' AND success)
      AND (COALESCE(r.email,'')='' OR r.email=c.email)
    ORDER BY l.updated_at DESC`,
  requests: 'SELECT * FROM milog_requests ORDER BY synced_at DESC',
}
const reachable = (url) =>
  fetch(url, { signal: AbortSignal.timeout(2000) })
    .then((r) => r.ok)
    .catch(() => false)
app.get('/api/dashboard', async (req, res) => {
  const entries = await Promise.all(
    Object.entries(queries).map(async ([name, q]) => [name, await all(q)]),
  )
  const data = Object.fromEntries(entries)
  const cases = new Map(data.enquiries.map((e) => [e.id, e]))
  for (const q of data.quotes) {
    const e = cases.get(q.enquiry_id)
    if (e && e.revision === q.revision && ['PENDING', 'APPROVED'].includes(q.status))
      q.cover = cover(e, q, false)
    else if (q.outgoing_id) q.cover = data.emails.find((m) => m.id === q.outgoing_id)?.body
  }
  const gmail = gmailConfig()
  if (gmail) {
    const mails = new Map(data.emails.map((m) => [m.id, m]))
    const ships = new Map(data.shipments.map((s) => [s.id, s]))
    for (const draft of data.drafts) {
      const mail = mails.get(draft.email_id),
        ship = ships.get(draft.shipment_id)
      draft.gmailEligible = !!(
        mail &&
        ship &&
        eligibleGmail({ ...mail, reference: ship.reference, customer_email: ship.email }, gmail)
      )
    }
  }
  const info = await one(live, "SELECT * FROM sync_status WHERE name='milog'")
  const [n8n, ai] = await Promise.all([
    reachable(env.N8N_URL + '/healthz'),
    reachable(env.OLLAMA_URL + '/api/tags'),
  ])
  const open = data.tasks.filter((t) => t.status === 'OPEN')
  res.json({
    ...data,
    me: req.user,
    mode: demo() ? 'sample' : 'live',
    workflowId: env.FLOW_WORKFLOW_ID || 'CargoLoomOps',
    n8nPort: env.N8N_PORT || '5678',
    delivery: delivery(),
    gmail,
    quoteMailbox: mailbox(),
    milog: info,
    milogWrites: writeConfig(),
    n8n,
    ai,
    model: env.OLLAMA_MODEL,
    counts: {
      inbox: data.emails.filter((e) => e.direction === 'IN' && !e.read_at).length,
      approvals: data.drafts.filter((d) => d.status === 'PENDING').length,
      tasks: open.length,
      overdue: open.filter((t) => new Date(t.due_at) < new Date()).length,
    },
  })
})
for (const [key, q] of Object.entries(queries))
  app.get('/api/' + key, async (req, res) => res.json(await all(q)))
app.get('/api/shipments/:id', async (req, res) => {
  const s = await one(
    pool(),
    queries.shipments.replace('ORDER BY', 'WHERE s.id::text=$1 OR s.reference=$1 ORDER BY'),
    [req.params.id],
  )
  ensure(s, 'Shipment not found', 404)
  res.json({
    ...s,
    emails: await all('SELECT * FROM emails WHERE shipment_id=$1 ORDER BY received_at DESC', [s.id]),
  })
})
app.post('/api/shipments', async (req, res) => {
  ensure(req.user.role === 'Manager', 'Manager permission required.', 403)
  const rows = z.array(shipment).min(1).max(500).parse(req.body.rows)
  const ids = await transaction(async (c) => {
    const ids = []
    for (const s of rows) {
      const customer = await one(
        c,
        'INSERT INTO customers(name,email) VALUES ($1,$2) ON CONFLICT(email) DO UPDATE SET name=excluded.name RETURNING id',
        [s.customer, s.email],
      )
      ensure(!s.delivered_on || s.status==='Delivered','Select Delivered to enter an actual delivery date.',400)
      ensure(!s.delivered_on || !s.departed_on || s.delivered_on>=s.departed_on,'Delivery must follow departure.',400)
      const result = await one(
        c,
        `INSERT INTO shipments(reference,customer_id,origin,destination,mode,status,eta,tracking_code,source,last_location,location_at,departed_on,delivered_on)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NULLIF($10::text,''),CASE WHEN NULLIF($10::text,'') IS NOT NULL THEN now() END,$11,$12)
    ON CONFLICT (reference) DO UPDATE SET origin=excluded.origin,destination=excluded.destination,mode=excluded.mode,
    last_location=CASE WHEN $10::text IS NULL THEN shipments.last_location ELSE excluded.last_location END,
    location_at=CASE WHEN $10::text IS NULL OR excluded.last_location IS NOT DISTINCT FROM shipments.last_location THEN shipments.location_at ELSE excluded.location_at END,
    departed_on=COALESCE(excluded.departed_on,shipments.departed_on),
    delivered_on=CASE WHEN excluded.status='Delivered' THEN COALESCE(excluded.delivered_on,shipments.delivered_on) END,
    status=excluded.status,eta=excluded.eta,tracking_code=COALESCE(excluded.tracking_code,shipments.tracking_code),updated_at=now(),source=excluded.source
    WHERE shipments.customer_id=excluded.customer_id RETURNING id`,
        [
          s.reference,
          customer.id,
          s.origin,
          s.destination,
          s.mode,
          s.status,
          s.eta,
          s.tracking_code,
          ['MiLog', 'CSV'].includes(req.body.source) ? req.body.source : 'Manual',
          s.last_location,
          s.departed_on, s.delivered_on,
        ],
      )
      ensure(result, 'Reference ' + s.reference + ' belongs to another customer.', 409)
      ids.push(result.id)
    }
    await log(
      c,
      req.user.id,
      'Shipments saved',
      rows.length + ' shipment(s) · ' + rows[0].reference,
      null,
      ids[0],
    )
    return ids
  })
  res.json({ ids })
})
app.post('/api/emails/:id/read', async (req, res) => {
  await pool().query('UPDATE emails SET read_at=COALESCE(read_at,now()) WHERE id=$1', [
    Number(req.params.id),
  ])
  res.json({ ok: true })
})
app.post('/api/reminders/read', async (req, res) => {
  await pool().query(
    "UPDATE follow_ups SET status='READ' FROM tasks WHERE tasks.id=task_id AND assignee=$1 AND follow_ups.status='UNREAD'",
    [req.user.id],
  )
  res.json({ ok: true })
})
app.post('/api/milog/sync', async (req, res) => {
  ensure(req.user.role === 'Manager', 'Manager permission required.', 403)
  const state = await sync()
  ensure(state.ok, state.error, 502)
  res.json(state)
})
for (const [route, kind] of Object.entries({
  'emails/process': 'intake',
  'emails/:id/link': 'link',
  'emails/:id/milog': 'milogCreate',
  'enquiries/:id/milog': 'milogEnquiry',
  'drafts/:id/edit': 'edit',
  'drafts/:id/reject': 'reject',
  'drafts/:id/approve': 'approve',
  'drafts/:id/send': 'send',
  'drafts/:id/gmail': 'gmailSend',
  tasks: 'taskCreate',
  'tasks/:id/complete': 'taskComplete',
})) {
  app.post('/api/' + route, async (req, res) =>
    res.json(
      await dispatch(
        kind,
        req.params.id ? { ...req.body, id: Number(req.params.id) } : req.body,
        req.user,
      ),
    ),
  )
}
app.use('/api', (req, res) => res.status(404).json({ error: 'Unknown API route.' }))
app.use(express.static('dist'))
internal.use(express.json({ limit: '6mb' }))
internal.post('/:path', async (req, res) => {
  ensure(req.get('X-Freight-Key') === env.FLOW_KEY, 'Unauthorized', 401)
  const path = req.params.path
  if(['agent-context','agent-finish','agent-morning'].includes(path))return res.json(await step(path,req.body))
  if(['tracking-context','tracking-answer'].includes(path))return res.json(await trackingStep(path,req.body))
  if(path==='quote-delivery'||path==='quote-receipt')return res.json(await testDelivery(path,req.body))
  if(path==='milog-attach')return res.json(await attachQuote(req.body))
  if(path==='milog-early')return res.json(await earlyCheck(req.body.execution))
  if(path==='milog-reconcile')return res.json(await reconcile())
  if(path==='milog-submit'||path==='milog-verify')return res.json(await publish(path,req.body))
  if(path==='quote-draft')return res.json({id:req.body.id,...await quoteDraft(req.body)})
  if(path.startsWith('ticket-')) return res.json(await handle(path,req.body))
  if (['desk', 'desk-due', 'desk-mail'].includes(path))
    return res.json(await deskCallback(path, req.body))
  if (['gmail-start', 'gmail-prepare', 'gmail-receipt'].includes(path)) {
    const result = await transaction(async (c) => {
      const job = await one(
        c,
        "SELECT * FROM jobs WHERE id=$1 AND kind='caseMail' AND created_at>now()-interval '10 minutes' FOR UPDATE",
        [z.uuid().parse(req.body.id)],
      )
      if (job) return deskMail(c, path, req.body, job)
    })
    if (result) return res.json(result)
  }
  res.json(await callback(path, req.body))
})
function errors(e, req, res, next) {
  if (e instanceof z.ZodError) {
    const x = e.issues[0]
    return res.status(400).json({ error: x.path.join('.') + ' — ' + x.message })
  }
  if (!e.status) console.error('Server error:', e.code || e.name, e.stack?.split('\n').slice(1, 3))
  res.status(e.status || 500).json({ error: e.status ? e.message : 'Unable to finish this operation.' })
}
app.use(errors)
internal.use(errors)
internal.listen(4338, '0.0.0.0')
app.listen(4337, '0.0.0.0', () => console.log('CargoLoom on http://127.0.0.1:4337'))
sync()
