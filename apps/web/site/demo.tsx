import { ButtonLink, Stack, Surface, Text, useBreakpoints } from '@viraui/react';
import { Icon, ICON } from '../src/components/Icon.tsx';
import { hideSteps } from '../src/lib/onboarding.ts';
import { readLook, saveLook } from '../src/lib/theme.ts';
import { phoneNow } from './installers.ts';
import { install, type Recording } from './server.ts';
import { draw } from './start.tsx';

// The app itself, on invented data and with no server: its calls are answered in this page (server.ts). The lines over it
// say whose postings they are, and the way back

function Bar() {
  const wide = useBreakpoints('small');
  return (
    <Stack hAlign="safe center" render={<Surface render={<aside aria-label="Demo" />} border="bottom" color={2} hPadding={wide ? 'xl' : 'm'} vPadding="m" />}>
      {/* As wide as the app's own header, under it */}
      <Stack direction="row" wrap fullWidth maxWidth="var(--content-w)" columnGap="m" rowGap="m" hAlign="space-between" vAlign="center">
        <Stack rowGap="s">
          <Text size="s" weight="semibold" render={<p />}>Questi annunci sono per Alex Rossi, una persona inventata che cerca lavoro in ufficio a Bergamo.</Text>
          <Text size="s" tone="muted" render={<p />}>È una prova: non mettere i tuoi dati. Se ricarichi la pagina, riparte da capo.</Text>
        </Stack>
        <Stack direction="row" columnGap="s">
          <ButtonLink size="s" variant="secondary" addon={<Icon d={ICON.back} />} href="./">Che cos&apos;è Job Radar</ButtonLink>
          {!phoneNow() && <ButtonLink size="s" variant="primary" addon={<Icon d={ICON.download} />} href="./#scarica">Scarica</ButtonLink>}
        </Stack>
      </Stack>
    </Stack>
  );
}
draw(<Bar />, 'demo');

install(await fetch('recording.json').then((r) => r.json() as Promise<Recording>));
// The first steps are for whoever installs it
hideSteps('demo', true);
// Light like the page it comes from, whatever the system says; «Aspetto» still changes it
if (readLook().mode === 'auto') saveLook({ mode: 'light' });
await import('../src/main.tsx');
