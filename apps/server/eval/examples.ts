// npm run eval:examples [-- --save-baseline]
//
// Which rated postings the taste question is shown as examples (#104): by words (roles, title words, employer:
// db/ratings.ts likeness, as before the comparing model) or by meaning (the comparing model's numbers, closer than
// MEANING_MIN). Invented rated postings of a few kinds of job, and new postings whose right examples are those of
// their kind; several share words with postings of another kind (the traps words fall into) or none with their own.
// It needs the comparing model on the AI server (LLM_BASE_URL, LLM_API_KEY from .env): Qwen3-Embedding-0.6B-Q8_0 in
// llama-server's models folder (with deploy/llm-presets.ini), or qwen3-embedding:0.6b in Ollama. It uses a scratch
// database. Meaning must pick at least as well as words, and no worse than eval/baseline-examples.json; it also shows
// how the threshold changes what is picked, to set MEANING_MIN.

import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

process.env.DATA_DIR = mkdtempSync(resolve(tmpdir(), 'job-radar-eval-'));
const { values: args } = parseArgs({ options: { 'save-baseline': { type: 'boolean', default: false } } });

const { likeness, MEANING_MIN } = await import('../src/db.ts');
const { askingText, embed, postingText } = await import('../src/embeddings.ts');
const { llmServer } = await import('../src/llmServer.ts');
const { comparerId } = await import('../src/models.ts');
const { similarity } = await import('../src/vectors.ts');

type Kind = 'front-desk' | 'accounts' | 'shop' | 'phone-sales' | 'warehouse' | 'hospitality' | 'cleaning' | 'care';

interface Rated {
  id: string;
  kind: Kind;
  title: string;
  employer: string;
  town: string;
  /** As the AI gave them when it scored the posting */
  roles: string[];
  description: string;
}

