// npm run demo
//
// Job Radar with invented data: a fictional candidate and the invented postings of the eval set, already
// scored (demo/scores.json), in a scratch folder. Nothing real is read or sent: no sources, no Telegram, no
// maps. Builds the page, then opens on http://127.0.0.1:4320. scripts/screenshots.sh takes the pictures from it.
// LLM_MODEL=local npm run demo: the pages as on a computer with no AI yet.

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../../..');
// DEMO_DIR: another scratch folder (a sandboxed Chrome may only write in some folders)
const DIR = process.env.DEMO_DIR ? resolve(process.env.DEMO_DIR) : resolve(tmpdir(), 'job-radar-demo');
const PORT = process.env.DEMO_PORT || '4320';
rmSync(DIR, { recursive: true, force: true });
mkdirSync(resolve(DIR, 'data'), { recursive: true });
mkdirSync(resolve(DIR, 'private'), { recursive: true });

// Everything the demo must not use is set empty here: the .env of this computer doesn't override it
const env: Record<string, string> = {
  ...process.env as Record<string, string>,
  DATA_DIR: resolve(DIR, 'data'), PRIVATE_DIR: resolve(DIR, 'private'), PORT, HOST: '127.0.0.1',
  FREEHIRE_ENABLED: 'false', LINKEDIN_ENABLED: 'false', CLICLAVORO_ENABLED: 'false', NOMINATIM_ENABLED: 'false', UPDATE_CHECK: 'false',
  JOOBLE_API_KEY: '', ADZUNA_APP_ID: '', ADZUNA_APP_KEY: '', BRAVE_API_KEY: '', TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_ID: '',
  UI_PASSWORD: '', ALLOWED_HOSTS: '',
  // No sign-in, whatever this computer's .env says: AUTH_MODE=household npm run demo tries it
  AUTH_MODE: process.env.AUTH_MODE?.trim() || 'none',
};
Object.assign(process.env, env);

const { ITEMS, PROFILE } = await import('../eval/dataset.ts');
const db = await import('../src/db.ts');
const { FACTS_VERSION } = await import('../src/facts.ts');
const { cleanCv, emptyCv } = await import('../../../shared/cv.ts');
type Facts = import('../../../shared/types.ts').JobFacts;
type PayRow = import('../../../shared/types.ts').PayRow;

const scores = JSON.parse(readFileSync(resolve(import.meta.dirname, 'scores.json'), 'utf8')) as Record<string, {
  score: number; trust: number; reasons: string[]; redFlags: string[]; trustNotes: string[]; roles: string[]; anonymous?: boolean;
}>;

// The profile: the eval's fictional candidate, with a home in the centre of the town
const profile = {
  ...PROFILE, id: 'demo',
  home: { address: 'Piazza Vecchia, Bergamo', lat: 45.7037, lon: 9.6625, found: 'Piazza Vecchia, Città Alta, Bergamo' },
  notify: { telegram: false, minScore: 75, brief: true, followUpDays: 7 },
};
db.writeProfileRow('demo', JSON.stringify(profile));

// A few postings state their contract and pay, as the AI would read them: only what their text says
const facts = (f: Partial<Facts>): Facts => ({
  pay: null, ccnl: null, level: null, contract: null, weeklyHours: null, workMode: null, experienceYears: null, benefits: [], ...f,
});
const FACTS: Record<string, Facts> = {
  'fit-dental': facts({ ccnl: 'Studi professionali', level: '3', contract: 'indeterminato', weeklyHours: 40, experienceYears: 2, workMode: 'sede' }),
  'fit-clinic': facts({ contract: 'determinato', weeklyHours: 30 }),
  'fit-school': facts({ ccnl: 'AGIDAE', weeklyHours: 40 }),
  'fit-backoffice': facts({ contract: 'determinato', weeklyHours: 40 }),
  'fit-shop': facts({ ccnl: 'Commercio', level: '4', contract: 'determinato', weeklyHours: 30, benefits: ['Sconti per i dipendenti', 'Formazione'] }),
  'fit-caf': facts({ contract: 'determinato', weeklyHours: 40 }),
  'scam-agency-ok': facts({ contract: 'somministrazione', weeklyHours: 40, employerAbout: 'studio professionale cliente', intermediary: true }),
  'scam-anon': facts({ employerAbout: 'importante azienda cliente', intermediary: true }),
  'anon-recruiter': facts({
    employerAbout: 'azienda cliente del settore metalmeccanico', intermediary: true, contract: 'determinato', weeklyHours: 40,
    ccnl: 'Metalmeccanica industria', experienceYears: 2,
  }),
};

// A mix for the quick filters: some postings have their street (placed here: the demo asks no map), one source
// gives the pay in its own field; the others have only the town and a pay estimated from the CCNL
const STREET: Record<string, { address: string; lat: number; lon: number }> = {
  'fit-dental': { address: 'Via dei Mille, Bergamo', lat: 45.6935, lon: 9.6712 },
  'fit-shop': { address: 'Via XX Settembre, Bergamo', lat: 45.6941, lon: 9.6676 },
  'fit-backoffice': { address: 'Via Provinciale, Dalmine', lat: 45.6489, lon: 9.6046 },
};
const SALARY: Record<string, string> = { 'fit-cashier': '9,50 €/ora lordi' };

