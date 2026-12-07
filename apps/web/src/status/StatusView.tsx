import { balanceLine, limitLine, modelName, usageLine } from '../lib/cloudAi.ts';
import { useEffect, useState } from 'react';
import { activityLines, aiState } from '../../../../shared/activity.ts';
import {
  api, type Activity, type Profile, type Recap, type SourceHealth, type SourceId, type SourceStatus, type Status, type StatusProblem,
  type UpdateStatus,
} from '../api.ts';
import { CopyButton } from '../components/CopyButton.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { StatusText, TechDetails } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { SOURCE_LABEL, skippedText, SUPPORT_LINKS } from '../lib/constants.ts';
import { inAppWindow } from '../lib/desktopWindow.ts';
import { clock, plural, restartDay, timeAgo, timeUntil } from '../lib/format.ts';
import type { Go } from '../lib/sections.ts';
import {
  aiLine, allGoodFacts, RESTORE_GUIDE_URL, RESTORE_STEPS, speedLine, steps, telegramLine, updateStep, type StatusLine,
} from '../lib/statusPage.ts';
import { checkedText, type InstallView, newerVersion, updateView } from '../lib/updates.ts';
import { OpenFolder } from '../settings/DesktopApp.tsx';
import { PlaceCheck } from './PlaceCheck.tsx';

// «Stato»: the strip under the header says the most important thing in one line; this page says all of it.
// What is wrong and what is still to do (each with the way to where it is done), then what is happening now (live),
// what happened today and this week, each source, the AI, Telegram, the copies, whether this is the newest Job Radar
// and the free limits; at the end the «Posizione sbagliata?» reports with the numbers for whoever reports problems
// (PlaceCheck), and how to support Job Radar.

/** "alle 13:17", "domani alle 10:20", "il 5 dicembre alle 9:00" */
function when(iso: string): string {
  const d = new Date(iso);
  const day = (x: Date) => x.toDateString();
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (day(d) === day(new Date())) return `alle ${clock(iso)}`;
  if (day(d) === day(tomorrow)) return `domani alle ${clock(iso)}`;
  return `il ${d.toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })} alle ${clock(iso)}`;
}

/** "oggi alle 0:01", "ieri alle 0:01", "il 5 dicembre alle 0:01" */
function past(iso: string): string {
  const d = new Date(iso);
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (d.toDateString() === new Date().toDateString()) return `oggi alle ${clock(iso)}`;
  if (d.toDateString() === yesterday.toDateString()) return `ieri alle ${clock(iso)}`;
  return `il ${d.toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })} alle ${clock(iso)}`;
}

/** "ogni ora", "ogni 4 ore", "una volta al giorno", "ogni 30 min" */
function every(minutes: number): string {
  if (minutes >= 24 * 60) return 'una volta al giorno';
  if (minutes >= 120) return `ogni ${Math.round(minutes / 60)} ore`;
  if (minutes >= 60) return 'ogni ora';
  return `ogni ${minutes} min`;
}

const STATE_DOT: Record<SourceHealth['state'], string> = {
  off: '', nokey: '', searching: 'mid', paused: 'mid', partial: 'mid', failing: 'bad', ok: 'good',
};
/** The note's colour: amber for a pause or a partial run, red for a source that fails */
const NOTE_TONE: Partial<Record<SourceHealth['state'], string>> = { paused: 'mid', partial: 'mid', failing: 'bad' };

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

