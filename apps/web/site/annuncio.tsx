import type { MouseEvent } from 'react';
import { ButtonLink, Stack, Text, Title } from '@viraui/react';
import { Icon, ICON } from '../src/components/Icon.tsx';
import { draw } from './start.tsx';

// Where «Apri annuncio» goes in the demo: its postings are invented, so there is no page to open

/** To the demo as it was left: its own tab when this one was opened beside it, one page back otherwise. The link starts it again */
function back(e: MouseEvent) {
  if (window.history.length > 1) {
    e.preventDefault();
    window.history.back();
  } else window.close();
}

draw(
  <Stack rowGap="m" hAlign="safe center" hPadding="m" vPadding="3xl" render={<main />}>
    <Title size="3" align="center" render={<h1 />}>Qui si aprirebbe l&apos;annuncio</Title>
    <Text tone="muted" align="center" maxWidth="52ch" render={<p />}>
      Con Job Radar arrivi alla pagina di chi lo ha pubblicato. Gli annunci della demo sono inventati, quindi non c&apos;è niente da aprire.
    </Text>
    <ButtonLink variant="primary" addon={<Icon d={ICON.back} />} href="demo.html" onClick={back}>Torna alla demo</ButtonLink>
  </Stack>,
);
