import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import type { ApiReply } from '../../../shared/api.ts';
import type { Match, Profile } from '../../../shared/types.ts';
import { fileOf, phoneNow, systemOf } from '../site/installers.ts';
import { demoServer, type Recording } from '../site/server.ts';
import { match } from './fixtures.ts';

// The project's page (site/): the demo's server in the browser, and which installer «Scarica» offers

const AT = '2026-12-01T10:00:00.000Z';
const NOW = Date.parse('2026-12-25T12:00:00.000Z');
// The visitor's day is that one too: later on, the postings would be too old for «Da vedere»
mock.timers.enable({ apis: ['Date'], now: NOW });
const posting = (m: Partial<Match>) => ({ ...match({ firstSeenAt: '2026-12-01T09:00:00.000Z', profileId: 'demo', ...m }), description: 'Agenda, telefono e magazzino', letter: null });
const recording = (): Recording => ({
  at: AT,
  answers: {
    '/api/profiles': [{ id: 'demo', name: 'Alex Prova', notify: {} }] as unknown as Profile[],
    '/api/matches?profile=demo': { matches: [], pending: [] },
    '/api/matches/demo/a%3A1': posting({ jobId: 'a:1', url: 'https://annunci.example/uno' }),
    '/api/matches/demo/b': posting({ jobId: 'b', title: 'Magazziniere/a' }),
  },
});
const start = () => demoServer(recording(), 'https://demo.example/annuncio.html', NOW);
const list = (ask: ReturnType<typeof start>) => (ask('GET', '/api/matches?profile=demo').answer as ApiReply<'GET /api/matches'>).matches;
const archive = (ask: ReturnType<typeof start>, q = '', from = 'hidden') =>
  ask('GET', `/api/matches/archive?profile=demo&bucket=${from}&sort=score&q=${q}&offset=0&limit=50`).answer as ApiReply<'GET /api/matches/archive'>;

