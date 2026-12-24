import { execFileSync } from 'node:child_process';
import { accessSync, chmodSync, constants, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { release } from 'node:os';
import { resolve } from 'node:path';
import type { AuthMode } from '../../../shared/types.ts';

export const ROOT = resolve(import.meta.dirname, '../../..');

// Files written by the app (database, backups, profiles, CVs) are readable by this user only
process.umask(0o077);

// A test file run on its own (`node --test file.ts`) without test/setup.ts would open the real database, profiles and
// keys: refused before anything is read
if (process.env.NODE_TEST_CONTEXT && process.env.NODE_ENV !== 'test') {
  throw new Error('Test run without test/setup.ts: use npm test, or node --import ./test/setup.ts --test <file>');
}

const env = (key: string): string | undefined => process.env[key]?.trim() || undefined;

/**
 * The folder the app keeps its own files in: `.env`, `data/`, `private/` and `models/`. JOB_RADAR_HOME moves them
 * all (an installed app keeps them in the person's app-data folder, #113); DATA_DIR, PRIVATE_DIR and MODELS_DIR
 * move one. Without it, the repository's root, as always. Only from the environment: the .env is inside it.
 */
export const HOME = env('JOB_RADAR_HOME') ? resolve(env('JOB_RADAR_HOME')!) : ROOT;

/** The settings file in HOME; the desktop app's Impostazioni write it too («Dal telefono», envFile.ts) */
export const ENV_FILE = resolve(HOME, '.env');
// Tests (NODE_ENV=test, set by test/setup.ts) never read the real keys
if (process.env.NODE_ENV !== 'test' && existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

/** Integer setting: the default when missing or not a number, then clamped to [min, max] */
function intEnv(key: string, fallback: number, min: number, max: number): number {
  const n = Math.round(Number(env(key)));
  return Math.min(max, Math.max(min, Number.isFinite(n) && env(key) !== undefined ? n : fallback));
}

/**
 * Version = APP_VERSION (baked into Docker images, which have no git), else the latest release tag, else "dev".
 * "dev" (built without a version) and "latest" (an image tag) don't say which release this is.
 */
export const VERSION = (() => {
  const fromEnv = env('APP_VERSION');
  if (fromEnv && fromEnv !== 'dev' && fromEnv !== 'latest') return fromEnv.replace(/^v/, '');
  try {
    const tag = execFileSync('git', ['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*'], {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'],
    }).toString().trim();
    if (tag) return tag.replace(/^v/, '');
  } catch {
    // not a git checkout
  }
  return 'dev';
})();

/**
 * How this copy was installed, so Stato can say how to update it: the Docker image built here (scripts/start.sh), a
 * ready-made image (docker-compose.image.yml), the one-file server (scripts/bundle-server.ts), the desktop app that
 * runs it (apps/desktop), each of which sets JOB_RADAR_PACKAGE, or else the repository run by Node
 */
export const PACKAGE = (['docker', 'image', 'bundle', 'desktop'] as const).find((p) => p === env('JOB_RADAR_PACKAGE')) ?? 'source';

/** The desktop app's shell updates it when asked (apps/desktop sets JOB_RADAR_UPDATER): Stato offers «Aggiorna ora» */
export const SELF_UPDATE = PACKAGE === 'desktop' && env('JOB_RADAR_UPDATER') === '1';

/**
 * The desktop app's secret for this launch (#168): its shell makes a new one at each start and opens its window with
 * it, so only that window is let in without a password. 127.0.0.1 is shared by every account of the computer
 */
const LOCAL_TOKEN = PACKAGE === 'desktop' ? env('JOB_RADAR_LOCAL_TOKEN') : undefined;

/** The local AI when LLM_BASE_URL doesn't say: llama-server (the Docker install), or Ollama for a desktop app set up with it */
const LLM_DEFAULT = PACKAGE === 'desktop' ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:8080/v1';

/**
 * Job Radar's own AI (engine.ts), which the desktop app ships: the llama-server the one-file server finds beside itself
 * (JOB_RADAR_AI, scripts/bundle-server.ts). Not with LLM_BASE_URL set (an AI server of one's own), and not on a Mac
 * before macOS 13.3 (Darwin 22.4), where it doesn't open
 */
const engine = env('JOB_RADAR_AI');
const oldMac = process.platform === 'darwin' && Number.parseFloat(release()) < 22.4;

export const config = {
  host: env('HOST') ?? '127.0.0.1',
  port: intEnv('PORT', 4317, 1, 65535),
  // Required when HOST is not loopback: other devices must log in (any username, this password). With
  // AUTH_MODE=household it is the household's password, asked once when a device signs in
  uiPassword: env('UI_PASSWORD'),
  // household: each person signs in («Chi sei?», an optional PIN, sessions: auth.ts); none (default): as before
  authMode: (env('AUTH_MODE') === 'household' ? 'household' : 'none') as AuthMode,
  // The desktop app's shell, once the person chose it after a failed start (#163): the copy of the database to put back
  // before opening it (connection.ts), a file name in data/backups
  restoreCopy: PACKAGE === 'desktop' ? env('JOB_RADAR_RESTORE') : undefined,
  // Set: «this computer» is the desktop window that showed it (access.ts), not anyone reaching 127.0.0.1
  localToken: LOCAL_TOKEN && LOCAL_TOKEN.length >= 32 ? LOCAL_TOKEN : undefined,
  // Extra names the UI is reached by (e.g. "myhost.lan" or "myhost.lan:4317"), comma separated
  allowedHosts: (env('ALLOWED_HOSTS') ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean),
  // PRIVATE_DIR: another folder for CVs (the demo uses a scratch one)
  privateDir: env('PRIVATE_DIR') ? resolve(env('PRIVATE_DIR')!) : resolve(HOME, 'private'),
  // Where older releases kept the profiles, one file each: read once, at the start, to move them into the database
  profilesDir: resolve(env('PRIVATE_DIR') ? resolve(env('PRIVATE_DIR')!) : resolve(HOME, 'private'), 'profiles'),
  // DATA_DIR: another database folder (the eval and tests use a scratch one)
  dataDir: env('DATA_DIR') ? resolve(env('DATA_DIR')!) : resolve(HOME, 'data'),
  // GGUF models downloaded from the app, served by llama-server in router mode (Docker setup); MODELS_DIR: elsewhere
  modelsDir: env('MODELS_DIR') ? resolve(env('MODELS_DIR')!) : resolve(HOME, 'models'),
  // The built web page; WEB_DIST: elsewhere (the one-file server, scripts/bundle-server.ts, ships it beside itself)
  webDist: env('WEB_DIST') ? resolve(env('WEB_DIST')!) : resolve(ROOT, 'apps/web/dist'),
  // How often the API sources are polled (hourly by default, to stay within the free quotas);
  // LinkedIn is never polled more than once an hour
  pollMinutes: intEnv('POLL_MINUTES', 60, 5, 24 * 60),
  // Jooble: every 4 hours by default (each search covers the last 3 days; hourly runs used up the free quota)
  jooblePollMinutes: intEnv('JOOBLE_POLL_MINUTES', 240, 30, 24 * 60),
  linkedinPollMinutes: intEnv('LINKEDIN_POLL_MINUTES', 60, 60, 24 * 60),
  telegram: {
    token: env('TELEGRAM_BOT_TOKEN'),
    chatId: env('TELEGRAM_CHAT_ID'),
  },
  linkedin: {
    // Off unless asked for: LinkedIn's terms don't allow automated reading of its pages
    enabled: env('LINKEDIN_ENABLED') === 'true',
  },
  // freehire.me public API: no key needed, on by default
  freehire: {
    enabled: env('FREEHIRE_ENABLED') !== 'false',
  },
  // ClicLavoro Veneto's public offers (#117): off unless asked for, only for profiles near Veneto
  cliclavoro: {
    enabled: env('CLICLAVORO_ENABLED') === 'true',
  },
  jooble: {
    apiKey: env('JOOBLE_API_KEY'),
    // Keys are per country: an Italian key only works on it.jooble.org
    host: env('JOOBLE_HOST') ?? 'it.jooble.org',
  },
  // Adzuna official API (optional): free keys for personal job search, developer.adzuna.com
  adzuna: {
    appId: env('ADZUNA_APP_ID'),
    appKey: env('ADZUNA_APP_KEY'),
  },
  // Brave Search API (optional): web search on employers, for "Chi è l'azienda"
  brave: {
    apiKey: env('BRAVE_API_KEY'),
  },
  llm: {
    engine: engine && !env('LLM_BASE_URL') && !oldMac && existsSync(engine) ? engine : undefined,
    baseUrl: (env('LLM_BASE_URL') ?? LLM_DEFAULT).replace(/\/$/, ''),
    model: env('LLM_MODEL') ?? 'local',
    // Sent as "Authorization: Bearer …" (llama-server --api-key, LM Studio, a token-protected server)
    apiKey: env('LLM_API_KEY'),
    // Requests sent to it at a time (its slots: llama-server -np); the others wait in the app, most urgent first
    parallel: intEnv('LLM_PARALLEL', 1, 1, 16),
  },
  // The latest release's number asked of GitHub once a day, 6 hours later after a failure (updates.ts). Off = Stato
  // doesn't say when there's a new one
  updateCheck: env('UPDATE_CHECK') !== 'false',
  // OpenStreetMap services (positions of towns and workplaces, zones around a town). Off = no distances.
  osm: {
    enabled: env('NOMINATIM_ENABLED') !== 'false',
    nominatimUrl: env('NOMINATIM_URL') ?? 'https://nominatim.openstreetmap.org/search',
    // Optional contact sent with each request (Nominatim's policy asks heavy users for one)
    email: env('NOMINATIM_EMAIL'),
    overpassUrls: (env('OVERPASS_URL') ?? 'https://overpass-api.de/api/interpreter,https://overpass.kumi.systems/api/interpreter')
      .split(',').map((u) => u.trim()).filter(Boolean),
  },
};

/** The project's GitHub repository (owner/name): its page, its releases */
export const REPOSITORY = 'm-bonanno/job-radar';
export const PROJECT_URL = `https://github.com/${REPOSITORY}`;

/** Sent with every request to public services, so they know who is asking */
export const USER_AGENT = `job-radar/${VERSION} (+${PROJECT_URL})`;

/**
 * What to do when a folder can't be written. Docker creates missing bind-mounted folders as root while the app runs
 * as an ordinary user: in the project folder, one command fixes it. An installed app (JOB_RADAR_HOME) keeps its files
 * in the person's own folder, and Windows has no chown: plain words there.
 */
export function folderAdvice(dir: string, how: { installed: boolean; platform: NodeJS.Platform; uid: number }): string {
  const what = how.installed || how.platform === 'win32'
    ? 'Controlla che il disco non sia pieno e che tu abbia il permesso di scrivere in quella cartella, poi riavvia Job Radar.'
    : `Dal terminale, nella cartella del progetto: sudo chown -R ${how.uid}:${how.uid} data private models`;
  return `\nJob Radar non può scrivere nella cartella ${dir}.\n${what}\n`;
}

// The folders the app writes to: say what to do instead of crashing with EACCES over and over
for (const dir of [config.dataDir, config.privateDir, config.modelsDir]) {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    accessSync(dir, constants.W_OK);
  } catch {
    console.error(folderAdvice(dir, { installed: HOME !== ROOT, platform: process.platform, uid: process.getuid?.() ?? 1000 }));
    process.exit(78);
  }
}

// Files made before the private umask (or by hand) may be readable by other users of this computer: the
// database holds the keys set in the app, private/ the CVs. Tightened at every start; failures are harmless.
function tighten(path: string, mode: number): void {
  try {
    chmodSync(path, mode);
  } catch {
    // missing, or owned by someone else
  }
}
/** A folder and everything in it (CVs per profile, profiles): folders 700, files 600 */
function tightenTree(dir: string, depth = 4): void {
  tighten(dir, 0o700);
  try {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const path = resolve(dir, e.name);
      if (e.isDirectory() && depth > 0) tightenTree(path, depth - 1);
      else if (e.isFile()) tighten(path, 0o600);
    }
  } catch {
    // not created yet
  }
}
tighten(config.dataDir, 0o700);
for (const f of ['job-radar.db', 'job-radar.db-wal', 'job-radar.db-shm']) tighten(resolve(config.dataDir, f), 0o600);
tightenTree(config.privateDir);
if (!config.profilesDir.startsWith(config.privateDir)) tightenTree(config.profilesDir);
