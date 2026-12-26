import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmdirSync, utimesSync } from 'node:fs';
import { after, describe, it, mock } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { InjectOptions } from 'fastify';

// Impostazioni → «Autobus» (#111): the Mobility Database's catalogue filtered here, the chosen feeds downloaded
// and read in the background. Invented catalogue and feed; the network is stubbed (no request leaves the test).

const { CATALOG_URL, FEED_HOST, covers, feedsNear, parseCatalog } = await import('../src/transit/feeds.ts');
const { startTransitFeeds, transitIdle } = await import('../src/transit/feedImport.ts');
const { loadNetwork, savedHomes, saveNetwork, TIMETABLE_FILE } = await import('../src/transit/timetable.ts');
const { createProfile, saveProfile } = await import('../src/profiles.ts');
const { buildApp } = await import('../src/app.ts');

const HEAD = 'id,data_type,entity_type,location.country_code,location.subdivision_name,location.municipality,provider,is_official,'
  + 'name,note,feed_contact_email,static_reference,urls.direct_download,urls.authentication_type,urls.authentication_info,'
  + 'urls.api_key_parameter_name,urls.latest,urls.license,location.bounding_box.minimum_latitude,'
  + 'location.bounding_box.maximum_latitude,location.bounding_box.minimum_longitude,location.bounding_box.maximum_longitude,'
  + 'location.bounding_box.extracted_on,status,features,redirect.id,redirect.comment';
type Row = Partial<Record<'id' | 'type' | 'country' | 'region' | 'town' | 'provider' | 'name' | 'auth' | 'latest' | 'license' | 'status', string>>
  & { box?: [number, number, number, number] };
function row(r: Row): string {
  const [a, b, c, d] = r.box ?? [45.6, 45.8, 9.6, 9.8];
  return [r.id ?? 'mdb-1', r.type ?? 'gtfs', '', r.country ?? 'IT', r.region ?? 'Lombardia', r.town ?? 'Borgo', `"${r.provider ?? 'Bus di Esempio'}"`, '',
    r.name ?? '', '', '', '', 'https://bus.example/gtfs.zip', r.auth ?? '0', '', '', r.latest ?? `https://${FEED_HOST}/${r.id ?? 'mdb-1'}/latest.zip`,
    r.license ?? '', a, b, c, d, '', r.status ?? 'active', '', '', ''].join(',');
}
const catalogCsv = [HEAD,
  row({ id: 'mdb-1', provider: 'Bus di Esempio, urbano', license: 'https://bus.example/licenza' }),
  row({ id: 'mdb-2', provider: 'Treni della Regione', box: [44, 47, 8, 12], town: '' }),
  row({ id: 'mdb-3', type: 'gtfs-rt' }),
  row({ id: 'gbfs-x', type: 'gbfs' }),
  row({ id: 'mdb-4', status: 'deprecated' }),
  row({ id: 'mdb-5', auth: '1' }),
  row({ id: 'mdb-6', latest: 'https://bus.example/latest.zip' }),
  row({ id: 'mdb-7', box: [NaN, NaN, NaN, NaN] }),
  row({ id: 'mdb-8', provider: 'Vecchie corriere', status: 'inactive', box: [45.69, 45.71, 9.66, 9.68] }),
  row({ id: 'mdb-9', country: 'FR', region: 'Auvergne-Rhône-Alpes', town: 'Lyon', provider: 'TCL', box: [45.7, 45.8, 4.8, 4.9] }),
  // The country's long-distance trains, and a coach company abroad whose tours reach the town
  row({ id: 'mdb-10', provider: 'Treni nazionali', region: '', town: '', box: [37, 47, 7, 18] }),
  row({ id: 'mdb-11', country: 'DE', region: 'Bayern', town: '', provider: 'Reisebus', box: [45, 55, 6, 13] }),
].join('\n');

