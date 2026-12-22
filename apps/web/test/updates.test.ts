import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { checkedText, installView, newerVersion, updatesButton, updateView } from '../src/lib/updates.ts';
import type { UpdateInstall, UpdateStatus } from '../src/api.ts';

// «Aggiornamenti» in Stato (#58): the newest version, its notes and how to update this copy (lib/updates.ts), and the
// section rendered to HTML (tsx-loader.ts); the desktop app's «Aggiorna ora» (#113)
register('./tsx-loader.ts', import.meta.url);

const NOW = Date.parse('2026-12-07T10:00:00Z');
const RELEASES = 'https://github.com/example/job-radar/releases';
const GUIDE = 'https://github.com/example/job-radar/blob/main/docs/install.md#updating';

const update = (u: Partial<UpdateStatus> = {}): UpdateStatus => ({
  enabled: true,
  latest: { version: '1.3.0', url: `${RELEASES}/tag/v1.3.0`, publishedAt: '2026-12-05T10:00:00Z' },
  newer: true,
  devBuild: false,
  checkedAt: '2026-12-07T09:48:00Z',
  error: null,
  how: 'script',
  howUrl: GUIDE,
  install: null,
  ...u,
});

async function section(u: UpdateStatus, version = '1.2.3') {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { Updates } = await import('../src/status/StatusView.tsx');
  return load(renderToStaticMarkup(createElement(Updates, { update: u, version })));
}

describe('a newer version to install (the gear and the top of Stato, #160)', () => {
  it('is the latest one when newer, never for a development build or with the check off', () => {
    assert.equal(newerVersion(update()), '1.3.0');
    assert.equal(newerVersion(update({ newer: false })), null);
    assert.equal(newerVersion(update({ devBuild: true })), null);
    assert.equal(newerVersion(update({ enabled: false })), null);
    assert.equal(newerVersion(update({ latest: null, newer: false })), null);
  });
});

