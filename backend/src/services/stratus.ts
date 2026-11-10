import { AppError } from '../app/errors.ts'

/**
 * Minimal Catalyst Stratus client (REST, no SDK) so it works from both Catalyst AppSail and Vercel.
 * Auth is a Zoho OAuth refresh token (self client) with the scopes Stratus.fileop.CREATE and
 * Stratus.fileop.READ; access tokens are cached until shortly before they expire. The bucket stays
 * private: reviewers read objects through our API, never by a public link.
 */
export interface StratusKeys {
  /** The bucket URL shown in the Catalyst console, e.g. https://<bucket>-development.zohostratus.in */
  bucketUrl: string
  clientId: string
  clientSecret: string
  refreshToken: string
  accountsUrl: string
  fetchImpl?: typeof fetch
}

let cached: { token: string; expiresAt: number; key: string } | null = null

async function accessToken(k: StratusKeys): Promise<string> {
  const key = `${k.clientId}:${k.refreshToken.slice(-8)}`
  if (cached && cached.key === key && cached.expiresAt > Date.now() + 60_000) return cached.token
  const qs = new URLSearchParams({ refresh_token: k.refreshToken, client_id: k.clientId, client_secret: k.clientSecret, grant_type: 'refresh_token' })
  const res = await (k.fetchImpl ?? fetch)(`${k.accountsUrl.replace(/\/$/, '')}/oauth/v2/token?${qs}`, { method: 'POST', signal: AbortSignal.timeout(10_000) }).catch(() => {
    throw new AppError(502, 'storage_unavailable', 'Zoho sign-in for snapshot storage is not reachable.')
  })
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string }
  if (!res.ok || !body.access_token) throw new AppError(502, 'storage_misconfigured', `Zoho refused the Stratus credentials${body.error ? ` (${body.error})` : ''}.`)
  cached = { token: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000, key }
  return body.access_token
}

const objectUrl = (k: StratusKeys, objectKey: string) => `${k.bucketUrl.replace(/\/$/, '')}/${objectKey.split('/').map(encodeURIComponent).join('/')}`

export async function putObject(k: StratusKeys, objectKey: string, data: Buffer, contentType: string): Promise<string> {
  const url = objectUrl(k, objectKey)
  const res = await (k.fetchImpl ?? fetch)(url, {
    method: 'PUT',
    headers: { Authorization: `Zoho-oauthtoken ${await accessToken(k)}`, 'content-type': contentType, overwrite: 'true' },
    body: new Uint8Array(data),
    signal: AbortSignal.timeout(20_000),
  }).catch(() => {
    throw new AppError(502, 'storage_unavailable', 'Catalyst Stratus is not reachable.')
  })
  if (!res.ok) throw new AppError(502, 'storage_error', `Catalyst Stratus refused the upload (HTTP ${res.status}).`)
  return url
}

export async function getObject(k: StratusKeys, objectKey: string): Promise<{ data: Buffer; contentType: string }> {
  const res = await (k.fetchImpl ?? fetch)(objectUrl(k, objectKey), { headers: { Authorization: `Zoho-oauthtoken ${await accessToken(k)}` }, signal: AbortSignal.timeout(20_000) }).catch(() => {
    throw new AppError(502, 'storage_unavailable', 'Catalyst Stratus is not reachable.')
  })
  if (res.status === 404) throw new AppError(404, 'not_found', 'Snapshot not found in storage')
  if (!res.ok) throw new AppError(502, 'storage_error', `Catalyst Stratus refused the download (HTTP ${res.status}).`)
  return { data: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get('content-type') ?? 'image/jpeg' }
}
