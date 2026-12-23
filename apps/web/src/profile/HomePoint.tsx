import { useState } from 'react';
import { Button, Stack, Textfield } from '@viraui/react';
import { homePrecisionNote, parseCoords } from '../../../../shared/rules.ts';
import { api, type Profile } from '../api.ts';
import { Folded } from '../components/Folded.tsx';
import { Hint, Row, Words } from '../components/Section.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { canLocate, currentFix, savedText } from '../lib/homePoint.ts';

/** Where the home's coordinates are pasted, here and in «Primi passi». onEnter: instead of submitting the form around it */
export function CoordsField({ label, value, onChange, onEnter }: {
  label: string; value: string; onChange: (text: string) => void; onEnter?: () => void;
}) {
  return (
    <Textfield type="text" label={label} inputMode="decimal" value={value} placeholder="45.4642, 9.1900" autoComplete="off" fullWidth
      description="Su Google Maps tieni premuto sul punto esatto: in alto compaiono le coordinate (es. 45.4642, 9.1900), toccale per copiarle."
      onValueChange={onChange}
      onKeyDown={(e) => { if (onEnter && e.key === 'Enter' && value.trim()) { e.preventDefault(); onEnter(); } }} />
  );
}

/**
 * Under the saved home address: a warning when the lookup found only the street or the area, and «Correggi il punto
 * di casa», which places the home exactly (the device's position, or pasted coordinates) without a new lookup.
 */
export function HomePoint({ profile, onSaved }: { profile: Profile; onSaved: (p: Profile) => void }) {
  const [text, setText] = useState('');
  const { busy, msg, run } = useAction();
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
    <Stack rowGap="m">
      {note && <Words color="var(--amber-text)">{note}</Words>}
      <Folded title="Correggi il punto di casa">
        {canLocate() && (
          <Stack rowGap="s">
            <Row><Button variant="secondary" disabled={busy} onClick={useHere}>Usa la mia posizione attuale</Button></Row>
            <Hint>Fallo quando sei a casa, per esempio dal telefono. La posizione va solo a questo computer.</Hint>
          </Stack>
        )}
        <CoordsField label={canLocate() ? 'Oppure incolla le coordinate' : 'Incolla le coordinate di casa'} value={text} onChange={setText}
          onEnter={() => void savePasted()} />
        <Row><Button variant="secondary" disabled={busy || !text.trim()} onClick={() => void savePasted()}>Salva il punto</Button></Row>
      </Folded>
      <StatusText msg={msg} />
    </Stack>
  );
}
