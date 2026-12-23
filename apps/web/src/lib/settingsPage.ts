import type { AppSettings, KeySearch, SettingSource, SourceStatus, TelegramChat } from '../api.ts';
import { clock, plural, timeAgo } from './format.ts';
import { isOn } from './statusPage.ts';

// Impostazioni's words that need more than a label (#248): where a key is set, plain words first and the file's name
// as an aside; what removing each key costs, asked before it goes; how each source is going (#311); the bot's name; who
// a found chat is; whether the phone can come in; and what removing or promoting a person means. No DOM: tested in Node.

/** The ending a key's words agree with: «la chiave» (a), «il token», «il canale» (o), «le chiavi» (e) */
export type Ending = 'a' | 'o' | 'e';

/** Saved in Job Radar (the .env file may have one too, behind it: 'both') */
const inApp = (s: SettingSource) => s === 'app' || s === 'both';

/**
 * Where a key is set: «salvata in Job Radar», «presa dal file delle impostazioni (.env)», or both. One saved here
 * over one in the file says so: taking it away goes back to the file's
 */
export function whereText(sources: SettingSource[], ending: Ending = 'a'): string {
  if (sources.every((s) => s === 'env')) return `pres${ending} dal file delle impostazioni (.env)`;
  if (sources.every((s) => s === 'both')) return `salvat${ending} in Job Radar, al posto di quell${ending} del file delle impostazioni (.env)`;
  if (sources.every(inApp)) return `salvat${ending} in Job Radar`;
  return `salvat${ending} in Job Radar e nel file delle impostazioni (.env)`;
}

/** Removing a key: the question and what it costs, the button that confirms it, and the message once done */
export interface RemoveAsk {
  title: string;
  text: string;
  confirm: string;
  done: string;
  /** The words when the .env file has a key too: taking this one away goes back to that one, nothing stops */
  envToo?: { title: string; text: string; done: string };
}

/**
 * The words for taking away what a key's inputs hold in the app: when each of them has the .env file's behind it
 * ('both'), that one comes back and nothing stops, so the cost the plain question names doesn't apply
 */
export function removeAsk(ask: RemoveAsk, sources: SettingSource[]): RemoveAsk {
  const back = sources.some(inApp) && !sources.includes('app') && sources.every(Boolean);
  return back && ask.envToo ? { ...ask, ...ask.envToo } : ask;
}

/** What each key costs when it goes («Togli», asked first): the token stops every profile's alerts */
export const REMOVE: Record<'jooble' | 'adzuna' | 'brave' | 'token' | 'channel' | 'warnings', RemoveAsk> = {
  token: {
    title: 'Togliere il token?',
    text: 'Telegram smette di mandare gli avvisi a tutti finché non lo rimetti.',
    confirm: 'Sì, togli il token', done: 'Token tolto: Telegram non manda più avvisi.',
    envToo: {
      title: 'Togliere il token salvato in Job Radar?',
      text: 'Torna quello del file delle impostazioni (.env): gli avvisi arrivano dal suo bot.',
      done: 'Token tolto: ora si usa quello del file delle impostazioni (.env).',
    },
  },
  jooble: {
    title: 'Togliere la chiave Jooble?',
    text: 'Job Radar smette di cercare su Jooble.',
    confirm: 'Sì, togli la chiave', done: 'Chiave Jooble tolta.',
    envToo: {
      title: 'Togliere la chiave Jooble salvata in Job Radar?',
      text: 'Torna quella del file delle impostazioni (.env).',
      done: 'Chiave Jooble tolta: ora si usa quella del file delle impostazioni (.env).',
    },
  },
  adzuna: {
    title: 'Togliere le chiavi Adzuna?',
    text: 'Job Radar smette di cercare su Adzuna.',
    confirm: 'Sì, togli le chiavi', done: 'Chiavi Adzuna tolte.',
    envToo: {
      title: 'Togliere le chiavi Adzuna salvate in Job Radar?',
      text: 'Tornano quelle del file delle impostazioni (.env).',
      done: 'Chiavi Adzuna tolte: ora si usano quelle del file delle impostazioni (.env).',
    },
  },
  brave: {
    title: 'Togliere la chiave Brave Search?',
    text: 'Le aziende si cercano solo sul loro sito e su Wikipedia.',
    confirm: 'Sì, togli la chiave', done: 'Chiave Brave Search tolta.',
    envToo: {
      title: 'Togliere la chiave Brave Search salvata in Job Radar?',
      text: 'Torna quella del file delle impostazioni (.env).',
      done: 'Chiave Brave Search tolta: ora si usa quella del file delle impostazioni (.env).',
    },
  },
  channel: {
    title: 'Togliere il canale?',
    text: 'Gli avvisi dei profili senza una chat loro non arrivano più finché non scegli un altro canale.',
    confirm: 'Sì, togli il canale', done: 'Canale tolto.',
    envToo: {
      title: 'Togliere il canale scelto in Job Radar?',
      text: 'Torna quello del file delle impostazioni (.env).',
      done: 'Canale tolto: ora si usa quello del file delle impostazioni (.env).',
    },
  },
  warnings: {
    title: 'Togliere la chat degli avvisi tecnici?',
    text: 'I problemi si vedono solo nella pagina Stato.',
    confirm: 'Sì, togli la chat', done: 'Chat degli avvisi tecnici tolta.',
  },
};

