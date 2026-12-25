import { networkInterfaces } from 'node:os';
import { SCORE_OK, TRUST_MIN } from '../../../shared/rules.ts';
import { SOURCES } from '../../../shared/sources.ts';
import type { Status } from '../../../shared/types.ts';
import { braveUsage } from './about.ts';
import { lanAddresses, listensOnNetwork, weakPassword } from './access.ts';
import { buttonsNote } from './bot.ts';
import { config, VERSION } from './config.ts';
import { backupInfo, fitsBySource, pendingCount, recap, sourceStatuses } from './db.ts';
import { desktopApp } from './desktop.ts';
import { currentProblems, sourceHealth } from './health.ts';
import { aiSetup, currentModel, modelLabel } from './models.ts';
import { currentActivity, isRunning, nextRunAt, scorerState, sources } from './pipeline.ts';
import { llmHealthy, withoutAi } from './scorer.ts';
import { cloudAiStatus } from './cloudAi.ts';
import { listProfiles } from './profiles.ts';
import { braveKey, telegramToken } from './settings.ts';
import { adzuna, adzunaUsage } from './sources/adzuna.ts';
import { telegramConfigured } from './telegram.ts';
import { dayStart, localDay, localMidnight, nextDay, weekResetAt } from './time.ts';
import { loadNetwork } from './transit/timetable.ts';
import { msPerPosting } from './speed.ts';
import { modelOnTrial } from './trial.ts';
import { updateStatus } from './updates.ts';

/** Everything «Stato» shows: version, AI, queue, quotas, recent numbers, Telegram, sources, problems, backups, updates */
export async function currentStatus(): Promise<Status> {
  const rows = new Map(sourceStatuses().map((r) => [r.source, r]));
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const fits = fitsBySource(weekAgo, SCORE_OK, TRUST_MIN);
  const today = localDay(new Date());
  const net = loadNetwork();
  const cloud = cloudAiStatus(listProfiles());
  const setup = await aiSetup();
  // 'local' is the name sent when nothing is chosen: no model to show
  const model = currentModel();
  return {
    version: VERSION,
    llm: {
      healthy: await llmHealthy(), state: scorerState, model: setup || model === 'local' ? null : modelLabel(model),
      msPerPosting: msPerPosting(model), measuring: modelOnTrial(), setup, noAi: withoutAi(listProfiles().map((p) => p.id), setup),
    },
    pending: pendingCount(),
    usage: {
      // When each counter starts again, in local time: Brave's weekly share, Adzuna's day
      brave: braveKey()
        ? (({ used, monthly, week, weekly }) => ({ used, max: monthly, week, weekly, resetAt: weekResetAt(today).toISOString() }))(braveUsage())
        : null,
      adzuna: adzuna.enabled() ? { ...adzunaUsage(), resetAt: dayStart(nextDay(today)).toISOString() } : null,
    },
    recent: {
      today: recap(localMidnight().toISOString(), SCORE_OK, TRUST_MIN),
      week: recap(weekAgo, SCORE_OK, TRUST_MIN),
    },
    telegram: { configured: telegramConfigured(), token: Boolean(telegramToken()), ...(buttonsNote() && { buttonsNote: buttonsNote() }) },
    transit: { available: net !== null, ended: net !== null && net.validTo < today },
    sources: sources.map((s) => {
      const row = rows.get(s.id);
      const next = nextRunAt(s, row?.last_run_at);
      return {
        id: s.id,
        label: SOURCES[s.id].label,
        enabled: s.enabled(),
        running: isRunning(s.id),
        pollMinutes: s.pollMinutes(),
        lastRunAt: row?.last_run_at ?? null,
        lastOkAt: row?.last_ok_at ?? null,
        lastError: row?.last_error ?? null,
        fitsWeek: fits[s.id] ?? 0,
        pausedUntil: s.pausedUntil?.() ? new Date(s.pausedUntil()).toISOString() : null,
        nextRunAt: next,
        health: sourceHealth(s, row, { running: isRunning(s.id), nextRunAt: next }),
      };
    }),
    problems: [
      ...currentProblems(Date.now(), setup).map(({ text, detail, action }) => ({ text, ...(detail && { detail }), ...(action && { action }) })),
      ...cloud.flatMap((c) => (c.problem ? [{ text: `AI su internet di ${c.name}: ${c.problem}` }] : [])),
    ],
    backup: (({ lastAt, count }) => ({ lastAt, count }))(backupInfo()),
    lanUrls: lanUrls(),
    weakPassword: weakPassword(),
    activity: currentActivity(),
    cloudAi: cloud,
    update: updateStatus(),
    desktop: desktopApp(),
  };
}

/** http://192.168.1.20:4317 and the like, when the UI listens on the network (HOST=0.0.0.0) */
function lanUrls(): string[] {
  if (!listensOnNetwork) return [];
  return lanAddresses(networkInterfaces()).map((ip) => `http://${ip}:${config.port}`);
}
