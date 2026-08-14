import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { fetchPublicSheetByGid } from '../utils/googleSheets'
import { sheetSections } from '../data/downloadCenterConfig'
import secureContent from '../data/secureContent'
import siteConfig from '../data/siteConfig'
import { extractDriveId, isDriveFolderUrl, sanitizePublicUrl, toPreviewUrl } from '../utils/googleLinks'

const RemoteSiteDataContext = createContext(null)
const REMOTE_REFRESH_INTERVAL_MS = 5 * 60 * 1000

function isTrue(value) {
  return value === true || String(value).toLowerCase() === 'true'
}

function isNonEmpty(value) {
  return value != null && String(value).trim() !== ''
}

function normalizeTextList(value) {
  if (!isNonEmpty(value)) return []

  return String(value)
    .split(/\r?\n|,/)
    .map((item) => item.trim())
    .filter(Boolean)
}

function toDriveImageUrl(value) {
  if (isDriveFolderUrl(value)) return ''
  const id = extractDriveId(value)
  return id ? `https://drive.google.com/thumbnail?id=${id}&sz=w1600` : ''
}

function resolveGalleryImageUrl(value) {
  if (!isNonEmpty(value)) return ''

  const input = String(value).trim()
  const driveImageUrl = toDriveImageUrl(input)
  if (driveImageUrl) return driveImageUrl

  return sanitizePublicUrl(input, { allowRelative: false, allowDriveFolders: false })
}

function parseDateValue(value) {
  if (!isNonEmpty(value)) return null
  const timestamp = Date.parse(String(value))
  return Number.isNaN(timestamp) ? null : timestamp
}

function isUnavailableMode(mode) {
  const value = String(mode || '').toLowerCase()
  return ['maintenance', 'maintainance', 'inactive', 'unavailable', 'disabled', 'down'].some((token) =>
    value.includes(token),
  )
}

function createDialogConfig(row) {
  const previewSource = row.showPageUnderDialogBox || row.publicLinkFromDrive || row.previewUrl
  const previewUrl = toPreviewUrl(previewSource)
  const fallbackUrl = sanitizePublicUrl(row.href || row.to || row.publicLinkFromDrive || row.showPageUnderDialogBox, {
    allowDriveFolders: false,
  })
  const wantsDialog = isNonEmpty(previewSource) || row.openInDialog === true || isTrue(row.openInDialog)

  return {
    mode: wantsDialog ? 'dialog' : fallbackUrl && !fallbackUrl.startsWith('/') ? 'external' : 'details',
    previewUrl,
    fallbackUrl,
  }
}

function normalizePublishedRows(rows) {
  const publishedRows = rows.filter((row) => {
    if (!Object.prototype.hasOwnProperty.call(row, 'isPublished')) return true
    return isTrue(row.isPublished)
  })

  return publishedRows
    .map((row) => {
      const dialog = createDialogConfig(row)
      const galleryCandidates = [
        ...normalizeTextList(row.galleryImages),
        ...normalizeTextList(row.galleryImageUrls),
        ...normalizeTextList(row.imageLinks),
        ...normalizeTextList(row.images),
        ...normalizeTextList(row.photoLinks),
      ]

      const galleryImages = galleryCandidates
        .map((item) => resolveGalleryImageUrl(item))
        .filter(Boolean)

      const driveFolderUrl = sanitizePublicUrl(row.publicLinkFromDrive || row.folderLink || row.galleryFolder, {
        allowRelative: false,
        allowDriveFolders: false,
      })
      const driveFolderId = extractDriveId(driveFolderUrl)
      const configuredImages = galleryImages.map((image, index) => ({
        src: image,
        name: `Gallery image ${index + 1}`,
      }))

      return {
        ...row,
        href: sanitizePublicUrl(row.href, { allowDriveFolders: false }),
        to: sanitizePublicUrl(row.to, { allowDriveFolders: false }),
        showPageUnderDialogBox: sanitizePublicUrl(row.showPageUnderDialogBox, { allowDriveFolders: false }),
        publicLinkFromDrive: driveFolderUrl,
        dialog,
        galleryImages: configuredImages,
        galleryImageCount: configuredImages.length,
        driveFolderId,
        driveFolderEmbedUrl: '',
      }
    })
    .filter(Boolean)
}

