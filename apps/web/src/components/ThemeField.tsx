import { useState } from 'react';
import { readTheme, saveTheme, type Theme } from '../lib/theme.ts';
import { Segmented, type SegmentedOption } from './Segmented.tsx';

const THEMES: SegmentedOption<Theme>[] = [
  { id: 'auto', label: 'Automatico' },
  { id: 'light', label: 'Chiaro' },
  { id: 'dark', label: 'Scuro' },
];

/**
 * Light or dark for this device (kept in the browser); automatic follows the phone or computer.
 * In Impostazioni → «Aspetto», and in the account menu, so a member (who has no Impostazioni) can choose it too.
 */
export function ThemeField() {
  const [theme, setTheme] = useState<Theme>(readTheme);
  return (
    <div className="field">
      <span>Tema</span>
      <Segmented label="Tema" options={THEMES} value={theme} onChange={(t) => {
        setTheme(t);
        saveTheme(t);
      }} />
      <small className="hint">Vale solo per questo dispositivo. «Automatico» segue il telefono o il computer.</small>
    </div>
  );
}
