/**
 * Access guard for LoungeMesh sessions.
 *
 * Flow:
 *   1. Eventyay embeds or redirects user to /join/<jitsiRoom>?grant=<signed_grant>
 *   2. This composable sends the grant to LoungeMesh's exchange endpoint:
 *      POST /api/integration/exchange { grant }
 *   3. LoungeMesh verifies the grant signature, checks allow-list and capacity,
 *      sets the session cookie, and returns the role, capabilities, and Jitsi JWT.
 *   4. For backward compatibility, legacy ?token=<opaque> is supported via
 *      VITE_EVENTYAY_JWT_ENDPOINT if configured.
 */
import { ref, readonly } from 'vue';
import { useRoute } from 'vue-router';
import { useSessionFeaturesStore } from '@/stores/sessionFeaturesStore';

export type AccessState =
  | { status: 'idle' }
  | { status: 'loading' }
  | {
      status: 'granted';
      jwt: string | null;
      displayName: string;
      jitsiRoom: string;
      role?: string;
      capabilities?: string[];
    }
  | { status: 'denied'; reason: string };

const SESSION_KEY = 'loungemesh:access';

export interface StoredAccess {
  jwt: string | null;
  displayName: string;
  jitsiRoom: string;
  role?: string;
  capabilities?: string[];
  features?: {
    notes?: boolean;
    whiteboard?: boolean;
    spatial_chat?: boolean;
    chat?: boolean;
    poll?: boolean;
  };
  expiresAt: string;
  opaqueToken?: string;
  grant?: string;
}

function readStoredAccessRaw(): StoredAccess | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StoredAccess;
  } catch {
    return null;
  }
}

function getStoredAccess(): StoredAccess | null {
  const parsed = readStoredAccessRaw();
  if (!parsed) return null;
  if (new Date(parsed.expiresAt) < new Date()) {
    sessionStorage.removeItem(SESSION_KEY);
    return null;
  }
  return parsed;
}

function isJwtExpired(token: string): boolean {
  try {
    const payload = token.split('.')[1];
    if (!payload) return false;
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    const decoded = JSON.parse(json) as { exp?: unknown };
    return typeof decoded.exp === 'number' && decoded.exp * 1000 <= Date.now();
  } catch {
    return false;
  }
}

function storeAccess(data: StoredAccess): void {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(data));
  } catch {
    /* storage full or private mode */
  }
}

export function clearStoredAccess(): void {
  sessionStorage.removeItem(SESSION_KEY);
}

export function getStoredJwt(): string | null {
  return getStoredAccess()?.jwt ?? null;
}

export function getStoredOpaqueToken(): string | null {
  return getStoredAccess()?.opaqueToken ?? null;
}

function isSameStoredSession(expected: StoredAccess, current: StoredAccess | null): current is StoredAccess {
  return (
    current !== null &&
    current.jitsiRoom === expected.jitsiRoom &&
    current.grant === expected.grant &&
    current.opaqueToken === expected.opaqueToken
  );
}

let inFlightRefresh: { session: StoredAccess; promise: Promise<string | null> } | null = null;

async function executeRefreshJwt(stored: StoredAccess): Promise<string | null> {
  // Try integration session first
  try {
    const res = await fetch('/api/integration/session');
    if (res.ok) {
      const data = await res.json();
      if (data.jwt) {
        if (!isSameStoredSession(stored, readStoredAccessRaw())) return null;
        storeAccess({ ...stored, jwt: data.jwt, expiresAt: data.expires_at ?? stored.expiresAt });
        return data.jwt;
      }
    }
  } catch {
    /* ignore */
  }

  // Legacy fallback
  if (stored.opaqueToken) {
    const endpoint = (import.meta.env.VITE_EVENTYAY_JWT_ENDPOINT as string | undefined)?.trim();
    if (!endpoint) return null;
    try {
      const refreshUrl = endpoint.replace(/\/token\/?$/, '/token/refresh/');
      const res = await fetch(refreshUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: stored.opaqueToken }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (data.jwt) {
        if (!isSameStoredSession(stored, readStoredAccessRaw())) return null;
        storeAccess({ ...stored, jwt: data.jwt, expiresAt: data.expires_at ?? stored.expiresAt });
        return data.jwt as string;
      }
    } catch {
      /* ignore */
    }
  }
  return null;
}

/** Refresh JWT using session claims or legacy endpoint */
export function refreshJwt(): Promise<string | null> {
  const stored = getStoredAccess();
  if (!stored) return Promise.resolve(null);
  if (inFlightRefresh && isSameStoredSession(inFlightRefresh.session, stored)) {
    return inFlightRefresh.promise;
  }
  const entry = {
    session: stored,
    promise: executeRefreshJwt(stored).finally(() => {
      if (inFlightRefresh === entry) {
        inFlightRefresh = null;
      }
    }),
  };
  inFlightRefresh = entry;
  return entry.promise;
}