/** The profile's rated postings (invented) */
const RATED: Rated[] = [
  { id: 'r-studio', kind: 'front-desk', title: 'Segretario/a studio medico', employer: 'Studio Medico Aurora', town: 'Rho', roles: ['Segretario/a'],
    description: 'Accoglienza dei pazienti, gestione dell\'agenda degli appuntamenti, risposta al telefono e alle email, archivio delle cartelle.' },
  { id: 'r-hotel', kind: 'front-desk', title: 'Receptionist hotel', employer: 'Hotel Bellavista', town: 'Milano', roles: ['Receptionist'],
    description: 'Check-in e check-out degli ospiti, prenotazioni, informazioni turistiche, turni anche serali. Inglese richiesto.' },
  { id: 'r-centralino', kind: 'front-desk', title: 'Centralinista', employer: 'Gruppo Edile Nord', town: 'Legnano', roles: ['Centralinista'],
    description: 'Smistamento delle telefonate, accoglienza dei visitatori in sede, gestione della posta e delle sale riunioni.' },
  { id: 'r-contabile', kind: 'accounts', title: 'Impiegato/a contabile', employer: 'Studio Commercialista Riva', town: 'Rho', roles: ['Impiegato/a contabile'],
    description: 'Registrazione delle fatture, prima nota, liquidazioni IVA, riconciliazioni bancarie, supporto al bilancio.' },
  { id: 'r-paghe', kind: 'accounts', title: 'Assistente paghe', employer: 'Centro Servizi Lavoro', town: 'Novara', roles: ['Impiegato/a amministrativo/a'],
    description: 'Elaborazione dei cedolini, contributi, presenze dei dipendenti, rapporti con gli enti previdenziali.' },
  { id: 'r-amministrazione', kind: 'accounts', title: 'Addetto/a amministrazione', employer: 'Ferramenta Colombo', town: 'Saronno', roles: ['Impiegato/a amministrativo/a'],
    description: 'Fatturazione attiva e passiva, scadenziario fornitori, solleciti ai clienti, rapporti con la banca.' },
  { id: 'r-abbigliamento', kind: 'shop', title: 'Commesso/a abbigliamento', employer: 'Moda Viva', town: 'Rho', roles: ['Commesso/a'],
    description: 'Vendita assistita in negozio, cassa, riassortimento degli scaffali, allestimento delle vetrine.' },
  { id: 'r-profumeria', kind: 'shop', title: 'Addetto/a vendite profumeria', employer: 'Profumerie Blu', town: 'Arese', roles: ['Commesso/a'],
    description: 'Consulenza ai clienti sui prodotti di bellezza, cassa, ordine del punto vendita, promozioni.' },
  { id: 'r-cassiera', kind: 'shop', title: 'Cassiere/a supermercato', employer: 'Market Sole', town: 'Pero', roles: ['Cassiere/a'],
    description: 'Cassa, rifornimento dei banchi, assistenza ai clienti, chiusura serale del punto vendita.' },
  { id: 'r-callcenter', kind: 'phone-sales', title: 'Addetto/a vendite telefoniche', employer: 'Energia Facile', town: 'Milano', roles: ['Operatore/trice call center'],
    description: 'Chiamate outbound a clienti per proporre contratti luce e gas, fisso più provvigioni, obiettivi settimanali.' },
  { id: 'r-teleselling', kind: 'phone-sales', title: 'Operatore/trice teleselling', employer: 'Contact Point', town: 'Sesto San Giovanni', roles: ['Operatore/trice call center'],
    description: 'Vendita di abbonamenti telefonici e internet al telefono, liste di contatti fornite, incentivi sui contratti.' },
  { id: 'r-magazziniere', kind: 'warehouse', title: 'Magazziniere', employer: 'Logistica Lombarda', town: 'Pero', roles: ['Magazziniere'],
    description: 'Carico e scarico delle merci, controllo delle bolle, inventario, uso del transpallet. Patentino del muletto gradito.' },
  { id: 'r-picking', kind: 'warehouse', title: 'Addetto/a picking', employer: 'Ecommerce Hub', town: 'Lainate', roles: ['Magazziniere'],
    description: 'Prelievo degli articoli dagli scaffali del magazzino con lettore barcode, imballaggio e preparazione delle spedizioni.' },
  { id: 'r-cameriera', kind: 'hospitality', title: 'Cameriere/a di sala', employer: 'Trattoria Il Portico', town: 'Rho', roles: ['Cameriere/a'],
    description: 'Servizio ai tavoli, comande, apparecchiatura della sala, turni a pranzo e a cena e nel weekend.' },
  { id: 'r-barista', kind: 'hospitality', title: 'Barista', employer: 'Caffè Centrale', town: 'Legnano', roles: ['Barista'],
    description: 'Caffetteria, colazioni e aperitivi, servizio al banco e ai tavoli, apertura alle 6.' },
  { id: 'r-pulizie', kind: 'cleaning', title: 'Addetto/a pulizie uffici', employer: 'Pulito Servizi', town: 'Milano', roles: ['Addetto/a pulizie'],
    description: 'Pulizia di uffici e servizi igienici, svuotamento dei cestini, orario serale dalle 18 alle 21.' },
  { id: 'r-oss', kind: 'care', title: 'OSS', employer: 'RSA Il Giardino', town: 'Garbagnate', roles: ['Operatore/trice socio-sanitario/a'],
    description: 'Assistenza agli ospiti della residenza per anziani: igiene, pasti, mobilizzazione. Qualifica OSS richiesta.' },
  { id: 'r-badante', kind: 'care', title: 'Assistente familiare', employer: 'Famiglia privata', town: 'Rho', roles: ['Badante'],
    description: 'Assistenza a una signora anziana a domicilio: compagnia, spesa, preparazione dei pasti, aiuto nell\'igiene.' },
];

interface Target {
  id: string;
  kind: Kind;
  title: string;
  employer: string;
  town: string;
  description: string;
  /** Why it is here */
  why: string;
}