describe('the Mobility Database catalogue', () => {
  const feeds = parseCatalog(catalogCsv);

  it('keeps the timetables that can be downloaded from the Mobility Database without a key', () => {
    assert.deepEqual(feeds.map((f) => f.id), ['mdb-1', 'mdb-2', 'mdb-8', 'mdb-9', 'mdb-10', 'mdb-11']);
    const f = feeds[0]!;
    assert.equal(f.provider, 'Bus di Esempio, urbano');
    assert.equal(f.area, 'Borgo, Lombardia');
    assert.equal(f.license, 'https://bus.example/licenza');
    assert.equal(f.url, `https://${FEED_HOST}/mdb-1/latest.zip`);
    assert.equal(feeds[1]!.license, null);
    assert.equal(feeds[2]!.inactive, true);
    assert.equal(feeds[3]!.area, 'Lyon, Auvergne-Rhône-Alpes, Francia');
  });

  it('lists the feeds around the homes, the most local first and the ones no longer updated last', () => {
    const home = { lat: 45.701, lon: 9.671 };
    assert.deepEqual(feedsNear(feeds, [home]).map((f) => f.id), ['mdb-1', 'mdb-2', 'mdb-10', 'mdb-8']);
    // Abroad, the wide networks of that country only (none here): not the Italian trains
    assert.deepEqual(feedsNear(feeds, [{ lat: 45.75, lon: 4.85 }]).map((f) => f.id), ['mdb-9']);
    // With no local feed, the country's trains (Job Radar's homes are in Italy)
    assert.deepEqual(feedsNear(feeds, [{ lat: 41.9, lon: 12.5 }]).map((f) => f.id), ['mdb-10']);
    assert.deepEqual(feedsNear(feeds, [{ lat: 60, lon: 25 }]), []);
    // A home just outside a feed's area, a short walk from its stops
    assert.equal(covers(feeds[0]!.box, { lat: 45.82, lon: 9.7 }), true);
    assert.equal(covers(feeds[0]!.box, { lat: 45.9, lon: 9.7 }), false);
  });
});

