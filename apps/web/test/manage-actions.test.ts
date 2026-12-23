import assert from 'node:assert/strict';
import { createRequire, register } from 'node:module';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { AppSettings, SourceId, SourceStatus, Status } from '../src/api.ts';
import { SOURCE_LABEL } from '../src/lib/constants.ts';

// Impostazioni and Stato in use (#311): what each source's switch and buttons do, the settings read again as the status
// changes, and where a problem's button goes. Without a browser: a component is called as the function it is, with
// stand-ins for React's hooks (below), so what it draws has its handlers and its state lasts from one draw to the next.
register('./tsx-loader.ts', import.meta.url);

/** An element as a component returns it */
interface El { type: unknown; props: Record<string, any> }

/** What the component being drawn keeps, in the order it calls its hooks; the effects to run after this draw */
let kept: any[] = [];
let at = 0;
let effects: (() => void)[] = [];
const keep = <T>(first: () => T): T => {
  const i = at++;
  if (!(i in kept)) kept[i] = first();
  return kept[i];
};
Object.assign(createRequire(import.meta.url)('react'), {
  useState: (first: unknown) => {
    const s = keep(() => ({ now: typeof first === 'function' ? first() : first }));
    return [s.now, (next: unknown) => {
      s.now = typeof next === 'function' ? next(s.now) : next;
    }];
  },
  useRef: (first: unknown) => keep(() => ({ current: first })),
  useId: () => keep(() => `id${at}`),
  useCallback: (fn: unknown) => keep(() => fn),
  useEffect: (fn: () => void, deps: unknown[]) => {
    const last = keep(() => ({ deps: [] as unknown[], ran: false }));
    if (!last.ran || deps.some((d, i) => d !== last.deps[i])) effects.push(fn);
    Object.assign(last, { deps, ran: true });
  },
});
const { SourcesSettings } = await import('../src/settings/SourcesSettings.tsx');
const { SettingsView } = await import('../src/settings/SettingsView.tsx');
const { Problems } = await import('../src/status/StatusView.tsx');
const { useLiveData } = await import('../src/hooks/useLiveData.ts');

/** A component on the page: each call draws it, with new props when given */
function mount<P, R>(component: (props: P) => R, props: P): (next?: P) => R {
  const own: any[] = [];
  return (next = props) => {
    [props, kept, at, effects] = [next, own, 0, []];
    const drawn = component(props);
    for (const run of effects) run();
    return drawn;
  };
}
/** The one element that `is` it, among all those drawn (the ones handed over in a prop too) */
function find(drawn: unknown, is: (props: El['props']) => boolean): El {
  const all: El[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === 'object' && '$$typeof' in node) {
      all.push(node as unknown as El);
      Object.values((node as unknown as El).props).forEach(walk);
    }
  };
  walk(drawn);
  const found = all.filter((el) => is(el.props));
  assert.equal(found.length, 1, String(is));
  return found[0]!;
}
const named = (name: string) => (p: El['props']) => p['aria-label'] === name;
/** Everything the server answers has come */
const settled = () => new Promise((r) => setImmediate(r));

const IDS: SourceId[] = ['freehire', 'cliclavoro', 'jooble', 'adzuna', 'linkedin'];
const KEY = { enabled: true, lastSearch: null };
const SETTINGS = {
  freehire: { enabled: true, companyPagesOnly: false }, cliclavoro: { enabled: true }, linkedin: { enabled: true, source: 'app' },
  jooble: { ...KEY, source: 'app' }, adzuna: { ...KEY, appId: 'app', appKey: 'app', everyHours: null, minHours: 2 },
  telegram: { token: null },
} as AppSettings;
const SOURCES = IDS.map((id) => ({
  id, label: SOURCE_LABEL[id]!, enabled: true, running: false, pollMinutes: 60, fitsWeek: 3, lastRunAt: null, nextRunAt: null, lastError: null,
  health: { state: 'ok', label: 'Attiva', note: null },
})) as unknown as SourceStatus[];
const DOWN = 'Job Radar non risponde.';