describe('«Aggiornamenti»', () => {
  it('says a newer version is out, links its notes and gives the command to update', async () => {
    const view = updateView(update(), '1.2.3', NOW);
    assert.equal(view.tone, 'mid');
    assert.equal(view.text, 'È disponibile la versione 1.3.0, uscita il 5 dicembre 2026. Quella installata è la 1.2.3.');
    assert.deepEqual(view.notes, { url: `${RELEASES}/tag/v1.3.0`, label: 'Cosa cambia nella 1.3.0' });
    assert.equal(view.command, './scripts/update.sh');
    assert.equal(view.download, null);
    assert.equal(view.guide, null);
    assert.equal(view.note, 'Ultimo controllo 12 min fa. Una volta al giorno Job Radar chiede a GitHub il numero dell\'ultima versione, senza mandare niente di tuo.');

    const $ = await section(update());
    assert.equal($('h3').text(), 'Aggiornamenti');
    assert.equal($('a').attr('href'), `${RELEASES}/tag/v1.3.0`);
    assert.equal($('a').attr('target'), '_blank');
    // «Come aggiornare», with the command to copy rather than type (#248)
    assert.match($.text(), /Come aggiornare: apri il terminale nella cartella di Job Radar/);
    assert.equal($('button:contains("Copia il comando")').length, 1);
    assert.equal($('code').text(), './scripts/update.sh');
  });

  it('sends the one-file server to the releases page, and other installs to the guide', async () => {
    const download = updateView(update({ how: 'download', howUrl: RELEASES }), '1.2.3', NOW);
    assert.equal(download.command, null);
    assert.equal(download.download, RELEASES);
    let $ = await section(update({ how: 'download', howUrl: RELEASES }));
    assert.equal($('code').length, 0);
    assert.deepEqual($('a').map((_, a) => $(a).attr('href')).get(), [`${RELEASES}/tag/v1.3.0`, RELEASES]);

    const guide = updateView(update({ how: 'guide' }), '1.2.3', NOW);
    assert.equal(guide.command, null);
    assert.equal(guide.guide, GUIDE);
    $ = await section(update({ how: 'guide' }));
    assert.equal($('code').length, 0);
    assert.match($('p').text(), /Per aggiornare, segui la guida all'aggiornamento\./);
    assert.deepEqual($('a').map((_, a) => $(a).attr('href')).get(), [`${RELEASES}/tag/v1.3.0`, GUIDE]);
  });

  it('offers the desktop app «Aggiorna ora», then says how it goes', async () => {
    const app = (install: UpdateInstall | null) => update({ how: 'app', howUrl: RELEASES, install });
    const view = updateView(app(null), '1.2.3', NOW);
    assert.deepEqual(view.install, { button: true, text: '', percent: null, failed: false, download: false });
    assert.equal(view.download, null);
    let $ = await section(app(null));
    assert.equal($('button[data-variant=primary]').text(), 'Aggiorna ora');
    assert.match($('p').text(), /Per aggiornare basta un clic: Job Radar scarica la nuova versione, si riavvia e tiene i tuoi dati\./);
    assert.equal($('[role=progressbar]').length, 0);

    assert.deepEqual(installView({ state: 'checking', percent: null, error: null }),
      { button: false, text: 'Cerco la nuova versione…', percent: null, failed: false, download: false });
    $ = await section(app({ state: 'downloading', percent: 40, error: null }));
    assert.equal($('button[data-variant=primary]').length, 0, 'not pressed twice');
    assert.equal($('[role=progressbar]').attr('aria-valuenow'), '40');
    assert.equal($('p[role=status]').text(), 'Scarico la nuova versione…');
    assert.equal(installView({ state: 'downloading', percent: null, error: null }).percent, 0);
    assert.equal(installView({ state: 'installing', percent: null, error: null }).text,
      'Installo la nuova versione: Job Radar si riavvia da solo e questa pagina torna tra poco.');
  });

  it('says why the desktop app didn\'t update, offers the button again and, when it failed, the releases page', async () => {
    const none = installView({ state: 'none', percent: null, error: null });
    assert.equal(none.button, true);
    assert.equal(none.download, false);
    assert.equal(none.text, 'La nuova versione non è ancora pronta da scaricare per questo computer: riprova tra un po\'.');
    const $ = await section(update({ how: 'app', howUrl: RELEASES, install: { state: 'failed', percent: null, error: 'network down' } }));
    assert.equal($('button[data-variant=primary]').text(), 'Aggiorna ora');
    assert.equal($('p[role=status]').text(),
      'L\'aggiornamento non è riuscito (network down). Riprova più tardi, oppure scarica la nuova versione dalla pagina delle versioni.');
    assert.ok($('p[role=status]').hasClass('bad'));
    assert.equal($('p[role=status] a').attr('href'), RELEASES);
  });

  it('is green for the newest version, with nothing to do', () => {
    const view = updateView(update({ newer: false, latest: { ...update().latest!, version: '1.2.3' } }), '1.2.3', NOW);
    assert.equal(view.tone, 'good');
    assert.equal(view.text, 'Quella installata è l\'ultima versione (1.2.3).');
    assert.equal(view.notes, null);
    assert.equal(view.command, null);
    assert.equal(updateView(update({ how: 'app', newer: false }), '1.3.0', NOW).install, null, 'no button without a newer version');
  });

  it('says why the last check didn\'t work, keeping what it knew', () => {
    const view = updateView(update({ error: 'GitHub non risponde: controlla la connessione a internet.' }), '1.2.3', NOW);
    assert.equal(view.tone, 'mid');
    assert.equal(view.note, 'Ultimo controllo 12 min fa, non riuscito. GitHub non risponde: controlla la connessione a internet. Riprovo più tardi.');
  });

  it('before an answer: the first check is soon, or it couldn\'t be done yet', () => {
    assert.equal(updateView(update({ latest: null, newer: false, checkedAt: null }), '1.2.3', NOW).text,
      'Il primo controllo si fa pochi minuti dopo l\'avvio.');
    const failed = updateView(update({ latest: null, newer: false, error: 'GitHub non trova il progetto.' }), '1.2.3', NOW);
    assert.equal(failed.tone, '');
    assert.equal(failed.text, 'Non so ancora se c\'è una versione nuova.');
    assert.match(failed.note, /non riuscito\. GitHub non trova il progetto/);
  });

  it('a developer\'s build only hears the latest number', () => {
    const view = updateView(update({ newer: false, devBuild: true }), 'dev', NOW);
    assert.equal(view.text, 'Versione di sviluppo: l\'ultima pubblicata è la 1.3.0.');
    assert.equal(view.command, null);
  });

  it('says when the check is off', async () => {
    const view = updateView(update({ enabled: false }), '1.2.3', NOW);
    assert.equal(view.text, 'Il controllo degli aggiornamenti è spento nel file delle impostazioni (UPDATE_CHECK=false nel file .env).');
    assert.equal(view.note, '');
    // Plain words first, the variable as an aside; the desktop app names no variable: where the file is
    assert.equal(updateView(update({ enabled: false, how: 'app' }), '1.2.3', NOW).text,
      'Il controllo degli aggiornamenti è spento nel file delle impostazioni, nella cartella dei dati (Impostazioni → App sul computer).');
    const $ = await section(update({ enabled: false }));
    assert.equal($('a').length, 0);
    assert.equal($('p.muted').length, 0);
    // Nothing to check by hand either
    assert.equal($('button').length, 0);
  });
});

describe('the button next to the logo (#261)', () => {
  it('carries an amber mark and says the version while a newer one is out, else just its name', () => {
    assert.deepEqual(updatesButton(update()), { label: 'Aggiornamenti: c\'è la versione 1.3.0', mark: true });
    assert.deepEqual(updatesButton(update({ newer: false })), { label: 'Aggiornamenti', mark: false });
    assert.deepEqual(updatesButton(update({ devBuild: true })), { label: 'Aggiornamenti', mark: false });
    assert.deepEqual(updatesButton(update({ enabled: false })), { label: 'Aggiornamenti', mark: false });
  });

  it('renders as an icon with its name and tooltip, the panel closed until clicked', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { UpdatesButton } = await import('../src/status/UpdatesButton.tsx');
    const $ = load(renderToStaticMarkup(createElement(UpdatesButton, { update: update(), version: '1.2.3' })));
    const button = $('.updates > button');
    assert.equal(button.attr('aria-label'), 'Aggiornamenti: c\'è la versione 1.3.0');
    assert.equal(button.attr('title'), 'Aggiornamenti: c\'è la versione 1.3.0');
    assert.equal(button.attr('aria-expanded'), 'false');
    assert.equal($('.updates-mark').length, 1);
    assert.equal($('.popover-panel').length, 0);
    const quiet = load(renderToStaticMarkup(createElement(UpdatesButton, { update: update({ newer: false }), version: '1.3.0' })));
    assert.equal(quiet('.updates-mark').length, 0);
  });

  it('opens «Aggiornamenti» as in Stato, with «Controlla adesso», and no second address of the section', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { Updates } = await import('../src/status/StatusView.tsx');
    const $ = load(renderToStaticMarkup(createElement(Updates, { update: update(), version: '1.2.3', inPanel: true })));
    assert.equal($('#aggiornamenti').length, 0);
    assert.equal($('.updates-panel h3').text(), 'Aggiornamenti');
    assert.equal($('button').filter((_, b) => $(b).text().includes('Controlla adesso')).length, 1);
    const page = await section(update());
    assert.equal(page('#aggiornamenti button').filter((_, b) => page(b).text().includes('Controlla adesso')).length, 1);
  });

  it('«Controlla adesso» says what GitHub answered', () => {
    assert.equal(checkedText(update()), 'C\'è la versione 1.3.0.');
    assert.equal(checkedText(update({ newer: false })), 'Nessuna versione nuova: hai già l\'ultima.');
    assert.equal(checkedText(update({ latest: null, newer: false })), 'GitHub non ha ancora una versione da proporre.');
    assert.equal(checkedText(update({ error: 'GitHub non risponde: controlla la connessione a internet.' })),
      'GitHub non risponde: controlla la connessione a internet.');
  });
});