function normalizeDatasets(rawDatasets) {
  const byKey = Object.fromEntries(
    sheetSections.map((section) => [
      section.key,
      {
        ...section,
        columns: rawDatasets[section.key]?.columns || [],
        rows: normalizePublishedRows(rawDatasets[section.key]?.rows || []),
      },
    ]),
  )

  const siteStatusRows = byKey.site_status?.rows || []
  const now = Date.now()
  const effectiveSiteStatusRows = siteStatusRows.filter((row) => {
    const effectiveAt = parseDateValue(row.updatedAt)
    return effectiveAt == null || effectiveAt <= now
  })
  const siteStatusCandidates = effectiveSiteStatusRows.length ? effectiveSiteStatusRows : siteStatusRows
  const siteStatus = [...siteStatusCandidates].sort((left, right) => {
    const leftTime = parseDateValue(left.updatedAt) || parseDateValue(left.checkAt) || 0
    const rightTime = parseDateValue(right.updatedAt) || parseDateValue(right.checkAt) || 0
    return rightTime - leftTime
  })[0] || null

  return {
    byKey,
    siteStatus,
    siteAvailability: siteStatus ? (isUnavailableMode(siteStatus.mode) ? 'unavailable' : 'available') : 'available',
    showSiteAnnouncement: siteStatus ? isTrue(siteStatus.showAnouncement) : false,
    contentProvider: siteConfig.remoteContent.provider,
    announcementActions: byKey.announcement_actions?.rows || [],
    marqueeItems: (byKey.marquee?.rows || []).map((row) => ({
      ...row,
      text: row.text || row.title || row.message || '',
      href: sanitizePublicUrl(row.href || row.to || row.showPageUnderDialogBox, { allowDriveFolders: false }),
    })),
    notices: byKey.notices?.rows || [],
    events: byKey.events?.rows || [],
    downloads: byKey.downloads?.rows || [],
    raw: rawDatasets,
  }
}

export function RemoteSiteDataProvider({ children }) {
  const [datasets, setDatasets] = useState({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const hasLoadedRef = useRef(false)
  const lastRequestAtRef = useRef(0)

  useEffect(() => {
    let ignore = false
    let loadingRequest = false
    const controller = new AbortController()

    async function loadRemoteSiteData({ force = false } = {}) {
      if (siteConfig.remoteContent.provider === 'local-secure') {
        if (!ignore) {
          setDatasets(secureContent)
          setError('')
          setLoading(false)
        }
        return
      }

      const now = Date.now()
      // Focus events often fire in quick succession. Avoid replacing useful
      // rendered content with duplicate network work.
      if (loadingRequest || (!force && now - lastRequestAtRef.current < 30_000)) return
      loadingRequest = true
      lastRequestAtRef.current = now

      try {
        if (!hasLoadedRef.current) setLoading(true)
        setError('')

        const results = await Promise.allSettled(
          sheetSections.map(async (section) => {
            const data = await fetchPublicSheetByGid(section.gid, { signal: controller.signal })
            return [section.key, data]
          }),
        )

        if (!ignore) {
          const successfulResults = results
            .filter((result) => result.status === 'fulfilled')
            .map((result) => result.value)
          const failures = results.filter((result) => result.status === 'rejected')

          if (!successfulResults.length) {
            throw failures[0]?.reason || new Error('Unable to load the latest school updates right now.')
          }

          setDatasets(Object.fromEntries(successfulResults))
          setError(failures.length ? 'Some school updates are temporarily unavailable. Please try again shortly.' : '')
          hasLoadedRef.current = true
        }
      } catch (loadError) {
        if (!ignore && loadError.name !== 'AbortError') {
          setError(loadError.message || 'Unable to load the latest school updates right now.')
        }
      } finally {
        loadingRequest = false
        if (!ignore) {
          setLoading(false)
        }
      }
    }

    loadRemoteSiteData()

    if (siteConfig.remoteContent.provider === 'local-secure') {
      return () => {
        ignore = true
      }
    }

    const intervalId = window.setInterval(() => {
      loadRemoteSiteData({ force: true })
    }, REMOTE_REFRESH_INTERVAL_MS)

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        loadRemoteSiteData()
      }
    }

    window.addEventListener('focus', loadRemoteSiteData)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      ignore = true
      controller.abort()
      window.clearInterval(intervalId)
      window.removeEventListener('focus', loadRemoteSiteData)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [])

  const value = useMemo(
    () => ({
      loading,
      error,
      ...normalizeDatasets(datasets),
    }),
    [datasets, error, loading],
  )

  return <RemoteSiteDataContext.Provider value={value}>{children}</RemoteSiteDataContext.Provider>
}

export function useRemoteSiteData() {
  const context = useContext(RemoteSiteDataContext)

  if (!context) {
    throw new Error('useRemoteSiteData must be used within RemoteSiteDataProvider')
  }

  return context
}