export function useAccessGuard() {
  const state = ref<AccessState>({ status: 'idle' });
  const route = useRoute();

  async function check(jitsiRoom: string, userPin?: string): Promise<AccessState> {
    state.value = { status: 'loading' };

    const grant = String(route.query.grant ?? '').trim();
    const token = String(route.query.token ?? '').trim();
    const pin = userPin?.trim() || String(route.query.pin ?? '').trim();

    // Check sessionStorage: reuse cached session if no new grant was supplied, or if the
    // supplied grant matches the one previously exchanged for this room.
    const stored = getStoredAccess();
    if (stored && stored.jitsiRoom === jitsiRoom) {
      if (!grant || stored.grant === grant) {
        if (stored.role && stored.capabilities) {
          useSessionFeaturesStore().setIntegrationAccess(stored.role, stored.capabilities, stored.features);
        }
        let jwt = stored.jwt;
        if (stored.jwt && isJwtExpired(stored.jwt)) {
          const refreshed = await refreshJwt();
          const current = readStoredAccessRaw();
          if (!isSameStoredSession(stored, current)) {
            const denied: AccessState = { status: 'denied', reason: 'superseded' };
            state.value = denied;
            return denied;
          }
          jwt = refreshed ?? current.jwt;
        }
        const granted: AccessState = {
          status: 'granted',
          jwt,
          displayName: stored.displayName,
          jitsiRoom,
          role: stored.role,
          capabilities: stored.capabilities,
        };
        state.value = granted;
        return granted;
      }
    }

    // 1. Signed Grant flow (modern Eventyay integration)
    // When a new or different grant query param is provided, exchange it immediately rather than using stale stored access.
    if (grant) {
      try {
        const res = await fetch('/api/integration/exchange', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ grant, pin: pin || undefined }),
        });

        const data = await res.json().catch(() => ({}));

        if (!res.ok) {
          const denied: AccessState = {
            status: 'denied',
            reason: data.error || (res.status === 409 ? 'room_full' : 'not_allowed'),
          };
          state.value = denied;
          return denied;
        }

        const jwt: string | null = data.jwt || null;
        const displayName: string = data.display_name || '';
        const role: string = data.role || 'attendee';
        const capabilities: string[] = data.capabilities || [];
        const features = data.features;
        const expiresAt: string = data.expires_at || new Date(Date.now() + 7200_000).toISOString();

        storeAccess({ jwt, displayName, jitsiRoom, role, capabilities, features, expiresAt, grant });
        useSessionFeaturesStore().setIntegrationAccess(role, capabilities, features);

        const granted: AccessState = {
          status: 'granted',
          jwt,
          displayName,
          jitsiRoom,
          role,
          capabilities,
        };
        state.value = granted;
        return granted;
      } catch {
        const denied: AccessState = { status: 'denied', reason: 'network_error' };
        state.value = denied;
        return denied;
      }
    }

    // 2. Legacy token flow (backwards compatibility)
    if (token) {
      const endpoint = (import.meta.env.VITE_EVENTYAY_JWT_ENDPOINT as string | undefined)?.trim();
      if (!endpoint) {
        const granted: AccessState = { status: 'granted', jwt: null, displayName: '', jitsiRoom };
        state.value = granted;
        return granted;
      }
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token }),
        });

        if (res.status === 403) {
          const body = await res.json().catch(() => ({}));
          const denied: AccessState = {
            status: 'denied',
            reason: (body as { error?: string }).error ?? 'forbidden',
          };
          state.value = denied;
          return denied;
        }

        if (!res.ok) {
          const denied: AccessState = { status: 'denied', reason: 'server_error' };
          state.value = denied;
          return denied;
        }

        const data = await res.json();
        const jwt: string | null = data.jwt || null;
        const displayName: string = data.display_name || '';
        const expiresAt: string = data.expires_at || new Date(Date.now() + 7200_000).toISOString();

        storeAccess({ jwt, displayName, jitsiRoom, opaqueToken: token, expiresAt });
        const granted: AccessState = { status: 'granted', jwt, displayName, jitsiRoom };
        state.value = granted;
        return granted;
      } catch {
        const denied: AccessState = { status: 'denied', reason: 'network_error' };
        state.value = denied;
        return denied;
      }
    }

    // 3. Open mode fallback when not gated
    const apiBase = (import.meta.env.VITE_EVENTYAY_API_BASE as string | undefined)?.trim();
    if (!apiBase && !token && !grant) {
      const granted: AccessState = { status: 'granted', jwt: null, displayName: '', jitsiRoom };
      state.value = granted;
      return granted;
    }

    const denied: AccessState = { status: 'denied', reason: 'no_token' };
    state.value = denied;
    return denied;
  }

  return { state: readonly(state), check };
}
