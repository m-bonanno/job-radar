import { useEffect, useState } from 'react';
import { api, type Profile } from './api.ts';

const lines = (text: string) => text.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);

export function ProfileView(props: { profile: Profile; telegramConfigured: boolean; onSaved: (p: Profile) => void }) {
  const { profile, telegramConfigured, onSaved } = props;
  const [draft, setDraft] = useState(profile);
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);

  useEffect(() => setDraft(profile), [profile]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(profile);

  const set = <K extends keyof Profile>(key: K, value: Profile[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const act = async (fn: () => Promise<string>) => {
    setBusy(true);
    setMsg(undefined);
    try {
      setMsg({ ok: true, text: await fn() });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const save = () => act(async () => {
    onSaved(await api.saveProfile(draft));
    return 'Profilo salvato. Le nuove ricerche partono al prossimo giro (o da Stato → Cerca ora).';
  });

  return (
    <section className="profile">
      <div className="grid">
        <fieldset>
          <legend>Ruoli cercati</legend>
          {draft.tracks.map((t, i) => (
            <label key={t.id}>
              <span>{t.priority === 1 ? '★ ' : ''}{t.label} <small>(una ricerca per riga)</small></span>
              <textarea rows={6} value={t.queries.join('\n')} onChange={(e) => {
                const tracks = draft.tracks.slice();
                tracks[i] = { ...t, queries: e.target.value.split('\n') };
                set('tracks', tracks);
              }} onBlur={() => set('tracks', draft.tracks.map((x) => ({ ...x, queries: lines(x.queries.join('\n')) })))} />
            </label>
          ))}
        </fieldset>

        <fieldset>
          <legend>Zona</legend>
          <label>
            <span>Raggio di ricerca (km) intorno a {draft.location.searchWhere}</span>
            <input type="number" min={5} max={80} value={draft.location.radiusKm}
              onChange={(e) => set('location', { ...draft.location, radiusKm: Number(e.target.value) })} />
          </label>
          <label>
            <span>Località accettate <small>(separate da virgola)</small></span>
            <textarea rows={5} value={draft.location.allowedPlaces.join(', ')}
              onChange={(e) => set('location', { ...draft.location, allowedPlaces: e.target.value.split(',') })}
              onBlur={() => set('location', { ...draft.location, allowedPlaces: lines(draft.location.allowedPlaces.join(',')) })} />
          </label>
          <label className="check">
            <input type="checkbox" checked={draft.location.allowRemote}
              onChange={(e) => set('location', { ...draft.location, allowRemote: e.target.checked })} />
            Accetta anche lavoro da remoto
          </label>
        </fieldset>

        <fieldset>
          <legend>Esclusioni e note</legend>
          <label>
            <span>Parole da escludere <small>(separate da virgola)</small></span>
            <textarea rows={4} value={draft.exclude.keywords.join(', ')}
              onChange={(e) => set('exclude', { keywords: e.target.value.split(',') })}
              onBlur={() => set('exclude', { keywords: lines(draft.exclude.keywords.join(',')) })} />
          </label>
          <label>
            <span>Note per l'AI <small>(preferenze, cosa evitare)</small></span>
            <textarea rows={5} value={draft.notes} onChange={(e) => set('notes', e.target.value)} />
          </label>
        </fieldset>

        <fieldset>
          <legend>Telegram</legend>
          {!telegramConfigured && (
            <p className="note bad">Manca TELEGRAM_BOT_TOKEN o TELEGRAM_CHAT_ID nel file <code>.env</code>.</p>
          )}
          <label className="check">
            <input type="checkbox" checked={draft.notify.telegram} disabled={!telegramConfigured}
              onChange={(e) => set('notify', { ...draft.notify, telegram: e.target.checked })} />
            Invia i nuovi annunci adatti sul canale
          </label>
          <label>
            <span>Punteggio minimo per l'invio: <b>{draft.notify.minScore}</b></span>
            <input type="range" min={40} max={95} step={5} value={draft.notify.minScore}
              onChange={(e) => set('notify', { ...draft.notify, minScore: Number(e.target.value) })} />
          </label>
          <p className="hint">Vengono inviati solo gli annunci trovati dopo l'attivazione, mai quelli vecchi.</p>
          <button disabled={busy || !telegramConfigured} onClick={() => act(async () => {
            await api.testTelegram(profile.id);
            return 'Messaggio di prova inviato.';
          })}>Invia messaggio di prova</button>
        </fieldset>
      </div>

      <div className="savebar">
        <button className="primary" disabled={!dirty || busy} onClick={save}>Salva profilo</button>
        <button disabled={dirty || busy} title="Rivaluta con l'AI tutti gli annunci già trovati" onClick={() => act(async () => {
          const { count } = await api.rescore(profile.id);
          return `${count} annunci rimessi in coda per la valutazione.`;
        })}>Rivaluta tutti gli annunci</button>
        {msg && <span className={msg.ok ? 'ok' : 'bad'}>{msg.text}</span>}
      </div>
    </section>
  );
}
