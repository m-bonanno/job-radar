import { config } from './config.ts';
import { ratingsWithoutVector, RATINGS_KEPT, saveRatingVector, type RatedText } from './db.ts';
import { llmHeaders, llmOrigin, llmServer } from './llmServer.ts';
import { log } from './log.ts';
import { comparerId, comparerInstalled } from './models.ts';
import { normalized, toBlob } from './vectors.ts';

// Which rated postings are most like the one being scored, by what they say rather than by the words they share
// (#104): the comparing model (models.ts COMPARER, on this computer, on the processor) turns a posting's text into
// 1024 numbers, and postings about the same kind of job get numbers pointing the same way (vectors.ts). A rated
// posting's numbers are made once and kept with its rating (ratings.vector), in the background after it is rated;
// the posting being scored gets its own, worded as a question (Qwen3-Embedding's instruction), when the taste
// question needs its examples (taste.ts tasteFor). Without the model, or while it doesn't answer, the examples are
// picked by roles and title words (db/ratings.ts likeness). Nothing leaves the computer: the model runs where the
// local AI does, even for a profile whose AI is on the internet.

/** How much of a description is read: its start says what the job is (and a posting's text stays short) */
const DESCRIPTION_CHARS = 1000;
/** Qwen3-Embedding's instruction for the side that asks; the rated postings are read as they are */
const ASKING = 'Instruct: Given a job posting, retrieve postings for the same kind of job\nQuery: ';
/** Rated postings sent at a time */
const BATCH = 8;
/** After a failure, the comparing model is left alone this long (the examples are picked by words meanwhile) */
const RETRY_MS = 5 * 60_000;

/** What the comparing model reads of a posting */
export type PostingText = Pick<RatedText, 'title' | 'employer' | 'town' | 'description'>;

/** A posting's text for the comparing model: its title, employer and town, then the start of its description */
export function postingText(p: PostingText): string {
  const head = [p.title, p.employer, p.town].map((s) => s?.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' · ');
  const body = (p.description ?? '').replace(/\s+/g, ' ').trim().slice(0, DESCRIPTION_CHARS);
  return body ? `${head}\n${body}` : head;
}

/** The same text worded as a question: what the posting being scored is compared with the rated ones as */
export const askingText = (p: PostingText): string => ASKING + postingText(p);

/**
 * The numbers of these texts, made by `model` on the local AI server: Ollama's /api/embed (on the processor), or the
 * OpenAI-style /embeddings of llama-server (deploy/llm-presets.ini keeps it on the processor). Throws on a failure.
 */
export async function embed(texts: string[], model = comparerId()): Promise<Float32Array[]> {
  if (texts.length === 0) return [];
  const ollama = (await llmServer()) === 'ollama';
  const res = await fetch(ollama ? `${llmOrigin()}/api/embed` : `${config.llm.baseUrl}/embeddings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...llmHeaders() },
    signal: AbortSignal.timeout(120_000),
    body: JSON.stringify(ollama ? { model, input: texts, truncate: true, options: { num_gpu: 0 } } : { model, input: texts }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as { embeddings?: unknown[]; data?: { embedding?: unknown; index?: number }[] };
  const lists = ollama ? data.embeddings : data.data?.toSorted((a, b) => (a.index ?? 0) - (b.index ?? 0)).map((d) => d.embedding);
  const ok = (l: unknown): l is number[] => Array.isArray(l) && l.length > 0 && l.every((x) => typeof x === 'number');
  if (!lists || lists.length !== texts.length || !lists.every(ok)) throw new Error('risposta senza vettori');
  return lists.map((l) => normalized(Float32Array.from(l)));
}

let failedAt = -Infinity;

/** As embed, for the app: null when the comparing model isn't installed, or failed a short while ago */
async function tryEmbed(texts: string[]): Promise<Float32Array[] | null> {
  if (!comparerInstalled() || Date.now() - failedAt < RETRY_MS) return null;
  try {
    return await embed(texts);
  } catch (err) {
    failedAt = Date.now();
    log('[embeddings] the comparing model did not answer:', err instanceof Error ? err.message : err);
    return null;
  }
}

/** The numbers of the posting being scored, as a question; null without the comparing model */
export async function askingVector(p: PostingText): Promise<{ vector: Float32Array; model: string } | null> {
  const vectors = await tryEmbed([askingText(p)]);
  return vectors ? { vector: vectors[0]!, model: comparerId() } : null;
}

/** Profiles whose rated postings are being turned into numbers now */
const making = new Set<string>();

/**
 * The numbers of the profile's rated postings that have none from the comparing model yet, a few at a time, in the
 * background (after a rating, and every hour: the model may have just been downloaded). Returns how many were made.
 */
export async function embedRatings(profileId: string): Promise<number> {
  if (making.has(profileId) || !comparerInstalled()) return 0;
  making.add(profileId);
  const model = comparerId();
  let made = 0;
  try {
    // Each round saves what it read, so the next finds the rest (bounded all the same)
    for (let round = 0; round <= RATINGS_KEPT / BATCH; round++) {
      const rows = ratingsWithoutVector(profileId, model, BATCH);
      if (rows.length === 0) break;
      const vectors = await tryEmbed(rows.map(postingText));
      if (!vectors) break;
      rows.forEach((r, i) => saveRatingVector(profileId, r.jobId, model, toBlob(vectors[i]!)));
      made += rows.length;
    }
  } finally {
    making.delete(profileId);
  }
  if (made) log(`[embeddings] ${made} rated postings turned into numbers`);
  return made;
}
