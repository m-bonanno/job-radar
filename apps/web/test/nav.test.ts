import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import {
  hashOf, isManage, stripTarget, stripTargetName, tabFromHash, troubleCallout, troubleOf, troublePage, troubleTone, troubleWord,
  type ManageTab, type Tab, type Trouble,
} from '../src/lib/nav.ts';
import type { AiState } from '../../../shared/activity.ts';
import type { StepId } from '../src/lib/onboarding.ts';

// The web UI's header: which page each address opens, «Gestione» (Impostazioni and Stato) and its mark, the line
// at the top of Impostazioni, and the rows of tabs rendered to HTML (tsx-loader.ts)
register('./tsx-loader.ts', import.meta.url);

const trouble = (ai: AiState, problems: number, sourcesOn: boolean, more: { screenshot?: boolean; update?: boolean; inBox?: StepId[] } = {}) =>
  troubleOf({ ai, problems, sourcesOn, ...more });

describe('pages and addresses', () => {
  it('keeps the address of every page, so bookmarks and links still open it', () => {
    assert.equal(tabFromHash('#annunci'), 'jobs');
    assert.equal(tabFromHash('#profilo'), 'profile');
    assert.equal(tabFromHash('#impostazioni'), 'settings');
    assert.equal(tabFromHash('#stato'), 'status');
    for (const tab of ['jobs', 'profile', 'settings', 'status'] as const) assert.equal(tabFromHash(hashOf(tab)), tab);
  });

  it('opens Annunci for no address or an unknown one', () => {
    assert.equal(tabFromHash(''), 'jobs');
    assert.equal(tabFromHash('#gestione'), 'jobs');
    assert.equal(tabFromHash('#Stato'), 'jobs');
  });

  it('puts Impostazioni and Stato behind «Gestione», and only them', () => {
    assert.deepEqual((['jobs', 'profile', 'settings', 'status'] as const).filter(isManage), ['settings', 'status']);
  });
});

describe('the mark on «Gestione»', () => {
  it('is a problem when the AI is unreachable or Stato lists one, the AI first', () => {
    assert.equal(trouble('ready', 0, true), null);
    assert.equal(trouble('working', 0, true), null);
    assert.equal(trouble('down', 0, true), 'ai');
    assert.equal(trouble('down', 2, true), 'ai');
    assert.equal(trouble('ready', 1, true), 'problems');
    assert.equal(troubleTone('ai'), 'bad');
    assert.equal(troubleTone('problems'), 'bad');
    assert.equal(troubleWord('problems'), 'problema');
  });

  it('is a step to take for the AI to install or every source off, after any real problem', () => {
    assert.equal(trouble('setup', 0, true), 'setup');
    assert.equal(trouble('ready', 0, false), 'nosource');
    assert.equal(trouble('setup', 0, false), 'setup');
    assert.equal(troubleTone('setup'), 'mid');
    assert.equal(troubleTone('nosource'), 'mid');
    assert.equal(troubleWord('nosource'), 'da fare');
    assert.equal(trouble('setup', 1, false), 'problems');
  });

  it('stays off for the AI or the sources while «Primi passi» shows that very step open: one alarm for one problem (#248)', () => {
    assert.equal(trouble('setup', 0, false, { inBox: ['cv', 'model', 'source'] }), null);
    assert.equal(trouble('setup', 0, true, { inBox: ['model'], update: true }), 'update');
    // A real problem shows all the same
    assert.equal(trouble('down', 0, false, { inBox: ['model', 'source'] }), 'ai');
    assert.equal(trouble('ready', 1, true, { inBox: ['model'] }), 'problems');
  });

  it('still says what the box doesn\'t: the AI for another profile while this one is on the internet, or the sources', () => {
    // The profile on screen uses Claude and lacks its CV; another one waits for the AI here
    assert.equal(trouble('setup', 0, true, { inBox: ['cv'] }), 'setup');
    // The AI's step open, the sources off and their step not in the box (a member's box has none)
    assert.equal(trouble('setup', 0, false, { inBox: ['model'] }), 'nosource');
    assert.equal(trouble('ready', 0, false, { inBox: ['cv'] }), 'nosource');
  });

  it('is a step to take for a newer version to install, after every other trouble (#160)', () => {
    assert.equal(trouble('ready', 0, true, { update: true }), 'update');
    assert.equal(troubleTone('update'), 'mid');
    assert.equal(trouble('ready', 0, false, { update: true }), 'nosource');
    assert.equal(trouble('ready', 1, true, { update: true }), 'problems');
    assert.equal(trouble('ready', 0, true, { screenshot: true, update: true }), null);
  });

  it('never shows in the screenshot view (the demo has no AI server)', () => {
    assert.equal(trouble('down', 3, true, { screenshot: true }), null);
    assert.equal(trouble('setup', 0, false, { screenshot: true }), null);
  });

  it('sits on the page where it is dealt with: Impostazioni for the AI to install and the sources, Stato otherwise', () => {
    assert.equal(troublePage('setup'), 'settings');
    assert.equal(troublePage('nosource'), 'settings');
    for (const t of ['ai', 'problems', 'update'] as const) assert.equal(troublePage(t), 'status', t);
  });
});