/** New postings, before the AI read them (no roles yet) */
const TARGETS: Target[] = [
  { id: 'scarpe', kind: 'shop', title: 'Addetto/a vendite punto vendita calzature', employer: 'Calzature Passo', town: 'Rho',
    description: 'Assistenza ai clienti in negozio, prova delle calzature, cassa, sistemazione del magazzino del punto vendita.',
    why: '«vendite» like the phone sales' },
  { id: 'poliambulatorio', kind: 'front-desk', title: 'Addetto/a front office poliambulatorio', employer: 'Poliambulatorio San Luca', town: 'Rho',
    description: 'Accoglienza dei pazienti, prenotazione delle visite al telefono e allo sportello, incasso dei ticket.',
    why: 'no title word in common with the secretary' },
  { id: 'telemarketing', kind: 'phone-sales', title: 'Operatore/trice telemarketing', employer: 'Promo Voce', town: 'Milano',
    description: 'Contatto telefonico di aziende per fissare appuntamenti ai venditori, fisso mensile e premi.',
    why: 'teleselling under another name' },
  { id: 'fatturazione', kind: 'accounts', title: 'Impiegato/a ufficio fatturazione', employer: 'Trasporti Rapidi', town: 'Pero',
    description: 'Emissione delle fatture ai clienti, controllo dei documenti di trasporto, registrazioni contabili.',
    why: '«impiegato» like the accountant, the right one, but also «ufficio»' },
  { id: 'ricambi', kind: 'warehouse', title: 'Magazziniere ricambi auto', employer: 'Autoricambi Ferri', town: 'Lainate',
    description: 'Ricevimento della merce, sistemazione dei ricambi a scaffale, preparazione degli ordini per le officine.',
    why: 'easy for both' },
  { id: 'cassa-bar', kind: 'hospitality', title: 'Addetto/a banco e cassa bar', employer: 'Bar Stazione', town: 'Rho',
    description: 'Servizio al banco, caffetteria, panini, cassa del bar. Turni anche la domenica.',
    why: '«cassa» like the shop cashier' },
  { id: 'sanificazione', kind: 'cleaning', title: 'Operatore/trice sanificazione', employer: 'Igiene Ambienti', town: 'Arese',
    description: 'Pulizia e sanificazione di uffici, scuole e condomini, uso di macchinari lavapavimenti.',
    why: 'no title word in common with the cleaner' },
  { id: 'domicilio', kind: 'care', title: 'Aiuto domestico per persona anziana', employer: 'Cooperativa Mani Amiche', town: 'Rho',
    description: 'Assistenza a domicilio di persone anziane: igiene personale, preparazione dei pasti, compagnia.',
    why: 'the carer in other words' },
  { id: 'hall', kind: 'front-desk', title: 'Addetto/a accoglienza clienti', employer: 'Concessionaria Auto Rho', town: 'Rho',
    description: 'Accoglienza dei clienti in salone, centralino, gestione degli appuntamenti dell\'officina.',
    why: '«clienti» everywhere; the front desk' },
  { id: 'scaffalista', kind: 'shop', title: 'Scaffalista', employer: 'Market Sole', town: 'Pero',
    description: 'Rifornimento degli scaffali del supermercato, controllo delle scadenze, ordine della corsia.',
    why: 'same employer as the cashier: a shop job, but close to the warehouse' },
];

const LIMIT = 5;
const pct = (n: number) => Math.round(n * 100);

await llmServer();
const model = comparerId();
const ratedVectors = await embed(RATED.map(postingText), model);
const targetVectors = await embed(TARGETS.map(askingText), model);

interface Picked {
  ids: string[];
}

const byWords = (t: Target): Picked => ({
  ids: RATED.map((r, i) => ({ r, alike: likeness(r, { title: t.title, employer: t.employer, town: t.town, roles: [] }), i }))
    .filter((x) => x.alike > 0)
    .sort((a, b) => b.alike - a.alike || a.i - b.i)
    .slice(0, LIMIT)
    .map((x) => x.r.id),
});

