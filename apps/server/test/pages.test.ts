import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import dnsPromises from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import { Readable } from 'node:stream';
import { after, describe, it, mock } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import type { Profile } from '../src/types.ts';

// The web pages from outside, read in a process of their own (pages.ts, pageReader.ts) with a time and a memory limit.
// Invented pages. No request leaves: every site answers from here (its name looks public to safeFetch), and all else,
// Wikipedia included, is out of reach.
process.env.NOMINATIM_ENABLED = 'false';

/** What each site answers, by its name, and the addresses asked */
const SITES: Record<string, string> = {};
const asked: string[] = [];
const request = (url: URL, _options: unknown, answer: (res: object) => void) => {
  asked.push(url.href);
  const body = Readable.from([Buffer.from(SITES[url.hostname.replace(/^www\./, '')]!)]);
  queueMicrotask(() => answer(Object.assign(body, { statusCode: 200, headers: { 'content-type': 'text/html' } })));
  return { on() {}, end() {} };
};
mock.method(dnsPromises, 'lookup', async () => [{ address: '93.184.216.34', family: 4 }]);
mock.method(http, 'request', request);
mock.method(https, 'request', request);
mock.method(globalThis, 'fetch', async () => { throw new Error('no network in tests'); });
syncBuiltinESMExports();
after(() => {
  mock.restoreAll();
  syncBuiltinESMExports();
});

const { readPage } = await import('../src/pages.ts');
const { freeLookup } = await import('../src/about.ts');
const { addManualJob } = await import('../src/manual.ts');
const { resolveWorkplace } = await import('../src/workplace.ts');
const { createMatch, getWorkplaceRow, upsertJob } = await import('../src/db.ts');
const { parsePosting, parseSearch } = await import('../src/sources/linkedin-map.ts');

/** The longest the server stood still while `fn` ran, ms: nobody is answered meanwhile */
async function longestStop(fn: () => Promise<unknown>): Promise<number> {
  let [last, longest] = [performance.now(), 0];
  const look = () => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
  };
  const tick = setInterval(look, 10);
  try {
    await fn();
  } finally {
    clearInterval(tick);
    look();
  }
  return longest;
}

/** A long page as there are, 2 MB */
const LONG = `<main>${'<p>Segretario/a di studio a Rho, tempo pieno.</p>'.repeat(40_000)}</main>`;

