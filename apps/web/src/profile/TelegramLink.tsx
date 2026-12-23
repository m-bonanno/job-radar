import { ButtonLink, Stack, useBreakpoints } from '@viraui/react';
import { CopyButton } from '../components/CopyButton.tsx';
import { QrCode } from '../components/QrCode.tsx';
import { Hint, Row, Strong, Words } from '../components/Section.tsx';

/**
 * The one-time link to the private chat with the bot (#159), in Profilo and in «Primi passi»: a QR code to scan
 * with the phone, where Telegram usually is (Job Radar on a computer can't be opened from the phone without setting
 * it up), and the button and the link for Telegram on this computer. `after`: what happens here once «Avvia» is
 * pressed. `light`: its button isn't the page's strong one
 */
export function TelegramLink(props: { url: string; after: string; light?: boolean }) {
  const { url, after, light } = props;
  const wide = useBreakpoints('small');
  return (
    <Stack direction={wide ? 'row' : 'column'} columnGap="l" rowGap="m">
      <QrCode text={url} label="Codice QR del link alla chat con il bot di Job Radar" />
      <Stack rowGap="m" minWidth="0">
        <Words>
          <Strong>Con il telefono:</Strong> inquadra il codice con la fotocamera e tocca il link che compare: si apre
          Telegram, premi «Avvia».
        </Words>
        <Words><Strong>Con Telegram su questo computer:</Strong></Words>
        <Row>
          <ButtonLink variant={light ? 'secondary' : 'primary'} href={url} target="_blank" rel="noreferrer">Apri Telegram e premi «Avvia»</ButtonLink>
          <CopyButton text={url} label="Copia il link" />
        </Row>
        <Hint>Il link vale un&apos;ora e si usa una volta. Appena premi «Avvia», {after}</Hint>
      </Stack>
    </Stack>
  );
}
