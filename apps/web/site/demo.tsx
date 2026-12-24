import { ButtonLink, Stack, Surface, Text } from '@viraui/react';
import { Icon, ICON } from '../src/components/Icon.tsx';
import { hideSteps } from '../src/lib/onboarding.ts';
import { readLook, saveLook } from '../src/lib/theme.ts';
import { install, type Recording } from './server.ts';
import { draw } from './start.tsx';

// The app itself, on invented data and with no server: its calls are answered in this page (server.ts). A line over it
// says so, and the way back

draw(
  <Stack direction="row" wrap columnGap="m" rowGap="s" hAlign="space-between" vAlign="center" render={
    <Surface render={<aside aria-label="Demo" />} border="bottom" color={2} hPadding="m" vPadding="s" />
  }>
    <Text size="s">Demo con dati inventati</Text>
    <ButtonLink size="s" variant="secondary" addon={<Icon d={ICON.back} />} href="./">Che cos&apos;è Job Radar</ButtonLink>
  </Stack>,
  'demo',
);

install(await fetch('recording.json').then((r) => r.json() as Promise<Recording>));
// The first steps are for whoever installs it
hideSteps('demo', true);
// Light like the page it comes from, whatever the system says; «Aspetto» still changes it
if (readLook().mode === 'auto') saveLook({ mode: 'light' });
await import('../src/main.tsx');