function SourceRow({ s, busy, onPoll, go }: { s: SourceStatus; busy: boolean; onPoll: () => void; go: Go }) {
  const { state, label, note } = s.health;
  // Whether a source is worth keeping on: the postings it brought lately that fit, not how many it finds
  const fits = `Adatti negli ultimi 7 giorni: ${s.fitsWeek}`;
  // A source searching now says so in its label («Sta cercando…»); one switched off only when it brought some
  const settings = state === 'off' || state === 'nokey';
  const facts = state === 'searching' ? fits
    : settings ? (s.fitsWeek ? `${fits}.` : '')
    : s.lastRunAt
      ? `${fits} · ultima ricerca ${timeAgo(s.lastRunAt)}`
        + `${s.nextRunAt ? ` · prossima ${when(s.nextRunAt)}` : ''} (${every(s.pollMinutes)})`
      : `Non ha ancora cercato${s.nextRunAt ? `: parte ${when(s.nextRunAt)}` : ''}.`;
  return (
    <li className="source">
      <div className="source-main">
        <b>{s.label}</b>
        <span className={`dot ${STATE_DOT[state]}`} aria-hidden="true" />
        <span className="small">{label}</span>
      </div>
      {settings && (
        // The label beside the name already says off or without its key: here the way to change it, the same words
        // for every source (#248)
        <p className="small source-facts">
          <button type="button" className="link" onClick={() => go('settings', 'fonti')}>
            {state === 'off' ? 'Si accende in Impostazioni' : 'La chiave si mette in Impostazioni'}
          </button>
        </p>
      )}
      {facts && <p className="muted small source-facts">{facts}</p>}
      {note && (
        <div className={`source-note ${NOTE_TONE[state] ?? ''} small`}>
          <p>{note}</p>
          {(state === 'partial' || state === 'failing') && s.lastError && (
            <details>
              <summary>Dettagli tecnici</summary>
              <code>{s.lastError}</code>
            </details>
          )}
        </div>
      )}
      <button type="button" className="btn ghost icon-only" disabled={busy || !s.enabled || s.running}
        aria-label={`Cerca ora su ${s.label}`} title={`Cerca ora su ${s.label}`} onClick={onPoll}>
        <Icon d={ICON.refresh} />
      </button>
    </li>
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
        <button type="button" className="btn primary" disabled={busy} onClick={() => void run(async () => {
          await api.installUpdate();
        })}>Aggiorna ora</button>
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
 * and in the panel of the button next to the logo (`inPanel`: no section of the page, so no address of its own)
 */
export function Updates({ update, version, inPanel = false }: { update: UpdateStatus; version: string; inPanel?: boolean }) {
  const view = updateView(update, version);
  const check = useAction();
  return (
    <div className={inPanel ? 'updates-panel' : 'section'} id={inPanel ? undefined : 'aggiornamenti'}>
      <h3>Aggiornamenti</h3>
      <p className="small"><span className={`dot ${view.tone}`} aria-hidden="true" /> {view.text}</p>
      {view.notes && (
        <p className="small"><a href={view.notes.url} target="_blank" rel="noreferrer">{view.notes.label}</a></p>
      )}
      {view.command && (
        <div className="small">
          <p className="small">Come aggiornare: apri il terminale nella cartella di Job Radar e scrivi questo comando.</p>
          <span className="install-command">
            <code>{view.command}</code>
            <CopyButton text={view.command} label="Copia il comando" className="ghost" />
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
          <button type="button" className="btn" disabled={check.busy} onClick={() => void check.run(async () => checkedText(await api.checkUpdate()))}>
            <Icon d={ICON.refresh} /> {check.busy ? 'Controllo…' : 'Controlla adesso'}
          </button>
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
                {' '}<button type="button" className="btn" onClick={() => go('settings', p.action!.section)}>{p.action.label}</button>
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
  activity?: Activity;
  live: boolean;
  profile?: Profile;
  profilesCount: number;
  onRefresh: () => void;
  go: Go;
}) {
  const { status, activity, live, profile, profilesCount, onRefresh, go } = props;
  const { busy, msg, run } = useAction();
  // While the page is open: the counters every minute, the "3 min fa" every half minute
  const [, tick] = useState(0);
  useEffect(() => {
    const data = window.setInterval(onRefresh, 60_000);
    const time = window.setInterval(() => tick((n) => n + 1), 30_000);
    return () => {
      window.clearInterval(data);
      window.clearInterval(time);
    };
  }, [onRefresh]);
  if (!status) return <p className="empty">Caricamento…</p>;

  const poll = (source?: SourceId) => run(async () => {
    const { started, skipped } = await api.poll(source);
    onRefresh();
    const names = started.map((id) => SOURCE_LABEL[id] ?? id).join(', ');
    const head = started.length ? `Ricerca avviata: ${names}.` : skipped.length ? 'Nessuna ricerca avviata.' : 'Nessuna fonte attiva da avviare.';
    return [head, skippedText(skipped)].filter(Boolean).join(' ');
  });

  const current = activity ?? status.activity;
  const setup = status.llm.setup;
  const now = activityLines(current, live, SOURCE_LABEL, clock, setup);
  const { today, week } = status.recent;
  const quietToday = today.found === 0 && today.evaluated === 0;
  const notify = profile?.notify;
  const ai = aiState(current.queue.phase, status.llm.healthy, setup);
  const aiNow = aiLine(ai, setup);
  const desktop = status.desktop ? (inAppWindow() ? 'window' : 'elsewhere') : null;
  const blocking = steps(ai, setup, status.sources.some((s) => s.enabled), status.weakPassword, desktop);
  // A newer version is a step too, but nothing is broken: «Tutto funziona» still shows with it
  const update = updateStep(newerVersion(status.update));
  const todo = update ? [...blocking, update] : blocking;
  const telegram = telegramLine(status.telegram, profile);
  const lastSearch = status.sources.filter((s) => s.enabled && s.lastRunAt).map((s) => s.lastRunAt!).sort().at(-1) ?? null;
  const facts = allGoodFacts(lastSearch, ai, telegram.tone === 'good');
  const speed = speedLine(status.llm.msPerPosting);

  return (
    <section className="status" aria-labelledby="status-title">
      {/* The page's name is on its tab already: the heading only for screen readers */}
      <h2 id="status-title" className="sr-only">Stato</h2>

      {status.problems.length > 0 && <Problems problems={status.problems} go={go} />}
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
                    {' '}<button type="button" className="btn" onClick={() => go(l.action!.tab, l.action!.section)}>{l.action.label}</button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {status.problems.length === 0 && blocking.length === 0 && ai !== 'down' && (
        // The AI is a problem only after half an hour with postings waiting; until then its section says it. As visible
        // as a problem would be (#248): the answer most visits come for. Only the title is a live region: the facts
        // line changes every 30 s («5 min fa», the AI at work) and would be read out each time
        <div className="all-good">
          <p className="all-good-title" role="status"><span className="dot good" aria-hidden="true" /> Tutto funziona</p>
          {facts && <p className="small">{facts}</p>}
        </div>
      )}

      <div className="status-grid">
        <div className="status-col">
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
            {quietToday && (
              <p className="muted small">
                Ancora niente oggi{status.activity.nextSearchAt ? `: la prossima ricerca è ${when(status.activity.nextSearchAt)}` : ''}.
              </p>
            )}
            {profilesCount > 1 && <p className="muted small">Tutti i profili insieme.</p>}
          </div>

          <div className="section">
            <div className="section-head">
              <h3>Fonti</h3>
              <button type="button" className="btn ghost" disabled={busy} onClick={() => void poll()}>
                <Icon d={ICON.refresh} /> Cerca ora
              </button>
            </div>
            <StatusText msg={msg} />
            <ul className="sources">
              {status.sources.map((s) => <SourceRow key={s.id} s={s} busy={busy} onPoll={() => void poll(s.id)} go={go} />)}
            </ul>
          </div>
        </div>

        <div className="status-col">
          <div className="section">
            <h3>AI</h3>
            <Line line={aiNow} go={go} />
            {status.llm.model && <p className="small">Modello: {status.llm.model}</p>}
            {ai !== 'setup' && (
              <>
                {/* Slow (over a minute a posting): said in amber, with the way to a lighter model (#248) */}
                {speed.action ? <Line line={speed} go={go} /> : <p className="small muted">{speed.text}</p>}
                {!speed.action && (
                  <div>
                    <button type="button" className="btn ghost" onClick={() => go('settings', 'modello')}>Cambia modello in Impostazioni</button>
                  </div>
                )}
              </>
            )}
            {status.cloudAi.length > 0 && (
              <>
                <h4>AI su internet</h4>
                <ul className="small">
                  {status.cloudAi.map((c) => (
                    <li key={c.profileId}>
                      {c.name}: {modelName(c.model)}{c.household ? ', con la chiave di casa' : ''}. {usageLine(c.month, c.total)}{' '}
                      {c.limit.monthly !== null && <span className={c.limit.reached ? 'bad' : undefined}>{limitLine(c.limit, c.month.cost)}</span>}
                      {c.balance && <> <span className={c.balance.low ? 'bad' : undefined}>{balanceLine(c.balance)}</span></>}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>

          <div className="section">
            <h3>Telegram</h3>
            <Line line={telegram} go={go} />
            {profile && notify && (notify.telegram ? (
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
