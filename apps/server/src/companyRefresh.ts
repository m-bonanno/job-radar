import type { CompanyRefreshPlan, CompanyRefreshScope } from '../../../shared/types.ts';
import { braveLastError, braveUsage } from './about.ts';
import { refreshCompanyInfo } from './company.ts';
import { companiesToRefresh, getCompanyInfo, getJob, getMatch, matchesOfCompany, requeueMatch, saveCompanyInfo } from './db.ts';
import { broadcast } from './events.ts';
import { log } from './log.ts';
import { getProfile } from './profiles.ts';
import { llmHealthy } from './scorer.ts';
import { braveKey } from './settings.ts';

// Companies looked up again on request (Impostazioni): the ones already found before a Brave Search key was
// set were never searched on the web. One Brave search each, within the month's budget, one at a time.

let progress: { done: number; total: number } | null = null;
/** Why the last run stopped early */
let note: string | null = null;

export const companyRefreshProgress = () => progress;

const left = () => {
  const { used, monthly } = braveUsage();
  return Math.max(0, monthly - used);
};

export function companyRefreshPlan(): CompanyRefreshPlan {
  return {
    counts: { saved: companiesToRefresh('saved').length, good: companiesToRefresh('good').length, all: companiesToRefresh('all').length },
    left: left(),
    running: progress,
    note,
  };
}

/** Why Brave failed, for people */
function braveTrouble(error: string): string {
  if (/HTTP (401|403|422)/.test(error)) return 'Brave ha rifiutato la chiave: controllala qui sopra e riprova.';
  if (/HTTP 429/.test(error)) return 'Brave ha chiesto di rallentare: riprova tra qualche minuto.';
  if (/HTTP 402/.test(error)) return 'Su Brave il credito è finito: controlla il tuo account Brave.';
  if (error === 'rete') return 'Brave non risponde: controlla la connessione a internet e riprova.';
  return `Brave non funziona (${error}): riprova più tardi.`;
}

/**
 * Starts looking up the companies of the chosen jobs (at most the searches left this month). Returns how many,
 * or why it can't start (Italian). `onProgress` is called after each company (the activity strip), `onRequeued`
 * when jobs went back to the AI.
 */
export async function startCompanyRefresh(scope: CompanyRefreshScope, hooks: { onProgress: () => void; onRequeued: () => void }): Promise<number | string> {
  const { onProgress, onRequeued } = hooks;
  if (!braveKey()) return 'Serve la chiave Brave Search';
  if (progress) return 'La ricerca sulle aziende è già in corso';
  // Without the AI the results would be lost (they can't be kept, only its summary)
  if (!(await llmHealthy())) return "L'AI non risponde: riprova quando è tornata (lo vedi in Stato)";
  const budget = left();
  if (budget === 0) return 'Le ricerche Brave di questo mese sono finite: riprendono il primo del mese';
  const todo = companiesToRefresh(scope).slice(0, budget);
  if (!todo.length) return 'Nessuna azienda da cercare: sono già state cercate tutte';
  progress = { done: 0, total: todo.length };
  note = null;
  onProgress();
  void (async () => {
    try {
      for (const c of todo) {
        if (!(await llmHealthy())) {
          note = "Interrotta: l'AI ha smesso di rispondere. Riprendi quando è tornata.";
          break;
        }
        const job = getJob(c.jobId);
        const profile = getProfile(c.profileId);
        let result: Awaited<ReturnType<typeof refreshCompanyInfo>> | undefined;
        try {
          if (job && profile) result = await refreshCompanyInfo(job, profile.location.searchWhere, c.key);
        } catch (err) {
          log('[companies]', c.key, err instanceof Error ? err.message : err);
        }
        // The posting doesn't name an employer any more: nothing to search, not offered again
        if (result === null) {
          saveCompanyInfo(c.key, { ...(getCompanyInfo(c.key) ?? { checkedAt: new Date().toISOString() }), braveAt: new Date().toISOString() });
        }
        // Brave refused or the network is down: the next ones would fail the same way
        const trouble = braveLastError();
        if (trouble) {
          note = `Interrotta: ${braveTrouble(trouble)}`;
          log(`[companies] stopped: Brave ${trouble}`);
          break;
        }
        // A new "chi è": its jobs are judged again with it (the AI's notes may say "not found online")
        let requeued = 0;
        const changed = result != null && result.after !== result.before;
        for (const m of matchesOfCompany(c.key)) {
          if (changed && getMatch(m.jobId, m.profileId)?.status === 'scored') {
            requeueMatch(m.jobId, m.profileId);
            requeued++;
          }
          const now = getMatch(m.jobId, m.profileId);
          if (now) broadcast('match', now);
        }
        if (requeued) onRequeued();
        progress = { done: progress!.done + 1, total: progress!.total };
        onProgress();
        // The month's searches ran out meanwhile (the scorer uses them too)
        if (left() === 0) break;
      }
      log(`[companies] ${progress?.done ?? 0} companies looked up again`);
    } finally {
      progress = null;
      onProgress();
    }
  })();
  return todo.length;
}
