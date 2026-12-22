import { useState } from 'react';
import { Textfield } from '@viraui/react';
import { homePrecisionNote, parseCoords } from '../../../../shared/rules.ts';
import { api, type Profile } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { canLocate, currentFix, savedText } from '../lib/homePoint.ts';

/**
 * Under the saved home address: a warning when the lookup found only the street or the area, and «Correggi il punto
 * di casa», which places the home exactly (the device's position, or pasted coordinates) without a new lookup.
 */
export function HomePoint({ profile, onSaved }: { profile: Profile; onSaved: (p: Profile) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const { busy, msg, run } = useAction();
  const toggle = useReturnFocus(open);
  const note = homePrecisionNote(profile.home);

  const save = (at: { lat: number; lon: number }, accuracy?: number) => run(async () => {
    const { profile: saved, movedMeters } = await api.pinHome(profile.id, at);
    onSaved(saved);
    setText('');
    return savedText(movedMeters, accuracy);
  });
  const useHere = () => run(async () => {
    const fix = await currentFix(navigator.geolocation);
    const { profile: saved, movedMeters } = await api.pinHome(profile.id, fix);
    onSaved(saved);
    return savedText(movedMeters, fix.accuracy);
  });
  const savePasted = () => {
    const at = parseCoords(text);
    if (typeof at === 'string') return run(async () => { throw new Error(at); });
    return save(at);
  };

  return (
    <div className="home-point">
      {note && <small className="home-status warn">{note}</small>}
      <button type="button" className="link" ref={toggle} aria-expanded={open} onClick={() => setOpen(!open)}>
        Correggi il punto di casa
      </button>
      {open && (
        <div className="stack home-point-panel">
          {canLocate() && (
            <div className="home-point-here">
              <button type="button" className="btn" disabled={busy} onClick={useHere}>Usa la mia posizione attuale</button>
              <small className="hint">Fallo quando sei a casa, per esempio dal telefono. La posizione va solo a questo computer.</small>
            </div>
          )}
          <label className="field">
            <span>{canLocate() ? 'Oppure incolla le coordinate' : 'Incolla le coordinate di casa'}</span>
            <small className="hint">
              Su Google Maps tieni premuto sul punto esatto: in alto compaiono le coordinate (es. 45.4642, 9.1900), toccale per copiarle.
            </small>
            <Textfield type="text" inputMode="decimal" value={text} placeholder="45.4642, 9.1900" autoComplete="off" fullWidth
              onValueChange={setText}
              onKeyDown={(e) => { if (e.key === 'Enter' && text.trim()) { e.preventDefault(); void savePasted(); } }} />
          </label>
          <div>
            <button type="button" className="btn" disabled={busy || !text.trim()} onClick={() => void savePasted()}>Salva il punto</button>
          </div>
        </div>
      )}
      <StatusText msg={msg} />
    </div>
  );
}
