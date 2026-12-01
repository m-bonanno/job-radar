import { CONTRACT_LABEL } from '../../../shared/pay.ts';
import { APP_STAGE_LABEL, employerLabel } from '../../../shared/rules.ts';
import type { Match, UserState } from '../../../shared/types.ts';

// Saved jobs and applications as CSV, for the user's own records. Semicolons and a UTF-8 BOM:
// Excel in Italian opens it straight into columns with the accents right.

const STATE_LABEL: Partial<Record<UserState, string>> = { saved: 'Salvato', applied: 'Candidatura inviata' };
const SOURCE_LABEL: Record<string, string> = { jooble: 'Jooble', linkedin: 'LinkedIn', freehire: 'freehire', manual: 'Aggiunto a mano' };

function cell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  // Quoted when needed; a leading = + - @ is escaped so spreadsheets don't run it as a formula
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[;"\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('it-IT') : '');

export function matchesCsv(matches: Match[], states: UserState[]): string {
  const header = ['Stato', 'Titolo', 'Azienda', 'Pubblicato da', 'Luogo', 'Punteggio', 'Stipendio', 'Contratto', 'Fonte', 'Pubblicato', 'Trovato', 'Link',
    'Candidatura inviata il', 'Stato candidatura', 'Note'];
  const rows = matches
    .filter((m) => states.includes(m.userState))
    .map((m) => [
      STATE_LABEL[m.userState] ?? m.userState,
      m.title,
      m.employer || m.employerAbout || m.publisher ? employerLabel(m) : '',
      m.publisher,
      m.location,
      m.score,
      m.pay ? `${m.pay.label}${m.pay.estimated ? ' (stima)' : ''}` : '',
      m.facts?.contract ? CONTRACT_LABEL[m.facts.contract] : m.contract,
      SOURCE_LABEL[m.source] ?? m.source,
      day(m.postedAt),
      day(m.firstSeenAt),
      m.url,
      m.userState === 'applied' && m.application ? day(m.application.at) : '',
      m.userState === 'applied' && m.application ? APP_STAGE_LABEL[m.application.stage] : '',
      m.userState === 'applied' ? m.application?.notes : '',
    ]);
  return `﻿${[header, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`;
}
