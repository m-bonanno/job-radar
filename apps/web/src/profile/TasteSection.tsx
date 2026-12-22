import { useEffect, useState } from 'react';
import { Button } from '@viraui/react';
import { RELEARN_EVERY, TASTE_LIMITS } from '../../../../shared/rules.ts';
import { api, type Taste, type TasteSummary } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useCloudAi } from '../hooks/useCloudAi.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { useDirty } from '../lib/dirty.ts';
import { tasteHint } from '../lib/privacyHints.ts';
import { relearnOptions, SAVES_NOW } from '../lib/profileForm.ts';
import { agreementView, examplesText, fromLines, isEmptyTaste, NO_TASTE, tasteStatus, toLines } from '../lib/rating.ts';
import { Columns } from './Columns.tsx';

/** «Quanto l'AI ti capisce»: whether the scores agree with the stars, and whether that got better */
export function AgreementBox({ view }: { view: ReturnType<typeof agreementView> }) {
  return (
    <div className="taste-agreement">
      <h3>Quanto l&apos;AI ti capisce</h3>
      {view.share && <p className="agreement-share">{view.share}</p>}
      <p className="hint">{view.text}</p>
      {view.before && <p className="hint">{view.before}</p>}
    </div>
  );
}

const LISTS: { key: keyof TasteSummary; title: string; hint: string }[] = [
  { key: 'likes', title: 'Ti piace', hint: 'es. Lavoro d’ufficio vicino a casa' },
  { key: 'dislikes', title: 'Non ti piace', hint: 'es. Turni nel weekend' },
  { key: 'dealBreakers', title: 'Da evitare sempre', hint: 'es. Contratti a chiamata' },
];

/**
 * Profilo, «Cosa l'AI ha imparato dai tuoi voti»: the summary the AI wrote from the stars and the postings hidden (what
 * it uses to fine-tune the scores), to correct or start over, and how often it is written again. Everything in it
 * saves on its own, apart from «Salva»: the summary here, how often through `onEvery` (the profile's relearnEvery).
 */
