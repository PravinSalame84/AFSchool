function isNonEmpty(value) {
  return value != null && String(value).trim() !== ''
}

function isGoogleHost(url, host) {
  return url.hostname === host || url.hostname.endsWith(`.${host}`)
}

function isDriveHost(url) {
  return isGoogleHost(url, 'drive.google.com')
}

function isDocsHost(url) {
  return isGoogleHost(url, 'docs.google.com')
}

export function isGoogleDriveUrl(value) {
  try {
    return isDriveHost(new URL(String(value).trim()))
  } catch {
    return false
  }
}

export function isGoogleDocsUrl(value) {
  try {
    return isDocsHost(new URL(String(value).trim()))
  } catch {
    return false
  }
}

export function extractDriveId(value) {
  if (!isNonEmpty(value)) return ''

  const input = String(value).trim()
  const patterns = [
    /\/d\/([a-zA-Z0-9_-]+)/,
    /[?&]id=([a-zA-Z0-9_-]+)/,
    /\/folders\/([a-zA-Z0-9_-]+)/,
  ]

  for (const pattern of patterns) {
    const match = input.match(pattern)
    if (match?.[1]) return match[1]
  }

  if (/^[a-zA-Z0-9_-]{10,}$/.test(input)) {
    return input
  }

  return ''
}

export function isDriveFolderUrl(value) {
  if (!isNonEmpty(value)) return false

  try {
    const url = new URL(String(value).trim())
    return isDriveHost(url) && url.pathname.includes('/folders/')
  } catch {
    return false
  }
}

export function sanitizePublicUrl(value, { allowRelative = true, allowDriveFolders = false } = {}) {
  if (!isNonEmpty(value)) return ''

  const input = String(value).trim()

  // A protocol-relative URL (//example.com) is external, not an app route.
  if (allowRelative && input.startsWith('/') && !input.startsWith('//')) return input

  try {
    const url = new URL(input)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    if (!allowDriveFolders && isDriveFolderUrl(url.toString())) return ''
    return url.toString()
  } catch {
    return ''
  }
}

export function toPreviewUrl(value, { allowDriveFolders = false } = {}) {
  const safeUrl = sanitizePublicUrl(value, { allowRelative: false, allowDriveFolders })
  if (!safeUrl) return ''

  try {
    const url = new URL(safeUrl)

    if (isDocsHost(url)) {
      if (url.pathname.includes('/spreadsheets/d/')) {
        const gid = url.searchParams.get('gid') || url.hash.replace('#gid=', '')
        const base = url.pathname.split('/edit')[0].split('/view')[0]
        return `https://docs.google.com${base}/preview${gid ? `?gid=${gid}` : ''}`
      }

      if (url.pathname.includes('/document/d/') || url.pathname.includes('/presentation/d/')) {
        return `${url.origin}${url.pathname.split('/edit')[0].split('/view')[0]}/preview`
      }
    }

    if (isDriveHost(url)) {
      if (!allowDriveFolders && url.pathname.includes('/folders/')) return ''

      const fileId = extractDriveId(safeUrl)
      if (fileId) {
        return `https://drive.google.com/file/d/${fileId}/preview`
      }
    }

    return safeUrl
  } catch {
    return ''
  }
}

export function toDriveDownloadUrl(value) {
  const safeUrl = sanitizePublicUrl(value, { allowRelative: false, allowDriveFolders: false })
  if (!safeUrl) return ''

  try {
    const url = new URL(safeUrl)
    if (!isDriveHost(url)) return safeUrl

    const fileId = extractDriveId(safeUrl)
    if (!fileId) return ''

    return `https://drive.google.com/uc?export=download&id=${fileId}`
  } catch {
    return ''
  }
}
