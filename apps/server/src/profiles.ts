import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { config } from './config.ts';
import type { Profile } from './types.ts';

const run = promisify(execFile);
const cvCache = new Map<string, string>();

export function listProfiles(): Profile[] {
  return readdirSync(config.profilesDir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(resolve(config.profilesDir, f), 'utf8')) as Profile)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function getProfile(id: string): Profile | undefined {
  return listProfiles().find((p) => p.id === id);
}

export function saveProfile(profile: Profile): void {
  if (!/^[a-z0-9-]+$/.test(profile.id)) throw new Error('invalid profile id');
  writeFileSync(resolve(config.profilesDir, `${profile.id}.json`), `${JSON.stringify(profile, null, 2)}\n`);
  cvCache.delete(profile.id);
}

/** Plain text of the profile's CVs (pdftotext from poppler-utils), cached per profile */
export async function cvText(profile: Profile): Promise<string> {
  const cached = cvCache.get(profile.id);
  if (cached !== undefined) return cached;

  const parts: string[] = [];
  for (const file of profile.cvFiles) {
    const path = resolve(config.privateDir, file);
    if (!path.startsWith(config.privateDir) || !existsSync(path)) continue;
    if (path.endsWith('.pdf')) {
      const { stdout } = await run('pdftotext', ['-layout', path, '-']);
      parts.push(stdout);
    } else {
      parts.push(readFileSync(path, 'utf8'));
    }
  }
  const text = parts
    .join('\n\n')
    .split('\n')
    .map((l) => l.replace(/\s{2,}/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
  cvCache.set(profile.id, text);
  return text;
}
