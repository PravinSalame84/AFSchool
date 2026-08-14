import siteConfig from '../data/siteConfig'

export function getContactEmailRecipients() {
  return siteConfig.contact.emailRecipients || [siteConfig.contact.email].filter(Boolean)
}

export function getContactEmailDisplay() {
  return siteConfig.contact.emailDisplay || getContactEmailRecipients().join(', ')
}

export function getContactMailto() {
  return siteConfig.contact.mailto || `mailto:${getContactEmailRecipients().join(',')}`
}

export function buildMailtoUrl({ subject = '', lines = [] } = {}) {
  const recipients = getContactEmailRecipients()
  const params = new URLSearchParams()

  if (subject) params.set('subject', subject)

  const body = lines.filter(Boolean).join('\n')
  if (body) params.set('body', body)

  const query = params.toString()
  return `mailto:${recipients.join(',')}${query ? `?${query}` : ''}`
}

export async function submitEmailForm({ subject = '', replyTo = '', fields = {}, formName = '', formUrl = '' } = {}) {
  const recipients = getContactEmailRecipients()
  const [primaryRecipient, ...ccRecipients] = recipients

  if (!primaryRecipient) {
    throw new Error('No recipient email is configured.')
  }

  const payload = {
    _subject: subject,
    _cc: ccRecipients.join(','),
    _template: 'table',
    ...(formUrl ? { _url: formUrl } : {}),
    ...(replyTo ? { _replyto: replyTo, email: replyTo } : {}),
    ...(formName ? { name: formName } : {}),
    ...fields,
  }

  const controller = new AbortController()
  const timeoutId = window.setTimeout(() => controller.abort(), 15_000)
  let response

  try {
    response = await fetch(`https://formsubmit.co/ajax/${encodeURIComponent(primaryRecipient)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      credentials: 'omit',
      signal: controller.signal,
      body: JSON.stringify(payload),
    })
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('The email service took too long. Please try again or call the school.')
    throw new Error('Unable to reach the email service. Please try again or call the school.')
  } finally {
    window.clearTimeout(timeoutId)
  }

  const result = await response.json().catch(() => ({}))

  if (!response.ok || result.success === false) {
    throw new Error(result.message || 'Unable to send your message right now.')
  }

  return result
}
