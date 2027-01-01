import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  HEARTBEAT_INTERVAL_MS,
  createOccupancyHeartbeat,
} from "./occupancyHeartbeat"

const ROOM = "lms-summit-5"

function storeAccess(overrides: Record<string, unknown> = {}) {
  sessionStorage.setItem(
    "loungemesh:access",
    JSON.stringify({
      jwt: null,
      displayName: "Alice",
      jitsiRoom: ROOM,
      role: "attendee",
      capabilities: [],
      grant: "signed-grant",
      expiresAt: new Date(Date.now() + 7200_000).toISOString(),
      ...overrides,
    }),
  )
}

describe("createOccupancyHeartbeat", () => {
  const fetchMock = vi.fn()
  const sent = () =>
    fetchMock.mock.calls.map(([url]) =>
      String(url).replace("/api/integration/", ""),
    )

  beforeEach(() => {
    vi.useFakeTimers()
    fetchMock.mockReset().mockResolvedValue({ ok: true })
    vi.stubGlobal("fetch", fetchMock)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it("sends a heartbeat right away and then well inside the 90 second server limit", () => {
    storeAccess()
    const occupancy = createOccupancyHeartbeat(() => true)
    occupancy.start(ROOM)
    expect(fetchMock).toHaveBeenCalledWith("/api/integration/heartbeat", {
      method: "POST",
      keepalive: true,
    })
    expect(HEARTBEAT_INTERVAL_MS).toBeLessThanOrEqual(45_000)

    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS * 3)
    expect(sent()).toEqual(["heartbeat", "heartbeat", "heartbeat", "heartbeat"])
    occupancy.leave()
  })

  it("keeps a single timer when the connection is established again", () => {
    storeAccess()
    const occupancy = createOccupancyHeartbeat(() => true)
    occupancy.start(ROOM)
    occupancy.start(ROOM)
    fetchMock.mockClear()
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS)
    expect(sent()).toEqual(["heartbeat"])
    occupancy.leave()
  })

  it("skips heartbeats while the connection is down", () => {
    storeAccess()
    let connected = true
    const occupancy = createOccupancyHeartbeat(() => connected)
    occupancy.start(ROOM)
    fetchMock.mockClear()
    connected = false
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS * 2)
    expect(fetchMock).not.toHaveBeenCalled()
    occupancy.leave()
  })

  it("stops the heartbeat and frees the slot once on leave", () => {
    storeAccess()
    const occupancy = createOccupancyHeartbeat(() => true)
    occupancy.start(ROOM)
    occupancy.leave()
    occupancy.leave()
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS * 3)
    expect(sent()).toEqual(["heartbeat", "leave"])
    expect(fetchMock).toHaveBeenLastCalledWith("/api/integration/leave", {
      method: "POST",
      keepalive: true,
    })
  })

  it("frees the slot on page hide but resumes if the page comes back", () => {
    storeAccess()
    const occupancy = createOccupancyHeartbeat(() => true)
    occupancy.start(ROOM)
    occupancy.release()
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS)
    expect(sent()).toEqual(["heartbeat", "leave", "heartbeat"])
    occupancy.leave()
  })

  it.each([
    ["a standalone meeting", undefined],
    ["access that belongs to another room", { jitsiRoom: "lms-summit-6" }],
    ["legacy token access without a grant", { grant: undefined }],
  ])("sends nothing for %s", (_label, overrides) => {
    if (overrides) storeAccess(overrides)
    const occupancy = createOccupancyHeartbeat(() => true)
    occupancy.start(ROOM)
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS * 2)
    occupancy.release()
    occupancy.leave()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("ignores network errors", async () => {
    storeAccess()
    fetchMock.mockRejectedValue(new Error("offline"))
    const occupancy = createOccupancyHeartbeat(() => true)
    occupancy.start(ROOM)
    await vi.advanceTimersByTimeAsync(HEARTBEAT_INTERVAL_MS)
    occupancy.leave()
    expect(sent()).toEqual(["heartbeat", "heartbeat", "leave"])
  })
})
