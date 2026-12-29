import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { useAuthStore } from './authStore';

describe('authStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('prevents a stale bootstrap checkAuth() 401 from overwriting a newer login', async () => {
    let resolveBootstrap!: (value: Response) => void;
    let meCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) => {
        if (url === '/api/auth/me') {
          meCalls += 1;
          if (meCalls === 1) {
            return new Promise<Response>((resolve) => {
              resolveBootstrap = resolve;
            });
          }
          return Promise.resolve({ ok: false, json: async () => ({}) } as Response);
        }
        if (url === '/api/auth/login') {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              id: 'u1',
              email: 'invited@example.com',
              displayName: 'Invited User',
              avatarUrl: null,
            }),
          } as Response);
        }
        return Promise.resolve({ ok: false } as Response);
      }),
    );

    try {
      const auth = useAuthStore();
      const bootstrap = auth.checkAuth();
      await auth.login('invited@example.com', 'secret123');
      resolveBootstrap({ ok: false } as Response);
      await bootstrap;

      expect(auth.isAuthenticated).toBe(true);
      expect(auth.user?.email).toBe('invited@example.com');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('preserves signup profile even when the follow-up /api/auth/me request fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) => {
        if (url === '/api/auth/signup') {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              id: 'u2',
              email: 'new@example.com',
              displayName: 'New User',
              avatarUrl: null,
            }),
          } as Response);
        }
        if (url === '/api/auth/me') {
          return Promise.reject(new Error('network error'));
        }
        return Promise.resolve({ ok: false } as Response);
      }),
    );

    try {
      const auth = useAuthStore();
      await auth.signup('new@example.com', 'secret123', 'New User');
      expect(auth.isAuthenticated).toBe(true);
      expect(auth.user?.email).toBe('new@example.com');
      expect(auth.user?.displayName).toBe('New User');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('invalidates an in-flight checkAuth() when logout() runs', async () => {
    let resolveMe!: (value: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) => {
        if (url === '/api/auth/me') {
          return new Promise<Response>((resolve) => {
            resolveMe = resolve;
          });
        }
        if (url === '/api/auth/logout') {
          return Promise.resolve({ ok: true, json: async () => ({ success: true }) } as Response);
        }
        return Promise.resolve({ ok: false } as Response);
      }),
    );

    try {
      const auth = useAuthStore();
      const pending = auth.checkAuth();
      await auth.logout();
      resolveMe({
        ok: true,
        json: async () => ({
          id: 'u1',
          email: 'old@example.com',
          displayName: 'Old User',
          avatarUrl: null,
        }),
      } as Response);
      await pending;

      expect(auth.isAuthenticated).toBe(false);
      expect(auth.user).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
