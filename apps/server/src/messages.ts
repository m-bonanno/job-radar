import {
  ASK_EMPLOYER, DIGEST_NO_AI_MAX, companyText, displayTitle, homeDistanceText, jobMapsUrl, personalize, SCORE_LABEL, scoreLevel, showDistance, SNOOZE_DAYS, STARS, TRUST_ADJECTIVE, TRUST_LABEL, trustLevel, trustLevelOf,
} from '../../../shared/rules.ts';
import { attributionOf } from '../../../shared/sources.ts';
import type { Match } from '../../../shared/types.ts';
import type { Profile, UserState } from './types.ts';
import { freehireLink } from './sources/freehire-map.ts';
import { clip } from './text.ts';
import { localWhen } from './time.ts';

// What Job Radar writes on Telegram (HTML) and the buttons under a job. No sending here (telegram.ts).

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A link, only for http(s) URLs; anything else is shown as plain text. Click counters learn it came from Telegram. */
export function link(url: string, label: string): string {
  url = freehireLink(url, 'telegram');
  try {
    const { protocol } = new URL(url);
    if (protocol === 'http:' || protocol === 'https:') return `<a href="${esc(url)}">${label}</a>`;
  } catch {
    // not a URL
  }
  return `${label}: ${esc(url)}`;
}

/** Buttons under a message */
export interface Keyboard {
  inline_keyboard: { text: string; callback_data: string }[][];
}

/**
 * What a button press does: save, hide, applied, back to the list, nothing (just a reminder); the stars of «Ti
 * piace?» ('1' to '5'); once applied to, and on a follow-up reminder: an interview; on that reminder: they answered, it
 * went nowhere, remind me later; and on the question after an interview: a job offered, still waiting for an answer
 */
export type ButtonAction = 's' | 'h' | 'a' | 'n' | 'i' | 'r' | 'c' | 'x' | 'l' | 'o' | 'w' | `${(typeof STARS)[number]}`;
/** Under «Che giorno è il colloquio?» (interviewButtons.ts): back to the days, a day, a time, how it is held */
export type WhenAction = 'b' | 'd' | 't' | 'm';

/**
 * The «Ti piace?» row: five stars with their number (a screen reader says more than «stella bianca» five times),
 * as many full as the rating has (pressing the one given takes it back)
 */
function starRow(b: (text: string, action: ButtonAction) => Keyboard['inline_keyboard'][number][number], stars: number | null) {
  return STARS.map((n) => b(`${n}${stars !== null && n <= stars ? '⭐' : '☆'}`, `${n}`));
}

/**
 * The buttons under a job, for where it stands now, and the stars it was given. Each one carries the match's row
 * number and a short check of its ids ("jr:s:123:ab12cd"), within Telegram's 64 bytes.
 */
export function jobKeyboard(ref: string, state: UserState, stars: number | null = null): Keyboard {
  const b = (text: string, action: ButtonAction) => ({ text, callback_data: `jr:${action}:${ref}` });
  const applied = b('✉️ Ho inviato la candidatura', 'a');
  const rate = starRow(b, stars);
  switch (state) {
    case 'saved':
      return { inline_keyboard: [[b('✅ Salvato (togli)', 'n'), b('🙈 Non mi interessa', 'h')], [applied], rate] };
    case 'applied':
      return { inline_keyboard: [[b('✅ Candidatura inviata', 'i'), b('🤝 Colloquio fissato', 'c')], rate] };
    case 'hidden':
      return { inline_keyboard: [[b('🙈 Nascosto (ripristina)', 'n')], rate] };
    case 'expired':
      return { inline_keyboard: [[b('⌛ Scaduto (ripristina)', 'n')], rate] };
    default:
      return { inline_keyboard: [[b('💾 Salva', 's'), b('🙈 Non mi interessa', 'h')], [applied], rate] };
  }
}

