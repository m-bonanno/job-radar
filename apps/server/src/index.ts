import { UI_PASSWORD_MIN } from '../../../shared/rules.ts';
import { listensOnNetwork, weakPassword } from './access.ts';
import { buildApp } from './app.ts';
import { startBot } from './bot.ts';
import { config, PACKAGE, SELF_UPDATE, VERSION } from './config.ts';
import { diskFull } from './db.ts';
import { desktopSaid } from './desktop.ts';
import { onEngineReady } from './engine.ts';
import { broadcast } from './events.ts';
import { startExpiryChecks } from './expiry.ts';
import { startHealth } from './health.ts';
import { log, logError } from './log.ts';
import { llmOrigin, llmServer, ollamaModels } from './llmServer.ts';
import { startOwnAi } from './models.ts';
import { pushActivity, refilterMatches, requeueMissing, requeueUnnamed, runScorer, scorerState, startPolling, startPruning, wakeScorer } from './pipeline.ts';
import { importProfileFiles } from './profileImport.ts';
import { listProfiles } from './profiles.ts';
import { llmIdle } from './scorer.ts';
import { startLearning } from './taste.ts';
import { listenToShell, shellSaid, startUpdateChecks } from './updates.ts';
import { initDistances, startWorkplaces } from './workplace.ts';
import { startTransitFeeds } from './transit/feedImport.ts';

// The server's start: the web server (app.ts) listens, then the background work begins (searches, the AI's
// queue, Telegram, health checks, daily maintenance, what the ratings teach, workplaces, postings that closed, and
// whether a newer Job Radar is out).

if (listensOnNetwork && !config.uiPassword) {
  console.error(`HOST=${config.host} apre Job Radar agli altri dispositivi della rete: scrivi una password in UI_PASSWORD nel file .env, oppure rimetti HOST=127.0.0.1.`);
  process.exit(78); // EX_CONFIG: the systemd unit doesn't restart on it
}

// The desktop app (apps/desktop) starts the server with a pipe as its input: the pipe ends when the app quits or
// crashes, and the server stops with it instead of staying behind, holding the port. On it the app also tells how
// «Aggiorna ora» goes (updates.ts) and whether it starts with the computer (desktop.ts).
if (PACKAGE === 'desktop') {
  process.stdin.on('end', () => {
    log('the desktop app closed: stopping');
    process.exit(0);
  });
  if (SELF_UPDATE) listenToShell(process.stdin, [shellSaid, desktopSaid]);
  process.stdin.resume();
}

// Profile files of older releases come into the database first (once)
await importProfileFiles();
// The desktop app's own AI: its address is known before anything asks for it
onEngineReady(() => {
  wakeScorer();
  broadcast('status', {});
});
await startOwnAi();
const app = await buildApp();
await app.listen({ host: config.host, port: config.port });
log(`job-radar ${VERSION} listening on http://${config.host}:${config.port}`);
// Which AI server answers: Ollama gets its own API, and its models are listed before the first request (llmServer.ts)
void llmServer().then(async (server) => {
  if (server !== 'ollama') return;
  const models = await ollamaModels();
  log(`[llm] Ollama at ${llmOrigin()}: ${models ? `${models.length} models` : 'not answering'}`);
});
// Settings that leave a door open: said once at startup, where the person who installed it looks
if (!config.llm.apiKey && /\/\/(127\.0\.0\.1|localhost):8080\b/.test(config.llm.baseUrl)) {
  log('WARNING: LLM_API_KEY is empty: the local AI server accepts requests from any program. Run ./scripts/start.sh again to add one.');
}
if (weakPassword()) {
  log(`WARNING: UI_PASSWORD is shorter than ${UI_PASSWORD_MIN} characters: other devices reach Job Radar with it. Write a longer one in .env.`);
}
if (!config.uiPassword && config.allowedHosts.length && !listensOnNetwork) {
  log('WARNING: ALLOWED_HOSTS is set but UI_PASSWORD is empty: requests through those names are refused until you set one in .env.');
}

// On a full disk nothing can be saved: what fails for that is tried again later, and the server stays up to say so
// (health.ts). Anything else stops it, and it is started again
process.on('unhandledRejection', (err) => {
  if (!diskFull(err)) throw err;
  logError('[background]', err);
});
/** What a start writes: on a full disk it is tried again later */
const whenRoom = (start: () => void): void => {
  try {
    start();
  } catch (err) {
    if (!diskFull(err)) throw err;
    logError('[start]', err);
    setTimeout(whenRoom, 15 * 60_000, start);
  }
};
startPolling();
startPruning();
whenRoom(startBot);
whenRoom(startHealth);
startLearning();
startWorkplaces(listProfiles, () => scorerState === 'scoring' || !llmIdle());
startExpiryChecks();
startUpdateChecks();
startTransitFeeds(pushActivity);
// The rules may have changed with this version: apply them to the jobs already found
whenRoom(() => listProfiles().forEach((profile) => {
  refilterMatches(profile);
  requeueMissing(profile);
  requeueUnnamed(profile);
}));
void runScorer();
void initDistances();