describe('the line at the top of Impostazioni (#248)', () => {
  it('says the trouble with one verb and one place, the same as the header and «Primi passi»', () => {
    assert.deepEqual(troubleCallout('setup', 'settings'),
      { tone: 'mid', text: 'AI da installare', action: "Installa l'AI", tab: 'settings', section: 'modello' });
    assert.deepEqual(troubleCallout('nosource', 'settings'), {
      tone: 'mid', text: 'Nessuna fonte accesa: Job Radar non cerca annunci', action: 'Accendi una fonte', tab: 'settings', section: 'fonti',
    });
    assert.deepEqual(troubleCallout('update', 'settings'),
      { tone: 'mid', text: 'Nuova versione disponibile', action: 'Vedi come aggiornare', tab: 'status', section: 'aggiornamenti' });
    assert.deepEqual(troubleCallout('ai', 'settings'), { tone: 'bad', text: 'AI non raggiungibile', action: 'Vedi in Stato', tab: 'status' });
  });

  it('is not on Stato, which lists it all at its top, nor without a trouble', () => {
    assert.equal(troubleCallout('problems', 'status'), null);
    assert.equal(troubleCallout(null, 'settings'), null);
  });
});

describe('where a click on the strip under the header goes', () => {
  it('opens the guide\'s AI screen while «Primi passi» asks for the AI, Impostazioni → «Modello AI» otherwise', () => {
    assert.deepEqual(stripTarget('setup', true), { guide: 'model' });
    assert.deepEqual(stripTarget('setup', false), { tab: 'settings', section: 'modello' });
    assert.equal(stripTargetName(stripTarget('setup', true)), 'Primi passi');
    assert.equal(stripTargetName(stripTarget('setup', false)), 'Impostazioni');
  });

  it('opens the sources when all are off, as the box does, and Stato for the rest', () => {
    assert.deepEqual(stripTarget('nosource', true), { tab: 'settings', section: 'fonti' });
    assert.deepEqual(stripTarget('queue', false), { tab: 'status' });
    assert.equal(stripTargetName(stripTarget('queue', false)), 'Stato');
  });
});