/** The buttons under a follow-up reminder: where the application stands (`interviewed`: it waits since its interview) */
export function followUpKeyboard(ref: string, interviewed = false): Keyboard {
  const b = (text: string, action: ButtonAction) => ({ text, callback_data: `jr:${action}:${ref}` });
  return {
    inline_keyboard: [
      interviewed ? [b('🎉 Proposta di lavoro', 'o')] : [b('💬 Mi hanno risposto', 'r'), b('🤝 Colloquio fissato', 'c')],
      [b('❌ Non è andata', 'x'), b(`⏰ Ricordamelo tra ${SNOOZE_DAYS} giorni`, 'l')],
    ],
  };
}

/** The buttons under «Com'è andato il colloquio?» */
export function interviewKeyboard(ref: string): Keyboard {
  const b = (text: string, action: ButtonAction) => ({ text, callback_data: `jr:${action}:${ref}` });
  return { inline_keyboard: [[b('🎉 Proposta di lavoro', 'o'), b('❌ Non è andata', 'x')], [b('⏳ Aspetto risposta', 'w')]] };
}

function mapsLink(match: Match): string {
  const url = jobMapsUrl(match);
  return url ? link(url, '🗺️ Mappa') : '';
}

/**
 * "🏢 Bar Centrale · tramite l'agenzia Adecco", "🏢 Azienda non indicata · tramite l'agenzia Adecco" (#232), empty when
 * the posting says nothing about the company. «Azienda non indicata» once: not when the reminder to ask says it
 */
function companyLine(m: Match): string {
  const text = companyText(m, askEmployer(m) !== '');
  return text ? `🏢 ${esc(text)}` : '';
}

/** The link a source's terms ask for next to its postings ("Annunci forniti da Adzuna"), else '' */
function credit(source: string): string {
  const a = attributionOf(source);
  return a ? link(a.url, a.text) : '';
}

/** " · 🚌 circa 40 min", or " · 🚶 13 min a piedi" when walking beats the buses; '' when not computed */
const travelText = (m: Match) => (m.busMinutes === null ? ''
  : ` · ${m.busWalk ? '🚶' : '🚌'} ${m.busApprox ? 'circa ' : ''}${m.busMinutes} min${m.busWalk ? ' a piedi' : ''}`);

/** Score in words and number: "Molto adatto (82/100)" */
const scoreText = (score: number | null) => `${SCORE_LABEL[scoreLevel(score ?? 0)]} (${score ?? '–'}/100)`;

/** "💶 circa 25.000 € lordi l'anno (stima)": the pay, from the posting or the CCNL; '' when unknown */
const payLine = (m: Match) => (m.pay ? `💶 ${esc(m.pay.label)}${m.pay.estimated ? ' (stima)' : ''}` : '');

/** «Azienda non indicata»: the reminder to ask who hires (in every kind of message: it says nothing about the CV), else '' */
const askEmployer = (m: Match) =>
  (m.trust !== null && trustLevelOf({ trust: m.trust, anonymous: m.anonymous }) === 'unnamed' ? `❓ ${TRUST_LABEL.unnamed}: ${ASK_EMPLOYER}` : '');

/**
 * A job on the channel. The brief version (profile.notify.brief) leaves out what comes from the
 * CV and the preferences (the AI's reasons, the track) and where the person lives (distance, buses):
 * only the posting, its pay and the score.
 */
