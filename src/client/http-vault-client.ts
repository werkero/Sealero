import type { EncryptedVaultItemDto, NotificationPreferencesInput, UserAnnouncement, UserPreferences, VaultIdentity, VaultItem, VaultItemInput, VaultListItem, VaultListPageDto } from './types'
import type { DeviceListItem, VaultClient, VaultKeyRecord, VaultKeyUploadInput, BillingPayment, BillingPlanView, BillingSubscription, BillingUsage } from './contracts'
import { buildBackupContainer, type BackupExportItem } from '../features/settings/backup-export.ts'
import {
  buildDetailJson,
  buildOverviewJson,
  computeDomainHmac,
  decodeJwtSub,
  decryptBlock,
  deriveKek,
  deriveRecoveryWrappingKey,
  encryptBlock,
  fromBase64,
  importDek,
  parseDetailJson,
  parseKdfParams,
  parseOverviewJson,
  randomBytes,
  randomUuid,
  toBase64,
  unwrapDek,
  validateRecoveryKey,
} from './crypto.ts'

const DEVICE_ID_STORAGE_KEY = 'sealero.device_id'

/** API error carrying the server's error code (e.g. `conflict`, `consent_required`). */
export class VaultApiError extends Error {
  readonly code: string
  readonly status: number

  constructor(code: string, status: number, message?: string) {
    super(message ?? code)
    this.name = 'VaultApiError'
    this.code = code
    this.status = status
  }
}

function throwIfAborted(signal?: AbortSignal) {
  if (!signal?.aborted) return
  const error = new Error('operation_aborted')
  error.name = 'AbortError'
  throw error
}

/** Browser brand + major version ("Chrome 131", "Edge 131") for the device name. */
function browserName(): { name: string; version?: string } | undefined {
  const brands = (navigator as Navigator & { userAgentData?: { brands?: Array<{ brand?: unknown; version?: unknown }> } }).userAgentData?.brands
  if (Array.isArray(brands)) {
    for (const entry of brands) {
      const brand = (entry as { brand?: unknown; version?: unknown } | null)?.brand
      if (typeof brand !== 'string' || brand === '' || brand === 'Chromium' || brand.startsWith('Not')) continue
      const version = (entry as { version?: unknown } | null)?.version
      const major = typeof version === 'string' ? version.split('.')[0] : undefined
      // "Google Chrome" -> "Chrome", "Microsoft Edge" -> "Edge".
      return { name: brand.replace(/^(Google |Microsoft )/, ''), version: major }
    }
  }
  // Fallback to the user-agent string (Firefox, Safari, older browsers).
  const ua = navigator.userAgent
  const versioned = (pattern: RegExp, name: string): { name: string; version: string } | undefined => {
    const version = ua.match(pattern)?.[1]
    return version !== undefined ? { name, version } : undefined
  }
  return (
    versioned(/Firefox\/(\d+)/, 'Firefox') ??
    versioned(/Edg\/(\d+)/, 'Edge') ??
    versioned(/OPR\/(\d+)/, 'Opera') ??
    versioned(/Chrome\/(\d+)/, 'Chrome') ??
    versioned(/Version\/(\d+).*Safari\//, 'Safari')
  )
}

/** OS name + version ("Windows 11", "macOS 14"). Uses the async high-entropy platformVersion; falls back to the bare platform name. */
async function osName(): Promise<string> {
  const uad = navigator as Navigator & { userAgentData?: { platform?: string; getHighEntropyValues?: (hints: string[]) => Promise<{ platformVersion?: unknown }> } }
  const platform = uad.userAgentData?.platform
  if (!platform) return 'Web'
  if (platform !== 'Windows' && platform !== 'macOS') return platform
  try {
    const values = await Promise.race([
      uad.userAgentData?.getHighEntropyValues?.(['platformVersion']),
      new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), 1000)),
    ])
    const platformVersion = (values as { platformVersion?: unknown } | undefined)?.platformVersion
    if (typeof platformVersion !== 'string' || platformVersion === '') return platform
    const major = Number(platformVersion.split('.')[0])
    if (!Number.isFinite(major)) return platform
    if (platform === 'Windows') {
      // Windows 11 reports platformVersion 13+; Windows 10 reports 10.
      return major >= 13 ? 'Windows 11' : 'Windows 10'
    }
    // macOS: platformVersion is the macOS version (e.g. "14.2.1" -> macOS 14).
    return `macOS ${major}`
  } catch {
    return platform
  }
}

/** Detailed device name, e.g. "Chrome 131 · Windows 11". Falls back gracefully when version info is unavailable. */
async function deviceName(): Promise<string> {
  const browser = browserName()
  const os = await osName()
  if (browser) {
    const browserLabel = browser.version ? `${browser.name} ${browser.version}` : browser.name
    return os === 'Web' ? browserLabel : `${browserLabel} · ${os}`
  }
  return os === 'Web' ? 'Web' : `Web · ${os}`
}

function loadStoredDeviceId(): string | undefined {
  try {
    return localStorage.getItem(DEVICE_ID_STORAGE_KEY) ?? undefined
  } catch {
    return undefined
  }
}

function storeDeviceId(deviceId: string): void {
  try {
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, deviceId)
  } catch {
    // Device reuse is a convenience; login still works without it.
  }
}

const REFRESH_LOCK_KEY = 'sealero.refresh_lock'
/**
 * A cross-tab refresh lock lives at most this long before another tab may take it over.
 * Kept well above a slow refresh (Vercel cold starts can take several seconds):
 * if the lock expires while the holder is still refreshing, a second tab can
 * acquire it and present the same old token, which the server reads as a
 * replay and answers by revoking every device.
 */
const REFRESH_LOCK_TTL_MS = 30_000
/**
 * How long a tab waits for another tab's refresh before proceeding without the lock.
 * Shorter than the lock TTL so a waiter never outlives the lock it is waiting on.
 */
const REFRESH_LOCK_WAIT_MS = 25_000
const REFRESH_LOCK_POLL_MS = 100

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

