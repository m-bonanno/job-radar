import type { CompanyRefreshPlan, CompanyRefreshScope } from '../../../shared/types.ts';
import { braveUsage } from './about.ts';
import { refreshCompanyInfo } from './company.ts';
import { companiesToRefresh, getJob, getMatch, matchesOfCompany, requeueMatch } from './db.ts';
import { broadcast } from './events.ts';
import { log } from './log.ts';
import { getProfile } from './profiles.ts';
import { braveKey } from './settings.ts';

// Companies looked up again on request (Impostazioni): the ones already found before a Brave Search key was
// set were never searched on the web. One Brave search each, within the month's budget, one at a time.

let progress: { done: number; total: number } | null = null;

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
  };
}

/**
 * Starts looking up the companies of the chosen jobs (at most the searches left this month). Returns how many,
 * or why it can't start (Italian). `onProgress` is called after each company (the activity strip), `onRequeued`
 * when jobs went back to the AI.
 */
export function startCompanyRefresh(scope: CompanyRefreshScope, hooks: { onProgress: () => void; onRequeued: () => void }): number | string {
  const { onProgress, onRequeued } = hooks;
  if (!braveKey()) return 'Serve la chiave Brave Search';
  if (progress) return 'La ricerca sulle aziende è già in corso';
  const budget = left();
  if (budget === 0) return 'Le ricerche Brave di questo mese sono finite: riprendono il primo del mese';
  const todo = companiesToRefresh(scope).slice(0, budget);
  if (!todo.length) return 'Nessuna azienda da cercare: sono già state cercate tutte';
  progress = { done: 0, total: todo.length };
  onProgress();
  void (async () => {
    try {
      for (const c of todo) {
        const job = getJob(c.jobId);
        const profile = getProfile(c.profileId);
        try {
          if (job && profile) await refreshCompanyInfo(job, profile.location.searchWhere);
        } catch (err) {
          log('[companies]', c.key, err instanceof Error ? err.message : err);
        }
        // Its jobs are judged again with what was found (the AI's notes said "not found online" before);
        // the cards show the new "chi è" line meanwhile
        let requeued = 0;
        for (const m of matchesOfCompany(c.key)) {
          const match = getMatch(m.jobId, m.profileId);
          if (match?.status === 'scored') {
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