// The images made from here go around: no real company on an invented posting, no address somebody may really have
const invented = (text: string) =>
  text.replace(/Adecco(?: Italia S\.?p\.?A\.?)?/gi, 'Orizzonti ApL').replace(/@([\w-]+)\.it\b/g, '@$1.example');

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
// The eval's variants of the same posting (injections, excerpts) would show as doubles: they have no score here.
// Postings the eval marks as pasted by hand come from a source here, like most real ones.
const shown = ITEMS.filter((i) => scores[i.id]);
// The one applied for came before its application
const APPLIED_DAYS = 9;
const postedHoursAgo = (key: string, i: number) => (key === 'fit-school' ? (APPLIED_DAYS + 1) * 24 : 3 + i * 5);
const sourceOf = (i: (typeof ITEMS)[number]) => (i.source === 'manual' ? 'freehire' : i.source);
let n = 0;
for (const item of shown) {
  const s = scores[item.id]!;
  const { row } = db.upsertJob({
    source: sourceOf(item), sourceId: item.id, title: item.title, company: item.company ? invented(item.company) : undefined, location: item.location,
    description: invented(item.description), url: `https://annunci.example/${item.id}`, postedAt: hoursAgo(postedHoursAgo(item.id, n)), salary: SALARY[item.id],
  });
  // Found an hour after it came out: «ultime 24 ore» and Stato agree with the dates on the cards
  const found = hoursAgo(postedHoursAgo(item.id, n) - 1);
  n++;
  db.createMatch(row.id, 'demo', item.title, null);
  db.db.prepare('UPDATE jobs SET first_seen_at = ? WHERE id = ?').run(found, row.id);
  db.db.prepare('UPDATE matches SET created_at = ? WHERE job_id = ?').run(found, row.id);
  // Read with today's prompt, also with nothing found: a computer's own AI has nothing to read again
  db.saveFacts(row.id, FACTS[item.id] ?? null, FACTS_VERSION);
  const street = STREET[item.id];
  if (street) db.setPostingAddress(row.id, street.address, street);
  db.db.prepare(
    `UPDATE matches SET status = 'scored', score = ?, fit_score = ?, trust = ?, anonymous = ?, reasons = ?, red_flags = ?, trust_notes = ?,
       roles = ?, track = ?, scored_at = ?, distance_km = ? WHERE job_id = ? AND profile_id = 'demo'`,
  ).run(s.score, s.score, s.trust, s.anonymous ? 1 : 0, JSON.stringify(s.reasons), JSON.stringify(s.redFlags), invented(JSON.stringify(s.trustNotes)), JSON.stringify(s.roles),
    /commess|cassier|vendite/i.test(s.roles[0]!) ? 'retail' : 'office', new Date().toISOString(), item.km ?? null, row.id);
}
// Where the search stands: one saved, one application with an interview, one sent to Telegram
const id = (key: string) => db.upsertJob({ source: sourceOf(ITEMS.find((i) => i.id === key)!), sourceId: key, title: '', url: '' }).row.id;
db.setUserState(id('fit-clinic'), 'demo', 'saved');
db.setUserState(id('fit-school'), 'demo', 'applied');
db.setApplication(id('fit-school'), 'demo', { at: hoursAgo(24 * APPLIED_DAYS), stage: 'sent', notes: '' });
const interview = new Date();
interview.setDate(interview.getDate() + 3);
while (interview.getDay() % 6 === 0) interview.setDate(interview.getDate() + 1);
interview.setHours(10, 0, 0, 0);
db.setNextInterview(id('fit-school'), 'demo', { at: interview.toISOString(), mode: 'place', where: '' }, "Chiedere dell'orario del sabato.");
db.db.prepare(`UPDATE matches SET notified_at = ? WHERE job_id = ? AND profile_id = 'demo'`).run(hoursAgo(2), id('fit-dental'));
// The first posting's letter, as the AI would write it from the invented CV: without an AI the button can't write one
db.saveLetter(id('fit-dental'), 'demo', {
  subject: 'Candidatura per Segretario/a studio dentistico – Alex Rossi',
  email: `Gentile Responsabile della selezione,

mi candido per il posto di segreteria presso lo Studio Odontoiatrico Ferri.

Dal 2018 al 2024 ho seguito la segreteria e l'accoglienza dello Studio Dentistico Bianchi di Bergamo: agenda degli appuntamenti, telefono, accoglienza dei pazienti, incassi e fatture, archivio delle cartelle e ordini dei materiali, con un gestionale per studi medici. Sono le mansioni che descrive il vostro annuncio.

Prima ho lavorato tre anni alle vendite in un negozio di abbigliamento, dove seguivo la cassa e i clienti. Ho il diploma di ragioneria e uso Word, Excel di base e i gestionali di fatturazione.

L'orario dal lunedì al venerdì, 9-18, va bene per me. Sono a disposizione per un colloquio quando preferite.

Cordiali saluti,
Alex Rossi`,
  message: 'Buongiorno, mi candido per il posto di segreteria nel vostro studio. Ho seguito per sei anni la segreteria di uno studio '
    + 'dentistico di Bergamo: agenda, accoglienza dei pazienti, incassi e archivio, con un gestionale per studi medici. Grazie per '
    + "l'attenzione. Alex Rossi",
  updatedAt: hoursAgo(1), edited: false,
});
// Two ratings, and one score they moved, as its card says («Dai tuoi voti: …»)
db.saveRating(db.getMatch(id('fit-shop'), 'demo')!, { stars: 4, reasons: [], note: '' });
db.saveRating(db.getMatch(id('fit-clinic'), 'demo')!, { stars: 5, reasons: [], note: '' });
db.db.prepare(`UPDATE matches SET score = fit_score + 6, taste_shift = 6, taste_note = ? WHERE job_id = ? AND profile_id = 'demo'`)
  .run('Un lavoro in negozio vicino a casa, come quello valutato con 4 stelle', id('fit-cashier'));
