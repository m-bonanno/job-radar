import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { sectionHash, subjectFromHash, tabFromHash } from '../src/lib/nav.ts';

register('./tsx-loader.ts', import.meta.url);

// A page named in a sentence is a link with its own address (components/PageLink.tsx): it opens in a new tab too
describe('a page named in a sentence', () => {
  it('has the address of the page, or of the part that holds the section', () => {
    assert.equal(sectionHash('status', 'copie'), '#stato');
    assert.equal(subjectFromHash(sectionHash('settings', 'telegram')), 'telegram');
    assert.equal(sectionHash('profile', 'dove'), '#profilo/dove');
    assert.equal(tabFromHash(sectionHash('profile')), 'profile');
  });

  it('opens here on a plain press, and leaves the browser a press with Ctrl', async () => {
    const { PageLink } = await import('../src/components/PageLink.tsx');
    const opened: string[] = [];
    const link = PageLink({ tab: 'profile', section: 'avvisi', go: (tab, section) => opened.push(`${tab} ${section}`), children: 'Profilo' });
    const press = (keys: object) => {
      let stopped = false;
      link.props.onClick({ button: 0, defaultPrevented: false, preventDefault: () => { stopped = true; }, ...keys });
      return stopped;
    };
    assert.equal(press({}), true);
    assert.equal(press({ ctrlKey: true }), false);
    assert.deepEqual(opened, ['profile avvisi']);
  });
});
