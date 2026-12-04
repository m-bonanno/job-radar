import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { config } from './config.ts';

// Secrets kept in the database (the keys of the AI on the internet) are sealed with AES-256-GCM. The key that
// seals them is a random file in private/, never in the database: its copies in data/backups hold only sealed
// text. Without the file (a database moved to another computer) a sealed secret can't be opened, and the person
// enters it again.

const KEY_FILE = () => resolve(config.privateDir, '.secret-box.key');

/**
 * The key that seals, made on the first seal. A file that is there but damaged is never replaced: that would lose
 * every key sealed with it for good, while the file can still be put back from a copy.
 */
function boxKey(create: boolean): Buffer | undefined {
  const file = KEY_FILE();
  if (existsSync(file)) {
    const key = Buffer.from(readFileSync(file, 'utf8').trim(), 'base64');
    if (key.length === 32) return key;
    if (!create) return undefined;
    throw new Error(`${file} is damaged: put back a copy, or delete it (the saved keys are then entered again)`);
  }
  if (!create) return undefined;
  const key = randomBytes(32);
  writeFileSync(file, key.toString('base64'), { mode: 0o600 });
  return key;
}

/** The secret sealed: "v1.<iv>.<tag>.<ciphertext>", base64url */
export function seal(secret: string): string {
  const key = boxKey(true)!;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), data].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join('.');
}

/** The secret, or undefined when it can't be opened (another computer's key file, or the text was changed) */
export function open(sealed: string): string | undefined {
  const [version, iv, tag, data] = sealed.split('.');
  if (version !== 'v1' || !iv || !tag || data === undefined) return undefined;
  const key = boxKey(false);
  if (!key) return undefined;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return undefined;
  }
}
