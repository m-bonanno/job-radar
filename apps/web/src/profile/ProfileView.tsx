import { useState } from 'react';
import { api, type Profile } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { skippedText } from '../lib/constants.ts';
import { AreaPicker } from './AreaPicker.tsx';
import { TelegramSettings } from './TelegramSettings.tsx';
import { TermsPicker } from './TermsPicker.tsx';

const clean = (list: string[]) => list.map((s) => s.trim()).filter(Boolean);

/** Compare and save trimmed lists */
const normalize = (p: Profile): Profile => ({
  ...p,
  tracks: p.tracks.map((t) => ({ ...t, queries: clean(t.queries) })),
  exclude: { ...p.exclude, keywords: clean(p.exclude.keywords) },
});

/** Rendered with key={profile.id}: the draft starts from the profile and is replaced on save */
export function ProfileView(props: { profile: Profile; telegramConfigured: boolean; onSaved: (p: Profile) => void }) {
  const { profile, telegramConfigured, onSaved } = props;
  const [draft, setDraft] = useState(profile);
  const saving = useAction(6000);
  const rescore = useAction();
  const [confirmRescore, setConfirmRescore] = useState(false);

  const dirty = JSON.stringify(normalize(draft)) !== JSON.stringify(normalize(profile));
  const set = <K extends keyof Profile>(key: K, value: Profile[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const save = () => saving.run(async () => {
    const { searchStarted, skipped, ...saved } = await api.saveProfile(normalize(draft));
    setDraft(saved);
    onSaved(saved);
    return [searchStarted ? 'Salvato. Nuova ricerca avviata.' : 'Salvato.', skippedText(skipped)].filter(Boolean).join(' ');
  });

  return (
    <section className="profile" aria-label="Profilo">
      <div className="section">
        <h2>Cosa cerca</h2>
        <p className="hint">Le parole che il radar cerca sui siti di annunci, per ogni tipo di lavoro.</p>
        {draft.tracks.map((t, i) => (
          <div key={t.id} className="track">
            <h3>{t.priority === 1 && <span className="star" title="Ruolo preferito">★ </span>}{t.label}</h3>
            <TermsPicker terms={t.queries} label={`Ricerche per ${t.label}`} placeholder="Aggiungi una ricerca…"
              onChange={(queries) => set('tracks', draft.tracks.map((x, j) => (j === i ? { ...x, queries } : x)))} />
          </div>
        ))}
      </div>

      <div className="section">
        <h2>Dove</h2>
        <AreaPicker location={draft.location} onChange={(location) => set('location', location)} />
        <label className="check">
          <input type="checkbox" checked={draft.location.allowRemote}
            onChange={(e) => set('location', { ...draft.location, allowRemote: e.target.checked })} />
          Va bene anche lavoro da remoto
        </label>
      </div>

      <div className="section">
        <h2>Da evitare</h2>
        <h3>Parole da escludere</h3>
        <p className="hint">Gli annunci che contengono queste parole intere vengono scartati. Con * alla fine vale ogni finale: "provvigion*" scarta anche "provvigioni".</p>
        <TermsPicker terms={draft.exclude.keywords} label="Parole da escludere" placeholder="Aggiungi una parola…"
          onChange={(keywords) => set('exclude', { ...draft.exclude, keywords })} />
        <label className="field">
          <span>Preferenze (in parole tue)</span>
          <small className="hint">Descrivi cosa ti interessa e cosa no: l'AI ne tiene conto nel punteggio.</small>
          <textarea rows={5} value={draft.notes} onChange={(e) => set('notes', e.target.value)} />
        </label>
      </div>

      <div className="section">
        <h2>Telegram</h2>
        <TelegramSettings profileId={profile.id} notify={draft.notify} configured={telegramConfigured} dirty={dirty}
          onChange={(notify) => set('notify', notify)} />
      </div>

      <details className="section disclosure">
        <summary>Avanzate</summary>
        <div className="stack">
          <label className="field">
            <span>Raggio di ricerca (km)</span>
            <input type="number" min={5} max={80} value={draft.location.radiusKm} className="narrow"
              onChange={(e) => set('location', { ...draft.location, radiusKm: Number(e.target.value) })} />
            <small className="hint">Fino a quanti km cercano i siti. Poi restano solo le zone accettate.</small>
          </label>
          <div className="field">
            <span>Rivaluta tutti gli annunci</span>
            <small className="hint">L'AI ridà il punteggio a tutti gli annunci già trovati. Può richiedere tempo.</small>
            {confirmRescore ? (
              <div className="add-row">
                <span>Sicuro?</span>
                <button type="button" className="btn primary" disabled={rescore.busy} onClick={() => rescore.run(async () => {
                  const { count } = await api.rescore(profile.id);
                  setConfirmRescore(false);
                  return `${count} annunci rimessi in coda per la valutazione.`;
                })}>Sì, rivaluta</button>
                <button type="button" className="btn" onClick={() => setConfirmRescore(false)}>Annulla</button>
              </div>
            ) : (
              <div>
                <button type="button" className="btn" disabled={dirty} title={dirty ? 'Salva prima le modifiche' : undefined}
                  onClick={() => setConfirmRescore(true)}>Rivaluta tutti gli annunci</button>
              </div>
            )}
            <StatusText msg={rescore.msg} />
          </div>
        </div>
      </details>

      <StatusText msg={saving.msg} className="save-msg" />
      {dirty && (
        <div className="savebar" role="region" aria-label="Modifiche non salvate">
          <span>Modifiche non salvate</span>
          <span className="spacer" />
          <button type="button" className="btn" disabled={saving.busy} onClick={() => setDraft(profile)}>Annulla</button>
          <button type="button" className="btn primary" disabled={saving.busy} onClick={save}>
            {saving.busy ? 'Salvataggio…' : 'Salva'}
          </button>
        </div>
      )}
    </section>
  );
}