export function TasteSection({ profileId, every, onEvery, version, onDirty }: {
  profileId: string;
  /** «Impara dai tuoi voti», as saved (undefined: the default) */
  every: number | undefined;
  /** Saves a new choice at once (undefined: back to the default) */
  onEvery: (n: number | undefined) => Promise<void>;
  /** Bumped when the ratings or the summary change (live event): read again */
  version: number;
  /** «Correggi» has edits not saved yet: Profilo's index says so */
  onDirty?: (dirty: boolean) => void;
}) {
  const cloud = useCloudAi(profileId);
  const [taste, setTaste] = useState<Taste>();
  const [loadError, setLoadError] = useState<string>();
  useEffect(() => {
    let stale = false;
    api.taste(profileId).then((t) => {
      if (!stale) {
        setTaste(t);
        setLoadError(undefined);
      }
    }, (err: unknown) => {
      if (!stale) setLoadError(err instanceof Error ? err.message : String(err));
    });
    return () => {
      stale = true;
    };
  }, [profileId, version]);

  // Correcting: one text box per list, one item a line
  const [editing, setEditing] = useState<Record<keyof TasteSummary, string> | null>(null);
  const editButton = useReturnFocus(editing !== null);
  const startEdit = () => {
    const s = taste?.summary ?? NO_TASTE;
    setEditing({ likes: toLines(s.likes), dislikes: toLines(s.dislikes), dealBreakers: toLines(s.dealBreakers) });
  };
  const edited: TasteSummary | null = editing && {
    likes: fromLines(editing.likes), dislikes: fromLines(editing.dislikes), dealBreakers: fromLines(editing.dealBreakers),
  };
  const dirty = edited !== null && JSON.stringify(edited) !== JSON.stringify(taste?.summary ?? NO_TASTE);
  useDirty(`taste:${profileId}`, dirty);
  useEffect(() => onDirty?.(dirty), [dirty, onDirty]);
  const save = useAction(6000);
  const reset = useAction(6000);
  const relearn = useAction(6000);
  const [confirmReset, setConfirmReset] = useState(false);
  const resetButton = useReturnFocus(confirmReset);

  const n = every ?? RELEARN_EVERY;
  const summary = taste?.summary ?? null;

  return (
    <div className="section" id="gusti">
      <h2>Cosa l&apos;AI ha imparato dai tuoi voti</h2>
      <p className="hint">{tasteHint(cloud)} {SAVES_NOW}</p>
      {loadError && <p className="status-text bad" role="alert">{loadError}</p>}
      {taste && <p className="taste-status" role="status">{tasteStatus(taste, n)}</p>}

      {editing ? (
        <div className="stack">
          <Columns colMinWidth="15rem">
            {LISTS.map(({ key, title, hint }) => (
              <label key={key} className="field">
                <span>{title}</span>
                <textarea rows={5} value={editing[key]} maxLength={TASTE_LIMITS[key] * (TASTE_LIMITS.length + 1)}
                  onChange={(e) => setEditing({ ...editing, [key]: e.target.value })} />
                <small className="hint">Una cosa per riga, al massimo {TASTE_LIMITS[key]} ({hint}).</small>
              </label>
            ))}
          </Columns>
          <p className="hint">Quello che scrivi tu resta anche quando l'AI aggiorna il riassunto.</p>
          <div className="add-row">
            <Button variant="primary" disabled={save.busy} onClick={() => save.run(async () => {
              setTaste(await api.saveTaste(profileId, edited ?? NO_TASTE));
              setEditing(null);
              return n === 0 ? 'Salvato.' : "Salvato: i punteggi degli annunci da vedere e salvati si aggiornano appena l'AI è libera.";
            })}>Salva il riassunto</Button>
            <Button variant="flat" onClick={() => setEditing(null)}>Annulla</Button>
          </div>
        </div>
      ) : (
        <>
          {!isEmptyTaste(summary) && (
            <Columns colMinWidth="12rem">
              {LISTS.filter(({ key }) => summary![key].length > 0).map(({ key, title }) => (
                <div key={key} className={`taste-list ${key}`}>
                  <h3>{title}</h3>
                  <ul>{summary![key].map((item) => <li key={item}>{item}</li>)}</ul>
                </div>
              ))}
            </Columns>
          )}
          {taste && (
            confirmReset ? (
              <div className="field">
                <span>Ricominciare da zero?</span>
                <small className="hint">
                  Il riassunto si cancella e i voti dati finora non contano più: l'AI impara solo da quelli nuovi, e i
                  punteggi tornano come senza voti. Le stelle restano sugli annunci.
                </small>
                <div className="add-row">
                  <Button variant="destructive" disabled={reset.busy} onClick={() => reset.run(async () => {
                    setTaste(await api.resetTaste(profileId));
                    setConfirmReset(false);
                    return 'Fatto: si riparte dai prossimi voti.';
                  })}>Sì, ricomincia</Button>
                  <Button variant="flat" autoFocus onClick={() => setConfirmReset(false)}>Annulla</Button>
                </div>
              </div>
            ) : (
              <div className="add-row">
                <Button variant="secondary" ref={editButton} disabled={taste.learning} onClick={startEdit}
                  aria-describedby={taste.learning ? 'taste-edit-why' : undefined}>
                  {isEmptyTaste(summary) ? 'Scrivilo tu' : 'Correggi'}
                </Button>
                {(taste.ratings > 0 || !isEmptyTaste(summary)) && (
                  <Button variant="flat" ref={resetButton} onClick={() => setConfirmReset(true)}>
                    Ricomincia da zero
                  </Button>
                )}
                {/* Why it can't be pressed, in view rather than in a tooltip (#166) */}
                {taste.learning && (
                  <small className="hint" id="taste-edit-why">L&apos;AI lo sta aggiornando: si può correggere quando ha finito.</small>
                )}
              </div>
            )
          )}
        </>
      )}
      <StatusText msg={save.msg ?? reset.msg} />

      {taste && taste.agreement.rated > 0 && <AgreementBox view={agreementView(taste.agreement)} />}
      {taste && taste.ratings > 0 && every !== 0 && <p className="hint">{examplesText(taste.examplesBy)}</p>}

      <label className="field">
        <span>Impara dai tuoi voti</span>
        <select className="fit" value={n} disabled={relearn.busy} onChange={(e) => {
          const next = Number(e.target.value);
          void relearn.run(async () => {
            await onEvery(next === RELEARN_EVERY ? undefined : next);
            return 'Salvato.';
          });
        }}>
          {relearnOptions(n).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <small className="hint">
          {n === 0
            ? 'Spento: i voti non cambiano i punteggi.'
            : `${n === 1 ? 'A ogni voto nuovo' : `Ogni ${n} voti nuovi`} l'AI aggiorna il riassunto, e i punteggi degli annunci da vedere e salvati lo seguono.`}
        </small>
      </label>
      <StatusText msg={relearn.msg} />
    </div>
  );
}
