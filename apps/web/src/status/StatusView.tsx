import { balanceLine, limitLine, modelName, usageLine } from '../lib/cloudAi.ts';
import { useEffect, useState } from 'react';
import { Button } from '@viraui/react';
import { aiState } from '../../../../shared/activity.ts';
import { api, type Activity, type Profile, type Recap, type Status, type StatusProblem, type UpdateStatus } from '../api.ts';
import { CopyButton } from '../components/CopyButton.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { Loading, StatusText, TechDetails } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { SUPPORT_LINKS } from '../lib/constants.ts';
import { inAppWindow } from '../lib/desktopWindow.ts';
import { clock, plural, restartDay, timeAgo, timeUntil } from '../lib/format.ts';
import type { Go } from '../lib/sections.ts';
import {
  aiLine, allGoodFacts, allPaused, broken, failingSources, named, nowLines, RESTORE_GUIDE_URL, RESTORE_STEPS, sourcesLine, speedLine,
  type StatusLine, stepsLeft, telegramLine,
} from '../lib/statusPage.ts';
import { checkedText, type InstallView, updateView } from '../lib/updates.ts';
import { OpenFolder } from '../settings/DesktopApp.tsx';
import { PlaceCheck } from './PlaceCheck.tsx';

// «Stato»: the strip under the header says the most important thing in one line; this page says all of it.
// What is wrong and what is still to do (each with the way to where it is done), then what is happening now (live), the
// sources, what happened today and this week, the AI, Telegram, the copies, whether this is the newest Job Radar and
// the free limits; at the end the «Posizione sbagliata?» reports with the numbers for whoever reports problems
// (PlaceCheck), and how to support Job Radar. Each problem once (lib/statusPage.ts).

/** "oggi alle 0:01", "ieri alle 0:01", "il 5 dicembre alle 0:01" */
function past(iso: string): string {
  const d = new Date(iso);
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (d.toDateString() === new Date().toDateString()) return `oggi alle ${clock(iso)}`;
  if (d.toDateString() === yesterday.toDateString()) return `ieri alle ${clock(iso)}`;
  return `il ${d.toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })} alle ${clock(iso)}`;
}

/** A line of «Stato» with its dot, and the button to where its step is taken */
function Line({ line, go }: { line: StatusLine; go: Go }) {
  return (
    <p className="small">
      <span className={`dot ${line.tone}`} aria-hidden="true" /> {line.text}
      {line.action && (
        <>
          {' '}<button type="button" className="link" onClick={() => go(line.action!.tab, line.action!.section)}>{line.action.label}</button>
        </>
      )}
    </p>
  );
}

const RECAP_ROWS: { key: keyof Recap; label: string }[] = [
  { key: 'found', label: 'Annunci nuovi' },
  { key: 'filtered', label: 'Esclusi dal profilo (zone, parole da evitare)' },
  { key: 'evaluated', label: "Valutati dall'AI, tra quelli nuovi" },
  { key: 'good', label: 'Adatti o molto adatti, tra quelli nuovi' },
  { key: 'sent', label: 'Inviati su Telegram' },
];

function Meter({ label, used, max, hint, over }: { label: string; used: number; max: number; hint: string; over: string }) {
  const share = max > 0 ? used / max : 0;
  return (
    <div className="meter-row">
      <p className="small"><b>{label}:</b> {used} di {max}</p>
      <span className={`meter${share >= 0.8 ? ' warn' : ''}`} aria-hidden="true"><span style={{ width: `${Math.min(100, share * 100)}%` }} /></span>
      <p className={`small ${used >= max ? 'mid' : 'muted'}`}>{used >= max ? over : hint}</p>
    </div>
  );
}

/** «Aggiorna ora» in the desktop app: the button, then how it goes (the `update` event), or why it didn't work */
function Install({ view, releases }: { view: InstallView; releases: string }) {
  const { busy, msg, run } = useAction();
  return (
    <>
      <p className="small">Per aggiornare basta un clic: Job Radar scarica la nuova versione, si riavvia e tiene i tuoi dati.</p>
      {view.button && (
        <Button variant="primary" disabled={busy} onClick={() => void run(async () => {
          await api.installUpdate();
        })}>Aggiorna ora</Button>
      )}
      {view.percent !== null && (
        <div className="progress" role="progressbar" aria-label="Download della nuova versione" aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={view.percent}>
          <span style={{ width: `${view.percent}%` }} />
          <small>{view.percent}%</small>
        </div>
      )}
      <p className={`status-text small ${view.failed ? 'bad' : ''}`} role="status">
        {view.text}
        {view.download && (
          <> Riprova più tardi, oppure scarica la nuova versione dalla <a href={releases} target="_blank" rel="noreferrer">pagina delle versioni</a>.</>
        )}
      </p>
      <StatusText msg={msg} />
    </>
  );
}