/** What was asked to the server, and its answers by route; one that isn't there fails */
let asked: { route: string; body?: unknown }[] = [];
let answers: Record<string, () => unknown> = {};
beforeEach(() => {
  asked = [];
  answers = {};
  const stubs = {
    window: { setTimeout: () => 0, clearTimeout: () => undefined, location: { search: '?static=1' } },
    requestAnimationFrame: (fn: () => void) => fn(),
    fetch: async (path: string, { method, body }: { method: string; body?: string }) => {
      const route = `${method} ${path}`;
      asked.push({ route, ...(body && { body: JSON.parse(body) }) });
      return answers[route] ? Response.json(await answers[route]()) : Response.json({ error: DOWN }, { status: 500 });
    },
  };
  for (const [name, value] of Object.entries(stubs)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
});
afterEach(() => {
  for (const name of ['window', 'requestAnimationFrame']) Reflect.deleteProperty(globalThis, name);
});

/** A source's row in «Fonti degli annunci» */
function rowOf(id: SourceId, more: Partial<AppSettings> = {}, update: (patch: object) => Promise<AppSettings> = async () => SETTINGS) {
  const page = mount(SourcesSettings, { settings: { ...SETTINGS, ...more }, sources: SOURCES, update, onRefresh: () => undefined });
  const { type, props } = find(page(), (p) => p.s?.id === id);
  return mount(type as (p: El['props']) => unknown, props);
}

describe('a source\'s row, pressed', () => {
  it('switches its own source, and says so when that fails', async () => {
    const saved: object[] = [];
    for (const id of IDS) {
      const row = rowOf(id, {}, async (patch) => {
        saved.push(patch);
        throw new Error(DOWN);
      });
      find(row(), named(`Cerca su ${SOURCE_LABEL[id]}`)).props.onCheckedChange(false);
      await settled();
      assert.deepEqual(find(row(), (p) => p.msg).props.msg, { ok: false, text: DOWN }, id);
    }
    assert.deepEqual(saved, [
      { freehireEnabled: false }, { cliclavoroEnabled: false }, { joobleEnabled: false }, { adzunaEnabled: false }, { linkedinEnabled: false },
    ]);
  });

  it('saves how often to search on Adzuna', async () => {
    const saved: object[] = [];
    const row = rowOf('adzuna', {}, async (patch) => {
      saved.push(patch);
      return SETTINGS;
    });
    await find(row(), (p) => p.minHours).props.onSave(6);
    assert.deepEqual(saved, [{ adzunaEveryHours: 6 }]);
  });

  it('searches its own source only, and says why when it doesn\'t start', async () => {
    answers['POST /api/poll'] = () => ({ started: [], skipped: [{ source: 'jooble', reason: 'ha appena cercato' }] });
    const row = rowOf('jooble');
    find(row(), named('Cerca ora su Jooble')).props.onClick();
    await settled();
    assert.deepEqual(asked, [{ route: 'POST /api/poll', body: { source: 'jooble' } }]);
    assert.equal(find(row(), (p) => p.msg).props.msg.text, 'Non avviata: ha appena cercato.');
  });

  it('opens the part with the field for a missing key, and goes to it', () => {
    let focused = false;
    const row = rowOf('jooble', { jooble: { ...KEY, source: null } });
    const drawn = row();
    assert.equal(find(drawn, (p) => p.onOpenChange).props.open, false);
    find(drawn, (p) => p.className === 'source-panel').props.ref.current = { querySelector: () => ({ focus: () => (focused = true) }) };
    find(drawn, named('Metti la chiave di Jooble')).props.onClick();
    assert.equal(find(row(), (p) => p.onOpenChange).props.open, true);
    assert.ok(focused);
  });
});

describe('the settings behind the rows', () => {
  const status = { sources: SOURCES, lanUrls: [], desktop: null } as unknown as Status;
  let refreshed = 0;
  const props: Parameters<typeof SettingsView>[0] = {
    section: 'fonti', status, statusError: undefined, onChanged: () => void refreshed++, go: () => undefined,
  };
  const reads = () => asked.filter((a) => a.route === 'GET /api/settings').length;
  const shown = (drawn: unknown): AppSettings => find(drawn, (p) => p.sources).props.settings;

  it('are read again as the sources change: how a key\'s search went, a switch moved on another device', async () => {
    let now = SETTINGS;
    answers['GET /api/settings'] = () => now;
    const page = mount(SettingsView, props);
    page();
    await settled();
    // A posting evaluated: the status changes, the sources don't
    page({ ...props, status: { ...status, pending: 3 } });
    assert.equal(reads(), 1);
    now = { ...SETTINGS, linkedin: { enabled: false, source: 'app' }, jooble: { ...SETTINGS.jooble, lastSearch: { at: '', ok: false, keyRefused: true } } };
    page({ ...props, status: { ...status, sources: [...SOURCES] } });
    await settled();
    assert.deepEqual(shown(page()), now);
  });

  it('asked for before a save, don\'t undo it', async () => {
    const saved = { ...SETTINGS, linkedin: { enabled: false, source: 'app' } } as AppSettings;
    let late = (_: AppSettings) => {};
    answers['GET /api/settings'] = () => SETTINGS;
    answers['PUT /api/settings'] = () => saved;
    const page = mount(SettingsView, props);
    page();
    await settled();
    answers['GET /api/settings'] = () => new Promise<AppSettings>((r) => (late = r));
    const drawn = page({ ...props, status: { ...status, sources: [...SOURCES] } });
    await find(drawn, (p) => p.sources).props.update({ linkedinEnabled: false });
    late(SETTINGS);
    await settled();
    assert.deepEqual(shown(page()), saved);
  });

  it('that don\'t come, or a status that doesn\'t, say why with the way to ask again', async () => {
    refreshed = 0;
    const page = mount(SettingsView, props);
    page();
    await settled();
    const failed = find(page(), (p) => p.onRetry).props;
    assert.equal(failed.error, DOWN);
    answers['GET /api/settings'] = () => SETTINGS;
    failed.onRetry();
    await settled();
    assert.equal(refreshed, 1);
    assert.deepEqual(shown(page()), SETTINGS);
    assert.equal(find(page({ ...props, status: undefined, statusError: 'Stato giù.' }), (p) => p.onRetry).props.error, 'Stato giù.');
  });
});

describe('Stato', () => {
  it('opens where a problem is fixed: a section of Impostazioni, or its own «Aggiornamenti»', () => {
    const opened = (section: 'fonti' | 'aggiornamenti') => {
      const went: unknown[] = [];
      const drawn = Problems({ problems: [{ text: 'Non va.', action: { label: 'Apri', section } }], go: (...to) => void went.push(...to) });
      find(drawn, (p) => p.onClick).props.onClick();
      return went;
    };
    assert.deepEqual(opened('fonti'), ['settings', 'fonti']);
    assert.deepEqual(opened('aggiornamenti'), ['status', 'aggiornamenti']);
  });

  it('knows why the server didn\'t say how things are going, until it does', async () => {
    const live = mount(() => useLiveData(), undefined);
    live();
    await settled();
    assert.equal(live().statusError, DOWN);
    answers['GET /api/status'] = () => ({ sources: SOURCES, activity: { queue: { phase: 'idle' } } });
    await live().loadStatus();
    assert.deepEqual([live().statusError, live().status?.sources.length], [undefined, 5]);
  });
});
