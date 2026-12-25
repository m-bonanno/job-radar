import type { ReactNode } from 'react';
import { Accordion, AspectRatio, ButtonLink, Grid, Masonry, Stack, Surface, Text, Title, useBreakpoints } from '@viraui/react';
import { Icon, ICON } from '../src/components/Icon.tsx';
import { Bullets, Steps } from '../src/components/Steps.tsx';
import jobs from '../../../docs/screenshots/jobs.png';
import letter from '../../../docs/screenshots/letter.png';
import mobile from '../../../docs/screenshots/mobile.png';
import pay from '../../../docs/screenshots/pay.png';
import telegram from '../../../docs/screenshots/alert.png';
import { fileOf, REPO, SYSTEMS, type Release, type System } from './installers.ts';

/** `boxed`: cut around a box of the app, so with an edge of its own */
interface Shot { src: string; ratio: string; alt: string; boxed?: boolean }

const JOBS: Shot = {
  src: jobs, ratio: '2000 / 1538',
  alt: 'L\'elenco degli annunci, i più adatti per primi, e accanto quello aperto, con lo stipendio, il contratto e i motivi del punteggio',
};
const MOBILE: Shot = { src: mobile, ratio: '780 / 1720', alt: 'L\'elenco degli annunci sul telefono, i più adatti per primi' };
const FEATURES: { title: string; text: string; shot: Shot }[] = [
  // Two columns: the tall one second, beside the other two
  {
    title: 'Quanto resta in tasca',
    text: 'Lordo, netto e ore. Se l\'annuncio non dice lo stipendio, lo stima dal contratto nazionale.',
    shot: { boxed: true, src: pay, ratio: '1011 / 983', alt: 'I dati di un annuncio: stipendio lordo e netto, contratto, ore e come è stato stimato' },
  },
  {
    title: 'La lettera, dal tuo CV',
    text: 'La scrive l\'AI, con il tono e la lunghezza che scegli. Tu la rileggi e la mandi.',
    shot: { boxed: true, src: letter, ratio: '1011 / 1566', alt: 'Una lettera di presentazione scritta dal CV, con l\'oggetto e il testo da rileggere' },
  },
  {
    title: 'I migliori sul telefono',
    text: 'Se vuoi, arrivano in una tua chat Telegram. Con le stelle gli insegni che cosa ti piace.',
    shot: { src: telegram, ratio: '780 / 660', alt: 'Un avviso su Telegram: l\'annuncio, lo stipendio e il punteggio, con i bottoni e le stelle' },
  },
];

/** A picture of the app, in its place before it arrives */
function Picture({ shot: { src, ratio, alt, boxed }, first }: { shot: Shot; first?: boolean }) {
  return (
    <Stack render={<Surface border={boxed ? undefined : 'all'} radius="m" overflow="hidden" />}>
      <AspectRatio ratio={ratio}><img src={src} alt={alt} loading={first ? 'eager' : 'lazy'} /></AspectRatio>
    </Stack>
  );
}

function Part({ id, title, text, children }: { id?: string; title: string; text?: ReactNode; children: ReactNode }) {
  return (
    <Stack rowGap="xl" render={<section id={id} />}>
      <Stack rowGap="m">
        <Title size="3" fluid lineHeight="s" wrap="balance" render={<h2 />}>{title}</Title>
        {text && <Text tone="muted" maxWidth="62ch" render={<p />}>{text}</Text>}
      </Stack>
      {children}
    </Stack>
  );
}