describe('a page read in its own process', () => {
  it("gives what an employer's home page says of it, the addresses in its footer included", async () => {
    assert.deepEqual(await readPage('site', `<!doctype html><html><head><title> Verdi Logistica | Trasporti </title>
      <meta property="og:description" content=" Magazzini a Borgo Inventato "><style>.x{}</style></head>
      <body><nav>Home Contatti</nav><main><h1>Verdi Logistica</h1><p>Trasportiamo <b>merci</b>.<br>Anche il sabato: è «comodo».</p></main>
      <footer><div>Sede legale: Via Dante 3, 20121 Milano</div><div>Sede operativa: Via Roma 12<br>20017 Rho (MI)</div></footer></body></html>`), {
      title: 'Verdi Logistica | Trasporti', description: 'Magazzini a Borgo Inventato',
      text: 'Verdi Logistica Trasportiamo merci. Anche il sabato: è «comodo».',
      addresses: ['Via Roma 12, 20017 Rho', 'Via Dante 3, 20121 Milano'],
    });
  });

  it("gives a posting's text a line per paragraph, without menus and scripts, every character as it was", async () => {
    assert.equal(await readPage('posting', `<header>Menu</header><h1>Segretario/a</h1><p>Agenda  e
      telefono.<br>Part-time</p><ul><li>uno 😀</li><li>\uD83D due</li></ul><script>x()</script>`),
    'Segretario/a\nAgenda e\ntelefono.\nPart-time\nuno 😀\n\uD83D due');
  });

  it("gives a web search's results as plain text", async () => {
    assert.deepEqual(await readPage('results', [
      { title: '<strong>Verdi</strong> &amp; figli', url: 'https://verdi.example/' },
      { title: 'Altro', url: 'https://altro.example/', description: `Trasporti &egrave; ${'x'.repeat(400)}` },
    ]), [
      { title: 'Verdi & figli', url: 'https://verdi.example/', snippet: '' },
      { title: 'Altro', url: 'https://altro.example/', snippet: `Trasporti è ${'x'.repeat(288)}…` },
    ]);
  });

  it('is stopped after its time, the server answering meanwhile', async () => {
    const stop = await longestStop(() => assert.rejects(readPage('posting', LONG, { ms: 100 }), /^Error: page not read within 0\.1 s$/));
    assert.ok(stop < 1000, `stood still ${Math.round(stop)} ms`);
  });

  it('is stopped when it needs more memory than allowed: that process ends, not this one', async () => {
    await assert.rejects(readPage('posting', LONG, { mb: 48 }), /^Error: page needs more than 48 MB to read$/);
    // An ordinary one is read with the same limit, and the long one with the usual limits
    assert.equal(await readPage('posting', '<p>Segretario/a</p>', { mb: 48 }), 'Segretario/a');
    assert.equal((await readPage('posting', LONG)).split('\n').length, 40_000);
  });

  it('tells the log, and only the log, why it could not start', async (t) => {
    const { mock } = t.mock.method(console, 'log', () => undefined);
    const logged = () => String(mock.calls.at(-1)?.arguments.at(-1));
    await assert.rejects(readPage('posting', '<p>Segretario/a</p>', { mb: NaN }), /^Error: page reader stopped \(9\)$/);
    assert.match(logged(), /^Error: illegal value for flag --max-old-space-size=NaN of type \w+$/);
    // With no line that begins with «Error», all it printed: here a shell in Node's place, which doesn't know its options
    const node = process.execPath;
    t.after(() => {
      process.execPath = node;
    });
    process.execPath = '/bin/sh';
    await assert.rejects(readPage('posting', '<p>Segretario/a</p>'), /^Error: page reader stopped \(\d+\)$/);
    assert.match(logged(), /option/);
  });

  it('is not even started for what cannot be sent to it', async () => {
    await assert.rejects(readPage('posting', 1n as unknown as string, { ms: 50 }), TypeError);
    // Started all the same, it would be stopped now, with nobody left to hear it
    await wait(300);
  });

  it('stops by itself after a while, when the server that started it is gone', async () => {
    const reader = execFile(process.execPath, [`${import.meta.dirname}/../src/pageReader.ts`, '300'], { timeout: 5000 });
    assert.deepEqual(await once(reader, 'exit'), [null, 'SIGKILL']);
  });
});

describe("LinkedIn's pages", () => {
  it('give the postings of a search, and how many cards it showed', () => {
    const card = (id: string, title: string) => `<li><div class="base-card" ${id && `data-entity-urn="urn:li:jobPosting:${id}"`}>
      <a class="base-card__full-link" href="https://it.linkedin.com/jobs/view/${id}?refId=x"></a>
      <h3 class="base-search-card__title"> ${title} </h3><h4 class="base-search-card__subtitle"><a> Studio Verdi </a></h4>
      <span class="job-search-card__location"> Rho </span><time datetime="2026-12-20">4 giorni fa</time></div></li>`;
    assert.deepEqual(parseSearch(card('4100', 'Segretario/a') + card('', 'Senza numero')), {
      jobs: [{
        source: 'linkedin', sourceId: '4100', title: 'Segretario/a', company: 'Studio Verdi', location: 'Rho',
        url: 'https://it.linkedin.com/jobs/view/4100', postedAt: '2026-12-20',
      }], shown: 2, blocked: false,
    });
  });

  it("give a posting's description, then its criteria, which stay when a long description is cut", () => {
    const page = (description: string) => `<div class="show-more-less-html__markup">${description}</div>
      <ul><li class="description__job-criteria-item"><h3 class="description__job-criteria-subheader"> Tipo </h3>
      <span class="description__job-criteria-text"> Part-time </span></li></ul>`;
    assert.deepEqual(parsePosting(page('Agenda e telefono.')), { text: 'Agenda e telefono.\n\nTipo: Part-time', blocked: false });
    const { text } = parsePosting(page('x'.repeat(30_000)));
    assert.equal(text?.length, 20_000);
    assert.match(text!, /^x+…\n\nTipo: Part-time$/);
    // One that just fits is whole
    assert.equal(parsePosting(page('x'.repeat(19_983))).text, `${'x'.repeat(19_983)}\n\nTipo: Part-time`);
  });

  it('are told apart from a login wall', () => {
    const wall = '<form action="/uas/login-submit">Accedi</form>';
    assert.deepEqual(parseSearch(wall), { jobs: [], shown: 0, blocked: true });
    assert.deepEqual(parsePosting(wall), { text: undefined, blocked: true });
    assert.equal(parseSearch('<ul></ul>').blocked, false);
  });
});

