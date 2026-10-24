/** Fullscreen helpers. `enterFullscreen` must be called from a user gesture. */
export function isFullscreen() {
  return typeof document !== 'undefined' && !!document.fullscreenElement
}

export async function enterFullscreen(): Promise<boolean> {
  const el = document.documentElement
  if (!el.requestFullscreen) return false
  try {
    await el.requestFullscreen({ navigationUI: 'hide' })
    return true
  } catch {
    return false
  }
}

export async function exitFullscreen() {
  if (isFullscreen() && document.exitFullscreen) {
    try {
      await document.exitFullscreen()
    } catch {
      /* already exited */
    }
  }
}
