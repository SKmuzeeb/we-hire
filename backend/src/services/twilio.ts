import { AppError } from '../app/errors.ts'

/**
 * Minimal Twilio Voice client (REST, no SDK). Twilio dials the number, turns the other side's
 * speech into text (<Gather input="speech">) and reads our replies aloud (<Say>); what to say is
 * decided by our own AI on every turn. The auth token is only sent in the Authorization header.
 */
export interface TwilioKeys {
  accountSid: string
  authToken: string
  from: string
  fetchImpl?: typeof fetch
}

const api = (sid: string) => `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}`

async function call<T>(keys: TwilioKeys, path: string, form: [string, string][]): Promise<T> {
  const res = await (keys.fetchImpl ?? fetch)(`${api(keys.accountSid)}${path}`, {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${keys.accountSid}:${keys.authToken}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => {
    throw new AppError(502, 'phone_unavailable', 'The phone service is not reachable. Try again shortly.')
  })
  if (res.status === 401) throw new AppError(502, 'phone_misconfigured', 'Twilio rejected the account SID or auth token.')
  if (!res.ok) {
    const b = (await res.json().catch(() => ({}))) as { message?: string; code?: number }
    if (TRIAL_PARAMS.test(b.message ?? '')) throw new TrialParamsError()
    // 21219/21608/573002: trial accounts can only call verified numbers.
    const hint = b.code === 21219 || b.code === 21608 || b.code === 573002 ? ' On a Twilio trial, verify this number first (Twilio console → Phone Numbers → Verified Caller IDs).' : ''
    throw new AppError(502, 'phone_error', `Twilio refused the call${b.message ? `: ${b.message.slice(0, 200).replace(/\.$/, '')}` : ''}.${hint}`)
  }
  return (await res.json()) as T
}

const TRIAL_PARAMS = /trial accounts have limited parameter access/i
class TrialParamsError extends AppError {
  constructor() {
    super(502, 'phone_error', 'Twilio trial accounts do not accept some call settings.')
  }
}

/**
 * Start an outbound call. Twilio fetches `url` for the first instructions and posts status changes to
 * `statusCallback`. Trial accounts refuse Method, StatusCallbackMethod, Timeout and TimeLimit, so the
 * call is retried with only the settings they accept (the defaults are POST, and the 10-minute cap
 * is then enforced by the conversation itself, see sales.ts).
 */
export async function placeCall(keys: TwilioKeys, input: { to: string; url: string; statusCallback: string; timeLimitS: number }) {
  const basic: [string, string][] = [
    ['To', input.to],
    ['From', keys.from],
    ['Url', input.url],
    ['StatusCallback', input.statusCallback],
    ['StatusCallbackEvent', 'initiated'],
    ['StatusCallbackEvent', 'ringing'],
    ['StatusCallbackEvent', 'answered'],
    ['StatusCallbackEvent', 'completed'],
  ]
  try {
    return await call<{ sid: string; status: string }>(keys, '/Calls.json', [...basic, ['Method', 'POST'], ['StatusCallbackMethod', 'POST'], ['Timeout', '30'], ['TimeLimit', String(input.timeLimitS)]])
  } catch (err) {
    if (!(err instanceof TrialParamsError)) throw err
    return call<{ sid: string; status: string }>(keys, '/Calls.json', basic)
  }
}

/** Hang up a call in progress. */
export const hangUp = (keys: TwilioKeys, sid: string) => call<{ sid: string; status: string }>(keys, `/Calls/${encodeURIComponent(sid)}.json`, [['Status', 'completed']])

const xml = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!)

export interface Voice {
  voice: string
  language: string
}
export const VOICES: Record<'india' | 'global', Voice> = {
  india: { voice: 'Polly.Aditi', language: 'en-IN' },
  global: { voice: 'Polly.Joanna', language: 'en-US' },
}

/** Say a line, then listen for the reply (posted to `next`, also when they stay silent). */
export const sayAndListen = (v: Voice, say: string, next: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><Response><Gather input="speech" action="${xml(next)}" method="POST" speechTimeout="auto" timeout="6" language="${v.language}" actionOnEmptyResult="true"><Say voice="${v.voice}" language="${v.language}">${xml(say)}</Say></Gather></Response>`

/** Say a last line and hang up. */
export const sayAndHangUp = (v: Voice, say: string) => `<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="${v.voice}" language="${v.language}">${xml(say)}</Say><Hangup/></Response>`

/** Twilio CallStatus → our status. */
export function mapStatus(s: string | undefined): 'queued' | 'ringing' | 'in_progress' | 'completed' | 'busy' | 'no_answer' | 'failed' | 'canceled' | null {
  switch (s) {
    case 'queued':
    case 'initiated':
      return 'queued'
    case 'ringing':
      return 'ringing'
    case 'in-progress':
    case 'answered':
      return 'in_progress'
    case 'completed':
      return 'completed'
    case 'busy':
      return 'busy'
    case 'no-answer':
      return 'no_answer'
    case 'failed':
      return 'failed'
    case 'canceled':
      return 'canceled'
    default:
      return null
  }
}