/**
 * «Aggiornamenti»: the newest version, its notes, how to update this copy, and «Controlla adesso» (#261). In Stato,
 * and in the panel of «Nuova versione» in the header (`inPanel`: no section of the page, so no title and address of its own)
 */
export function Updates({ update, version, inPanel = false }: { update: UpdateStatus; version: string; inPanel?: boolean }) {
  const view = updateView(update, version);
  const check = useAction();
  return (
    <div className={inPanel ? 'updates-panel' : 'section'} id={inPanel ? undefined : 'aggiornamenti'}>
      {!inPanel && <h3>Aggiornamenti</h3>}
      <p className="small"><span className={`dot ${view.tone}`} aria-hidden="true" /> {view.text}</p>
      {view.notes && (
        <p className="small"><a href={view.notes.url} target="_blank" rel="noreferrer">{view.notes.label}</a></p>
      )}
      {view.command && (
        <div className="small">
          <p className="small">Come aggiornare: apri il terminale nella cartella di Job Radar e scrivi questo comando.</p>
          <span className="install-command">
            <code>{view.command}</code>
            <CopyButton text={view.command} label="Copia il comando" variant="flat" />
          </span>
        </div>
      )}
      {view.download && (
        <p className="small">
          La nuova versione si scarica dalla <a href={view.download} target="_blank" rel="noreferrer">pagina delle versioni</a>.
        </p>
      )}
      {view.install && <Install view={view.install} releases={update.howUrl} />}
      {view.guide && (
        <p className="small">
          Per aggiornare, segui la <a href={view.guide} target="_blank" rel="noreferrer">guida all'aggiornamento</a>.
        </p>
      )}
      {view.note && <p className="small muted">{view.note}</p>}
      {update.enabled && (
        <div className="add-row">
          <Button variant="secondary" addon={<Icon d={ICON.refresh} />} disabled={check.busy} onClick={() => void check.run(async () => checkedText(await api.checkUpdate()))}>
            {check.busy ? 'Controllo…' : 'Controlla adesso'}
          </Button>
          <StatusText msg={check.msg} />
        </div>
      )}
    </div>
  );
}

