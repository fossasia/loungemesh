import { getStoredAvatar } from '@/composables/useAccessGuard';

/** Resolve the avatar URL for the local sphere (Eventyay grant > authenticated platform avatar > null). */
export function resolveLocalAvatarUrl(
  auth: { isAuthenticated: boolean; userAvatarUrl: string },
  roomName?: string,
): string | null {
  return getStoredAvatar(roomName) || (auth.isAuthenticated ? auth.userAvatarUrl : null);
}
