export type MediaErrorKind = 'insecure' | 'permission_denied' | 'no_device' | 'in_use' | 'unknown'

export interface MediaErrorInfo {
  kind: MediaErrorKind
  title: string
  help: string
}

const info: Record<MediaErrorKind, Omit<MediaErrorInfo, 'kind'>> = {
  insecure: {
    title: 'This page is not running in a secure context',
    help: 'Camera and microphone only work on https:// or http://localhost. Open the interview link exactly as it was sent to you.',
  },
  permission_denied: {
    title: 'Camera or microphone access was blocked',
    help: 'Click the camera icon in your browser’s address bar, choose “Allow” for camera and microphone, then select Retry.',
  },
  no_device: {
    title: 'No camera or microphone was found',
    help: 'Connect a camera and microphone (or check they are enabled in your system settings), then select Retry.',
  },
  in_use: {
    title: 'Your camera or microphone is in use by another app',
    help: 'Close apps that may be using them (Zoom, Teams, Meet, OBS, another browser tab), then select Retry.',
  },
  unknown: {
    title: 'We could not start your camera and microphone',
    help: 'Reload the page and try again. If the problem continues, try another browser such as Chrome or Edge.',
  },
}

export function mediaError(kind: MediaErrorKind): MediaErrorInfo {
  return { kind, ...info[kind] }
}

/** Map a getUserMedia failure to a specific, actionable message. */
export function classifyMediaError(err: unknown): MediaErrorInfo {
  if (typeof window !== 'undefined' && !window.isSecureContext) return mediaError('insecure')
  const name = err instanceof DOMException || err instanceof Error ? err.name : ''
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return mediaError('permission_denied')
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return mediaError('no_device')
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return mediaError('in_use')
    case 'SecurityError':
      return mediaError('insecure')
    default:
      return mediaError('unknown')
  }
}
