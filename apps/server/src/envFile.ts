import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { ENV_FILE } from './config.ts';

// The .env written by the app (#163): the desktop app's Impostazioni change a setting without the person opening the
// file. The rest of the file stays as it was (its comments, the other settings), and what is written reads back the
// same with process.loadEnvFile, which config.ts uses at the next start.

/** The marks a value may be quoted with: one it doesn't contain (double quotes would turn "\n" into a new line) */
const QUOTES = ["'", '`', '"'] as const;

/** A value as the .env line writes it, quoted so it reads back the same; null when it can't be written */
export function envValue(value: string): string | null {
  if (/[\r\n]/.test(value)) return null;
  const quote = QUOTES.find((q) => !value.includes(q) && !(q === '"' && value.includes('\\n')));
  return quote ? `${quote}${value}${quote}` : null;
}

/** A line that sets this key, on (`KEY=…`) or off (`#KEY=…`, the template's way of showing it) */
const lineOf = (key: string, off: boolean) => new RegExp(`^\\s*${off ? '#\\s*' : ''}(?:export\\s+)?${key}\\s*=`);

/**
 * The file's text with these settings changed. A value replaces the line that sets the key, or the template's line
 * that shows it turned off (so it stays under its explanation), or comes at the end; null turns the key off, its line
 * kept behind a #. A key set twice keeps one line. Values must be envValue's
 */
export function withSettings(text: string, changes: Record<string, string | null>): string {
  const lines = text === '' ? [] : text.replace(/\r?\n$/, '').split(/\r?\n/);
  for (const [key, value] of Object.entries(changes)) {
    const on = lines.flatMap((l, i) => (lineOf(key, false).test(l) ? [i] : []));
    if (value === null) {
      for (const i of on) lines[i] = `#${lines[i]!.trimStart()}`;
      continue;
    }
    const line = `${key}=${value}`;
    const off = lines.findIndex((l) => lineOf(key, true).test(l));
    if (on.length) {
      lines[on[0]!] = line;
      for (const i of on.slice(1)) lines[i] = `#${lines[i]!.trimStart()}`;
    } else if (off >= 0) lines[off] = line;
    else lines.push(line);
  }
  return `${lines.join('\n')}\n`;
}

/** Changes settings in the .env (a new one when missing), written whole then put in place, private to this account */
export function writeSettings(changes: Record<string, string | null>, path = ENV_FILE): void {
  const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const next = `${path}.new`;
  writeFileSync(next, withSettings(text, changes), { mode: 0o600 });
  renameSync(next, path);
}