const Strong = ({ children }: { children: ReactNode }) => <Text weight="semibold" render={<strong />}>{children}</Text>;
const Out = ({ href, children }: { href: string; children: ReactNode }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>;

/** The project's page: what Job Radar is, the demo, the installers. `system`: the visitor's, for the right one */
export function Page({ release, system }: { release: Release | null; system: System | 'phone' | null }) {
  const wide = useBreakpoints('small');
  const demo = <ButtonLink size="l" variant="primary" href="demo.html">Provala subito</ButtonLink>;
  return (
    <Stack hAlign="safe center" hPadding={wide ? 'l' : 'm'}>
      <Stack fullWidth maxWidth="1080px" rowGap={wide ? '4xl' : '3xl'} vPadding={['m', 'xl']}>
        <Stack direction="row" hAlign="space-between" vAlign="center" columnGap="m" render={<header />}>
          <Stack direction="row" vAlign="center" columnGap="s">
            <img src="icon.svg" alt="" width={32} height={32} />
            <Text weight="semibold">Job Radar</Text>
          </Stack>
          <ButtonLink size="s" variant="flat" addon={<Icon d={ICON.external} />} href={REPO} target="_blank" rel="noreferrer">GitHub</ButtonLink>
        </Stack>

        <Stack rowGap={wide ? '4xl' : '3xl'} render={<main />}>
          <Stack rowGap="xl" hAlign="safe center">
            <Title size="display" fluid align="center" lineHeight="s" wrap="balance" maxWidth="18ch" render={<h1 />}>Gli annunci di lavoro giusti, non tutti</Title>
            <Text size="l" tone="muted" align="center" wrap="balance" maxWidth="56ch" render={<p />}>
              Job Radar legge ogni giorno gli annunci nuovi della tua zona, li confronta con il tuo CV e ti dice quali meritano il tuo tempo, e perché.
            </Text>
            <Stack rowGap="m" hAlign="safe center">
              <Stack direction="row" wrap columnGap="m" rowGap="m" hAlign="safe center">
                {demo}
                {system !== 'phone' && <ButtonLink size="l" variant="secondary" addon={<Icon d={ICON.download} />} href="#scarica">Scarica</ButtonLink>}
              </Stack>
              <Text size="s" tone="muted" align="center" wrap="balance" maxWidth="56ch" render={<p />}>
                La prova si apre qui: non installi niente e non serve registrarsi. Job&nbsp;Radar poi è gratis e si installa su un computer, Windows, Mac o Linux.
              </Text>
            </Stack>
            <Stack fullWidth maxWidth={wide ? undefined : '320px'} render={<a href="demo.html" aria-label="Apri la demo" />}><Picture shot={wide ? JOBS : MOBILE} first /></Stack>
          </Stack>

          <Part title="Di ogni annuncio, quello che conta"
            text="Un punteggio da 0 a 100 sul tuo CV, con i motivi e le cose a cui stare attenti. Poi lo stipendio, la lettera, l'avviso sul telefono.">
            <Masonry gap={wide ? '2xl' : 'xl'} breakpointCols={{ default: 1, 640: 2 }}>
              {FEATURES.map((f) => (
                <Masonry.Item key={f.title}>
                  <Stack rowGap="m">
                    <Title size="5" lineHeight="s" render={<h3 />}>{f.title}</Title>
                    <Text tone="muted" render={<p />}>{f.text}</Text>
                    <Picture shot={f.shot} />
                  </Stack>
                </Masonry.Item>
              ))}
              {/* Under the letter, the shorter of the two columns */}
              <Masonry.Item>
                <Stack rowGap="l" hAlign="start">
                  <Stack rowGap="m">
                    <Title size="5" lineHeight="s" render={<h3 />}>Il resto, provalo</Title>
                    <Text tone="muted" render={<p />}>Salva un annuncio, nascondine un altro, guarda come cresce uno stipendio: è tutto inventato, non rompi niente.</Text>
                  </Stack>
                  {demo}
                </Stack>
              </Masonry.Item>
            </Masonry>
          </Part>

          <Part title="Il tuo CV resta sul tuo computer" text="Anche i voti e il profilo. A chi ha scritto il programma non arriva niente. Esce solo quello che serve a cercare. Le cose principali:">
            <Bullets size="m" items={[
              <><Strong>I mestieri e le città che cerchi</Strong> vanno ai siti di annunci: freehire, e Jooble, Adzuna, LinkedIn o ClicLavoro Veneto se li accendi.</>,
              <><Strong>Gli indirizzi</Strong> vanno a OpenStreetMap per metterli sulla mappa: il tuo solo finché non viene trovato.</>,
              <><Strong>Gli annunci migliori e i promemoria</Strong>, colloqui compresi, vanno alla tua chat Telegram, se la colleghi.</>,
              <><Strong>Il CV e il profilo</Strong> escono solo se al posto dell&apos;AI sul computer ne scegli una su internet, Claude o DeepSeek: allora li legge lei, e si paga a consumo. Su Telegram ne va una parte solo se lo chiedi tu.</>,
            ]} />
            <Text render={<p />}>
              <Out href={`${REPO}/blob/main/docs/privacy.md`}>Tutto quello che esce, voce per voce (in inglese)</Out>. Il programma è open source:{' '}
              <Out href={REPO}>il codice lo può leggere chiunque</Out>.
            </Text>
          </Part>

          <Part id="scarica" title="Scarica Job Radar" text={system === 'phone'
            ? 'Si installa su un computer: apri questa pagina da lì. Dal telefono puoi provare la demo.'
            : undefined}>
            <Grid filling="fit" colMinWidth="18rem" columnGap="xl" rowGap="xl">
              <Grid.Item>
                <Stack rowGap="m">
                  <Title size="5" lineHeight="s" render={<h3 />}>Va bene se hai</Title>
                  <Bullets size="m" items={[
                    'Un computer con Windows 10 o 11, un Mac con chip Apple, oppure Linux.',
                    'Circa 15 GB liberi, soprattutto per l\'AI.',
                    'Meglio con una scheda video da 8 GB. Senza, l\'AI è molto più lenta: ce n\'è una più leggera, oppure puoi farne a meno e cercare senza punteggi.',
                  ]} />
                </Stack>
              </Grid.Item>
              <Grid.Item>
                <Stack rowGap="m">
                  <Title size="5" lineHeight="s" render={<h3 />}>Come si fa</Title>
                  <Steps size="m" steps={[
                    `Scarica il file e aprilo. Windows e Mac all'inizio lo bloccano: è normale${system === 'phone' ? '.' : ', qui sotto c\'è cosa premere.'}`,
                    'Scrivi un nome, la tua città e i lavori che cerchi, poi aggiungi il CV in PDF.',
                    'Per i punteggi serve l\'AI: Job Radar propone quella adatta al tuo computer e la scarichi da lì, da 3 a 7 GB.',
                  ]} />
                </Stack>
              </Grid.Item>
            </Grid>
            {system === 'phone' ? <Stack direction="row">{demo}</Stack> : (
              <>
                <Grid filling="fit" colMinWidth="16rem" columnGap="m" rowGap="m">
                  {SYSTEMS.map((s) => (
                    <Grid.Item key={s.id}>
                      <Stack rowGap="l" fullHeight hAlign="start" render={<Surface border="all" color={1} radius="m" hPadding="l" vPadding="l" />}>
                        <Stack rowGap="m">
                          <Title size="5" lineHeight="s" render={<h3 />}>{s.name}</Title>
                          <Text size="s" tone="muted" render={<p />}>{s.needs}</Text>
                        </Stack>
                        {s.files.map((f, i) => {
                          const { href, size } = fileOf(release, f.end);
                          return (
                            <Stack key={f.end} direction="row" wrap vAlign="center" columnGap="s" rowGap="m">
                              <ButtonLink variant={s.id === system && i === 0 ? 'primary' : 'secondary'} addon={<Icon d={ICON.download} />} href={href}>{f.label}</ButtonLink>
                              {size && <Text size="s" tone="muted">{size}</Text>}
                            </Stack>
                          );
                        })}
                      </Stack>
                    </Grid.Item>
                  ))}
                </Grid>
                <Accordion multiple defaultValue={system && system !== 'linux' ? [system] : []}>
                  <Accordion.Item value="windows" border="all" trigger="Windows dice che il file è poco sicuro">
                    <Stack rowGap="m">
                      <Text maxWidth="70ch" render={<p />}>Succede perché Job Radar non ha ancora la firma, un certificato che si paga.</Text>
                      <Text maxWidth="70ch" render={<p />}>In Edge, nell&apos;elenco dei download: «…» accanto al file, «Mantieni», la freccia accanto a «Elimina», «Conserva comunque».</Text>
                      <Text maxWidth="70ch" render={<p />}>Se quando lo apri compare una finestra blu: «Ulteriori informazioni», poi «Esegui comunque».</Text>
                    </Stack>
                  </Accordion.Item>
                  <Accordion.Item value="mac" border="all" trigger="Il Mac non lo apre">
                    <Text render={<p />}>È per lo stesso motivo: manca la firma. Vai in Impostazioni di Sistema → Privacy e sicurezza e premi «Apri comunque».</Text>
                  </Accordion.Item>
                  <Accordion.Item value="help" border="all" trigger="Qualcosa non va">
                    <Text render={<p />}><Out href={`${REPO}/issues/new?template=install.yml`}>Raccontalo su GitHub</Out>, senza CV né indirizzi: quello che scrivi lì è pubblico.</Text>
                  </Accordion.Item>
                </Accordion>
              </>
            )}
          </Part>
        </Stack>

        <Stack rowGap="m" render={<Surface render={<footer />} border="top" vPadding={['l', 0]} />}>
          <Text size="s" render={<p />}>
            Disegnato con <Out href="https://viraui.dev">ViraUI</Out>, il design system di <Out href="https://astorinomattia.com">Mattia Astorino</Out>.
          </Text>
          <Text size="s" tone="muted" render={<p />}>
            <Out href={`${REPO}/blob/main/docs/README.md`}>Documentazione (in inglese)</Out> · <Out href="licenses.txt">Licenze</Out> ·{' '}
            <Out href="https://ko-fi.com/notsosnake">Offri un caffè</Out>
          </Text>
          <Text size="s" tone="muted" render={<p />}>Persone, annunci e aziende nelle immagini sono inventati. Questa pagina non ha cookie né statistiche.</Text>
        </Stack>
      </Stack>
    </Stack>
  );
}
