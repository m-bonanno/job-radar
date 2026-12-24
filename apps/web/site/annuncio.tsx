import { Stack, Text, Title } from '@viraui/react';
import { draw } from './start.tsx';

// Where «Apri annuncio» goes in the demo: its postings are invented, so there is no page to open

draw(
  <Stack rowGap="m" hAlign="safe center" hPadding="m" vPadding="3xl" render={<main />}>
    <Title size="3" align="center" render={<h1 />}>Qui si aprirebbe l&apos;annuncio</Title>
    <Text tone="muted" align="center" maxWidth="52ch" render={<p />}>
      Con Job Radar arrivi alla pagina di chi lo ha pubblicato. Gli annunci della demo sono inventati, quindi non c&apos;è niente da aprire:
      chiudi questa scheda e torna alla demo.
    </Text>
  </Stack>,
);
