---
name: loungemesh-eventyay-integration
description: >-
  Integration guide for Eventyay and LoungeMesh, covering opaque token exchange, Jitsi JWT lifecycle,
  postMessage iframe bridge, capability permissions, and integration testing.
---

# LoungeMesh Eventyay Integration Skill

This skill explains how LoungeMesh integrates with Eventyay via the `eventyay-loungemesh` Django plugin. Use this skill when working on access guards, ticket-gated room entry, iframe embedding, or JWT authentication renewal.

---

## 1. Integration Architecture

LoungeMesh is deployed as an independent SPA service and connects to Eventyay through two primary channels:

1. **Signed Grant & Verification Bridge**:
   - Eventyay acts as the identity provider for ticketed events.
   - Server connectivity & secret validity are verified via `GET /api/integration/verify` with header `x-service-secret`.
   - Participants entering a lounge receive a signed `HS256` grant containing event, room, role, and user identity.
   - LoungeMesh exchanges this grant at `POST /api/integration/exchange` for an authenticated session and Jitsi JWT.
2. **Iframe Embed `postMessage` Bridge**:
   - Eventyay embeds LoungeMesh in event schedule pages.
   - An origin-validated `postMessage` bridge communicates user actions, full-screen expansion, and session events.

---

## 2. Signed Grant Exchange Lifecycle

```
User clicks "Enter Lounge" in Eventyay event portal
  ↓
Eventyay core issues signed HS256 grant (TTL: 2 hours)
  ↓
Redirect or iframe: /join/<roomName>?grant=<signedGrant>
  ↓
useAccessGuard (src-vue/composables/useAccessGuard.ts):
  POST /api/integration/exchange with body { grant: signedGrant }
  ↓
LoungeMesh verifies signature against EVENTYAY_SERVICE_SECRET, sets lm_access cookie,
returns signed Jitsi JWT + user capabilities + display name + avatar
  ↓
JWT stored in browser sessionStorage
  ↓
Redirect to /session/<roomName>
  ↓
JitsiAdapter connects to Jitsi Videobridge passing JWT credentials
```

### Automatic Re-Authentication on Expiry
When a Jitsi JWT expires:
1. On a live conference auth failure (`AUTHENTICATION_REQUIRED`), `JitsiAdapter` invokes the refresh hook wired by `useMediaEngine` (`refreshJwt()`). On reload or cached-session reuse in `useAccessGuard().check()`, an expired cached JWT also triggers `refreshJwt()` before connecting.
2. `useAccessGuard` calls `GET /api/integration/session`. Issued Jitsi JWTs use a 1-hour TTL while the `lm_access` cookie uses a 2-hour sliding TTL (capped at an 8-hour absolute `maxExp` matching the maximum meeting duration), keeping the cookie valid across the JWT expiry window. Same-origin requests receive a fresh Jitsi `jwt` (preserving `avatar` and `moderator`), a renewed `expires_at` clamped to `maxExp`, and a rotated `lm_access` cookie; cross-origin requests receive claims only without a token. Legacy `opaqueToken` sessions fall back to the Eventyay token refresh endpoint if `/api/integration/session` fails.
3. Before persisting, `useAccessGuard` verifies the raw stored session identity still matches the refresh operation (without expiry-based eviction), updates `sessionStorage` with the new `jwt` and `expires_at`, and reconnects the active session without requiring a full page reload.

---

## 3. Eventyay Capabilities & Store Integration

When entering via Eventyay, `sessionFeaturesStore` initializes:
- `eventyayMeet = true`
- `eventyayRole = 'host' | 'moderator' | 'reviewer' | 'attendee'`
- `capabilities = ['moderate', 'notes', 'whiteboard', 'poll_manage']`

### Permission Logic in `sessionFeaturesStore.ts`
- **Host / Moderator**:
  - `isModerator` evaluates `eventyayRole === 'moderator' || eventyayRole === 'reviewer'`.
  - Ticketed attendee capabilities (e.g. `notes`, `whiteboard`, `poll_manage`) are evaluated dynamically against `capabilities` array.
- **Polls**:
  - Attendees in Eventyay can request or access polls (`this.canUsePoll || this.eventyayMeet`).
  - Management requires `capabilities.includes('poll_manage')` or `capabilities.includes('moderate')`.

---

## 4. Iframe Embedding & Origin Security

Configured via environment variables:
- `NGINX_ALLOW_IFRAME_FROM`: Configures `Content-Security-Policy: frame-ancestors` header at Docker runtime:
  ```env
  NGINX_ALLOW_IFRAME_FROM="https://eventyay.com https://*.eventyay.com https://dev.eventyay.com https://wikimedia.eventyay.com"
  ```
- `VITE_ALLOW_IFRAME_FROM`: Whitelisted parent origins for `src-vue/composables/useEventyayBridge.ts`:
  ```env
  VITE_ALLOW_IFRAME_FROM="https://eventyay.com,https://video.eventyay.com"
  ```
- Messages received from origins not in this whitelist are discarded immediately.

---

## 5. Testing Guidelines

When writing unit or integration tests for Eventyay flows:
- Stub environment variables using Vitest:
  ```ts
  vi.stubEnv('VITE_EVENTYAY_API_BASE', 'https://eventyay.test');
  vi.stubEnv('VITE_EVENTYAY_JWT_ENDPOINT', 'https://eventyay.test/api/v1/loungemesh/token/');
  ```
- Mock `fetch` responses matching the Eventyay token endpoint:
  ```ts
  globalThis.fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      jwt: 'mock-jitsi-jwt',
      user: { name: 'Alice', avatar: 'https://example.com/avatar.png' },
      role: 'attendee',
      capabilities: ['notes', 'whiteboard'],
    }),
  });
  ```
- Verify both success redirects to `/session/<roomName>` and failure handling rendering the inline access denied state.
- Maintain 100% test coverage across `src-vue/composables/useAccessGuard.ts` and `src-vue/composables/useEventyayBridge.ts`.
