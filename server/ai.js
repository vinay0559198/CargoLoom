import { z } from 'zod'
const categories = [
  'Shipment Status',
  'Booking Request',
  'Quotation Inquiry',
  'Missing Documents',
  'Delay',
  'Customer Follow-up',
  'Other',
]
const schema = z.object({
  category: z.enum(categories),
  customer: z.string(),
  reference: z.string(),
  urgency: z.enum(['Normal', 'High', 'Urgent']),
  requested_action: z.string(),
  summary: z.string(),
})
const model = process.env.OLLAMA_MODEL
// The authenticated n8n branch owns agent instructions and inference.
export async function ask(kind, data, format) {
  const r = await fetch(process.env.N8N_URL + '/webhook/cargoloom-intelligence', {
    method:'POST', headers:{'Content-Type':'application/json','X-Freight-Key':process.env.FLOW_KEY},
    body:JSON.stringify({kind,data,format:z.toJSONSchema(format)}),
    signal:AbortSignal.timeout(65000)
  })
  if(!r.ok)throw Error('Workflow unavailable')
  const out=await r.json()
  if(out.model!==model)throw Error('Unexpected model')
  return format.parse(JSON.parse(out.message.content))
}
// Explicit subject requests take precedence over incidental words like "any delays" in the body.
export function subjectIntent(subject, classification) {
  const result = { ...classification }
  if (/\bshipment status (?:request|inquiry|enquiry|update)\b/i.test(subject)) {
    result.category = 'Shipment Status'
  }
  if (/^(?:(?:re|fw|fwd):\s*)*\[?urgent\b/i.test(subject.trim())) result.urgency = 'Urgent'
  return result
}
export function fallback(email) {
  const text = email.subject + ' ' + email.body
  const ref =
    text.toUpperCase().match(/\b[A-Z]{1,12}(?:-[A-Z0-9]+)*-\d{2,}\b|\b[A-Z]{2,5}\d{4,}\b/)?.[0] || ''
  const category =
    [
      [/\b(?:delay(?:s|ed)?|late|missed)\b/i, categories[4]],
      [/document|invoice|waybill|packing list/i, categories[3]],
      [/quotation|quote|rate|price/i, categories[2]],
      [/book|reserv/i, categories[1]],
      [/follow[ -]?up|reminder/i, categories[5]],
      [/arrival|status|eta|track/i, categories[0]],
    ].find(([r]) => r.test(text))?.[1] || 'Other'
  return subjectIntent(email.subject, {
    reference: ref,
    category,
    customer: email.sender_name,
    urgency: /urgent|asap|immediately/i.test(text)
      ? 'Urgent'
      : /today|delay/i.test(text)
        ? 'High'
        : 'Normal',
    requested_action: 'Review the request and confirm the next step.',
    summary: email.body.slice(0, 240),
    engine: 'Local rules',
  })
}
export async function classify(email) {
  const base = fallback(email)
  try {
    const data = await ask(
      'classify',
      { sender: email.sender_name, subject: email.subject, body: email.body.slice(0, 6500) },
      schema,
    )
    let ref = data.reference.trim().toUpperCase()
    if (
      !/^[A-Z0-9][A-Z0-9./_-]{2,59}$/.test(ref) ||
      !(email.subject + ' ' + email.body).toUpperCase().includes(ref)
    )
      ref = base.reference
    return subjectIntent(email.subject, { ...data, reference: ref, engine: model })
  } catch (e) {
    console.warn('Classification fallback:', e.name)
    return base
  }
}
export async function reply(email, shipment, analysis) {
  const { reference, origin, destination, status, eta, mode } = shipment
  const facts = { reference, origin, destination, status, eta, mode }
  try {
    const { body } = await ask(
      'reply',
      {
        verified: facts,
        request: email.body.slice(0, 3700),
        name: email.sender_name,
        category: analysis.category,
      },
      z.object({ body: z.string() }),
    )
    if (body.length < 25 || !body.toUpperCase().includes(reference)) throw Error('Review needed')
    return { body, engine: model }
  } catch (e) {
    console.warn('Draft fallback:', e.name)
    return {
      engine: 'Local template',
      body:
        'Hello ' +
        email.sender_name +
        ',\n\nThank you for your message about ' +
        reference +
        '. Our records show that the shipment from ' +
        origin +
        ' to ' +
        destination +
        ' is marked as ' +
        status.toLowerCase() +
        '.' +
        (eta && status !== 'Delivered' ? ' The estimated arrival date on file is ' + eta + '.' : '') +
        '\n\nWe will review your request and follow up on any details that need confirmation.\n\nBest regards,\nFreight Operations',
    }
  }
}
