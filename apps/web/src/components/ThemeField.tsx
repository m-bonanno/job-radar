import { useSyncExternalStore } from 'react';
import { Grid, Radio, RadioGroup, Stack, Surface, Text, Title } from '@viraui/react';
import { lookNow, MODES, onLook, saveLook, THEMES, type Mode, type Theme } from '../lib/theme.ts';
import { CardBox, ScoreBox } from './CardBox.tsx';
import { ScoreNumber } from './ScoreRing.tsx';
import { Group, Hint } from './Section.tsx';
import { Segmented, type SegmentedOption } from './Segmented.tsx';

const MODE_OPTIONS: SegmentedOption<Mode>[] = (Object.keys(MODES) as Mode[]).map((id) => ({ id, label: MODES[id] }));

/** A theme as it looks: its header and a posting, drawn small with the page's own parts in that theme's colours and letters */
function ThemeSample({ theme }: { theme: Theme }) {
  return (
    <div className="theme-sample" data-theme={theme} aria-hidden="true">
      <div className="topbar"><img className="logo" src="/icon.svg" alt="" /></div>
      <Stack hPadding="m">
        <CardBox>
          <ScoreBox look="high" score={92}><ScoreNumber>92</ScoreNumber></ScoreBox>
          <Stack rowGap="s" hPadding="m" vPadding="m" minWidth="0">
            <Title size="6" weight={600} whiteSpace="nowrap" render={<strong />}>Barista</Title><i /><i />
          </Stack>
        </CardBox>
      </Stack>
    </div>
  );
}

/**
 * The theme, and light or dark, for this device (kept in the browser); automatic follows the phone or computer.
 * In Impostazioni → «Aspetto»; the account menu has the same choices, for a member too, who has no Impostazioni.
 */
export function ThemeField() {
  const look = useSyncExternalStore(onLook, lookNow, lookNow);
  return (
    <>
      <Group label="Tema" render={<RadioGroup<Theme> value={look.theme} onValueChange={(theme) => saveLook({ theme })} />}>
        {/* Two in a row on the smallest phone too */}
        <Grid filling="fill" colMinWidth="min(150px, 45%)" columnGap="m" rowGap="m">
          {(Object.keys(THEMES) as Theme[]).map((theme) => (
            <Stack key={theme} rowGap="s" className="theme-option" render={<Surface border="all" radius="m" hPadding="s" vPadding="s" />}>
              <ThemeSample theme={theme} />
              <Radio value={theme} label={THEMES[theme]} />
            </Stack>
          ))}
        </Grid>
      </Group>
      <Stack rowGap="s">
        <Text size="s" weight="semibold">Chiaro o scuro</Text>
        <Segmented label="Chiaro o scuro" options={MODE_OPTIONS} value={look.mode} onChange={(mode) => saveLook({ mode })} />
        <Hint>Tema e colori valgono solo per questo dispositivo. «Automatico» segue il telefono o il computer.</Hint>
      </Stack>
    </>
  );
}
