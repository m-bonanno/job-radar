import assert from 'node:assert/strict';
import { register } from 'node:module';
import { describe, it } from 'node:test';
import { load } from 'cheerio';
import { canLocate, currentFix, locateError, savedText } from '../src/lib/homePoint.ts';
import type { Profile } from '../../../shared/types.ts';
import { folded } from './render.ts';

// Placing the home's exact point: the device's position where the browser allows it, and what the page says after.
// Invented coordinates only.
register('./tsx-loader.ts', import.meta.url);

describe('the device\'s position', () => {
  it('is offered only on a secure page with geolocation', () => {
    assert.equal(canLocate({ isSecureContext: true, navigator: { geolocation: {} } }), true);
    assert.equal(canLocate({ isSecureContext: false, navigator: { geolocation: {} } }), false);
    assert.equal(canLocate({ isSecureContext: true, navigator: {} }), false);
    assert.equal(canLocate({}), false);
  });

  it('is asked once, as precise as it can and never an old one', async () => {
    let asked: PositionOptions | undefined;
    const geo = {
      getCurrentPosition: (ok: PositionCallback, _err?: PositionErrorCallback | null, opts?: PositionOptions) => {
        asked = opts;
        ok({ coords: { latitude: 45.53, longitude: 9.04, accuracy: 12 } } as GeolocationPosition);
      },
    };
    assert.deepEqual(await currentFix(geo), { lat: 45.53, lon: 9.04, accuracy: 12 });
    assert.equal(asked?.enableHighAccuracy, true);
    assert.equal(asked?.maximumAge, 0);
  });

  it('explains a refusal, a timeout and a missing position in Italian', async () => {
    const geo = {
      getCurrentPosition: (_ok: PositionCallback, err?: PositionErrorCallback | null) => err?.({ code: 1 } as GeolocationPositionError),
    };
    await assert.rejects(currentFix(geo), /permesso per la posizione/);
    assert.match(locateError(3), /non arriva/);
    assert.match(locateError(2), /non disponibile/);
  });
});

describe('after the point is saved', () => {
  it('says how far it moved, warns about a rough position, and when the distances change', () => {
    assert.equal(savedText(null), 'Punto di casa salvato. Distanze e minuti si aggiornano in pochi minuti.');
    assert.equal(savedText(214, 8), 'Punto di casa salvato. Il punto si è spostato di 210 m. Distanze e minuti si aggiornano in pochi minuti.');
    assert.match(savedText(30, 450), /preciso solo a 450 m/);
  });
});

describe('the home point under the address', () => {
  const render = async (home: Profile['home']) => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { HomePoint } = await import('../src/profile/HomePoint.tsx') as typeof import('../src/profile/HomePoint.tsx');
    const profile = { id: 'p', home } as unknown as Profile;
    return load(renderToStaticMarkup(createElement(HomePoint, { profile, onSaved: () => undefined })));
  };

  it('warns when the lookup found only the street, and offers to correct the point, closed', async () => {
    const $ = await render({ address: 'Via Roma 1, Rho', lat: 45.53, lon: 9.04, precision: 'street' });
    assert.match($.text(), /solo la via/);
    const correct = folded($, 'Correggi il punto di casa');
    assert.equal(correct.button.attr('aria-expanded'), 'false');
    assert.equal(correct.panel.find('input').length, 1);
  });

  it('says nothing more once the person placed the point', async () => {
    const $ = await render({ address: 'Via Roma 1, Rho', lat: 45.53, lon: 9.04, pinned: true });
    assert.doesNotMatch($.text(), /solo la via/);
  });
});
