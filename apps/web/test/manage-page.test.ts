import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Activity, Status } from '../src/api.ts';
import { manageIndex } from '../src/lib/managePage.ts';
import { settingsIndex } from '../src/lib/sections.ts';

// The index of Impostazioni (#164, #305): its subjects (settingsIndex, lib/sections.ts), Stato first, each with how it is
// going (lib/managePage.ts)

describe('the subjects of Impostazioni', () => {
  it('come in the index\'s order, «Persone» only with sign-in at home', () => {
    const ids = settingsIndex(false).map((e) => e.id);
    assert.deepEqual(ids, ['modello', 'fonti', 'telegram', 'ai-internet', 'aziende', 'autobus', 'telefono', 'aspetto']);
    assert.ok(settingsIndex(true).some((e) => e.id === 'persone'));
    // «App sul computer» in the desktop app's window, before «Aspetto»; «Persone» there too, to turn sign-in on
    assert.deepEqual(settingsIndex(false, true).map((e) => e.id).slice(-4), ['telefono', 'persone', 'app', 'aspetto']);
  });

  it('name a section that exists in the page', async () => {
    const { readFile } = await import('node:fs/promises');
    const page = await readFile(new URL('../src/settings/SettingsView.tsx', import.meta.url), 'utf8');
    const people = await readFile(new URL('../src/settings/People.tsx', import.meta.url), 'utf8');
    const desktop = await readFile(new URL('../src/settings/DesktopApp.tsx', import.meta.url), 'utf8');
    const sources = await readFile(new URL('../src/settings/SourcesSettings.tsx', import.meta.url), 'utf8');
    for (const e of settingsIndex(true, true)) assert.ok(`${page}${people}${desktop}${sources}`.includes(`id="${e.id}"`), e.id);
  });
});

describe('what is typed in Impostazioni', () => {
  it('counts among the edits not saved yet, so another subject or page asks before losing it', async () => {
    const { readdir, readFile } = await import('node:fs/promises');
    const folder = new URL('../src/settings/', import.meta.url);
    const count = (text: string, what: string) => text.split(what).length - 1;
    for (const file of await readdir(folder)) {
      const text = await readFile(new URL(file, folder), 'utf8');
      assert.equal(count(text, 'useDirty('), count(text, '<Textfield'), file);
    }
  });
});

describe('how each subject is going', () => {
  const source = (enabled: boolean, state = 'ok') => ({ enabled, health: { state } });
  /** An install where everything works; only the fields the index reads */
  const status = (more: object = {}) => ({
    llm: { healthy: true, setup: null }, sources: [source(true), source(false)], problems: [], cloudAi: [], telegram: { token: true },
    usage: { brave: null }, transit: { available: true }, lanUrls: ['http://192.0.2.1:4317'], desktop: null,
    activity: { queue: { phase: 'idle' } }, ...more,
  }) as unknown as Status;
  const lines = (s: Status, { todo = 0, desktopApp = false, activity }: { todo?: number; desktopApp?: boolean; activity?: Activity } = {}) =>
    Object.fromEntries(manageIndex(s, activity, todo, false, desktopApp).map((e) => [e.id, e.line ? `${e.line.tone}: ${e.line.text}` : null]));

  it('names every subject before the server says how they are going, so each opens anyway', () => {
    const entries = manageIndex(undefined, undefined, 0, true, true);
    assert.deepEqual(entries, [{ id: 'stato', label: 'Stato' }, ...settingsIndex(true, true)]);
  });

  it('starts from Stato, and says nothing of a matter of taste', () => {
    assert.equal(manageIndex(status(), undefined, 0, false, false)[0]!.id, 'stato');
    const l = lines(status());
    assert.equal(l.stato, 'good: Tutto funziona');
    assert.equal(l.modello, 'good: Pronto');
    assert.equal(l.fonti, 'good: 1 accesa su 2');
    assert.equal(l.telefono, 'good: Aperto sul Wi-Fi di casa');
    assert.equal(l.aspetto, null);
  });

  it('never says all is well while something isn\'t: a problem, a step to take, the AI out of reach, a source', () => {
    assert.equal(lines(status({ problems: [{}, {}] }), { todo: 1 }).stato, 'bad: 2 problemi');
    assert.equal(lines(status(), { todo: 1 }).stato, 'mid: 1 cosa da completare');
    const down = lines(status({ llm: { healthy: false, setup: null } }));
    assert.equal(down.stato, "bad: L'AI non risponde");
    assert.equal(down.modello, 'bad: Non risponde');
    // Failing for less than a day, it isn't among the problems yet (#311); paused, nothing is searched for now
    assert.equal(lines(status({ sources: [source(true, 'failing'), source(true)] })).stato, 'bad: 1 fonte non funziona');
    assert.equal(lines(status({ sources: [source(true, 'paused'), source(false)] })).stato, 'mid: 1 fonte in pausa');
    assert.equal(lines(status({ sources: [source(true, 'paused'), source(true)] })).stato, 'good: Tutto funziona');
  });

  it('is amber for what is still to set up and red for what fails', () => {
    assert.equal(lines(status({ llm: { healthy: false, setup: 'no-model' } })).modello, 'mid: Da installare');
    assert.equal(lines(status({ sources: [source(false)] })).fonti, 'mid: Nessuna accesa');
    assert.equal(lines(status({ sources: [source(true, 'failing'), source(true)] })).fonti, 'bad: 1 non funziona');
    // A source switched off isn't one that fails
    assert.equal(lines(status({ sources: [source(false, 'failing'), source(true)] })).fonti, 'good: 1 accesa su 2');
    assert.equal(lines(status({ sources: [source(true, 'paused'), source(true)] })).fonti, 'mid: 2 accese su 2, 1 in pausa');
    // On with nobody to search for: neither off nor working (#311)
    assert.equal(lines(status({ sources: [source(false, 'unused'), source(false)] })).fonti, 'mid: 1 accesa, ma non cerca');
  });

  it('says when the bus timetables have ended', () => {
    assert.equal(lines(status()).autobus, 'good: Orari pronti');
    assert.equal(lines(status({ transit: { available: true, ended: true } })).autobus, 'mid: Da aggiornare');
  });

  it('is only told, not coloured, for what is optional', () => {
    const l = lines(status({ telegram: { token: false }, transit: { available: false }, lanUrls: [] }));
    assert.deepEqual([l.telegram, l['ai-internet'], l.aziende, l.autobus, l.telefono],
      [': Non collegato', ': Non usata', ': Sito e Wikipedia', ': Nessun orario', ': Solo questo computer']);
    // In the desktop app a phone opens it once allowed there, whatever the addresses
    assert.equal(lines(status({ desktop: { phone: false } }), { desktopApp: true }).telefono, ': Solo questo computer');
  });
});
