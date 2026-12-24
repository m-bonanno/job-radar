import { usesCloud } from './cloudAi.ts';
import type { JobRow } from './db.ts';
import { engineCard, engineInUse, engineOnProcessor, engineSeesCard } from './engine.ts';
import { broadcast } from './events.ts';
import { extractFacts } from './facts.ts';
import { describeDistance } from './geo.ts';
import { log } from './log.ts';
import { currentModel } from './models.ts';
import { listProfiles } from './profiles.ts';
import { LLM_TIMEOUT_MS, llmHealthy, scoreJob, withLlm } from './scorer.ts';
import { msPerPosting, setSpeed } from './speed.ts';
import type { Profile } from './types.ts';

// How long this computer takes for a posting, known before the real ones are read (#370): a model just chosen judges two
// invented postings for an invented person, and the second one's time counts (the first loads the model). With Job
// Radar's own AI it also settles whether to use a graphics card that may be slower than the processor, or not work.

/** Over this, a graphics card inside the processor is compared with the processor alone */
const COMPARE_MS = 60_000;

const PROFILE: Profile = {
  id: 'prova', name: 'Alex Rossi',
  location: { label: 'Bologna e dintorni', searchWhere: 'Bologna', radiusKm: 20, allowedPlaces: ['bologna', 'casalecchio di reno'], allowRemote: true },
  tracks: [{ id: 'ufficio', label: 'Ufficio e segreteria', priority: 1, queries: ['segreteria'] }],
  hours: ['full time', 'part time'], shiftsOk: false, exclude: { keywords: [] },
  languages: 'Italiano madrelingua, inglese scolastico', notes: '', cvFiles: [], notify: { telegram: false, minScore: 70 },
};

const CV = `Alex Rossi, Bologna
Esperienze
2021-2026 Impiegato/a di segreteria, Studio Bianchi, Bologna: accoglienza dei clienti, telefono e posta elettronica, agenda
degli appuntamenti, archivio, preparazione dei documenti per le pratiche, ordini della cancelleria.
2017-2021 Addetto/a alla reception, Palestra Esempio, Casalecchio di Reno: iscrizioni, incassi e chiusura della cassa,
informazioni al pubblico, gestione dei turni della sala.
2015-2017 Commesso/a, Cartoleria Prova, Bologna: vendita, magazzino, inventario, allestimento della vetrina.
Istruzione
2015 Diploma di ragioneria, Bologna.
Competenze
Word, Excel (tabelle e formule semplici), posta elettronica, gestionale per le fatture, fatturazione elettronica. Patente B.`;

const TEXT = `Studio Verdi, studio di consulenza del lavoro nel centro di Bologna con dodici collaboratori, cerca una persona per la
segreteria. La risorsa accoglie i clienti, risponde al telefono e alla posta elettronica, tiene l'agenda dei
professionisti, prepara e archivia i documenti, registra le fatture nel gestionale e si occupa degli ordini di cancelleria.
Si richiedono: diploma di scuola superiore, almeno due anni di esperienza in una segreteria o in un ruolo a contatto con il
pubblico, buona conoscenza di Word ed Excel, precisione e riservatezza. È gradita la conoscenza della fatturazione
elettronica. Si offre: contratto a tempo determinato di dodici mesi con possibilità di trasformazione, CCNL Studi
professionali, quarto livello, 1.450 euro lordi al mese per quattordici mensilità, buoni pasto da 7 euro. Orario: da
lunedì a venerdì, 9-13 e 14-18. Sede di lavoro: via Esempio 1, Bologna, vicino alla stazione.
Per candidarsi: inviare il CV a lavoro@studioverdi.example entro la fine del mese.`;

const posting = (title: string): JobRow => ({
  id: 'prova', source: 'manual', source_id: 'prova', title, company: 'Studio Verdi', location: 'Bologna', description: TEXT, url: '',
  posted_at: null, salary: null, contract: 'Tempo determinato', duplicate_of: null, first_seen_at: new Date().toISOString(),
  details_tried_at: null, details_failures: 0, facts: null, facts_at: null, facts_v: 0, full_text: 1,
});

/** What the AI took to read and judge a posting, ms, without the wait for its other work */
async function evaluate(title: string): Promise<number> {
  const spent = { ms: 0 };
  try {
    await withLlm({ priority: 'scoring', spent }, async () => {
      const job = posting(title);
      await extractFacts(job);
      await scoreJob(job, PROFILE, 'Nothing found about the company.', describeDistance({ km: 3, precise: true }), CV);
    });
  } catch (err) {
    // So slow that the answer never came: slow is known all the same
    if (spent.ms < LLM_TIMEOUT_MS) throw err;
  }
  return spent.ms;
}

async function time(): Promise<number> {
  const first = await evaluate('Segretario/a di studio');
  // Another title, as another posting: nothing of it is remembered from the first
  return first < LLM_TIMEOUT_MS ? evaluate('Impiegato/a di segreteria e accoglienza') : first;
}

/** Up to 10 seconds for the AI to be back, when it was only starting again */
async function back(): Promise<void> {
  for (let i = 0; i < 20 && !(await llmHealthy()); i++) await new Promise((done) => setTimeout(done, 500));
}

/** The time, or null when the AI fails twice in a row */
const timed = (): Promise<number | null> => time().catch(() => back().then(time)).catch((err: unknown) => {
  log(`[ai] no answer to the invented posting: ${err instanceof Error ? err.message : err}`);
  return null;
});

let measuring = false;
/** The invented posting is with the AI now */
export const modelOnTrial = (): boolean => measuring;

/** The model that didn't make it, not tried again until the next start: the real postings will say */
let failed = '';

/** The model in use is still to time, and somebody uses it */
export function trialDue(): boolean {
  const model = currentModel();
  return model !== failed && msPerPosting(model) === null && listProfiles().some((p) => !usesCloud(p.id));
}

export async function tryModel(): Promise<void> {
  const model = currentModel();
  measuring = true;
  broadcast('status', {});
  try {
    const own = engineInUse();
    if (own) await engineOnProcessor(false);
    let ms = await timed();
    let processor = false;
    // A card inside the processor may be slower than it, and an old driver may fail
    if (own && (ms === null || (ms > COMPARE_MS && (await engineCard()) === 0)) && (await engineSeesCard())) {
      await engineOnProcessor(true);
      const alone = await timed();
      if (alone !== null && (ms === null || alone < ms)) {
        ms = alone;
        processor = true;
      } else await engineOnProcessor(false);
    }
    // Another one was chosen meanwhile: that one is timed next
    if (currentModel() !== model) return;
    if (ms === null) failed = model;
    else {
      setSpeed(model, ms, processor);
      log(`[ai] ${model}: ${Math.round(ms / 1000)} s a posting${processor ? ', on the processor' : ''}`);
    }
  } finally {
    measuring = false;
    broadcast('status', {});
  }
}