export function jobMessage(match: Match, profile: Profile): string {
  if (profile.notify.brief) {
    return [
      `🆕 <b>${esc(displayTitle(match.title))}</b>`,
      [companyLine(match), match.location && `📍 ${esc(match.location)}`].filter(Boolean).join('  '),
      payLine(match),
      `🎯 ${scoreText(match.score)}`,
      askEmployer(match),
      link(match.url, "📄 Apri l'annuncio"),
      credit(match.source),
    ].filter(Boolean).join('\n');
  }
  const track = profile.tracks.find((t) => t.id === match.track)?.label;
  const lines = [
    `🆕 <b>${esc(displayTitle(match.title))}</b>`,
    match.roles.length ? `👔 ${esc(match.roles.join(' · '))}` : '',
    companyLine(match),
    match.location ? `📍 ${esc(match.location)}${showDistance(match, profile) ? ` · ${homeDistanceText(match.distanceKm!, match, true)}` : ''}`
      + travelText(match) : '',
    `🎯 <b>${scoreText(match.score)}</b>${track ? ` · ${esc(track)}` : ''}`,
    match.pay ? `💶 ${esc(match.pay.label)}${match.pay.estimated ? ' (stima dal contratto nazionale)' : ''}`
      + `${match.pay.netMonthly ? ` · netto circa ${match.pay.netMonthly[0].toLocaleString('it-IT', { useGrouping: 'always' })} €/mese` : ''}` : '',
    '',
    ...match.reasons.map((r) => `✅ ${esc(personalize(r, profile.name))}`),
    ...match.redFlags.map((r) => `⚠️ ${esc(personalize(r, profile.name))}`),
    askEmployer(match)
      || (match.trust !== null ? `🛡️ Affidabilità annuncio: ${TRUST_ADJECTIVE[trustLevel(match.trust)]} (${match.trust}/100)` : ''),
    '',
    [link(match.url, "📄 Apri l'annuncio"), mapsLink(match)].filter(Boolean).join('  ·  '),
    credit(match.source),
  ];
  return lines.filter((l, i, all) => l !== '' || (i > 0 && all[i - 1] !== '')).join('\n');
}

/**
 * What the profile's chat will get, said when it is linked and in the test message: the postings with a score from
 * its threshold, or without any AI (#225) only the daily summary, if it has one. `name` as it goes in the message
 */
export function arrivesText(profile: Profile, name: string, noAi: boolean): string {
  if (!noAi) return `qui arriveranno i nuovi annunci adatti a ${name} (punteggio da ${profile.notify.minScore} in su).`;
  const hour = profile.notify.digestHour;
  return hour === undefined
    ? `senza AI gli annunci di ${name} arrivano solo nel riepilogo del giorno: scegli l'ora in Job Radar → Profilo → Avvisi.`
    : `qui arriverà ogni giorno alle ${hour}:00 il riepilogo degli annunci nuovi per ${name} che rispettano le regole del profilo `
      + '(senza AI non hanno un punteggio).';
}

/**
 * A day with nothing to send is told too: silence would look the same as a radar that stopped. Without an AI
 * (`noAi`, #225) there is no score to speak of: only the profile's rules. With no posting read either, it doesn't say
 * that the radar works: nobody knows yet
 */
export function quietDayMessage(readLastDay: number, minScore: number, noAi = false): string {
  const none = noAi ? 'nessun annuncio nuovo che rispetti le regole del profilo' : `nessun annuncio nuovo con punteggio da ${minScore} in su`;
  const read = readLastDay === 1 ? '1 annuncio letto' : `${readLastDay} annunci letti`;
  return `📭 Oggi ${none}. ${readLastDay ? `Il radar funziona: ${read}` : 'Nessun annuncio letto'} nelle ultime 24 ore.`;
}

/** Job Radar was off (the computer off or asleep) from `from` to `to` (ms): postings of that time may be missing */
export function offMessage(from: number, to: number): string {
  const span = to - from >= 24 * 3_600_000 ? 'quei giorni' : 'quelle ore';
  return `⏸️ Job Radar è rimasto spento da ${localWhen(from, to)} a ${localWhen(to, to)}: ho ripreso, gli annunci di ${span} potrebbero mancare.`;
}

/**
 * The job seeker's one line when alerts stopped (`ago`: "26 ore"): whoever installed Job Radar got the details
 * in the technical warnings chat (`installerTold`), else the person is asked to tell them
 */
export function stoppedMessage(ago: string, installerTold: boolean): string {
  return `⚠️ Il radar è fermo da ${ago}: ${installerTold ? "chi gestisce Job Radar è stato avvisato." : "avvisa chi gestisce Job Radar."}`;
}

