import { listensOnNetwork } from './access.ts';
import { buildApp } from './app.ts';
import { startBot } from './bot.ts';
import { config, VERSION } from './config.ts';
import { initDistances } from './geo.ts';
import { startHealth } from './health.ts';
import { log } from './log.ts';
import { refilterMatches, requeueAuthorized, runScorer, scorerState, startPolling, startPruning } from './pipeline.ts';
import { listProfiles } from './profiles.ts';
import { llmIdle } from './scorer.ts';
import { startWorkplaces } from './workplace.ts';

// The server's start: the web server (app.ts) listens, then the background work begins (searches, the AI's
// queue, Telegram, health checks, daily maintenance, workplaces).

if (listensOnNetwork && !config.uiPassword) {
  console.error(`HOST=${config.host} apre Job Radar agli altri dispositivi della rete: scrivi una password in UI_PASSWORD nel file .env, oppure rimetti HOST=127.0.0.1.`);
  process.exit(78); // EX_CONFIG: the systemd unit doesn't restart on it
}

const app = await buildApp();
await app.listen({ host: config.host, port: config.port });
log(`job-radar ${VERSION} listening on http://${config.host}:${config.port}`);
// Settings that leave a door open: said once at startup, where the person who installed it looks
if (!config.llm.apiKey && /\/\/(127\.0\.0\.1|localhost):8080\b/.test(config.llm.baseUrl)) {
  log('WARNING: LLM_API_KEY is empty: the local AI server accepts requests from any program. Run ./scripts/start.sh again to add one.');
}
if (!config.uiPassword && config.allowedHosts.length && !listensOnNetwork) {
  log('WARNING: ALLOWED_HOSTS is set but UI_PASSWORD is empty: requests through those names are refused until you set one in .env.');
}

startPolling();
startPruning();
startBot();
startHealth();
startWorkplaces(listProfiles, () => scorerState === 'scoring' || !llmIdle());
// The rules may have changed with this version: apply them to the jobs already found
for (const profile of listProfiles()) {
  refilterMatches(profile);
  requeueAuthorized(profile);
}
void runScorer();
void initDistances();
