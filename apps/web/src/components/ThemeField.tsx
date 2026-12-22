import { useId, useSyncExternalStore, type CSSProperties } from 'react';
import { Field } from '@base-ui/react/field';
import { Radio, RadioGroup } from '@viraui/react';
import { lookNow, onLook, saveLook, THEMES, type Mode, type Theme } from '../lib/theme.ts';
import { Segmented, type SegmentedOption } from './Segmented.tsx';

const MODES: SegmentedOption<Mode>[] = [
  { id: 'auto', label: 'Automatico' },
  { id: 'light', label: 'Chiaro' },
  { id: 'dark', label: 'Scuro' },
];

/** A theme as it looks: its header and a posting, drawn small by the page's own rules in that theme's colours and letters */
function ThemeSample({ theme }: { theme: Theme }) {
  return (
    <div className="theme-sample" data-theme={theme} aria-hidden="true">
      <div className="topbar"><img className="logo" src="/icon.svg" alt="" /></div>
      <div className="card">
        <div className="score high" style={{ '--score': 92 } as CSSProperties}><span className="score-num">92</span></div>
        <div className="card-body"><strong className="card-title">Barista</strong><i /><i /></div>
      </div>
    </div>
  );
}

/**
 * The theme, and light or dark, for this device (kept in the browser); automatic follows the phone or computer.
 * In Impostazioni → «Aspetto», and in the account menu, so a member (who has no Impostazioni) can choose them too.
 */
export function ThemeField() {
  const look = useSyncExternalStore(onLook, lookNow, lookNow);
  const id = useId();
  return (
    <>
      <div className="field">
        <span id={id}>Tema</span>
        <Field.Root>
          <RadioGroup<Theme> value={look.theme} onValueChange={(theme) => saveLook({ theme })} aria-labelledby={id}>
            <div className="theme-pick">
              {(Object.keys(THEMES) as Theme[]).map((theme) => (
                <div key={theme} className="theme-option">
                  <ThemeSample theme={theme} />
                  <Radio value={theme} label={THEMES[theme]} />
                </div>
              ))}
            </div>
          </RadioGroup>
        </Field.Root>
      </div>
      <div className="field">
        <span>Chiaro o scuro</span>
        <Segmented label="Chiaro o scuro" options={MODES} value={look.mode} onChange={(mode) => saveLook({ mode })} />
        <small className="hint">Tema e colori valgono solo per questo dispositivo. «Automatico» segue il telefono o il computer.</small>
      </div>
    </>
  );
}