/** «Cosa non funziona»: each problem in plain words, the button to where it is fixed, the error as it came folded */
export function Problems({ problems, go }: { problems: StatusProblem[]; go: Go }) {
  return (
    <div className="problems" role="alert">
      <h3>Cosa non funziona</h3>
      <ul>
        {problems.map((p) => (
          <li key={p.text}>
            {p.text}
            {p.action && (
              <>
                {' '}<Button variant="secondary"
                  onClick={() => go(p.action!.section === 'aggiornamenti' ? 'status' : 'settings', p.action!.section)}>{p.action.label}</Button>
              </>
            )}
            {p.detail && <TechDetails text={p.detail} />}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** «Sostieni Job Radar»: it is free; the links open in the browser only when pressed */
export function Support() {
  const [sponsors, kofi] = SUPPORT_LINKS;
  return (
    <div className="section">
      <h3>Sostieni Job Radar</h3>
      <p className="small">
        Job Radar è gratuito e lo resta. Se ti è utile, puoi sostenerlo su{' '}
        <a href={sponsors.url} target="_blank" rel="noreferrer">{sponsors.label}</a> o su{' '}
        <a href={kofi.url} target="_blank" rel="noreferrer">{kofi.label}</a>, anche una volta sola, con PayPal o carta.
      </p>
    </div>
  );
}

export function StatusView(props: {
  status?: Status;
  /** Why the status didn't come, and asking for it again */
  error: string | undefined;
  onRetry: () => void;
  activity?: Activity;
  live: boolean;
  profile?: Profile;
  profilesCount: number;
  go: Go;
}) {
  const { status, activity, live, profile, profilesCount, go } = props;
  // While the page is open the "3 min fa" move on every half minute (the counters: ManageView)
  const [, tick] = useState(0);
  useEffect(() => {
    const time = window.setInterval(() => tick((n) => n + 1), 30_000);
    return () => window.clearInterval(time);
  }, []);
  if (!status) return <Loading error={props.error} onRetry={props.onRetry} />;

  const current = activity ?? status.activity;
  const { problems } = status;
  const ai = aiState(current.queue.phase, status.llm.healthy, status.llm.setup);
  const now = nowLines(current, live, ai, problems);
  const aiNow = aiLine(ai, problems, now);
  const sources = sourcesLine(status.sources, problems);
  const { today, week } = status.recent;
  const quietToday = today.found === 0 && today.evaluated === 0;
  const notify = profile?.notify;
  const desktop = status.desktop ? (inAppWindow() ? 'window' : 'elsewhere') : null;
  // A newer version is a step too, but nothing is broken: «Tutto funziona» still shows with it
  const { blocking, todo } = stepsLeft(status, activity, desktop);
  const telegram = telegramLine(status.telegram, profile);
  const lastSearch = status.sources.filter((s) => s.enabled && s.lastRunAt).map((s) => s.lastRunAt!).sort().at(-1) ?? null;
  const facts = allGoodFacts(lastSearch, ai, telegram.tone === 'good' && notify?.telegram !== false);
  const speed = speedLine(status.llm.msPerPosting);

  return (
    // «controlla in Stato» (App) goes to what says how the AI is: its section, or what is over it
    <section className="status" aria-labelledby="status-title" id={aiNow ? undefined : 'ai'}>
      {/* The page's name is on its tab already: the heading only for screen readers */}
      <h2 id="status-title" className="sr-only">Stato</h2>

      {problems.length > 0 && <Problems problems={problems} go={go} />}
      {todo.length > 0 && (
        // Steps still to take, not breakdowns: each with the way to where it is done
        <div className="steps">
          <h3>Da completare</h3>
          <ul>
            {todo.map((l) => (
              <li key={l.text}>
                {l.text}
                {l.action && (
                  <>
                    {' '}<Button variant="secondary" onClick={() => go(l.action!.tab, l.action!.section)}>{l.action.label}</Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {problems.length === 0 && blocking.length === 0 && ai !== 'down' && failingSources(status.sources).length === 0
        && allPaused(status.sources).length === 0 && (
        // The AI is a problem only after half an hour with postings waiting, a source after a day, and a pause ends by
        // itself: until then their lines say it. As visible as a problem would be (#248): the answer most visits come
        // for. Only the title is a live region: the facts line changes every 30 s («5 min fa», the AI at work) and would
        // be read out each time
        <div className="all-good">
          <p className="all-good-title" role="status"><span className="dot good" aria-hidden="true" /> Tutto funziona</p>
          {facts && <p className="small">{facts}</p>}
        </div>
      )}

      <div className="status-grid">
        <div className="status-col">
          {now.length > 0 && (
            <div className="section">
              <h3>Adesso</h3>
              <ul className="now-list">
                {now.map((l) => (
                  <li key={l.id} className={`now tone-${l.tone}`}>
                    <span className={`dot${l.pulse ? ' pulse' : ''}`} aria-hidden="true" />
                    <span className="now-text">{l.detail}</span>
                    {l.percent !== null && (
                      <span className="meter now-bar" aria-hidden="true"><span style={{ width: `${l.percent}%` }} /></span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {sources && (
            <div className="section">
              <div className="section-head">
                <h3>Fonti</h3>
                <Button size="s" variant="flat" onClick={() => go('settings', 'fonti')}>Vedi le fonti</Button>
              </div>
              <Line line={sources} go={go} />
            </div>
          )}

          <div className="section">
            <h3>Oggi e ultimi 7 giorni</h3>
            <table className="recap">
              <thead><tr><th scope="col"><span className="sr-only">Cosa</span></th><th scope="col">Oggi</th><th scope="col">7 giorni</th></tr></thead>
              <tbody>
                {RECAP_ROWS.map((r) => (
                  <tr key={r.key}><th scope="row">{r.label}</th><td>{today[r.key]}</td><td>{week[r.key]}</td></tr>
                ))}
              </tbody>
            </table>
            {quietToday && <p className="muted small">Ancora niente oggi.</p>}
            {profilesCount > 1 && <p className="muted small">Tutti i profili insieme.</p>}
          </div>

          {(ai !== 'setup' || status.cloudAi.length > 0) && (
            <div className="section" id={aiNow ? 'ai' : undefined}>
              <div className="section-head">
                <h3>AI</h3>
                {ai !== 'setup' && !speed.action && (
                  <Button size="s" variant="flat" onClick={() => go('settings', 'modello')}>Cambia modello</Button>
                )}
              </div>
              {aiNow && <Line line={aiNow} go={go} />}
              {ai !== 'setup' && (
                <>
                  {status.llm.model && <p className="small">Modello: {status.llm.model}</p>}
                  {/* Slow (over a minute a posting): said in amber, with the way to a lighter model (#248) */}
                  {speed.action ? <Line line={speed} go={go} /> : <p className="small muted">{speed.text}</p>}
                </>
              )}
              {status.cloudAi.length > 0 && (
                <>
                  <h4>AI su internet</h4>
                  <ul className="small">
                    {status.cloudAi.map((c) => (
                      <li key={c.profileId}>
                        {c.name}: {modelName(c.model)}{c.household ? ', con la chiave di casa' : ''}. {usageLine(c.month, c.total)}{' '}
                        {c.limit.monthly !== null && !(c.limit.reached && named(problems, c.name)) && (
                          <span className={c.limit.reached ? 'bad' : undefined}>{limitLine(c.limit, c.month.cost)}</span>
                        )}
                        {c.balance && !(c.balance.low && named(problems, 'credito DeepSeek')) && (
                          <> <span className={c.balance.low ? 'bad' : undefined}>{balanceLine(c.balance)}</span></>
                        )}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
        </div>

        <div className="status-col">
          <div className="section">
            <h3>Telegram</h3>
            {/* Not «Collegato» under a problem that says it isn't; where the alerts still have to go is another matter */}
            {!(broken(problems, 'telegram') && telegram.tone === 'good') && <Line line={telegram} go={go} />}
            {status.telegram.token && profile && notify && (notify.telegram ? (
              <>
                <p className="small">
                  {notify.digestHour !== undefined
                    ? `Un riepilogo al giorno alle ${notify.digestHour}`
                    : `Un messaggio per ogni annuncio da ${notify.minScore} in su`}
                  {notify.brief ? ' · messaggi essenziali' : ''}
                </p>
                <p className="small muted">Ogni lunedì alle {notify.digestHour ?? 9} arriva il riepilogo della settimana.</p>
              </>
            ) : (
              <p className="small muted">
                Avvisi spenti per {profile.name}:{' '}
                <button type="button" className="link" onClick={() => go('profile', 'avvisi')}>si accendono nel Profilo</button>.
              </p>
            ))}
            {status.telegram.buttonsNote && <p className="small mid">{status.telegram.buttonsNote}</p>}
          </div>

          <div className="section" id="copie">
            <h3>Copie di sicurezza</h3>
            <p className="small">
              {status.backup.lastAt
                ? `Ultima copia: ${past(status.backup.lastAt)} · ${plural(status.backup.count, 'copia', 'copie')}, nella cartella dei dati (data/backups)`
                : 'Ancora nessuna copia: la prima si fa poco dopo l\'avvio.'}
            </p>
            <p className="small muted">Ogni tanto copiale su una chiavetta: se il disco si rompe, restano quelle.</p>
            {/* Going back to one (#248): the steps in a few words, the exact ones in the guide */}
            <p className="small">
              {RESTORE_STEPS} Segui la{' '}
              <a href={RESTORE_GUIDE_URL} target="_blank" rel="noreferrer">guida al ripristino</a> (in inglese).
            </p>
            {status.desktop && inAppWindow() && <OpenFolder folder="backups" />}
          </div>

          <Updates update={status.update} version={status.version} />

          {(status.usage.brave || status.usage.adzuna) && (
            <div className="section">
              <h3>Limiti gratuiti</h3>
              {status.usage.brave && (
                <Meter label="Brave Search, ricerche questa settimana" used={status.usage.brave.week} max={status.usage.brave.weekly}
                  hint={`Ripartono ${restartDay(status.usage.brave.resetAt)} alle 0:00, tra ${timeUntil(status.usage.brave.resetAt)}. Servono per le informazioni sulle aziende. Questo mese: ${status.usage.brave.used} di ${status.usage.brave.max}, distribuite sulle settimane.`}
                  over={`Finite per questa settimana: fino a ${restartDay(status.usage.brave.resetAt)} (tra ${timeUntil(status.usage.brave.resetAt)}) le aziende si cercano solo sul loro sito e su Wikipedia.`} />
              )}
              {status.usage.adzuna && (
                <Meter label="Adzuna, ricerche oggi" used={status.usage.adzuna.used} max={status.usage.adzuna.max}
                  hint={`Ripartono da zero a mezzanotte, tra ${timeUntil(status.usage.adzuna.resetAt)}.`}
                  over={`Finite per oggi: Adzuna riprende a mezzanotte, tra ${timeUntil(status.usage.adzuna.resetAt)}.`} />
              )}
            </div>
          )}
        </div>
      </div>

      <PlaceCheck />

      <Support />
    </section>
  );
}