const byMeaning = (ti: number, min: number): Picked => ({
  ids: RATED.map((r, i) => ({ r, alike: similarity(targetVectors[ti]!, ratedVectors[i]!) }))
    .filter((x) => x.alike >= min)
    .sort((a, b) => b.alike - a.alike)
    .slice(0, LIMIT)
    .map((x) => x.r.id),
});

/**
 * precision: of the examples picked, those of the posting's kind; found: of its kind's rated postings (at most LIMIT),
 * those picked; wrong: examples of another kind, in all; none: postings left without an example of their kind
 */
function measure(pick: (t: Target, i: number) => Picked) {
  let precision = 0;
  let found = 0;
  let wrong = 0;
  let none = 0;
  TARGETS.forEach((t, i) => {
    const ids = pick(t, i).ids;
    const right = ids.filter((id) => RATED.find((r) => r.id === id)!.kind === t.kind).length;
    const own = Math.min(LIMIT, RATED.filter((r) => r.kind === t.kind).length);
    precision += ids.length ? right / ids.length : 0;
    found += right / own;
    wrong += ids.length - right;
    if (right === 0) none++;
  });
  return { precision: pct(precision / TARGETS.length), found: pct(found / TARGETS.length), wrong, none };
}

const words = measure(byWords);
const meaning = measure((_, i) => byMeaning(i, MEANING_MIN));
console.log('Esempi scelti per ogni nuovo annuncio:\n');
TARGETS.forEach((t, i) => {
  const show = (ids: string[]) => ids.map((id) => `${id}${RATED.find((r) => r.id === id)!.kind === t.kind ? '' : '✗'}`).join(' ') || '—';
  console.log(`${t.id} (${t.kind}: ${t.why})\n  parole:      ${show(byWords(t).ids)}\n  significato: ${show(byMeaning(i, MEANING_MIN).ids)}`);
});
console.log(`\n                precisione  trovati  sbagliati  senza esempi giusti`);
for (const [name, m] of [['parole', words], [`significato`, meaning]] as const) {
  console.log(`  ${name.padEnd(13)} ${String(m.precision).padStart(8)}%  ${String(m.found).padStart(6)}%  ${String(m.wrong).padStart(9)}  ${String(m.none).padStart(10)}`);
}
console.log(`\nSoglia (MEANING_MIN = ${MEANING_MIN}):`);
for (let min = 0.3; min <= 0.71; min += 0.05) {
  const m = measure((_, i) => byMeaning(i, min));
  console.log(`  ${min.toFixed(2)}  precisione ${m.precision}%, trovati ${m.found}%, sbagliati ${m.wrong}, senza esempi giusti ${m.none}`);
}

// Meaning must pick at least as well as words, and as well as the baseline
const metrics = { precision: meaning.precision, found: meaning.found };
const failed: string[] = [];
if (meaning.precision < words.precision) failed.push('precisione sotto le parole');
if (meaning.found < words.found) failed.push('trovati sotto le parole');
const baselinePath = resolve(import.meta.dirname, 'baseline-examples.json');
if (existsSync(baselinePath)) {
  const base = JSON.parse(readFileSync(baselinePath, 'utf8')) as { metrics: typeof metrics; model: string; min: number };
  console.log(`\nBaseline (${base.model}, soglia ${base.min}): precisione ${base.metrics.precision}%, trovati ${base.metrics.found}%`);
  if (metrics.precision < base.metrics.precision) failed.push('precisione sotto la baseline');
  if (metrics.found < base.metrics.found) failed.push('trovati sotto la baseline');
}
if (args['save-baseline']) {
  writeFileSync(baselinePath, `${JSON.stringify({ at: new Date().toISOString(), model, min: MEANING_MIN, metrics, words }, null, 1)}\n`);
  console.log('Baseline aggiornata: eval/baseline-examples.json');
} else if (failed.length) {
  console.log(`\nPeggio: ${failed.join(', ')}`);
  process.exitCode = 1;
}
