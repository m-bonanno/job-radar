import { useCallback, useEffect, useState } from 'react';
import { Button, ButtonLink, Text } from '@viraui/react';
import { api, type PlaceCheck as Check, type PlaceReport } from '../api.ts';
import { CopyButton } from '../components/CopyButton.tsx';
import { Folded } from '../components/Folded.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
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
    <li className="place-item">
      <p className="small">
        <b>{r.title}</b>
        {[r.company, r.location].filter(Boolean).map((t) => ` · ${t}`).join('')}
      </p>
      <p className="muted small">
        {day(r.createdAt)}{showProfile ? ` · ${r.profileName}` : ''} · non torna: {wrongLine(r.wrong).toLowerCase()}
      </p>
      <p className="small">L'app usava: {usedLine(r)}</p>
      {r.rightAddress && <p className="small">Indirizzo giusto: {r.rightAddress}</p>}
      {r.note && <p className="small">«{r.note}»</p>}
      <div className="add-row">
        {map && (
          <ButtonLink variant="flat" addon={<Icon d={ICON.map} />} href={map} target="_blank" rel="noreferrer">Punto usato sulla mappa</ButtonLink>
        )}
        <Button variant="flat" addon={<Icon d={ICON.check} />} disabled={busy} onClick={() => void run(onClose)}>
          Vista
        </Button>
      </div>
      <StatusText msg={msg} />
    </li>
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

  if (error) return <div className="section"><h3>Distanze e posizioni</h3><p className="status-text bad">{error}</p></div>;
  // Its place from the start, or what is under it would move when the numbers come
  if (!data) return <div className="section"><Folded title={NUMBERS_TITLE}><Text tone="muted">Caricamento…</Text></Folded></div>;
  const many = data.profiles.length > 1;
  // The bus rows only when some profile goes by bus with the timetables imported
  const rows = NUMBER_ROWS.filter((r) => data.profiles.some((n) => r.value(n) !== null));
  const reports = (
    <ul className="place-list">
      {data.reports.map((r) => (
        <ReportItem key={r.id} r={r} showProfile={many} onClose={async () => {
          await api.closePlaceReport(r.id);
          await load();
        }} />
      ))}
    </ul>
  );

  return (
    <>
      {data.reports.length > 0 && (
        <div className="section place-check">
          <h3>Segnalazioni «Posizione sbagliata?»</h3>
          {reports}
        </div>
      )}
      <div className="section place-check">
        <Folded title={NUMBERS_TITLE}>
          {data.profiles.length > 0 && (
            <div className="add-row">
              <CopyButton text={numbersText(data.profiles)} label="Copia i numeri" variant="flat" />
            </div>
          )}
          <p className="muted small">
            {NUMBERS_SCOPE}: quanti hanno la sede, i km e il tempo per arrivarci. «Copia i numeri» copia solo numeri, senza
            nomi né luoghi, da incollare su GitHub.
          </p>
          {data.profiles.length > 0 && (
            <table className="recap">
              <thead>
                <tr>
                  <th scope="col"><span className="sr-only">Cosa</span></th>
                  {data.profiles.map((n) => <th key={n.profileId} scope="col">{many ? n.name : 'Annunci'}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.label} className={r.sub ? 'is-sub' : undefined}>
                    <th scope="row">{r.sub ? <><span aria-hidden>↳ </span><span className="sr-only">di cui: </span>{r.label}</> : r.label}</th>
                    {data.profiles.map((n) => <td key={n.profileId}>{cell(r.value(n), r.of?.(n))}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {data.profiles.map((n) => {
            const sources = townSourcesText(n.townWhy.sources);
            return sources && (
              <p key={`src-${n.profileId}`} className="muted small">
                Solo il paese{many ? ` (${n.name})` : ''}, per fonte: {sources}.
              </p>
            );
          })}
          {data.profiles.map((n) => (
            <p key={n.profileId} className="muted small">
              Casa{many ? ` di ${n.name}` : ''}: {HOME_POINT_LABEL[n.home]}.{HOME_POINT_HINT[n.home] && ` ${HOME_POINT_HINT[n.home]}`}
            </p>
          ))}

          {data.reports.length === 0 && (
            <p className="muted small">
              Nessuna segnalazione «Posizione sbagliata?» da guardare. Si fanno da un annuncio aperto, sotto «Come arrivare».
            </p>
          )}
          {data.closed > 0 && <p className="muted small">Segnalazioni già viste: {data.closed} ({CLOSED_KEPT}).</p>}
        </Folded>
      </div>
    </>
  );
}