function readRefreshLock(): { holder: string; expiresAt: number } | null {
  try {
    const raw = localStorage.getItem(REFRESH_LOCK_KEY)
    if (!raw) return null
    const sep = raw.lastIndexOf(':')
    if (sep <= 0) return null
    const holder = raw.slice(0, sep)
    const expiresAt = Number(raw.slice(sep + 1))
    if (!holder || !Number.isFinite(expiresAt)) return null
    return { holder, expiresAt }
  } catch {
    return null
  }
}

function acquireRefreshLock(holder: string, nowMs: number): boolean {
  const current = readRefreshLock()
  if (current !== null && current.expiresAt > nowMs) return false
  try {
    localStorage.setItem(REFRESH_LOCK_KEY, `${holder}:${nowMs + REFRESH_LOCK_TTL_MS}`)
  } catch {
    return false
  }
  // Another tab may have won the race between our read and write; only the
  // tab whose holder id survived the write holds the lock.
  const confirmed = readRefreshLock()
  return confirmed !== null && confirmed.holder === holder
}

function releaseRefreshLock(holder: string): void {
  try {
    const current = readRefreshLock()
    if (current !== null && current.holder === holder) localStorage.removeItem(REFRESH_LOCK_KEY)
  } catch {
    // The lock expires on its own; a missed release is harmless.
  }
}

function isRefreshLockAvailable(): boolean {
  try {
    localStorage.getItem(REFRESH_LOCK_KEY)
    return true
  } catch {
    return false
  }
}

/**
 * Waits for the cross-tab refresh lock and returns our holder id, or null
 * when the wait times out (the caller then proceeds without the lock).
 * Without working storage there is no cross-tab lock, so the caller
 * proceeds at once instead of waiting out the full window for a lock that
 * can never exist.
 */
async function waitForRefreshLock(): Promise<string | null> {
  if (!isRefreshLockAvailable()) return null
  const holder = randomUuid()
  const startedAt = Date.now()
  for (;;) {
    if (acquireRefreshLock(holder, Date.now())) return holder
    if (Date.now() - startedAt >= REFRESH_LOCK_WAIT_MS) return null
    await sleep(REFRESH_LOCK_POLL_MS)
  }
}

/**
 * Production HTTP adapter for the Web vault (online thin client).
 *
 * Same-origin `/v1/*` calls (Vite proxies them in dev; the deployed web and
 * API share one origin). The access JWT, DEK, derived keys, decrypted items
 * and ciphertext cache live in memory only and are dropped on lock/logout.
 * The refresh token lives exclusively in its HttpOnly cookie; the master
 * password is used locally and is never sent to the API. Only the device id
 * is persisted (localStorage) so login can reuse the server device row.
 */
/** Validates a /v1/user/preferences response; missing notification flags default to true. */
function parseUserPreferences(preferences: Record<string, unknown>): UserPreferences {
  if (typeof preferences.auto_lock_minutes !== 'number') {
    throw new VaultApiError('invalid_response', 500)
  }
  const flag = (key: string, defaultValue = true): boolean => {
    const value = preferences[key]
    if (value === undefined) return defaultValue
    if (typeof value !== 'boolean') throw new VaultApiError('invalid_response', 500)
    return value
  }
  return {
    auto_lock_minutes: preferences.auto_lock_minutes,
    notify_announcements: flag('notify_announcements'),
    notify_info: flag('notify_info'),
    notify_warning: flag('notify_warning'),
    notify_maintenance: flag('notify_maintenance'),
    notify_email: flag('notify_email', false),
  }
}

/** Maps a billing subscription record from snake_case; null when there is no subscription. Throws `invalid_response` on a malformed record. */
function parseBillingSubscription(value: unknown): BillingSubscription | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'object' || Array.isArray(value)) throw new VaultApiError('invalid_response', 500)
  const record = value as Record<string, unknown>
  if (typeof record.id !== 'string' || (record.provider !== 'dodo' && record.provider !== 'gift')
    || typeof record.plan_code !== 'string'
    || (record.status !== 'active' && record.status !== 'past_due' && record.status !== 'expired' && record.status !== 'failed')
    || typeof record.current_period_start !== 'string' || typeof record.current_period_end !== 'string'
    || typeof record.cancel_at_period_end !== 'boolean'
    || (record.source !== 'checkout' && record.source !== 'gift')) {
    throw new VaultApiError('invalid_response', 500)
  }
  return {
    id: record.id,
    provider: record.provider,
    planCode: record.plan_code,
    status: record.status,
    currentPeriodStart: record.current_period_start,
    currentPeriodEnd: record.current_period_end,
    cancelAtPeriodEnd: record.cancel_at_period_end,
    source: record.source,
  }
}