// ---- pages built to stop the server, in the three places that open any site ---------------------------------------

const profile = { id: 'p', name: 'Alex', location: { searchWhere: 'Rho', radiusKm: 10 } } as unknown as Profile;

/** Each opens the page of `host`, twice where the app would do it by itself, and checks what comes of it */
const PLACES: ((host: string) => Promise<void>)[] = [
  // The employer's site, while a posting is scored: Wikipedia out of reach, so nothing is kept in the database
  async (host) => {
    for (const _ of [1, 2]) await assert.rejects(freeLookup('Verdi', `CV a info@${host}`), /no network in tests/);
  },
  // The posting's own page, for the address of the workplace
  async (host) => {
    const { row } = upsertJob({ source: 'freehire', sourceId: host, title: 'Segretario/a', url: `https://posting.${host}/`, description: 'Agenda e telefono.' });
    createMatch(row.id, 'p', 'q', null);
    for (const _ of [1, 2]) await resolveWorkplace(getWorkplaceRow(row.id, 'p')!, profile, 'background');
    assert.notEqual(getWorkplaceRow(row.id, 'p')!.posting_checked_at, null);
  },
  // A link added by hand
  async (host) => {
    assert.match(String(await addManualJob(profile, { text: '', url: `https://link.${host}/` }, false)), /^Non riesco ad aprire il link/);
  },
];

const REFUSED: Record<string, string> = {
  'nested without end': '<div>'.repeat(20_000),
};

it("a posting's own page is opened once, though the AI doesn't answer and is asked again", async () => {
  SITES['posting.bianchi.it'] = '<p>Segretario/a in Via Prova 5, Rho.</p>';
  const { row } = upsertJob({ source: 'freehire', sourceId: 'bianchi', title: 'Segretario/a', url: 'https://posting.bianchi.it/', description: 'Agenda e telefono.' });
  createMatch(row.id, 'p', 'q', null);
  for (const _ of [1, 2]) await resolveWorkplace(getWorkplaceRow(row.id, 'p')!, profile, 'background');
  assert.equal(getWorkplaceRow(row.id, 'p')!.posting_checked_at, null);
  assert.equal(asked.filter((url) => url.includes('bianchi')).length, 1);
});

describe('a page built to stop the server', () => {
  for (const [i, [name, html]] of Object.entries(REFUSED).entries()) {
    it(`is refused wherever it is opened, and not asked for again: ${name}`, async () => {
      const host = `verdi${i}.it`;
      for (const h of [host, `posting.${host}`, `link.${host}`]) SITES[h] = html;
      asked.length = 0;
      const stop = await longestStop(() => Promise.all(PLACES.map((open) => open(host))));
      assert.ok(stop < 1000, `stood still ${Math.round(stop)} ms`);
      assert.deepEqual(asked.sort(), [`https://link.${host}/`, `https://posting.${host}/`, `https://${host}/`]);
    });
  }
});
