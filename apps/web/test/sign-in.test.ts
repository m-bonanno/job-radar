import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import type { AuthState, Me, Person, PersonDetail } from '../src/api.ts';
import { accountEntries } from '../src/lib/account.ts';
import {
  afterPick, backIn, canManage, firstStep, isOwnProfile, orphanProfiles, ownerOfProfile, ROLE_LABEL, typedPin,
} from '../src/lib/auth.ts';

// Signing in at home (AUTH_MODE=household): «Chi sei?», who gets the gear, «Persone». Invented names only.
register('./tsx-loader.ts', import.meta.url);

const alex: Person = { id: 'a1', name: 'Alex Prova', role: 'admin', hasPin: true };
const sam: Person = { id: 's1', name: 'Sam Prova', role: 'member', hasPin: false };
const me = (person: Person, profileId: string | null = null): Me => ({ ...person, profileId, photo: null });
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
    assert.match($('main').text(), /crea la prima persona/);
    assert.equal($('button[data-variant]').text(), 'Riprova');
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
    assert.deepEqual($('li [aria-hidden=true]').toArray().map((b) => $(b).text()), ['A', 'S']);
    $('[aria-hidden=true]').remove();
    assert.deepEqual($('li button').toArray().map((b) => $(b).text()), ['Alex Prova', 'Sam Prova']);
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

  it('shows who is signed in on a button that opens a menu, by photo or initial', async () => {
    const button = (person: Me) => render('../src/auth/AccountMenu.tsx', 'AccountMenu', {
      person, thisComputer: true, onPerson: () => undefined, onSignOut: () => undefined, onManage: () => undefined, onOwn: () => undefined,
    });
    const $ = await button(me(sam));
    assert.equal($('button .who-name').text(), 'Sam Prova');
    // On a phone the initial stands for the name (shell.css)
    assert.equal($('button .who-initial').text(), 'S');
    assert.equal($('button').attr('aria-label'), 'Sam Prova: il tuo menu');
    assert.equal($('button').attr('aria-haspopup'), 'menu');
    assert.equal($('button').attr('aria-expanded'), 'false');
  });

  it('a profile named as the person signed in has no menu of the profiles beside the name', () => {
    assert.ok(isOwnProfile('Sam Prova', sam));
    assert.ok(isOwnProfile(' sam prova ', sam));
    assert.ok(!isOwnProfile('Alex Prova', sam));
    assert.ok(!isOwnProfile('Sam Prova', null));
  });
});

describe('the menu under the name (#337)', () => {
  it('has Impostazioni for whoever manages Job Radar, and one\'s own profile and career only when there is one', () => {
    assert.deepEqual(accountEntries({ person: me(alex, 'p1'), canNew: false }), ['settings', 'profile', 'career', 'look', 'pin', 'sign-out']);
    assert.deepEqual(accountEntries({ person: me(alex), canNew: false }), ['settings', 'look', 'pin', 'sign-out']);
    assert.deepEqual(accountEntries({ person: me(sam, 'p2'), canNew: false }), ['profile', 'career', 'look', 'pin', 'sign-out']);
  });

  it('has «Nuovo profilo» where the header has no menu of the profiles, and only there (#305)', () => {
    assert.deepEqual(accountEntries({ person: me(sam, 'p2'), canNew: true }), ['profile', 'career', 'look', 'pin', 'new-profile', 'sign-out']);
  });
});

describe('the PIN of the account menu (#248)', () => {
  const forms = (person: Person, thisComputer = true) => render('../src/auth/PinWindow.tsx', 'PinForms', { person, thisComputer, onPerson: () => undefined });
  type Page = Awaited<ReturnType<typeof forms>>;
  const buttons = ($: Page) => $('button').map((_, b) => $(b).text()).get();
  const labels = ($: Page) => $('label').map((_, l) => $(l).text()).get();

  it('asks whoever has none only for the new one, and offers nothing to remove', async () => {
    const $ = await forms(sam);
    assert.deepEqual(labels($), ['Nuovo PIN']);
    assert.deepEqual(buttons($), ['Salva il PIN']);
  });

  it('asks for the PIN in use and requires the new one: an empty field never removes it', async () => {
    const $ = await forms(alex);
    assert.deepEqual(labels($), ['PIN attuale', 'Nuovo PIN']);
    const field = $('input').last();
    assert.ok(field.is('[required]'));
    assert.equal(field.attr('pattern'), '\\d{4,8}');
    assert.equal(field.attr('inputmode'), 'numeric');
    assert.match($.text(), /Chi gestisce Job Radar ne ha bisogno per entrare dal telefono/);
  });

  it('keeps «Togli il PIN» a plain button that asks first', async () => {
    const $ = await forms(alex);
    assert.deepEqual(buttons($), ['Salva il PIN', 'Togli il PIN']);
    assert.equal($('[data-variant=destructive]').length, 0, 'the red «Sì, togli il PIN» only once asked');
  });

  it('offers whoever manages Job Radar «Togli il PIN» only on its computer, and says so elsewhere (the server refuses)', async () => {
    const $ = await forms(alex, false);
    assert.deepEqual(buttons($), ['Salva il PIN'], 'changing it still works');
    assert.match($.text(), /Il PIN si toglie solo dal computer dove gira Job Radar/);
    // A member can remove theirs from any device
    const member = await forms({ ...sam, hasPin: true }, false);
    assert.ok(buttons(member).includes('Togli il PIN'));
    assert.doesNotMatch(member.text(), /si toglie solo/);
  });

  it('names the roles with the words used everywhere', () => {
    assert.deepEqual(ROLE_LABEL, { admin: 'Gestisce Job Radar', member: 'Usa Job Radar' });
  });
});