export function createHttpVaultClient(baseUrl = ''): VaultClient {
  let accessToken: string | null = null
  let userId: string | null = null
  let deviceId: string | undefined = loadStoredDeviceId()
  let dekBytes: Uint8Array | null = null
  let dekKey: CryptoKey | null = null
  let dekVersion: number | null = null
  /**
   * Session KEK + vault-key record, retained from unlock in memory so
   * auto-backup can build the KEK wrapping without asking for the
   * master password again. Cleared on lock/logout/drop. The session
   * layer may export DEK + KEK + record via `exportSessionUnlock` into
   * the current tab's sessionStorage (refresh persistence); the master
   * password itself is never retained or exported.
   */
  let kekBytes: Uint8Array | null = null
  let vaultKeyRecord: VaultKeyRecord | null = null
  let refreshing: Promise<string> | null = null
  /** Called when the refresh token is rejected mid-session (the session is dead). Set by the session layer. */
  let sessionExpiredHandler: (() => void) | null = null
  const versions = new Map<string, number>()
  const dtoCache = new Map<string, EncryptedVaultItemDto>()

  function dropVaultState() {
    dekBytes = null
    dekKey = null
    dekVersion = null
    kekBytes = null
    vaultKeyRecord = null
    versions.clear()
    dtoCache.clear()
  }

  function dropSession() {
    accessToken = null
    userId = null
    dropVaultState()
  }

  /**
   * Refreshes the access JWT through the HttpOnly refresh cookie. This is
   * deliberately NOT abortable: once started it runs to completion even
   * when the calling operation is superseded, because aborting it
   * mid-flight drops the response (and its Set-Cookie) after the server
   * already rotated the token, so the next refresh presents the stale
   * token and the server reads it as a token-theft replay (revoking every
   * device). Callers may still pass a signal; it is ignored here. Data
   * requests keep their own signal and stay abortable.
   */
  async function refreshAccessToken(_signal?: AbortSignal): Promise<string> {
    if (refreshing) return refreshing
    refreshing = (async () => {
      // Serialize refreshes across tabs: the refresh token lives in one
      // shared cookie, so two tabs refreshing with the same old token would
      // look like a token-theft replay to the server (which revokes every
      // device). Only the tab holding the lock posts; the others wait for
      // it, then post with the cookie the first tab's refresh already
      // rotated. A tab that cannot get the lock in time proceeds anyway.
      const holder = await waitForRefreshLock()
      try {
        // Identify the refreshing device so the server can tell a
        // same-device retry/race (benign) from a different device
        // replaying the token (theft). The refresh token lives in a
        // shared HttpOnly cookie, so the device id travels as a header.
        const response = await fetch(`${baseUrl}/v1/auth/refresh`, {
          method: 'POST',
          credentials: 'include',
          ...(deviceId ? { headers: { 'X-Sealero-Device-Id': deviceId } } : {}),
        })
        if (!response.ok) {
          const code = await readErrorCode(response)
          throw new VaultApiError(code ?? 'unauthorized', response.status)
        }
        const body = (await response.json()) as { access_token?: unknown; device_id?: unknown }
        if (typeof body.access_token !== 'string' || !body.access_token) {
          throw new VaultApiError('unauthorized', response.status)
        }
        accessToken = body.access_token
        if (typeof body.device_id === 'string' && body.device_id) {
          deviceId = body.device_id
          storeDeviceId(deviceId)
        }
        return accessToken
      } finally {
        if (holder !== null) releaseRefreshLock(holder)
      }
    })()
    try {
      return await refreshing
    } finally {
      refreshing = null
    }
  }

  async function readErrorCode(response: Response): Promise<string | null> {
    try {
      const body = (await response.json()) as { code?: unknown }
      return typeof body.code === 'string' ? body.code : null
    } catch {
      return null
    }
  }

  /** One authenticated request; on 401, refresh once and retry once. */
  async function request<T>(path: string, init: RequestInit, signal?: AbortSignal): Promise<T> {
    throwIfAborted(signal)
    const send = async (token: string | null) => {
      const headers = new Headers(init.headers)
      if (token) headers.set('Authorization', `Bearer ${token}`)
      return fetch(`${baseUrl}${path}`, { ...init, headers, credentials: 'include', signal })
    }
    let response = await send(accessToken)
    if (response.status === 401 && accessToken) {
      try {
        const nextToken = await refreshAccessToken(signal)
        response = await send(nextToken)
      } catch {
        dropSession()
        // The session is dead (refresh token rejected or expired): tell the
        // session layer so it clears the React state and the app routes back
        // to /login. Without this the page would keep looking logged in
        // while every request fails.
        sessionExpiredHandler?.()
        throw new VaultApiError('unauthorized', 401)
      }
    }
    if (!response.ok) {
      const code = await readErrorCode(response)
      throw new VaultApiError(code ?? 'request_failed', response.status)
    }
    if (response.status === 204) return undefined as T
    return (await response.json()) as T
  }

  function requireDek(): { dek: CryptoKey; bytes: Uint8Array; version: number } {
    if (!dekKey || !dekBytes || dekVersion === null || !userId) throw new VaultApiError('vault_locked', 401, 'vault_locked')
    return { dek: dekKey, bytes: dekBytes, version: dekVersion }
  }

  async function fetchVaultKey(signal?: AbortSignal): Promise<VaultKeyRecord> {
    return request<VaultKeyRecord>('/v1/vault-key', { method: 'GET' }, signal)
  }

  async function loadDek(masterPassword: string, signal?: AbortSignal): Promise<void> {
    const record = await fetchVaultKey(signal)
    const params = parseKdfParams(record.kdf_params)
    const kek = await deriveKek(masterPassword, record.kdf_salt, params)
    throwIfAborted(signal)
    const dek = await unwrapDek(record.wrapped_dek, record.nonce, kek, userId ?? '', record.dek_version)
    dekBytes = dek
    dekKey = await importDek(dek)
    dekVersion = record.dek_version
    kekBytes = kek
    vaultKeyRecord = record
  }

  async function decryptOverview(dto: EncryptedVaultItemDto): Promise<VaultListItem> {
    const { dek } = requireDek()
    const overview = parseOverviewJson(await decryptBlock(dek, userId ?? '', dto.id, 'overview', dto.overview_ciphertext, dto.overview_nonce))
    versions.set(dto.id, dto.version)
    dtoCache.set(dto.id, dto)
    return { id: dto.id, ...overview, updatedAt: dto.updated_at }
  }

  async function decryptDetail(dto: EncryptedVaultItemDto, overview: VaultListItem): Promise<VaultItem> {
    const { dek } = requireDek()
    const detail = parseDetailJson(await decryptBlock(dek, userId ?? '', dto.id, 'detail', dto.detail_ciphertext, dto.detail_nonce))
    return { ...overview, ...detail }
  }

  async function fetchItemVersion(itemId: string, signal?: AbortSignal): Promise<number> {
    const known = versions.get(itemId)
    if (known !== undefined) return known
    const status = await request<{ version?: unknown }>('/v1/vault/items/' + itemId + '/status', { method: 'GET' }, signal)
    if (typeof status.version !== 'number') throw new VaultApiError('not_found', 404)
    versions.set(itemId, status.version)
    return status.version
  }

  async function encryptInput(itemId: string, input: VaultItemInput): Promise<{
    overview_ciphertext: string
    overview_nonce: string
    detail_ciphertext: string
    detail_nonce: string
    domain_hmac: string | null
  }> {
    const { dek, bytes } = requireDek()
    const overview = await encryptBlock(dek, userId ?? '', itemId, 'overview', buildOverviewJson(input))
    const detail = await encryptBlock(dek, userId ?? '', itemId, 'detail', buildDetailJson(input))
    const domainHmac = await computeDomainHmac(bytes, input.url)
    return {
      overview_ciphertext: overview.ciphertext,
      overview_nonce: overview.nonce,
      detail_ciphertext: detail.ciphertext,
      detail_nonce: detail.nonce,
      domain_hmac: domainHmac,
    }
  }

  /**
   * Decrypts every item into backup-export shape (overview/detail as
   * structured plaintext, version from the list, domain_hmac recomputed
   * from the DEK). Reads fresh from the server so an export never uses a
   * stale page snapshot.
   */
  async function collectExportItems(signal?: AbortSignal): Promise<BackupExportItem[]> {
    const { bytes } = requireDek()
    const overviews = await client.list(signal)
    const items: BackupExportItem[] = []
    for (const overview of overviews) {
      const item = await client.getItem(overview.id, signal)
      const version = versions.get(overview.id) ?? dtoCache.get(overview.id)?.version
      if (!Number.isSafeInteger(version) || (version as number) < 1) {
        throw new VaultApiError('export_failed', 500, 'export_failed')
      }
      items.push({
        itemId: item.id,
        version: version as number,
        overview: {
          name: item.name,
          url: item.url,
          username: item.username,
          category: item.category,
          tags: item.tags,
          favorite: item.favorite,
          icon: item.icon,
        },
        detail: {
          password: item.password,
          note: item.note,
          totp_secret: item.totpSecret ?? null,
          passkey: item.passkey
            ? { credential_id: item.passkey.credentialId, public_key: item.passkey.publicKey, rp_id: item.passkey.rpId }
            : null,
          recovery_codes: item.recoveryCodes?.length
            ? item.recoveryCodes.map((code) => ({ id: code.id, value: code.value }))
            : null,
          mnemonic: item.mnemonic?.length ? item.mnemonic : null,
        },
        domainHmac: await computeDomainHmac(bytes, item.url),
      })
    }
    return items
  }

  async function listUserAnnouncements(read: boolean, signal?: AbortSignal): Promise<UserAnnouncement[]> {
    throwIfAborted(signal)
    if (!accessToken) throw new VaultApiError('unauthorized', 401)
    const response = await request<{ announcements?: unknown }>(read ? '/v1/announcements?read=true' : '/v1/announcements', { method: 'GET' }, signal)
    if (!Array.isArray(response.announcements)) throw new VaultApiError('invalid_response', 500)
    return response.announcements.map((item) => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) throw new VaultApiError('invalid_response', 500)
      const record = item as Record<string, unknown>
      if (typeof record.id !== 'string' || typeof record.title !== 'string' || typeof record.body !== 'string'
        || (record.level !== 'info' && record.level !== 'warning' && record.level !== 'maintenance')
        || typeof record.published_at !== 'string'
        || (record.expires_at !== null && typeof record.expires_at !== 'string')) {
        throw new VaultApiError('invalid_response', 500)
      }
      return {
        id: record.id,
        title: record.title,
        body: record.body,
        level: record.level,
        published_at: record.published_at,
        expires_at: record.expires_at,
      }
    })
  }

  const client: VaultClient = {
    async login(email: string, loginPassword: string, signal?: AbortSignal): Promise<VaultIdentity> {
      throwIfAborted(signal)
      dropSession()
      const response = await fetch(`${baseUrl}/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        signal,
        body: JSON.stringify({
          email: email.trim(),
          login_password: loginPassword,
          device_name: await deviceName(),
          device_type: 'web',
          ...(deviceId ? { device_id: deviceId } : {}),
        }),
      })
      if (!response.ok) {
        const code = await readErrorCode(response)
        throw new VaultApiError(code ?? 'login_failed', response.status)
      }
      const body = (await response.json()) as { device_id?: unknown; access_token?: unknown }
      if (typeof body.access_token !== 'string' || !body.access_token) {
        throw new VaultApiError('login_failed', response.status)
      }
      accessToken = body.access_token
      if (typeof body.device_id === 'string' && body.device_id) {
        deviceId = body.device_id
        storeDeviceId(deviceId)
      }
      const sub = decodeJwtSub(accessToken)
      if (!sub) throw new VaultApiError('login_failed', response.status)
      userId = sub
      return client.getCurrentUser(signal)
    },

    async register(email: string, loginPassword: string, signal?: AbortSignal): Promise<{ emailVerificationRequired: boolean }> {
      throwIfAborted(signal)
      const response = await fetch(`${baseUrl}/v1/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        signal,
        body: JSON.stringify({ email: email.trim(), login_password: loginPassword }),
      })
      if (!response.ok) {
        const code = await readErrorCode(response)
        throw new VaultApiError(code ?? 'register_failed', response.status)
      }
      // A server that predates the flag is treated as verification on, so
      // the verification step is shown and the disabled fallback still applies.
      const body = (await response.json()) as { email_verification_required?: unknown }
      return { emailVerificationRequired: body.email_verification_required !== false }
    },

    async hasVaultKey(signal?: AbortSignal): Promise<boolean> {
      throwIfAborted(signal)
      if (!accessToken || !userId) throw new VaultApiError('unauthorized', 401)
      try {
        await fetchVaultKey(signal)
        return true
      } catch (error) {
        if (error instanceof VaultApiError && error.status === 404) return false
        if (error instanceof VaultApiError && error.status === 403 && error.code === 'consent_required') {
          // Vault setup submits this consent anyway; accept it here so the
          // existence check can complete, then retry once.
          const policyVersion = await client.fetchPolicyVersion(signal)
          await client.submitConsent(policyVersion, signal)
          try {
            await fetchVaultKey(signal)
            return true
          } catch (retryError) {
            if (retryError instanceof VaultApiError && retryError.status === 404) return false
            throw retryError
          }
        }
        throw error
      }
    },

    async getCurrentUser(signal?: AbortSignal): Promise<VaultIdentity> {
      throwIfAborted(signal)
      if (!accessToken) throw new VaultApiError('unauthorized', 401)
      const identity = await request<{ id?: unknown; email?: unknown; display_name?: unknown; avatar_url?: unknown }>('/v1/auth/me', { method: 'GET' }, signal)
      if (typeof identity.id !== 'string' || !identity.id || typeof identity.email !== 'string' || !identity.email) {
        throw new VaultApiError('unauthorized', 401)
      }
      userId = identity.id
      return {
        id: identity.id,
        email: identity.email,
        display_name: typeof identity.display_name === 'string' ? identity.display_name : null,
        avatar_url: typeof identity.avatar_url === 'string' ? identity.avatar_url : null,
      }
    },

    async getUserPreferences(signal?: AbortSignal): Promise<UserPreferences> {
      throwIfAborted(signal)
      if (!accessToken) throw new VaultApiError('unauthorized', 401)
      const preferences = await request<{
        auto_lock_minutes?: unknown
        notify_announcements?: unknown
        notify_info?: unknown
        notify_warning?: unknown
        notify_maintenance?: unknown
      }>('/v1/user/preferences', { method: 'GET' }, signal)
      return parseUserPreferences(preferences)
    },

    async updateUserPreferences(autoLockMinutes: number, signal?: AbortSignal): Promise<UserPreferences> {
      throwIfAborted(signal)
      if (!accessToken) throw new VaultApiError('unauthorized', 401)
      const preferences = await request<Record<string, unknown>>('/v1/user/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ auto_lock_minutes: autoLockMinutes }),
      }, signal)
      return parseUserPreferences(preferences)
    },

    async updateNotificationPreferences(input: NotificationPreferencesInput, signal?: AbortSignal): Promise<UserPreferences> {
      throwIfAborted(signal)
      if (!accessToken) throw new VaultApiError('unauthorized', 401)
      const preferences = await request<Record<string, unknown>>('/v1/user/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          notify_announcements: input.notify_announcements,
          notify_info: input.notify_info,
          notify_warning: input.notify_warning,
          notify_maintenance: input.notify_maintenance,
          notify_email: input.notify_email,
        }),
      }, signal)
      return parseUserPreferences(preferences)
    },

    async updateUserProfile(input: { display_name?: string; avatar_url?: string }, signal?: AbortSignal): Promise<VaultIdentity> {
      throwIfAborted(signal)
      if (!accessToken) throw new VaultApiError('unauthorized', 401)
      const profile = await request<{ id?: unknown; email?: unknown; display_name?: unknown; avatar_url?: unknown }>('/v1/user/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      }, signal)
      if (typeof profile.id !== 'string' || typeof profile.email !== 'string' || (profile.display_name !== null && typeof profile.display_name !== 'string') || (profile.avatar_url !== null && typeof profile.avatar_url !== 'string')) {
        throw new VaultApiError('invalid_response', 500)
      }
      return { id: profile.id, email: profile.email, display_name: profile.display_name, avatar_url: profile.avatar_url }
    },

    async changePassword(oldLoginPassword: string, newLoginPassword: string, signal?: AbortSignal): Promise<void> {
      throwIfAborted(signal)
      if (!accessToken) throw new VaultApiError('unauthorized', 401)
      await request<void>('/v1/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ old_login_password: oldLoginPassword, new_login_password: newLoginPassword }),
      }, signal)
    },

    async listUnreadAnnouncements(signal?: AbortSignal): Promise<UserAnnouncement[]> {
      return listUserAnnouncements(false, signal)
    },

    async listReadAnnouncements(signal?: AbortSignal): Promise<UserAnnouncement[]> {
      return listUserAnnouncements(true, signal)
    },

    async markAnnouncementRead(announcementId: string, signal?: AbortSignal): Promise<{ announcement_id: string; read_at: string }> {
      throwIfAborted(signal)
      if (!accessToken) throw new VaultApiError('unauthorized', 401)
      const result = await request<{ announcement_id?: unknown; read_at?: unknown }>(`/v1/announcements/${encodeURIComponent(announcementId)}/read`, { method: 'POST' }, signal)
      if (typeof result.announcement_id !== 'string' || typeof result.read_at !== 'string') {
        throw new VaultApiError('invalid_response', 500)
      }
      return { announcement_id: result.announcement_id, read_at: result.read_at }
    },

    async verifyEmail(email: string, code: string, signal?: AbortSignal): Promise<void> {
      throwIfAborted(signal)
      const response = await fetch(`${baseUrl}/v1/auth/verify-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        signal,
        body: JSON.stringify({ email: email.trim(), code: code.trim() }),
      })
      if (!response.ok) {
        const errorCode = await readErrorCode(response)
        throw new VaultApiError(errorCode ?? 'email_verification_failed', response.status)
      }
    },

    async resendVerification(email: string, signal?: AbortSignal): Promise<void> {
      throwIfAborted(signal)
      const response = await fetch(`${baseUrl}/v1/auth/resend-verification`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        signal,
        body: JSON.stringify({ email: email.trim() }),
      })
      if (!response.ok) {
        const code = await readErrorCode(response)
        throw new VaultApiError(code ?? 'resend_verification_failed', response.status)
      }
    },

    async forgotPassword(email: string, signal?: AbortSignal): Promise<void> {
      throwIfAborted(signal)
      const response = await fetch(`${baseUrl}/v1/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        signal,
        body: JSON.stringify({ email: email.trim() }),
      })
      if (!response.ok) {
        const code = await readErrorCode(response)
        throw new VaultApiError(code ?? 'forgot_password_failed', response.status)
      }
    },

    async resetPassword(email: string, code: string, newLoginPassword: string, signal?: AbortSignal): Promise<void> {
      throwIfAborted(signal)
      const response = await fetch(`${baseUrl}/v1/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        signal,
        body: JSON.stringify({ email: email.trim(), code: code.trim(), new_login_password: newLoginPassword }),
      })
      if (!response.ok) {
        const code = await readErrorCode(response)
        throw new VaultApiError(code ?? 'reset_password_failed', response.status)
      }
    },

    async fetchPolicyVersion(signal?: AbortSignal): Promise<string> {
      throwIfAborted(signal)
      const response = await fetch(`${baseUrl}/v1/health`, { method: 'GET', signal })
      if (!response.ok) throw new VaultApiError('health_check_failed', response.status)
      const body = (await response.json()) as { policy_version?: unknown }
      if (typeof body.policy_version !== 'string' || !body.policy_version) {
        throw new VaultApiError('policy_version_unavailable', response.status)
      }
      return body.policy_version
    },

    async submitConsent(policyVersion: string, signal?: AbortSignal): Promise<void> {
      throwIfAborted(signal)
      await request<unknown>('/v1/auth/consent', {
        method: 'POST',
        body: JSON.stringify({ policy_version: policyVersion }),
      }, signal)
    },

    async uploadVaultKey(input: VaultKeyUploadInput, signal?: AbortSignal): Promise<VaultKeyRecord> {
      throwIfAborted(signal)
      return request<VaultKeyRecord>('/v1/vault-key', {
        method: 'POST',
        body: JSON.stringify(input),
      }, signal)
    },

    async unlock(masterPassword: string, signal?: AbortSignal): Promise<void> {
      throwIfAborted(signal)
      if (!accessToken || !userId) throw new VaultApiError('unauthorized', 401)
      dropVaultState()
      try {
        await loadDek(masterPassword, signal)
      } catch (error) {
        dropVaultState()
        if (error instanceof VaultApiError) throw error
        // GCM tag mismatch (wrong master password) or bad KDF params surface here.
        throw new VaultApiError('invalid_master_password', 401, 'invalid_master_password')
      }
    },

    async list(signal?: AbortSignal): Promise<VaultListItem[]> {
      throwIfAborted(signal)
      requireDek()
      const items: VaultListItem[] = []
      let cursor: string | null = null
      let serverDekVersion: number | null = null
      for (;;) {
        throwIfAborted(signal)
        const query: string = cursor ? `?cursor=${encodeURIComponent(cursor)}&limit=100` : '?limit=100'
        const page: VaultListPageDto = await request<VaultListPageDto>(`/v1/vault/list${query}`, { method: 'GET' }, signal)
        serverDekVersion = page.dek_version
        for (const dto of page.items) {
          items.push(await decryptOverview(dto))
        }
        if (!page.has_more || !page.next_cursor) break
        cursor = page.next_cursor
      }
      if (serverDekVersion !== null && serverDekVersion !== dekVersion) {
        // The DEK rotated between the vault-key download and this list;
        // the loaded DEK is stale, so the user must unlock again.
        dropVaultState()
        throw new VaultApiError('dek_rotated', 409, 'dek_rotated')
      }
      items.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
      return items
    },

    async getItem(itemId: string, signal?: AbortSignal): Promise<VaultItem> {
      throwIfAborted(signal)
      requireDek()
      let dto = dtoCache.get(itemId)
      if (!dto) {
        await client.list(signal)
        dto = dtoCache.get(itemId)
      }
      if (!dto) throw new VaultApiError('not_found', 404)
      const overview = await decryptOverview(dto)
      return decryptDetail(dto, overview)
    },

    async createItem(input: VaultItemInput, signal?: AbortSignal): Promise<VaultItem> {
      throwIfAborted(signal)
      requireDek()
      let itemId = randomUuid()
      let payload = await encryptInput(itemId, input)
      const createBody = () => ({
        id: itemId,
        base_version: 0,
        version: 1,
        ...payload,
      })
      let created: { id: string; version: number; updated_at: string }
      try {
        created = await request<{ id: string; version: number; updated_at: string }>('/v1/vault/items', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(createBody()),
        }, signal)
      } catch (error) {
        if (error instanceof VaultApiError && error.code === 'item_id_conflict') {
          // The ciphertext embeds the item id in its AAD, so a new id needs
          // a fresh encryption — reusing the old ciphertext would store an
          // item that can never be decrypted again.
          itemId = randomUuid()
          payload = await encryptInput(itemId, input)
          created = await request<{ id: string; version: number; updated_at: string }>('/v1/vault/items', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(createBody()),
          }, signal)
        } else {
          throw error
        }
      }
      const dto: EncryptedVaultItemDto = {
        id: created.id,
        version: created.version,
        overview_ciphertext: payload.overview_ciphertext,
        overview_nonce: payload.overview_nonce,
        detail_ciphertext: payload.detail_ciphertext,
        detail_nonce: payload.detail_nonce,
        domain_hmac: payload.domain_hmac,
        updated_at: created.updated_at,
        device_id: deviceId ?? null,
      }
      versions.set(created.id, created.version)
      dtoCache.set(created.id, dto)
      const overview = await decryptOverview(dto)
      return decryptDetail(dto, overview)
    },

    async updateItem(itemId: string, input: VaultItemInput, signal?: AbortSignal): Promise<VaultItem> {
      throwIfAborted(signal)
      requireDek()
      const baseVersion = await fetchItemVersion(itemId, signal)
      const payload = await encryptInput(itemId, input)
      const updated = await request<{ id: string; version: number; updated_at: string }>(`/v1/vault/items/${itemId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base_version: baseVersion, version: baseVersion + 1, ...payload }),
      }, signal)
      const dto: EncryptedVaultItemDto = {
        id: updated.id,
        version: updated.version,
        overview_ciphertext: payload.overview_ciphertext,
        overview_nonce: payload.overview_nonce,
        detail_ciphertext: payload.detail_ciphertext,
        detail_nonce: payload.detail_nonce,
        domain_hmac: payload.domain_hmac,
        updated_at: updated.updated_at,
        device_id: deviceId ?? null,
      }
      versions.set(updated.id, updated.version)
      dtoCache.set(updated.id, dto)
      const overview = await decryptOverview(dto)
      return decryptDetail(dto, overview)
    },

    async deleteItem(itemId: string, signal?: AbortSignal): Promise<void> {
      throwIfAborted(signal)
      requireDek()
      const baseVersion = await fetchItemVersion(itemId, signal)
      await request<{ id: string; version: number; updated_at: string }>(`/v1/vault/items/${itemId}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ base_version: baseVersion }),
      }, signal)
      versions.delete(itemId)
      dtoCache.delete(itemId)
    },

    async exportBackup(signal?: AbortSignal): Promise<Uint8Array | null> {
      throwIfAborted(signal)
      if (!dekBytes || !kekBytes || !vaultKeyRecord || !userId) return null
      const items = await collectExportItems(signal)
      const container = await buildBackupContainer({
        sourceUserId: userId,
        dek: dekBytes,
        dekVersion: vaultKeyRecord.dek_version,
        kekWrapping: {
          wrappingKey: kekBytes,
          kdfSalt: vaultKeyRecord.kdf_salt,
          kdfParams: vaultKeyRecord.kdf_params,
          kind: 'kek',
          masterPasswordVersion: vaultKeyRecord.master_password_version,
        },
        items,
      })
      return new TextEncoder().encode(container)
    },

    async exportBackupFull(masterPassword: string, recoveryKeyInput: string, signal?: AbortSignal): Promise<Uint8Array> {
      throwIfAborted(signal)
      const { bytes: dek, version: currentDekVersion } = requireDek()
      if (!vaultKeyRecord || !userId) throw new VaultApiError('vault_locked', 401, 'vault_locked')
      let recoveryKey: string
      try {
        recoveryKey = await validateRecoveryKey(recoveryKeyInput)
      } catch {
        throw new VaultApiError('invalid_recovery_key', 400, 'invalid_recovery_key')
      }
      const params = parseKdfParams(vaultKeyRecord.kdf_params)
      // Verify the re-entered master password against the retained wrapped
      // DEK before building: a wrong password must fail here, never produce
      // a backup whose KEK wrapping cannot be opened.
      const kekCandidate = await deriveKek(masterPassword, vaultKeyRecord.kdf_salt, params)
      try {
        await unwrapDek(vaultKeyRecord.wrapped_dek, vaultKeyRecord.nonce, kekCandidate, userId, vaultKeyRecord.dek_version)
      } catch {
        kekCandidate.fill(0)
        throw new VaultApiError('invalid_master_password', 401, 'invalid_master_password')
      }
      throwIfAborted(signal)
      const recoverySalt = toBase64(randomBytes(16))
      const recoveryWrappingKey = await deriveRecoveryWrappingKey(recoveryKey, recoverySalt, params)
      try {
        const items = await collectExportItems(signal)
        const container = await buildBackupContainer({
          sourceUserId: userId,
          dek,
          dekVersion: currentDekVersion,
          kekWrapping: {
            wrappingKey: kekCandidate,
            kdfSalt: vaultKeyRecord.kdf_salt,
            kdfParams: vaultKeyRecord.kdf_params,
            kind: 'kek',
            masterPasswordVersion: vaultKeyRecord.master_password_version,
          },
          recoveryWrapping: {
            wrappingKey: recoveryWrappingKey,
            kdfSalt: recoverySalt,
            kdfParams: vaultKeyRecord.kdf_params,
            kind: 'recovery_key',
          },
          items,
        })
        return new TextEncoder().encode(container)
      } finally {
        kekCandidate.fill(0)
        recoveryWrappingKey.fill(0)
      }
    },

    async verifyMasterPassword(masterPassword: string, signal?: AbortSignal): Promise<void> {
      throwIfAborted(signal)
      if (!vaultKeyRecord || !userId) throw new VaultApiError('vault_locked', 401, 'vault_locked')
      const params = parseKdfParams(vaultKeyRecord.kdf_params)
      const kekCandidate = await deriveKek(masterPassword, vaultKeyRecord.kdf_salt, params)
      try {
        await unwrapDek(vaultKeyRecord.wrapped_dek, vaultKeyRecord.nonce, kekCandidate, userId, vaultKeyRecord.dek_version)
      } catch {
        kekCandidate.fill(0)
        throw new VaultApiError('invalid_master_password', 401, 'invalid_master_password')
      }
      kekCandidate.fill(0)
    },

    exportSessionUnlock() {
      if (!dekBytes || !kekBytes || dekVersion === null || !vaultKeyRecord) return null
      return { dek: toBase64(dekBytes), kek: toBase64(kekBytes), version: dekVersion, record: vaultKeyRecord }
    },

    async restoreSessionUnlock(blob) {
      const dek = fromBase64(blob.dek)
      const kek = fromBase64(blob.kek)
      const key = await importDek(dek)
      dekBytes = dek
      dekKey = key
      dekVersion = blob.version
      kekBytes = kek
      vaultKeyRecord = blob.record
    },

    lock() {
      dropVaultState()
    },

    refreshAccessToken,

    async logout() {
      try {
        await fetch(`${baseUrl}/v1/auth/logout`, { method: 'POST', credentials: 'include' })
      } catch {
        // The local session is cleared regardless; a failed server logout is not fatal.
      }
      dropSession()
    },

    async requestDeleteCode(): Promise<void> {
      await request<{ code: string; message: string }>('/v1/auth/request-delete-code', { method: 'POST' })
    },

    async deleteAccount(input: { loginPassword: string; emailCode: string; backupExportedConfirmed: boolean }): Promise<void> {
      await request<{ code: string; message: string }>('/v1/auth/delete-account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          login_password: input.loginPassword,
          email_code: input.emailCode,
          backup_exported_confirmed: input.backupExportedConfirmed,
        }),
      })
    },

    async listDevices(signal?: AbortSignal): Promise<DeviceListItem[]> {
      const page = await request<{ devices: Array<{ id: string; device_name: string; device_type: string; created_at: string; revoked_at: string | null; last_active_at: string | null }> }>('/v1/devices', { method: 'GET' }, signal)
      return page.devices.map((device) => ({
        id: device.id,
        deviceName: device.device_name,
        deviceType: device.device_type,
        createdAt: device.created_at,
        revokedAt: device.revoked_at,
        lastActiveAt: device.last_active_at,
      }))
    },

    async revokeDevice(deviceId: string, signal?: AbortSignal): Promise<void> {
      await request<void>(`/v1/devices/${deviceId}`, { method: 'DELETE' }, signal)
    },

    async getBillingSubscription(signal?: AbortSignal): Promise<{ plan: BillingPlanView; subscription: BillingSubscription | null; usage: BillingUsage; billingConfigured: boolean }> {
      throwIfAborted(signal)
      if (!accessToken) throw new VaultApiError('unauthorized', 401)
      const body = await request<{
        plan?: unknown
        subscription?: unknown
        usage?: unknown
        billing_configured?: unknown
      }>('/v1/billing/subscription', { method: 'GET' }, signal)
      const plan = body.plan as Record<string, unknown> | undefined
      const usage = body.usage as Record<string, unknown> | undefined
      if (!plan || typeof plan.code !== 'string' || (plan.code !== 'free' && plan.code !== 'pro' && plan.code !== 'cloud')
        || typeof plan.name !== 'string' || typeof plan.storage_limit_bytes !== 'number'
        || (plan.mcp_monthly_limit !== null && typeof plan.mcp_monthly_limit !== 'number')
        || typeof plan.browser_extension !== 'boolean'
        || !usage || typeof usage.storage_used_bytes !== 'number' || typeof usage.mcp_used !== 'number'
        || typeof body.billing_configured !== 'boolean') {
        throw new VaultApiError('invalid_response', 500)
      }
      return {
        plan: {
          code: plan.code,
          name: plan.name,
          storageLimitBytes: plan.storage_limit_bytes,
          mcpMonthlyLimit: plan.mcp_monthly_limit as number | null,
          browserExtension: plan.browser_extension,
        },
        subscription: parseBillingSubscription(body.subscription),
        usage: { storageUsedBytes: usage.storage_used_bytes, mcpUsed: usage.mcp_used },
        billingConfigured: body.billing_configured,
      }
    },

    async listBillingPayments(cursor: string | null, limit = 100, signal?: AbortSignal): Promise<{ payments: BillingPayment[]; hasMore: boolean; nextCursor: string | null }> {
      throwIfAborted(signal)
      if (!accessToken) throw new VaultApiError('unauthorized', 401)
      const query = new URLSearchParams({ limit: String(limit) })
      if (cursor) query.set('cursor', cursor)
      const body = await request<{ payments?: unknown; has_more?: unknown; next_cursor?: unknown }>(`/v1/billing/payments?${query.toString()}`, { method: 'GET' }, signal)
      if (!Array.isArray(body.payments) || typeof body.has_more !== 'boolean' || (body.next_cursor !== null && typeof body.next_cursor !== 'string')) {
        throw new VaultApiError('invalid_response', 500)
      }
      return {
        payments: body.payments.map((item) => {
          if (typeof item !== 'object' || item === null || Array.isArray(item)) throw new VaultApiError('invalid_response', 500)
          const record = item as Record<string, unknown>
          if (typeof record.id !== 'string' || (record.subscription_id !== null && typeof record.subscription_id !== 'string')
            || typeof record.provider !== 'string' || typeof record.amount_cents !== 'number' || typeof record.currency !== 'string'
            || (record.status !== 'succeeded' && record.status !== 'failed' && record.status !== 'refunded' && record.status !== 'processing')
            || (record.charge_type !== 'new' && record.charge_type !== 'renewal' && record.charge_type !== 'plan_change')
            || (record.paid_at !== null && typeof record.paid_at !== 'string')) {
            throw new VaultApiError('invalid_response', 500)
          }
          return {
            id: record.id,
            subscriptionId: record.subscription_id as string | null,
            provider: record.provider,
            amountCents: record.amount_cents,
            currency: record.currency,
            status: record.status,
            chargeType: record.charge_type,
            paidAt: record.paid_at as string | null,
          }
        }),
        hasMore: body.has_more,
        nextCursor: body.next_cursor as string | null,
      }
    },

    async createBillingCheckout(planCode: 'pro' | 'cloud', interval: 'month' | 'year', signal?: AbortSignal): Promise<{ checkoutUrl: string }> {
      throwIfAborted(signal)
      if (!accessToken) throw new VaultApiError('unauthorized', 401)
      const body = await request<{ checkout_url?: unknown }>('/v1/billing/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan_code: planCode, interval }),
      }, signal)
      if (typeof body.checkout_url !== 'string' || !body.checkout_url) {
        throw new VaultApiError('invalid_response', 500)
      }
      return { checkoutUrl: body.checkout_url }
    },

    async cancelBillingSubscription(signal?: AbortSignal): Promise<BillingSubscription> {
      throwIfAborted(signal)
      if (!accessToken) throw new VaultApiError('unauthorized', 401)
      const body = await request<{ subscription?: unknown }>('/v1/billing/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      }, signal)
      const subscription = parseBillingSubscription(body.subscription)
      if (!subscription) throw new VaultApiError('invalid_response', 500)
      return subscription
    },

    async changeBillingPlan(planCode: 'pro' | 'cloud', interval: 'month' | 'year', signal?: AbortSignal): Promise<BillingSubscription> {
      throwIfAborted(signal)
      if (!accessToken) throw new VaultApiError('unauthorized', 401)
      const body = await request<{ subscription?: unknown }>('/v1/billing/change-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan_code: planCode, interval }),
      }, signal)
      const subscription = parseBillingSubscription(body.subscription)
      if (!subscription) throw new VaultApiError('invalid_response', 500)
      return subscription
    },

    async redeemGiftCode(code: string, signal?: AbortSignal): Promise<BillingSubscription> {
      throwIfAborted(signal)
      if (!accessToken) throw new VaultApiError('unauthorized', 401)
      const body = await request<{ subscription?: unknown }>('/v1/billing/gift/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code.trim() }),
      }, signal)
      const subscription = parseBillingSubscription(body.subscription)
      if (!subscription) throw new VaultApiError('invalid_response', 500)
      return subscription
    },

    getCurrentDeviceId(): string | undefined {
      return loadStoredDeviceId()
    },

    getAccessToken() {
      return accessToken
    },

    setSessionExpiredHandler(handler: (() => void) | null) {
      sessionExpiredHandler = handler
    },
  }

  return client
}