describe('Impostazioni → «Autobus»', async () => {
  const zip = readFileSync(fileURLToPath(new URL('./fixtures/gtfs.zip', import.meta.url)));
  const asked: { url: string; headers: Record<string, string> }[] = [];
  const realFetch = globalThis.fetch;
  /** What the trains' address answers: the feed, an error, or a page that isn't one */
  let trains: () => Response = () => new Response(zip);
  let online = true;
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    if (!online) throw new Error('fetch failed');
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    asked.push({ url, headers });
    if (url === CATALOG_URL) return new Response(catalogCsv);
    if (url === `https://${FEED_HOST}/mdb-1/latest.zip`) {
      if (headers['If-None-Match'] === '"v1"') return new Response(null, { status: 304 });
      return new Response(zip, { headers: { etag: '"v1"', 'content-length': String(zip.length) } });
    }
    if (url === `https://${FEED_HOST}/mdb-2/latest.zip`) return trains();
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
  after(() => {
    globalThis.fetch = realFetch;
  });

  const app = await buildApp();
  after(() => app.close());
  const call = (method: InjectOptions['method'], url: string, payload?: object) =>
    app.inject({ method, url, payload, remoteAddress: '127.0.0.1', headers: { host: '127.0.0.1:4317' } });

  it('asks for a home first: the feeds are found around it', async () => {
    const res = await call('GET', '/api/transit/catalog');
    assert.equal(res.statusCode, 409);
    assert.match(res.json().error, /indirizzo di casa/);
    assert.equal((await call('GET', '/api/transit/feeds')).json().homes, 0);
    assert.ok(!asked.length, 'nothing downloaded without a home');
  });

  it('lists the feeds around the home, imports the chosen one in the background and uses it', async () => {
    const p = createProfile({ name: 'Alex Prova', town: 'Borgo', queries: ['segretario'] });
    assert.ok(typeof p !== 'string');
    saveProfile({ ...p, home: { address: 'Via Inventata 1, Borgo', lat: 45.701, lon: 9.671 } });

    const list = await call('GET', '/api/transit/catalog');
    assert.deepEqual(list.json().feeds.map((f: { id: string }) => f.id), ['mdb-1', 'mdb-2', 'mdb-10', 'mdb-8']);
    assert.equal(list.json().feeds[0].url, undefined, 'the page gets no addresses');
    // Only the catalogue was asked for, and it says nothing about where home is
    assert.deepEqual(asked.map((a) => a.url), [CATALOG_URL]);

    const chose = await call('PUT', '/api/transit/feeds', { ids: ['mdb-1'] });
    assert.equal(chose.statusCode, 200);
    await transitIdle();
    const state = (await call('GET', '/api/transit/feeds')).json();
    assert.equal(state.job.phase, 'done');
    assert.deepEqual(state.chosen.map((f: { id: string }) => f.id), ['mdb-1']);
    assert.equal(state.current.byApp, true);
    assert.ok(state.current.trips > 0);
    assert.match(state.current.sources[0], /Bus di Esempio/);
    assert.ok(state.checkedAt);
    assert.deepEqual(loadNetwork()?.feeds, ['mdb-1']);
  });

  it('asks again only for a newer version', async () => {
    asked.length = 0;
    assert.equal((await call('POST', '/api/transit/feeds/refresh')).statusCode, 200);
    await transitIdle();
    const feed = asked.find((a) => a.url.endsWith('/mdb-1/latest.zip'));
    assert.equal(feed?.headers['If-None-Match'], '"v1"');
    assert.equal((await call('GET', '/api/transit/feeds')).json().job.phase, 'done');
  });

  it('keeps the timetable in use when a choice fails, and refuses what makes no sense', async () => {
    const before = loadNetwork()?.version;
    assert.equal((await call('PUT', '/api/transit/feeds', { ids: ['mdb-404'] })).statusCode, 200);
    await transitIdle();
    const state = (await call('GET', '/api/transit/feeds')).json();
    assert.equal(state.job.phase, 'failed');
    assert.match(state.job.error, /non è più nel catalogo/);
    assert.deepEqual(state.chosen.map((f: { id: string }) => f.id), ['mdb-1']);
    assert.equal(loadNetwork()?.version, before);
    for (const ids of [[], ['a', 'b', 'c', 'd', 'e', 'f'], [1], 'mdb-1']) {
      assert.equal((await call('PUT', '/api/transit/feeds', { ids })).statusCode, 409, JSON.stringify(ids));
    }
  });

  it('goes on with the copy it has of a feed that can\'t be downloaded, asked for again the next day; without internet nothing counts as checked', async () => {
    await call('PUT', '/api/transit/feeds', { ids: ['mdb-1', 'mdb-2'] });
    await transitIdle();
    const again = async () => {
      const before = loadNetwork()?.version;
      const { checkedAt } = (await call('GET', '/api/transit/feeds')).json();
      await call('POST', '/api/transit/feeds/refresh');
      await transitIdle();
      const state = (await call('GET', '/api/transit/feeds')).json();
      return { ...state.job, read: loadNetwork()?.version !== before, checked: state.checkedAt !== checkedAt };
    };
    const noTimetable = Buffer.from(zip).toString('latin1').replaceAll('stop_times.txt', 'stop_timez.txt');
    for (const answer of [() => new Response('', { status: 404 }), () => new Response('<html>'), () => new Response(Buffer.from(noTimetable, 'latin1'))]) {
      trains = answer;
      const { phase, error, read, checked } = await again();
      assert.deepEqual([phase, error, read, checked], ['done', 'Treni della Regione', true, true]);
      const { checkedAt } = (await call('GET', '/api/transit/feeds')).json();
      assert.equal(Math.round((Date.now() - Date.parse(checkedAt)) / 86_400_000), 6);
    }
    online = false;
    const { phase, read, checked } = await again();
    assert.deepEqual([phase, read, checked], ['failed', false, false]);
    online = true;
  });

  it('reads the files kept here again the day after a line ends, not one that had ended when they were read, and after an update that reads them better', async () => {
    const { trips, stops, sources, validFrom, validTo } = loadNetwork()!;
    const day = (n: number) => new Date(Date.now() - n * 86_400_000);
    asked.length = 0;
    /** Read three days ago, with a line that ended this many days ago: is it read again at the next check? */
    const again = async (ended: number, homes = savedHomes()!) => {
      saveNetwork({ trips: [{ ...trips[0]!, validUntil: day(ended).toISOString().slice(0, 10) }], stops, sources, validFrom, validTo }, { feeds: ['mdb-1', 'mdb-2'], homes });
      utimesSync(TIMETABLE_FILE, day(3), day(3));
      mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
      startTransitFeeds(() => undefined);
      mock.timers.tick(2 * 60_000);
      mock.timers.reset();
      await transitIdle();
      return loadNetwork()!.trips.length === trips.length;
    };
    assert.deepEqual([await again(5), await again(1)], [false, true]);
    // (the same home, as 0.71.2 wrote it down)
    assert.equal(await again(5, createHash('sha256').update('45.701,9.671').digest('hex').slice(0, 16)), true);
    assert.deepEqual(asked, [], 'nothing is downloaded for it');
  });

  it('stops using the feeds: their timetable goes, one imported by hand would stay', async () => {
    const res = await call('DELETE', '/api/transit/feeds');
    assert.equal(res.json().current, null);
    assert.deepEqual(res.json().chosen, []);
    const trip = { id: 't', line: '1', route: '', dayType: 'feriale', days: [], stops: [], source: { file: 'a.pdf', page: 1, block: 0, column: 0 } };
    const hand = { trips: [trip], stops: {}, sources: ['a mano'], validFrom: '2026-01-01', validTo: '2026-12-31' };
    saveNetwork(hand);
    assert.equal(loadNetwork()?.trips[0]!.validUntil, '2026-12-31', 'a trip with no last day of its own ends with the timetable');
    assert.equal((await call('GET', '/api/transit/feeds')).json().current.byApp, false);
    assert.equal((await call('DELETE', '/api/transit/feeds')).json().current.byApp, false);
    // No room for a new timetable (here a folder has its place): the stops in use stay with it
    mkdirSync(`${TIMETABLE_FILE}.tmp`);
    assert.throws(() => saveNetwork({ ...hand, stops: { Municipio: { lat: 45.7, lon: 9.67, source: 'gtfs', approximate: false } } }));
    rmdirSync(`${TIMETABLE_FILE}.tmp`);
    assert.deepEqual(loadNetwork()?.stops, {});
  });
});
