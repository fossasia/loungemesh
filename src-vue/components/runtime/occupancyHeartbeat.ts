import { hasEventyayAccess } from "@/composables/useAccessGuard"

/** The server stops counting a participant 90 seconds after their last heartbeat. */
export const HEARTBEAT_INTERVAL_MS = 30_000

function post(action: "heartbeat" | "leave"): void {
  // keepalive lets the request finish while the page is closing.
  fetch(`/api/integration/${action}`, {
    method: "POST",
    keepalive: true,
  }).catch(() => {})
}

/** Keeps an Eventyay participant counted in the lounge's occupancy while they are in it. */
export function createOccupancyHeartbeat(isConnected: () => boolean) {
  let timer: ReturnType<typeof setInterval> | undefined

  function stopTimer() {
    clearInterval(timer)
    timer = undefined
  }

  /** Frees the slot but keeps the timer, so a page restored from the back/forward cache is counted again. */
  function release() {
    if (timer !== undefined) post("leave")
  }

  return {
    start(roomId: string) {
      stopTimer()
      if (!hasEventyayAccess(roomId)) return
      post("heartbeat")
      timer = setInterval(() => {
        if (isConnected()) post("heartbeat")
      }, HEARTBEAT_INTERVAL_MS)
    },
    release,
    leave() {
      release()
      stopTimer()
    },
  }
}
