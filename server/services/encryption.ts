import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Framework-wide symmetric encryption for server-side stored secrets
 * (billing provider keys; later the SMTP password if it is migrated off
 * plaintext). AES-256-GCM, keyed by APP_KEY (base64 of 32 bytes, decoded in
 * server/config.ts). This module never reads environment variables: the key
 * is passed in by the caller, so a missing or invalid key fails closed at
 * the call site instead of at startup.
 *
 * Not used for vault data (per-user KEK/DEK), HMAC, or JWT.
 */

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;

function requireKey(key: Buffer): void {
  if (!Buffer.isBuffer(key) || key.length !== 32) {
    throw new Error('APP_KEY must be 32 bytes.');
  }
}

/**
 * Encrypts a UTF-8 string. Output is base64 of iv (12 bytes) || auth tag
 * (16 bytes) || ciphertext. The iv is random per encryption.
 */
export function encryptSecret(plaintext: string, key: Buffer): string {
  requireKey(key);
  const iv = randomBytes(IV_LENGTH_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]).toString('base64');
}

/** Decrypts a value produced by encryptSecret. Throws on bad format or tampering. */
export function decryptSecret(encoded: string, key: Buffer): string {
  requireKey(key);
  const combined = Buffer.from(encoded, 'base64');
  if (combined.length < IV_LENGTH_BYTES + AUTH_TAG_LENGTH_BYTES) {
    throw new Error('Invalid encrypted secret.');
  }
  const iv = combined.subarray(0, IV_LENGTH_BYTES);
  const tag = combined.subarray(IV_LENGTH_BYTES, IV_LENGTH_BYTES + AUTH_TAG_LENGTH_BYTES);
  const ciphertext = combined.subarray(IV_LENGTH_BYTES + AUTH_TAG_LENGTH_BYTES);
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}
