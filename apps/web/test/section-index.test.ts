import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { currentSection, settingsIndex } from '../src/lib/sections.ts';

// Impostazioni's index of sections (#164): SectionIndex.tsx, settingsIndex and currentSection in lib/sections.ts
register('./tsx-loader.ts', import.meta.url);

describe('the index of Impostazioni', () => {
  it('lists every section in the page\'s order, «Persone» only with sign-in at home', () => {
    const ids = settingsIndex(false).map((e) => e.id);
    assert.deepEqual(ids, ['modello', 'fonti', 'telegram', 'ai-internet', 'aziende', 'autobus', 'telefono', 'aspetto']);
    assert.ok(settingsIndex(true).some((e) => e.id === 'persone'));
    // «App sul computer» in the desktop app's window, before «Aspetto»; «Persone» there too, to turn sign-in on
    assert.deepEqual(settingsIndex(false, true).map((e) => e.id).slice(-4), ['telefono', 'persone', 'app', 'aspetto']);
  });

  it('names a section that exists in the page for each entry', async () => {
    const { readFile } = await import('node:fs/promises');
    const page = await readFile(new URL('../src/settings/SettingsView.tsx', import.meta.url), 'utf8');
    const people = await readFile(new URL('../src/settings/People.tsx', import.meta.url), 'utf8');
    const desktop = await readFile(new URL('../src/settings/DesktopApp.tsx', import.meta.url), 'utf8');
    for (const e of settingsIndex(true, true)) assert.ok(`${page}${people}${desktop}`.includes(`id="${e.id}"`), e.id);
  });

  it('marks the last section whose top passed the line under what is pinned, the first before any', () => {
    const tops = [{ id: 'a', top: 120 }, { id: 'b', top: 600 }, { id: 'c', top: 1400 }];
    assert.equal(currentSection(tops, 200), 'a');
    assert.equal(currentSection(tops.map((t) => ({ ...t, top: t.top + 300 })), 200), 'a', 'none passed yet');
    assert.equal(currentSection(tops.map((t) => ({ ...t, top: t.top - 500 })), 200), 'b');
    assert.equal(currentSection([], 200), undefined);
  });

  it('at the end of the page: the section picked when it is on screen, else the last', () => {
    const tops = [{ id: 'a', top: -900 }, { id: 'b', top: 300 }, { id: 'c', top: 600 }];
    assert.equal(currentSection(tops, 200, { bottom: 800 }), 'c');
    assert.equal(currentSection(tops, 200, { bottom: 800, picked: 'b' }), 'b');
    assert.equal(currentSection(tops, 200, { bottom: 800, picked: 'a' }), 'c', 'scrolled past it');
  });

  it('renders a labelled list of buttons, none marked before the page is measured', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { SectionIndex } = await import('../src/components/SectionIndex.tsx');
    const $ = load(renderToStaticMarkup(createElement(SectionIndex, { entries: settingsIndex(false), label: 'Sezioni di Impostazioni' })));
    assert.equal($('nav.section-index').attr('aria-label'), 'Sezioni di Impostazioni');
    // The same words as the sections' headings (#248)
    assert.deepEqual($('button').map((_, b) => $(b).text()).get().slice(0, 3), ['Modello AI', 'Fonti degli annunci', 'Telegram']);
    assert.equal($('[aria-current]').length, 0);
  });
});
