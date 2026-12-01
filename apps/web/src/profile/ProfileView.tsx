import { useState } from 'react';
import { RESEND_MAX, RESEND_SPACING_S } from '../../../../shared/rules.ts';
import { api, type Profile } from '../api.ts';
import { useAction } from '../hooks/useAction.ts';

const lines = (text: string) => text.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);

/** Textarea edits keep blank lines and spaces until saved: compare and save the cleaned-up lists */
const normalize = (p: Profile): Profile => ({
  ...p,
  tracks: p.tracks.map((t) => ({ ...t, queries: lines(t.queries.join('\n')) })),
  exclude: { ...p.exclude, keywords: lines(p.exclude.keywords.join(',')) },
});

export function ProfileView(props: { profile: Profile; telegramConfigured: boolean; onSaved: (p: Profile) => void }) {
  const { profile, telegramConfigured, onSaved } = props;
  const [draft, setDraft] = useState(profile);
  const { busy, msg, run: act } = useAction();
  const [resendDays, setResendDays] = useState(3);

  const dirty = JSON.stringify(normalize(draft)) !== JSON.stringify(normalize(profile));

  const set = <K extends keyof Profile>(key: K, value: Profile[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const save = () => act(async () => {
    const { searchStarted, ...saved } = await api.saveProfile(normalize(draft));
    setDraft(saved);
    onSaved(saved);
    return searchStarted
      ? 'Profilo salvato: filtri riapplicati e nuova ricerca avviata sulle fonti.'
      : 'Profilo salvato: filtri riapplicati agli annunci già trovati.';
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

        <fieldset className="wide">
          <legend>Zone</legend>
          <AreaPicker location={draft.location} onChange={(location) => set('location', location)} />
          <div className="row">
            <label className="check">
              <input type="checkbox" checked={draft.location.allowRemote}
                onChange={(e) => set('location', { ...draft.location, allowRemote: e.target.checked })} />
              Accetta anche lavoro da remoto
            </label>
            <label className="inline">
              <span>Raggio di ricerca sulle fonti</span>
              <input type="number" min={5} max={80} value={draft.location.radiusKm}
                onChange={(e) => set('location', { ...draft.location, radiusKm: Number(e.target.value) })} />
              <span>km da {draft.location.searchWhere}</span>
            </label>
          </div>
          <p className="hint">
            Il raggio decide solo quanto lontano cercano i siti: poi passano solo gli annunci nelle zone accettate.
            Se un annuncio dice solo "{draft.location.searchWhere}", viene scartato quando la descrizione nomina una zona esclusa.
          </p>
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
          <div className="resend">
            <span>Rinvia sul canale i migliori degli ultimi</span>
            <select value={resendDays} onChange={(e) => setResendDays(Number(e.target.value))}>
              {[1, 3, 7].map((d) => <option key={d} value={d}>{d === 1 ? '1 giorno' : `${d} giorni`}</option>)}
            </select>
            <button disabled={busy || !telegramConfigured || dirty} onClick={() => act(async () => {
              const { count, alreadyThere } = await api.resend(profile.id, { days: resendDays, limit: RESEND_MAX });
              const there = alreadyThere ? ` ${alreadyThere} già presenti sul canale, saltati.` : '';
              return count
                ? `Invio di ${count} annunci in corso (uno ogni ${RESEND_SPACING_S} secondi).${there}`
                : `Niente da inviare negli ultimi ${resendDays} giorni.${there}`;
            })}>Rinvia</button>
          </div>
          <p className="hint">Manda gli annunci con punteggio ≥ soglia e affidabilità non bassa che non sono già sul canale (max {RESEND_MAX}).</p>
        </fieldset>
      </div>

      <div className="savebar">
        <button className="primary" disabled={!dirty || busy} onClick={save}>Salva profilo</button>
        <button disabled={dirty || busy} title="Rivaluta con l'AI tutti gli annunci già trovati" onClick={() => act(async () => {
          const { count } = await api.rescore(profile.id);
          return `${count} annunci rimessi in coda per la valutazione.`;
        })}>Rivaluta tutti gli annunci</button>
        <span role="status" className={msg?.ok === false ? 'bad' : 'ok'}>{msg?.text}</span>
      </div>
    </section>
  );
}

// Districts and nearby towns around Perugia, west to east
const PRESET_PLACES = [
  'Perugia', 'Centro storico', 'Elce', 'Montebello', 'Fontivegge', 'Madonna Alta', 'Prepo', 'Ferro di Cavallo',
  'Olmo', 'San Sisto', 'Lacugnano', 'Castel del Piano', 'Pila', "Sant'Andrea delle Fratte", 'San Marco', 'Monteluce',
  'Ponte Felcino', 'Ponte Valleceppi', 'Ponte Pattoli', 'Ponte San Giovanni', 'Collestrada', 'Balanzano',
  'San Martino in Campo', 'Pianello', 'Ripa', 'Casaglia',
  'Corciano', 'Ellera', 'Chiugiana', 'San Mariano', 'Mantignana', 'Taverne', 'Solomeo', 'Capocavallo',
  'Magione', 'Passignano sul Trasimeno', 'Torgiano', 'Deruta', 'Bastia Umbra', 'Assisi', 'Umbertide', 'Marsciano',
];

type Loc = Profile['location'];

function AreaPicker({ location, onChange }: { location: Loc; onChange: (l: Loc) => void }) {
  const [extra, setExtra] = useState('');
  const allowed = location.allowedPlaces;
  const blocked = location.blockedPlaces ?? [];
  const has = (list: string[], p: string) => list.some((x) => x.toLowerCase() === p.toLowerCase());
  const without = (list: string[], p: string) => list.filter((x) => x.toLowerCase() !== p.toLowerCase());
  const places = [...PRESET_PLACES, ...[...allowed, ...blocked].filter((p) => !has(PRESET_PLACES, p))];

  // Click cycles: not set -> accepted -> excluded -> not set
  const cycle = (p: string) => {
    if (has(allowed, p)) onChange({ ...location, allowedPlaces: without(allowed, p), blockedPlaces: [...blocked, p] });
    else if (has(blocked, p)) onChange({ ...location, blockedPlaces: without(blocked, p) });
    else onChange({ ...location, allowedPlaces: [...allowed, p] });
  };
  const add = () => {
    const p = extra.trim();
    if (p && !has(allowed, p) && !has(blocked, p)) onChange({ ...location, allowedPlaces: [...allowed, p] });
    setExtra('');
  };

  return (
    <div className="area">
      <div className="legend-row">
        <span className="chip-demo yes">accettata</span>
        <span className="chip-demo no">esclusa</span>
        <span className="chip-demo">non indicata (fuori zona)</span>
        <span className="hint">Clicca una zona per cambiarla.</span>
      </div>
      <div className="chips">
        {places.map((p) => {
          const state = has(allowed, p) ? 'yes' : has(blocked, p) ? 'no' : '';
          return (
            <button key={p} type="button" className={`place ${state}`} onClick={() => cycle(p)}>
              {state === 'yes' ? '✓ ' : state === 'no' ? '✕ ' : ''}{p}
            </button>
          );
        })}
      </div>
      <div className="add-place">
        <input placeholder="Aggiungi un'altra zona o paese…" value={extra} onChange={(e) => setExtra(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())} />
        <button type="button" onClick={add} disabled={!extra.trim()}>Aggiungi</button>
      </div>
    </div>
  );
}
