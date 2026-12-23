import { useCallback, useEffect, useState } from 'react';
import { Button, ButtonLink, Stack, Surface } from '@viraui/react';
import { api, type PlaceCheck as Check, type PlaceReport } from '../api.ts';
import { CopyButton } from '../components/CopyButton.tsx';
import { Folded } from '../components/Folded.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { NumbersTable } from '../components/NumbersTable.tsx';
import { Hint, Row, Section, Strong, Words } from '../components/Section.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { clock } from '../lib/format.ts';
import {
  cell, CLOSED_KEPT, HOME_POINT_HINT, HOME_POINT_LABEL, NUMBER_ROWS, NUMBERS_SCOPE, numbersText, townSourcesText, usedLine, usedMapUrl, wrongLine,
} from '../lib/placeReport.ts';

// Stato → the cases reported with «Posizione sbagliata?», each with what the app used, in view while some are still
// to look at; and, folded under «Per chi segnala problemi» (#160), how often a workplace, its km or its bus time are
// missing or a guess (#110), the numbers to paste on GitHub. Loaded when Stato opens.

const NUMBERS_TITLE = 'Per chi segnala problemi: distanze e posizioni';

const day = (iso: string) => `${new Date(iso).toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })} alle ${clock(iso)}`;

function ReportItem({ r, showProfile, onClose }: { r: PlaceReport; showProfile: boolean; onClose: () => Promise<void> }) {
  const { busy, msg, run } = useAction();
  const map = usedMapUrl(r);
  return (
    <Stack rowGap="m" render={<Surface border="all" radius="m" hPadding="m" vPadding="m" render={<li />} />}>
      <Words>
        <Strong>{r.title}</Strong>
        {[r.company, r.location].filter(Boolean).map((t) => ` · ${t}`).join('')}
      </Words>
      <Hint>
        {day(r.createdAt)}{showProfile ? ` · ${r.profileName}` : ''} · non torna: {wrongLine(r.wrong).toLowerCase()}
      </Hint>
      <Words>L'app usava: {usedLine(r)}</Words>
      {r.rightAddress && <Words>Indirizzo giusto: {r.rightAddress}</Words>}
      {r.note && <Words>«{r.note}»</Words>}
      <Row>
        {map && (
          <ButtonLink size="s" variant="secondary" addon={<Icon d={ICON.map} />} href={map} target="_blank" rel="noreferrer">Punto usato sulla mappa</ButtonLink>
        )}
        <Button size="s" variant="secondary" addon={<Icon d={ICON.check} />} disabled={busy} onClick={() => void run(onClose)}>
          Vista
        </Button>
      </Row>
      <StatusText msg={msg} />
    </Stack>
  );
}

export function PlaceCheck() {
  const [data, setData] = useState<Check>();
  const [error, setError] = useState<string>();
  const load = useCallback(async () => {
    try {
      setData(await api.placeCheck());
      setError(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (error) return <Section title="Distanze e posizioni" level={3}><Words color="var(--bad)">{error}</Words></Section>;
  // Its place from the start, or what is under it would move when the numbers come
  if (!data) return <Section><Folded title={NUMBERS_TITLE}><Hint>Caricamento…</Hint></Folded></Section>;
  const many = data.profiles.length > 1;
  // The bus rows only when some profile goes by bus with the timetables imported
  const rows = NUMBER_ROWS.filter((r) => data.profiles.some((n) => r.value(n) !== null));
  return (
    <>
      {data.reports.length > 0 && (
        <Section title="Segnalazioni «Posizione sbagliata?»" level={3}>
          <Stack rowGap="m" hPadding={[0, 0]} render={<ul />}>
            {data.reports.map((r) => (
              <ReportItem key={r.id} r={r} showProfile={many} onClose={async () => {
                await api.closePlaceReport(r.id);
                await load();
              }} />
            ))}
          </Stack>
        </Section>
      )}
      <Section>
        <Folded title={NUMBERS_TITLE}>
          {data.profiles.length > 0 && <Row><CopyButton text={numbersText(data.profiles)} label="Copia i numeri" size="s" /></Row>}
          <Hint>
            {NUMBERS_SCOPE}: quanti hanno la sede, i km e il tempo per arrivarci. «Copia i numeri» copia solo numeri, senza
            nomi né luoghi, da incollare su GitHub.
          </Hint>
          {data.profiles.length > 0 && (
            <NumbersTable columns={data.profiles.map((n) => ({ id: n.profileId, label: many ? n.name : 'Annunci' }))}
              rows={rows.map((r) => ({ label: r.label, sub: r.sub, values: data.profiles.map((n) => cell(r.value(n), r.of?.(n))) }))} />
          )}
          {data.profiles.map((n) => {
            const sources = townSourcesText(n.townWhy.sources);
            return sources && (
              <Hint key={`src-${n.profileId}`}>
                Solo il paese{many ? ` (${n.name})` : ''}, per fonte: {sources}.
              </Hint>
            );
          })}
          {data.profiles.map((n) => (
            <Hint key={n.profileId}>
              Casa{many ? ` di ${n.name}` : ''}: {HOME_POINT_LABEL[n.home]}.{HOME_POINT_HINT[n.home] && ` ${HOME_POINT_HINT[n.home]}`}
            </Hint>
          ))}

          {data.reports.length === 0 && (
            <Hint>
              Nessuna segnalazione «Posizione sbagliata?» da guardare. Si fanno da un annuncio aperto, sotto «Come arrivare».
            </Hint>
          )}
          {data.closed > 0 && <Hint>Segnalazioni già viste: {data.closed} ({CLOSED_KEPT}).</Hint>}
        </Folded>
      </Section>
    </>
  );
}
