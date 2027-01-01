import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;

function encryptionKey(): Buffer {
  const secret = process.env.JWT_SECRET || (process.env.NODE_ENV === 'production' ? '' : 'fallback-jwt-secret-for-dev');
  if (!secret) throw new Error('JWT_SECRET must be set in production');
  return createHash('sha256').update(`lm-participant:${secret}`).digest();
}

const boundTo = (roomName: string, callId: string) => Buffer.from(JSON.stringify([roomName, callId]));

/**
 * Seals an account ID into a key that is only valid for one call ID in one room. Everyone in the call can see
 * the key, so it must not reveal the account, and the server does not have to store anything for it.
 */
export function sealParticipantKey(accountId: string, roomName: string, callId: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, encryptionKey(), iv).setAAD(boundTo(roomName, callId));
  const sealed = Buffer.concat([cipher.update(accountId, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString('base64url');
}

/** Returns the account ID, or null if the key was altered or issued for another room or call ID. */
export function openParticipantKey(key: unknown, roomName: string, callId: string): string | null {
  if (typeof key !== 'string') return null;
  const bytes = Buffer.from(key, 'base64url');
  if (bytes.length <= IV_BYTES + TAG_BYTES) return null;
  try {
    const decipher = createDecipheriv(ALGORITHM, encryptionKey(), bytes.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES })
      .setAAD(boundTo(roomName, callId))
      .setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    return Buffer.concat([decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
