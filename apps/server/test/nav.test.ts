import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { hashOf, isManage, manageTarget, tabFromHash, troubleOf, type ManageTab, type Tab, type Trouble } from '../../web/src/lib/nav.ts';

// The web UI's header: which page each address opens, «Gestione» (Impostazioni and Stato) and its red dot, and
// the two rows of tabs rendered to HTML (tsx-loader.ts)
register('./tsx-loader.ts', import.meta.url);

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

describe('the red dot', () => {
  it('shows when the AI is unreachable or Stato lists a problem, the AI first', () => {
    assert.equal(troubleOf(false, 0, false), null);
    assert.equal(troubleOf(true, 0, false), 'ai');
    assert.equal(troubleOf(true, 2, false), 'ai');
    assert.equal(troubleOf(false, 1, false), 'problems');
  });

  it('never shows in the screenshot view (the demo has no AI server)', () => {
    assert.equal(troubleOf(true, 3, true), null);
  });
});

describe('where «Gestione» opens', () => {
  it('opens Stato while the red dot is on, wherever the person was last', () => {
    assert.equal(manageTarget('ai', 'settings'), 'status');
    assert.equal(manageTarget('problems', undefined), 'status');
  });

  it('otherwise goes back to the page of the two seen last, Impostazioni the first time', () => {
    assert.equal(manageTarget(null, undefined), 'settings');
    assert.equal(manageTarget(null, 'status'), 'status');
    assert.equal(manageTarget(null, 'settings'), 'settings');
  });
});

describe('the tabs, for the keyboard and screen readers', () => {
  type Main = (p: { tab: Tab; trouble: Trouble | null; onOpen: (t: Tab) => void; onManage: () => void }) => null;
  type Manage = (p: { tab: ManageTab; trouble: Trouble | null; onOpen: (t: ManageTab) => void }) => null;

  async function render(tab: Tab, trouble: Trouble | null) {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const path = new URL('../../web/src/components/SectionNav.tsx', import.meta.url).href;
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
});
