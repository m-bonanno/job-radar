import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import type { AuthState, Person, PersonDetail } from '../src/api.ts';
import { afterPick, backIn, canManage, firstStep, orphanProfiles, ownerOfProfile, typedPin } from '../src/lib/auth.ts';

// Signing in at home (AUTH_MODE=household): «Chi sei?», who gets «Gestione», «Persone». Invented names only.
register('./tsx-loader.ts', import.meta.url);

const alex: Person = { id: 'a1', name: 'Alex Prova', role: 'admin', hasPin: true };
const sam: Person = { id: 's1', name: 'Sam Prova', role: 'member', hasPin: false };
const state = (s: Partial<AuthState>): AuthState => ({
  mode: 'household', user: null, door: false, firstRun: false, thisComputer: true, people: [alex, sam], ...s,
});

describe('the steps of «Chi sei?»', () => {
  it('starts with the first person on this computer, and waits for it elsewhere', () => {
    assert.deepEqual(firstStep(state({ firstRun: true, people: null })), { kind: 'first' });
    assert.deepEqual(firstStep(state({ firstRun: true, thisComputer: false, people: null })), { kind: 'wait-first' });
  });

  it('asks another device for the household\'s password before showing any name', () => {
    assert.deepEqual(firstStep(state({ door: true, thisComputer: false, people: null })), { kind: 'door' });
    assert.deepEqual(firstStep(state({})), { kind: 'people', people: [alex, sam] });
  });

  it('asks for the PIN of whoever has one, and lets the others straight in', () => {
    assert.deepEqual(afterPick(alex, [alex, sam]), { kind: 'pin', person: alex, people: [alex, sam] });
    assert.equal(afterPick(sam, [alex, sam]), 'sign-in');
  });

  it('checks a PIN as typed: 4 to 8 digits, or none', () => {
    assert.equal(typedPin(' 2468 '), '2468');
    assert.equal(typedPin(''), null);
    assert.deepEqual(typedPin('12a4'), { error: 'Il PIN è fatto di 4-8 cifre' });
  });
});

describe('«Più persone in casa» turned on or off in the desktop app', () => {
  it('waits for Job Radar to come back signing in the new way: the old one may answer first, then none does', async () => {
    const answers: (AuthState | Error)[] = [state({ mode: 'none' }), new Error('offline'), new Error('offline'), state({})];
    const waited: number[] = [];
    const ask = async () => {
      const next = answers.shift()!;
      if (next instanceof Error) throw next;
      return next;
    };
    assert.equal(await backIn('household', ask, async (ms) => waited.push(ms)), true);
    assert.deepEqual(waited, [1500, 1500, 1500, 1500]);
  });

  it('gives up after its tries, so the page can say so', async () => {
    let asked = 0;
    const offline = async (): Promise<AuthState> => {
      asked++;
      throw new Error('offline');
    };
    assert.equal(await backIn('none', offline, async () => undefined, 5), false);
    assert.equal(asked, 5);
  });
});

describe('who manages Job Radar', () => {
  it('is everyone without sign-in, and only admins with it', () => {
    assert.ok(canManage(null));
    assert.ok(canManage(alex));
    assert.ok(!canManage(sam));
  });

  it('knows whose each profile is, and which are nobody\'s', () => {
    const people: PersonDetail[] = [{ ...alex, profileIds: ['p1'] }, { ...sam, profileIds: ['p2'] }];
    assert.equal(ownerOfProfile(people, 'p2'), 's1');
    assert.equal(ownerOfProfile(people, 'p3'), '');
    assert.deepEqual(orphanProfiles(people, [{ id: 'p1' }, { id: 'p3' }]), [{ id: 'p3' }]);
  });
});

async function render(file: string, name: string, props: object) {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const mod = await import(new URL(file, import.meta.url).href) as Record<string, (p: object) => null>;
  return load(renderToStaticMarkup(createElement(mod[name]!, props)));
}

describe('the sign-in screen', () => {
  const signIn = (s: AuthState) => render('../src/auth/SignIn.tsx', 'SignIn', { state: s, onSignedIn: () => undefined });

  it('on this computer with nobody yet: a name and an optional PIN for the first admin', async () => {
    const $ = await signIn(state({ firstRun: true, people: null }));
    assert.equal($('h2').text(), 'Prima volta qui');
    assert.equal($('input').length, 2);
    assert.equal($('input[type="password"]').attr('inputmode'), 'numeric');
    assert.equal($('button[type="submit"]').text(), 'Inizia');
  });

  it('on another device with nobody yet: what to do there, and «Riprova» once it is done', async () => {
    const $ = await signIn(state({ firstRun: true, thisComputer: false, people: null }));
    assert.match($('.sign-in-card .hint').text(), /crea la prima persona/);
    assert.equal($('.sign-in-card button').text(), 'Riprova');
  });

  it('on another device: the household\'s password, and no names', async () => {
    const $ = await signIn(state({ door: true, thisComputer: false, people: null }));
    assert.equal($('h2').text(), 'Password di casa');
    assert.equal($('input[type="password"]').attr('autocomplete'), 'current-password');
    assert.doesNotMatch($.text(), /Alex|Sam/);
  });

  it('then the names to tap', async () => {
    const $ = await signIn(state({}));
    assert.equal($('h2').text(), 'Chi sei?');
    assert.deepEqual($('.people-pick button').toArray().map((b) => $(b).text()), ['Alex Prova', 'Sam Prova']);
  });
});

describe('the header for a member', () => {
  it('has no «Gestione»', async () => {
    const nav = (onManage?: () => void) => render('../src/components/SectionNav.tsx', 'MainNav', {
      tab: 'jobs', trouble: null, onOpen: () => undefined, onManage,
    });
    assert.equal((await nav(() => undefined))('.nav-item.manage').length, 1);
    assert.equal((await nav())('.nav-item.manage').length, 0);
  });

  it('shows who is signed in, with «Il tuo PIN» and «Esci» behind it', async () => {
    const $ = await render('../src/auth/AccountMenu.tsx', 'AccountMenu', { person: sam, onPerson: () => undefined, onSignOut: () => undefined });
    assert.equal($('.account > button').text(), 'Sam Prova');
    assert.equal($('.account > button').attr('aria-expanded'), 'false');
  });
});
