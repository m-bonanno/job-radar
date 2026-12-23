import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import type { AuthState, Person, PersonDetail } from '../src/api.ts';
import {
  afterPick, backIn, canManage, firstStep, isOwnProfile, orphanProfiles, ownerOfProfile, ROLE_LABEL, typedPin,
} from '../src/lib/auth.ts';

// Signing in at home (AUTH_MODE=household): «Chi sei?», who gets the gear, «Persone». Invented names only.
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
    // Each by initial too, as in the header, which screen readers don't read twice (#315)
    assert.deepEqual($('.people-pick .who-initial').toArray().map((b) => $(b).text()), ['A', 'S']);
    $('[aria-hidden=true]').remove();
    assert.deepEqual($('.people-pick button').toArray().map((b) => $(b).text()), ['Alex Prova', 'Sam Prova']);
  });
});

describe('the header for a member', () => {
  it('has no gear: Impostazioni and Stato are for whoever manages Job Radar', async (t) => {
    // The page as it is first drawn, before anything has answered
    Object.defineProperty(globalThis, 'window', { value: { location: { search: '', hash: '' } }, configurable: true });
    t.after(() => Reflect.deleteProperty(globalThis, 'window'));
    const links = async (person: Person) => {
      const $ = await render('../src/App.tsx', 'App', { person, onPerson: () => undefined, onSignOut: () => undefined });
      return $('header a').map((_, a) => $(a).attr('href')).get();
    };
    const lists = ['#annunci', '#salvati', '#candidature', '#archivio', '#profilo'];
    assert.deepEqual(await links(alex), [...lists, '#impostazioni']);
    assert.deepEqual(await links(sam), lists);
  });

  it('shows who is signed in on a button that looks like a menu, with the PIN, the theme and «Esci» behind it', async () => {
    const $ = await render('../src/auth/AccountMenu.tsx', 'AccountMenu', { person: sam, onPerson: () => undefined, onSignOut: () => undefined });
    assert.equal($('button .who-name').text(), 'Sam Prova');
    // On a phone the initial stands for the name (shell.css)
    assert.equal($('button .who-initial').text(), 'S');
    assert.equal($('button').attr('aria-label'), 'Sam Prova: PIN, tema ed esci');
    assert.equal($('button').attr('aria-expanded'), 'false');
  });

  it('has «Nuovo profilo» where the header has no menu of the profiles, and only there (#305)', async () => {
    const panel = async (more: object) => {
      const $ = await render('../src/auth/AccountMenu.tsx', 'AccountPanel', {
        person: sam, thisComputer: true, onPerson: () => undefined, onSignOut: () => undefined, ...more,
      });
      return $('button').map((_, b) => $(b).text()).get();
    };
    assert.ok((await panel({ onNewProfile: () => undefined })).includes('Nuovo profilo'));
    assert.ok(!(await panel({})).includes('Nuovo profilo'));
  });

  it('a profile named as the person signed in has no menu of the profiles beside the name', () => {
    assert.ok(isOwnProfile('Sam Prova', sam));
    assert.ok(isOwnProfile(' sam prova ', sam));
    assert.ok(!isOwnProfile('Alex Prova', sam));
    assert.ok(!isOwnProfile('Sam Prova', null));
  });
});

describe('the PIN and the theme in the account menu (#248)', () => {
  const panel = (person: Person, thisComputer = true) => render('../src/auth/AccountMenu.tsx', 'AccountPanel', {
    person, thisComputer, onPerson: () => undefined, onSignOut: () => undefined,
  });
  const removeButtons = ($: Awaited<ReturnType<typeof panel>>) => $('[data-variant=flat]').filter((_, b) => $(b).text() === 'Togli il PIN');

  it('offers «Metti un PIN» to whoever has none, and nothing to remove', async () => {
    const $ = await panel(sam);
    assert.equal($('details:has(form) summary').text(), 'Metti un PIN');
    assert.deepEqual($('details:has(form) label > span').map((_, s) => $(s).text()).get(), ['Nuovo PIN']);
    assert.ok(!$('button').map((_, b) => $(b).text()).get().includes('Togli il PIN'));
  });

  it('folds «Cambia il PIN», where the new PIN is required: an empty field never removes it', async () => {
    const $ = await panel(alex);
    assert.equal($('details:has(form) summary').text(), 'Cambia il PIN');
    assert.equal($('details:has(form):not([open])').length, 1, 'folded');
    assert.deepEqual($('details:has(form) label > span').map((_, s) => $(s).text()).get(), ['PIN attuale', 'Nuovo PIN']);
    const field = $('details:has(form) label').last().find('input');
    assert.ok(field.is('[required]'));
    assert.equal(field.attr('pattern'), '\\d{4,8}');
    assert.equal(field.attr('inputmode'), 'numeric');
    assert.match($('details:has(form) .hint').text(), /Chi gestisce Job Radar ne ha bisogno per entrare dal telefono/);
  });

  it('keeps «Togli il PIN» apart, a plain button that asks first', async () => {
    const $ = await panel(alex);
    const remove = removeButtons($);
    assert.equal(remove.length, 1);
    assert.equal(remove.parents('details').length, 0);
    assert.equal($('[data-variant=destructive]').length, 0, 'the red «Sì, togli il PIN» only once asked');
  });

  it('offers whoever manages Job Radar «Togli il PIN» only on its computer, and says so elsewhere (the server refuses)', async () => {
    const $ = await panel(alex, false);
    assert.equal(removeButtons($).length, 0);
    assert.match($.text(), /Il PIN si toglie solo dal computer dove gira Job Radar/);
    assert.equal($('details:has(form) summary').text(), 'Cambia il PIN', 'changing it still works');
    // A member can remove theirs from any device
    const member = await panel({ ...sam, hasPin: true }, false);
    assert.equal(removeButtons(member).length, 1);
    assert.doesNotMatch(member.text(), /si toglie solo/);
  });

  it('folds the seven themes under «Aspetto», for a member too, who has no Impostazioni', async () => {
    const $ = await panel(sam);
    const look = $('details:has([role="radiogroup"])');
    assert.equal(look.find('summary').text(), 'Aspetto');
    assert.ok(!look.is('[open]'));
  });

  it('names the roles with the words used everywhere', () => {
    assert.deepEqual(ROLE_LABEL, { admin: 'Gestisce Job Radar', member: 'Usa Job Radar' });
  });
});