/** A line under a key: its colour and words */
export interface KeyNote {
  tone: 'ok' | 'bad' | '';
  text: string;
}

/** Saved, a source's key is tried at its next search (never a search just to try it: Adzuna allows 80 a day) */
export const KEY_SAVED = 'Chiave salvata: la proverò alla prossima ricerca.';
export const KEYS_SAVED = 'Chiavi salvate: le proverò alla prossima ricerca.';

/** "alle 13:17", "domani alle 10:20", "il 5 dicembre alle 9:00" */
function when(iso: string, now: number): string {
  const day = (ms: number) => new Date(ms).toDateString();
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const at = Date.parse(iso);
  if (day(at) === day(now)) return `alle ${clock(iso)}`;
  if (day(at) === tomorrow.toDateString()) return `domani alle ${clock(iso)}`;
  return `il ${new Date(at).toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })} alle ${clock(iso)}`;
}

/** "ogni 30 min", "ogni ora", "ogni 6 ore" (rounded up, as Adzuna's shortest interval is), "una volta al giorno" */
export function every(minutes: number): string {
  const h = Math.ceil(minutes / 60);
  return minutes < 60 ? `ogni ${minutes} min` : h >= 24 ? 'una volta al giorno' : h === 1 ? 'ogni ora' : `ogni ${h} ore`;
}

/**
 * A source as its row shows it: the settings (`on`, `noKey`) are known at once and the status a moment later, so until
 * they agree it is the settings' word, never «Spenta» beside a switch just turned on
 */
export function asSwitched(s: SourceStatus, on: boolean, noKey: boolean): SourceStatus {
  if (!noKey && on === isOn(s) && s.health.state !== 'nokey') return s;
  return { ...s, health: { state: 'off', label: noKey ? 'Manca la chiave' : on ? 'Accesa' : 'Spenta', note: null } };
}

/** When a source last searched and, unless `next` is false, when it does again */
export function sourceTimes(s: Pick<SourceStatus, 'lastRunAt' | 'nextRunAt'>, now = Date.now(), next = true): string {
  if (!s.lastRunAt) return s.nextRunAt ? `Non ha ancora cercato: parte ${when(s.nextRunAt, now)}` : 'È la sua prima ricerca';
  const ago = timeAgo(s.lastRunAt, now);
  return `ultima ricerca ${ago === 'ora' ? 'un momento fa' : ago}${next && s.nextRunAt ? `, prossima ${when(s.nextRunAt, now)}` : ''}`;
}

/**
 * Whether a source is worth keeping on (the postings it brought lately that fit, not how many it finds) and when it
 * searches. Switched off, only what it had brought. `note`: the words under it (sourceNote), whose next search isn't said
 * twice (a pause's always say when it goes on)
 */
export function sourceFacts(
  s: Pick<SourceStatus, 'fitsWeek' | 'lastRunAt' | 'nextRunAt' | 'pollMinutes' | 'health'>, note = '', now = Date.now(),
): string {
  const { state } = s.health;
  const fits = `${s.fitsWeek ? plural(s.fitsWeek, 'annuncio adatto', 'annunci adatti') : 'Nessun annuncio adatto'} negli ultimi 7 giorni`;
  if (state === 'off' || state === 'unused' || state === 'nokey') return s.fitsWeek ? fits : '';
  const told = state === 'paused' || (s.nextRunAt !== null && note.includes(clock(s.nextRunAt)));
  const times = sourceTimes(s, now, !told);
  return s.lastRunAt ? `${fits} · ${times} (${every(s.pollMinutes)})` : times;
}

