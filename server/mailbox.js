// Gmail routes plus aliases and dotted variants of a consumer account to one inbox.
function mailbox(value) {
  const address = String(value || '').trim().toLowerCase()
  const [local, domain] = address.split('@')
  if (!['gmail.com', 'googlemail.com'].includes(domain)) return address
  return local.split('+')[0].replaceAll('.', '') + '@gmail.com'
}
export function isOwnMailbox(recipient, settings = process.env) {
  return [settings.GMAIL_FROM, settings.STAFF_SIGNIN_EMAIL].some(
    (email) => email && mailbox(email) === mailbox(recipient),
  )
}