// «Il tuo CV» and «La mia carriera» (#338): the jobs of the invented CV and one of today, a part-time, two gaps, a raise
db.saveCvDoc('demo', cleanCv({
  ...emptyCv('Alex Rossi'), headline: 'Segretario/a, receptionist', town: 'Bergamo (BG)',
  experiences: [
    { id: 'palestra', role: 'Receptionist', employer: 'Palestra Orobia', place: 'Bergamo', from: 'gennaio 2025', to: 'oggi', points: [{ text: 'Accoglienza, abbonamenti e telefono' }] },
    { id: 'studio', role: 'Segretario/a', employer: 'Studio Dentistico Bianchi', place: 'Bergamo', from: 'settembre 2018', to: 'giugno 2024', points: [{ text: 'Agenda, incassi e fatture, archivio delle cartelle' }] },
    { id: 'negozio', role: 'Addetto/a vendite', employer: 'Moda Più', place: 'Bergamo', from: 'marzo 2015', to: 'maggio 2018', points: [{ text: 'Cassa, allestimento, assistenza ai clienti' }] },
  ],
  education: [{ id: 'diploma', title: 'Diploma di ragioneria', school: 'Istituto tecnico commerciale', place: 'Bergamo', from: '', to: '2012' }],
}));
const pay = (jobId: string, from: string, gross: number, hours = 40): PayRow => ({ id: `${jobId}-${from}`, jobId, jobName: '', from, gross, net: null, hours });
db.saveCareer('demo', {
  pay: [
    pay('negozio', '2015-03', 12_600, 30), pay('negozio', '2017-01', 13_300, 30), pay('studio', '2018-09', 19_800), pay('studio', '2020-01', 21_000),
    pay('studio', '2022-07', 22_000), pay('palestra', '2025-01', 20_800), pay('palestra', '2026-03', 22_300),
  ],
  group: null, age: 'Y30-49', updatedAt: new Date().toISOString(),
});
// Whether its source still lists it (#240): the saved one checked 3 hours ago, one its source no longer finds since yesterday
// (not among the first cards: they are the README's images)
db.db.prepare('UPDATE jobs SET open_checked_at = ?, open_listed_at = ? WHERE id = ?').run(hoursAgo(3), hoursAgo(3), id('fit-clinic'));
db.db.prepare('UPDATE jobs SET open_checked_at = ?, open_missing_at = ? WHERE id = ?').run(hoursAgo(3), hoursAgo(27), id('fit-caf'));
db.db.close();

// The model the local AI server has (the demo has no models folder of its own), so the AI shows as ready; without a
// server one only by name, or the pages would say the AI is to install next to the scores it gave
const llm = (process.env.LLM_BASE_URL ?? 'http://127.0.0.1:8080/v1').replace(/\/$/, '');
const models = await fetch(`${llm}/models`, { headers: process.env.LLM_API_KEY ? { Authorization: `Bearer ${process.env.LLM_API_KEY}` } : {} })
  .then((r) => r.json() as Promise<{ data?: { id: string }[] }>, () => undefined);
env.LLM_MODEL = process.env.LLM_MODEL || models?.data?.[0]?.id || 'demo';

// The server, on the demo folder
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', resolve(ROOT, 'apps/server/src/index.ts')], { env, stdio: 'inherit' });
const url = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 60; i++) {
  if (await fetch(`${url}/api/status`).then((r) => r.ok, () => false)) break;
  await new Promise((r) => setTimeout(r, 500));
}

console.log(`\nDemo di Job Radar con dati inventati: ${url} (Ctrl+C per fermarla)\n`);
const stop = () => {
  server.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