/**
 * A summary's line under the title: who hires, through whom, and where («Rossi srl · Rho», «Azienda non indicata ·
 * tramite l'agenzia Adecco · Bergamo»), escaped; '' when it says neither. `asked`: the summary adds the reminder to ask
 * for the name (askEmployer), so «Azienda non indicata» isn't said here too; the summary without an AI never adds it.
 * Cut as the title is, to about 120 characters with room for both: a place can be a long list of towns, and Telegram
 * refuses a summary over 4096 characters
 */
function whoWhere(m: Match, asked: boolean): string {
  const [who, where] = [companyText(m, asked && askEmployer(m) !== ''), m.location ?? ''];
  return esc([clip(who, Math.max(72, 117 - where.length)), clip(where, Math.max(45, 117 - who.length))].filter(Boolean).join(' · '));
}

/** "💶 netto circa 1.450 €/mese (stima)", '' without a monthly figure */
const netPay = (m: Match) => (m.pay?.netMonthly
  ? `💶 netto circa ${m.pay.netMonthly[0].toLocaleString('it-IT', { useGrouping: 'always' })} €/mese${m.pay.estimated ? ' (stima)' : ''}` : '');

/** One message with the day's new jobs, best first (at most DIGEST_MAX listed) */
export const DIGEST_MAX = 10;
export function digestMessage(matches: Match[], profile: Profile): string {
  const shown = matches.slice(0, DIGEST_MAX);
  const lines = [`📬 <b>${matches.length === 1 ? '1 annuncio nuovo' : `${matches.length} annunci nuovi`}</b>`, ''];
  shown.forEach((m, i) => {
    const where = whoWhere(m, true);
    const pay = netPay(m) && ` · ${netPay(m)}`;
    lines.push(`${i + 1}. <b>${esc(displayTitle(m.title).slice(0, 120))}</b>${where ? `\n${where}` : ''}`);
    lines.push(`🎯 ${scoreText(m.score)}${pay} · ${link(m.url, 'Apri')}`);
    if (askEmployer(m)) lines.push(askEmployer(m));
    lines.push('');
  });
  if (matches.length > shown.length) lines.push(`…e altri ${matches.length - shown.length} in Job Radar.`);
  const credits = [...new Set(shown.map((m) => credit(m.source)).filter(Boolean))];
  if (credits.length) lines.push('', ...credits);
  return lines.join('\n').trim();
}

/**
 * The daily summary of a profile with no AI (#225): the postings that passed its rules, in the order given (the
 * nearest first when `near`, else the newest), at most DIGEST_NO_AI_MAX, and how many more there are. No score; the
 * distance only in full messages, as everywhere (it says where the person lives).
 */
export function unscoredDigestMessage(matches: Match[], profile: Profile, near: boolean): string {
  const shown = matches.slice(0, DIGEST_NO_AI_MAX);
  const count = matches.length === 1 ? '1 annuncio nuovo' : `${matches.length} annunci nuovi`;
  const which = matches.length > shown.length ? `: ecco ${near ? 'i più vicini a casa' : 'i più recenti'}` : '';
  const lines = [`📬 <b>${count}</b>${which}`, 'Senza AI non hanno un punteggio: sono quelli che rispettano le regole del profilo.', ''];
  shown.forEach((m, i) => {
    const where = whoWhere(m, false);
    const km = !profile.notify.brief && showDistance(m, profile) ? `📍 ${homeDistanceText(m.distanceKm!, m, true)}` : '';
    lines.push(`${i + 1}. <b>${esc(displayTitle(m.title).slice(0, 120))}</b>${where ? `\n${where}` : ''}`);
    lines.push([km, netPay(m), link(m.url, 'Apri')].filter(Boolean).join(' · '));
    lines.push('');
  });
  if (matches.length > shown.length) lines.push(`…e altri ${matches.length - shown.length} in Job Radar.`);
  const credits = [...new Set(shown.map((m) => credit(m.source)).filter(Boolean))];
  if (credits.length) lines.push('', ...credits);
  return lines.join('\n').trim();
}
