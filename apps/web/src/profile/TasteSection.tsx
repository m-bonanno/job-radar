import { useEffect, useState } from 'react';
import { PROFILE_LIMITS as LIMITS, RELEARN_EVERY, TASTE_LIMITS } from '../../../../shared/rules.ts';
import { api, type Taste, type TasteSummary } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useCloudAi } from '../hooks/useCloudAi.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { useDirty } from '../lib/dirty.ts';
import { tasteHint } from '../lib/privacyHints.ts';
import { agreementView, examplesText, fromLines, isEmptyTaste, NO_TASTE, tasteStatus, toLines } from '../lib/rating.ts';

/** «Quanto il radar ti capisce»: whether the scores agree with the stars, and whether that got better */
export function AgreementBox({ view }: { view: ReturnType<typeof agreementView> }) {
  return (
    <div className="taste-agreement">
      <h3>Quanto il radar ti capisce</h3>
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
 * Profilo, «Cosa Job Radar ha imparato dai tuoi voti»: the summary the AI wrote from the stars and the postings hidden (what it
 * uses to fine-tune the scores), to correct or start over, and how often it is written again. `every` is part of the
 * profile's draft (saved with «Salva»); the summary is saved on its own.
 */
export function TasteSection({ profileId, every, onEvery, version, onDirty }: {
  profileId: string;
  /** «Aggiorna i punteggi dopo N voti nuovi», as in the draft (undefined: the default) */
  every: number | undefined;
  onEvery: (n: number | undefined) => void;
  /** Bumped when the ratings or the summary change (live event): read again */
  version: number;
  /** «Correggi» has edits not saved yet: Profilo marks its tab */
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
  const [confirmReset, setConfirmReset] = useState(false);
  const resetButton = useReturnFocus(confirmReset);

  const n = every ?? RELEARN_EVERY;
  const summary = taste?.summary ?? null;

  return (
    <div className="section" id="gusti">
      <h2>Cosa Job Radar ha imparato dai tuoi voti</h2>
      <p className="hint">{tasteHint(cloud)}</p>
      {loadError && <p className="status-text bad" role="alert">{loadError}</p>}
      {taste && <p className="taste-status" role="status">{tasteStatus(taste, n)}</p>}

      {editing ? (
        <div className="stack">
          {LISTS.map(({ key, title, hint }) => (
            <label key={key} className="field">
              <span>{title}</span>
              <small className="hint">Una cosa per riga, al massimo {TASTE_LIMITS[key]} ({hint}).</small>
              <textarea rows={3} value={editing[key]} maxLength={TASTE_LIMITS[key] * (TASTE_LIMITS.length + 1)}
                onChange={(e) => setEditing({ ...editing, [key]: e.target.value })} />
            </label>
          ))}
          <p className="hint">Quello che scrivi tu resta anche quando l'AI aggiorna il riassunto.</p>
          <div className="add-row">
            <button type="button" className="btn primary" disabled={save.busy} onClick={() => save.run(async () => {
              setTaste(await api.saveTaste(profileId, edited ?? NO_TASTE));
              setEditing(null);
              return n === 0 ? 'Salvato.' : "Salvato: i punteggi degli annunci da vedere e salvati si aggiornano appena l'AI è libera.";
            })}>Salva il riassunto</button>
            <button type="button" className="btn ghost" onClick={() => setEditing(null)}>Annulla</button>
          </div>
        </div>
      ) : (
        <>
          {!isEmptyTaste(summary) && (
            <div className="taste-lists">
              {LISTS.filter(({ key }) => summary![key].length > 0).map(({ key, title }) => (
                <div key={key} className={`taste-list ${key}`}>
                  <h3>{title}</h3>
                  <ul>{summary![key].map((item) => <li key={item}>{item}</li>)}</ul>
                </div>
              ))}
            </div>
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
                  <button type="button" className="btn danger" disabled={reset.busy} onClick={() => reset.run(async () => {
                    setTaste(await api.resetTaste(profileId));
                    setConfirmReset(false);
                    return 'Fatto: si riparte dai prossimi voti.';
                  })}>Sì, ricomincia</button>
                  <button type="button" className="btn ghost" autoFocus onClick={() => setConfirmReset(false)}>Annulla</button>
                </div>
              </div>
            ) : (
              <div className="add-row">
                <button type="button" className="btn" ref={editButton} disabled={taste.learning} onClick={startEdit}
                  title={taste.learning ? "Aspetta che l'AI finisca di aggiornarlo" : undefined}>
                  {isEmptyTaste(summary) ? 'Scrivilo tu' : 'Correggi'}
                </button>
                {(taste.ratings > 0 || !isEmptyTaste(summary)) && (
                  <button type="button" className="btn ghost" ref={resetButton} onClick={() => setConfirmReset(true)}>
                    Ricomincia da zero
                  </button>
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
        <span>Aggiorna i punteggi dopo N voti nuovi</span>
        <input type="number" className="narrow" min={LIMITS.relearnEvery.min} max={LIMITS.relearnEvery.max} value={n}
          onChange={(e) => {
            const v = e.target.valueAsNumber;
            if (!Number.isFinite(v)) return;
            const next = Math.min(LIMITS.relearnEvery.max, Math.max(LIMITS.relearnEvery.min, Math.round(v)));
            onEvery(next === RELEARN_EVERY ? undefined : next);
          }} />
        <small className="hint">
          Dopo questo numero di voti nuovi l'AI aggiorna il riassunto, e i punteggi degli annunci da vedere e salvati lo
          seguono. Con 0 è spento: i voti non cambiano i punteggi.
        </small>
      </label>
    </div>
  );
}