export interface SourceNote {
  /** Amber for a pause or a partial run, red for a source that fails */
  tone: 'mid' | 'bad';
  text: string;
  /** The error as it came, folded */
  detail?: string;
}

/**
 * What is going on with a source and whether to do anything, under its row: the server's words, except about its key,
 * which is changed right there. `key`: its last search after the key was last changed, null when none came yet
 */
export function sourceNote(s: Pick<SourceStatus, 'label' | 'lastError' | 'health'>, key?: KeySearch | null): SourceNote | null {
  const { state, note } = s.health;
  if (!note) return null;
  const failed = state === 'failing' || state === 'partial';
  if (failed && key === null) return { tone: 'mid', text: 'È successo prima del cambio di chiave: alla prossima ricerca provo quella nuova.' };
  return {
    tone: state === 'failing' ? 'bad' : 'mid',
    text: state === 'failing' && key?.keyRefused ? `${s.label} rifiuta la chiave: controlla di averla copiata intera.` : note,
    ...(failed && s.lastError && { detail: s.lastError }),
  };
}

/** The bot token's line: the bot's name once Telegram told it, or that Telegram turned the token down */
export function botNote(t: Pick<AppSettings['telegram'], 'bot' | 'botRefused'>): KeyNote | null {
  if (t.bot) return { tone: 'ok', text: `Collegato al bot @${t.bot}` };
  if (t.botRefused) return { tone: 'bad', text: 'Telegram rifiuta questo token: copialo di nuovo da @BotFather.' };
  return null;
}

/** Said once a token is saved: checked with Telegram, or to be checked again when it answers */
export const tokenSaved = (bot: string | null) =>
  (bot ? `Collegato al bot @${bot}.` : 'Token salvato. Telegram ora non risponde: lo ricontrollo da solo tra poco.');

const CHAT_KIND: Record<string, string> = { channel: 'canale', private: 'chat privata' };

/** A chat the bot found, as people know it: «Mario (chat privata)», «Offerte di lavoro (canale)», never its number */
export const chatLabel = (c: Pick<TelegramChat, 'title' | 'type'>) => `${c.title} (${CHAT_KIND[c.type] ?? 'gruppo'})`;

/** «Dal telefono»: whether a phone on the same Wi-Fi can open Job Radar now */
export function phoneAccessLine(open: boolean): { tone: 'good' | ''; text: string } {
  return open
    ? { tone: 'good', text: 'Accesso dal telefono: aperto, sullo stesso Wi-Fi.' }
    : { tone: '', text: 'Accesso dal telefono sullo stesso Wi-Fi: chiuso.' };
}

/** Closing the phone's way in, asked first */
export const CLOSE_PHONE = {
  title: 'Chiudere l\'accesso dal telefono?',
  text: 'Il telefono non potrà più aprire Job Radar finché non lo riapri. Job Radar si riavvia per qualche secondo.',
  confirm: 'Chiudi l\'accesso', cancel: 'Annulla',
};

/** The guide's Tailscale steps in a few Italian words (the guide itself is in English) */
export const TAILSCALE_STEPS = [
  'Installa Tailscale, gratuito per uso personale, su questo computer e sul telefono, con lo stesso account.',
  'Sul computer, con «tailscale serve», dai a Job Radar un indirizzo sicuro (HTTPS) che finisce con .ts.net.',
  'Scrivi quell\'indirizzo nel file delle impostazioni (ALLOWED_HOSTS nel file .env) e scegli la password per entrare.',
  'Sul telefono apri quell\'indirizzo, scrivi la password e, dal menu del browser, aggiungilo alla schermata Home.',
];

/** Removing a person, said before: who can't come in any more, and what happens to their profiles */
export const removePersonText = (name: string) =>
  `${name} non potrà più entrare. I suoi profili restano e li vedi tu; se usavano l'AI su internet tornano all'AI di questo computer.`;

/** Making a person one who manages Job Radar, said before */
export const promoteText = (name: string) =>
  `${name} potrà gestire Job Radar come te: vedrà Impostazioni e Stato e potrà cambiare le chiavi e le persone.`;