describe('the tabs, for the keyboard and screen readers', () => {
  type Main = (p: { tab: Tab; trouble: Trouble | null; onOpen: (t: Tab) => void; onManage: () => void }) => null;
  type Manage = (p: { tab: ManageTab; trouble: Trouble | null; onOpen: (t: ManageTab) => void }) => null;

  async function render(tab: Tab, trouble: Trouble | null) {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const path = new URL('../src/components/SectionNav.tsx', import.meta.url).href;
    const { MainNav, ManageNav } = await import(path) as { MainNav: Main; ManageNav: Manage };
    const noop = () => undefined;
    const html = renderToStaticMarkup(createElement(MainNav, { tab, trouble, onOpen: noop, onManage: noop }))
      + (isManage(tab) ? renderToStaticMarkup(createElement(ManageNav, { tab, trouble, onOpen: noop })) : '');
    const $ = load(html);
    // Each row of tabs: its name, and each button's name (without what aria-hidden hides) and aria-current
    return $('nav').toArray().map((nav) => ({
      label: $(nav).attr('aria-label'),
      tabs: $(nav).find('button').toArray().map((b) => {
        const button = $(b).clone();
        button.find('[aria-hidden="true"]').remove();
        return { name: button.text(), current: button.attr('aria-current') ?? null };
      }),
    }));
  }

  it('shows the job seeker two tabs and «Gestione», which is named by its word even where only the gear shows', async () => {
    assert.deepEqual(await render('jobs', null), [{
      label: 'Sezioni',
      tabs: [{ name: 'Annunci', current: 'page' }, { name: 'Profilo', current: null }, { name: 'Gestione', current: null }],
    }]);
  });

  it('marks «Gestione» current on its pages, and the page itself in its own row', async () => {
    assert.deepEqual(await render('settings', null), [
      { label: 'Sezioni', tabs: [{ name: 'Annunci', current: null }, { name: 'Profilo', current: null }, { name: 'Gestione', current: 'true' }] },
      { label: 'Gestione', tabs: [{ name: 'Impostazioni', current: 'page' }, { name: 'Stato', current: null }] },
    ]);
  });

  it('says the problem with the names of «Gestione» and of Stato, where the dot is', async () => {
    const [main, manage] = await render('status', 'problems');
    assert.equal(main!.tabs[2]!.name, 'Gestione: Qualcosa non funziona');
    assert.deepEqual(manage!.tabs, [
      { name: 'Impostazioni', current: null },
      { name: 'Stato: Qualcosa non funziona', current: 'page' },
    ]);
    const [jobs] = await render('jobs', 'ai');
    assert.equal(jobs!.tabs[2]!.name, 'Gestione: AI non raggiungibile');
  });

  it('puts the dot of the AI to install on Impostazioni, where it is installed', async () => {
    const [main, manage] = await render('status', 'setup');
    assert.equal(main!.tabs[2]!.name, 'Gestione: AI da installare');
    assert.deepEqual(manage!.tabs, [
      { name: 'Impostazioni: AI da installare', current: null },
      { name: 'Stato', current: 'page' },
    ]);
  });

  it('puts the mark of a newer version on Stato, where «Aggiornamenti» is (#248)', async () => {
    const [, manage] = await render('settings', 'update');
    assert.deepEqual(manage!.tabs, [
      { name: 'Impostazioni', current: 'page' },
      { name: 'Stato: Nuova versione disponibile', current: null },
    ]);
  });

  it('marks a problem with a warning sign and a step to take with a dot, not by colour alone, with a word for the eyes', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { MainNav } = await import('../src/components/SectionNav.tsx');
    const noop = () => undefined;
    const html = (t: Trouble) => load(renderToStaticMarkup(createElement(MainNav, { tab: 'jobs', trouble: t, onOpen: noop, onManage: noop })));
    let $ = html('problems');
    assert.equal($('.trouble.bad svg').length, 1);
    assert.equal($('.trouble-word').text(), '· problema');
    assert.equal($('.trouble').attr('title'), 'Qualcosa non funziona: vedi Stato');
    $ = html('nosource');
    assert.equal($('.trouble.mid .dot').length, 1);
    assert.equal($('.trouble-word').text(), '· da fare');
    assert.equal($('.trouble').attr('title'), 'Nessuna fonte accesa: vedi Impostazioni');
  });

  it('says the trouble at the top of Impostazioni with its button', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { ManageCallout } = await import('../src/components/SectionNav.tsx');
    const callout = troubleCallout('nosource', 'settings')!;
    const $ = load(renderToStaticMarkup(createElement(ManageCallout, { callout, onAction: () => undefined })));
    assert.equal($('p.page-note.mid span:not(.dot)').text(), 'Nessuna fonte accesa: Job Radar non cerca annunci');
    assert.equal($('button').text(), 'Accendi una fonte');
  });
});