describe('the demo in the browser', () => {
  it('keeps the postings as recent as when they were recorded', () => {
    assert.equal(list(start())[0]!.firstSeenAt, '2026-12-25T11:00:00.000Z');
  });

  it('opens its own page instead of an invented address', () => {
    assert.equal((start()('GET', '/api/matches/demo/a%3A1').answer as Match).url, 'https://demo.example/annuncio.html#uno');
  });

  it('remembers what one does with a posting, until it starts again', () => {
    const ask = start();
    const sent = ask('PATCH', '/api/matches/demo/a%3A1', { userState: 'applied' }).answer as Match;
    assert.equal(sent.application?.stage, 'sent');
    ask('PATCH', '/api/matches/demo/b', { userState: 'hidden' });
    assert.deepEqual(list(ask).map((m) => m.jobId), ['a:1']);
    assert.equal(list(ask)[0]!.userState, 'applied');
    assert.equal(archive(ask).total, 1);
    assert.equal(archive(ask, 'segretario').total, 0);
    assert.equal(list(start()).length, 2);
  });

  it('searches every list as the app does, the title first and then the text', () => {
    const found = (q: string) => archive(start(), q, 'inbox').matches.map((m) => m.jobId);
    assert.deepEqual(found('magazzino'), ['b', 'a:1']);
    assert.deepEqual(found('segretaria'), ['a:1']);
    assert.deepEqual(found('patente'), []);
  });

  it('puts back a hidden posting without the low rating hiding gave it', () => {
    const ask = start();
    assert.equal((ask('PATCH', '/api/matches/demo/b', { userState: 'hidden' }).answer as Match).rating?.stars, null);
    assert.equal((ask('PATCH', '/api/matches/demo/b', { userState: 'new' }).answer as Match).rating, null);
  });

  it('keeps an interview: some days ahead at ten on a working day, moved, past, waiting for an answer', () => {
    const app = (m: unknown) => (m as Match).application;
    const made = recording();
    const interview = { at: '2026-12-03T14:20:00.000Z', zone: 'Asia/Tokyo', mode: 'place' as const, where: '', waiting: false };
    made.answers['/api/matches/demo/b'] = posting({
      jobId: 'b', userState: 'applied', application: { at: AT, stage: 'interview', notes: '', remindedAt: null, remindAfter: null, interview },
    });
    const ask = demoServer(made, '', NOW);
    // Two days after the recording: two after Friday 25 December is a Sunday, and it goes to the Monday
    const at = new Date(app(ask('GET', '/api/matches/demo/b').answer)!.interview!.at);
    assert.deepEqual([at.getDate(), at.getHours(), at.getMinutes()], [28, 10, 0]);
    const url = '/api/matches/demo/a%3A1';
    ask('PATCH', url, { userState: 'saved' });
    const next = { mode: 'phone', where: '' };
    const saved = ask('PUT', `${url}/application/interview`, { at: '2026-12-22T10:00', ...next }).answer as Match;
    const zone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    assert.deepEqual([saved.userState, app(saved)?.stage, app(saved)?.interview],
      ['applied', 'interview', { ...next, at: new Date(2026, 11, 22, 10).toISOString(), zone, waiting: false }]);
    const waiting = app(ask('POST', `${url}/follow-up`, { action: 'waiting' }).answer);
    assert.equal(waiting?.interview?.waiting, true);
    assert.ok(waiting?.remindAfter);
    const none = app(ask('PUT', `${url}/application/interview`, { at: '' }).answer);
    assert.deepEqual([none?.interview, none?.notes], [null, 'Colloquio: martedì 22 dicembre alle 10:00, al telefono.']);
  });

  it('says what needs a computer instead of pretending', () => {
    const ask = start();
    for (const [method, path] of [['POST', '/api/poll'], ['POST', '/api/matches/demo/b/letter'], ['GET', '/api/areas?q=ber']] as const) {
      const { status, answer } = ask(method, path, {});
      // 501: the app shows it as a note, not as a failure
      assert.equal(status, 501);
      assert.match((answer as { error: string }).error, /Job Radar sul tuo computer/);
    }
  });

  it('keeps the invented profile: its postings are chosen already', () => {
    const ask = start();
    const { status, answer } = ask('PUT', '/api/profiles/demo', { id: 'demo', name: 'Altro nome' });
    assert.equal(status, 501);
    assert.match((answer as { error: string }).error, /il profilo resta quello di Alex Rossi/);
    assert.equal((ask('GET', '/api/profiles').answer as Profile[])[0]!.name, 'Alex Prova');
  });
});

describe('«Scarica»', () => {
  const windows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140';
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605';

  it('knows the visitor\'s system', () => {
    assert.equal(systemOf(windows), 'windows');
    assert.equal(systemOf(mac), 'mac');
    assert.equal(systemOf('Mozilla/5.0 (X11; Linux x86_64) Firefox/140'), 'linux');
    assert.equal(systemOf('something else'), null);
  });

  it('tells a phone or a tablet from a computer', () => {
    assert.equal(phoneNow({ userAgent: 'Mozilla/5.0 (Linux; Android 16) Mobile', maxTouchPoints: 5 }), true);
    assert.equal(phoneNow({ userAgent: mac, maxTouchPoints: 5 }), true);
    assert.equal(phoneNow({ userAgent: mac, maxTouchPoints: 0 }), false);
    assert.equal(phoneNow({ userAgent: windows, maxTouchPoints: 10 }), false);
  });

  it('links the file itself, or the release when it isn\'t there', () => {
    const release = { tagName: 'v1.2.3', assets: [{ name: 'Job-Radar-1.2.3-Windows.exe', size: 29_400_000, url: 'https://files.example/w.exe' }] };
    assert.deepEqual(fileOf(release, '-Windows.exe'), { href: 'https://files.example/w.exe', size: '29 MB' });
    assert.deepEqual(fileOf(release, '-Mac.dmg'), { href: 'https://github.com/m-bonanno/job-radar/releases/latest', size: null });
    assert.equal(fileOf(null, '-Mac.dmg').size, null);
  });
});
