import { useEffect, useId, useState } from 'react';
import { api, type HouseholdAi } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { grantSaved, householdRemoveText, keyError } from '../lib/cloudAi.ts';

/**
 * Impostazioni → «AI su internet» (#133): a household key for Claude, paid with the admin's credit, and the profiles
 * that may use it (every profile by name, as in «Persone»). Each profile still chooses in Profilo whether to use it:
 * until it does, its CV stays on this computer.
 */
export function HouseholdAiSettings() {
  const [view, setView] = useState<HouseholdAi>();
  const [loadError, setLoadError] = useState<string>();
  // The key's form, while one is set: to change it
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const action = useAction(8000);
  const ids = { key: useId(), hint: useId() };
  const typedError = key ? keyError(key, 'anthropic') : null;

  useEffect(() => {
    let stale = false;
    api.householdAi().then((v) => {
      if (!stale) setView(v);
    }, (err: unknown) => {
      if (!stale) setLoadError(err instanceof Error ? err.message : String(err));
    });
    return () => {
      stale = true;
    };
  }, []);

  if (loadError) return <p className="hint bad">Non riesco a leggere la chiave di casa: {loadError}</p>;
  if (!view) return <p className="hint">Caricamento…</p>;
  const using = view.profiles.filter((p) => p.using).map((p) => p.name);
  const close = () => {
    setOpen(false);
    setKey('');
  };

  return (
    <>
      <p className="hint">
        Di solito ogni profilo usa l&apos;AI di questo computer. Chi vuole Claude, l&apos;AI di Anthropic su internet, lo
        sceglie in Profilo → Avanzate → «Quale AI usa» con una chiave sua. Qui puoi mettere una <strong>chiave di casa</strong>, pagata
        con il tuo credito, e dire quali profili possono usarla. Ogni profilo decide comunque da sé: finché non la sceglie,
        il suo CV resta su questo computer.
      </p>

      {view.key && !open ? (
        <div className="field">
          <p className="key-line">
            <span className="key-label">Chiave di casa</span>
            <b>{view.key.keyHint}</b>
            <span aria-hidden="true">·</span>
            <button type="button" className="link" onClick={() => setOpen(true)}>Cambia</button>
            <span aria-hidden="true">·</span>
            <button type="button" className="link" onClick={() => setConfirmRemove(true)}>Rimuovi</button>
          </p>
          {view.key.problem && <p className="hint bad" role="alert">{view.key.problem}</p>}
        </div>
      ) : (
        <div className="field">
          <label htmlFor={ids.key}>{open ? 'Nuova chiave di casa' : 'Chiave di casa (facoltativa)'}</label>
          <small className="hint" id={ids.hint}>
            Una chiave API di Anthropic, creata nella{' '}
            <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">console di Anthropic</a>{' '}
            con il credito che ci metti. Resta su questo computer, protetta: nessuno la può rileggere.
          </small>
          <form className="add-row" onSubmit={(e) => {
            e.preventDefault();
            if (!key || typedError) return;
            void action.run(async () => {
              setView(await api.saveHouseholdKey(key.trim()));
              close();
              return open ? 'Chiave di casa cambiata.' : 'Chiave di casa salvata. Ora scegli quali profili possono usarla.';
            });
          }}>
            <input id={ids.key} type="password" autoComplete="off" spellCheck={false} placeholder="sk-ant-…" value={key}
              onChange={(e) => setKey(e.target.value)} aria-describedby={ids.hint} aria-invalid={typedError ? true : undefined} />
            <button type="submit" className="btn" disabled={action.busy || !key || typedError !== null}>
              {action.busy ? 'Controllo la chiave…' : 'Salva'}
            </button>
            {open && <button type="button" className="btn ghost" disabled={action.busy} onClick={close}>Annulla</button>}
          </form>
          {typedError && <small className="hint bad">{typedError}</small>}
        </div>
      )}

      {confirmRemove && (
        <div className="add-row">
          <span>{householdRemoveText(using)}</span>
          <button type="button" className="btn danger" disabled={action.busy} onClick={() => void action.run(async () => {
            setView(await api.removeHouseholdKey());
            setConfirmRemove(false);
            return 'Chiave di casa cancellata.';
          })}>Sì, rimuovi</button>
          <button type="button" className="btn ghost" autoFocus onClick={() => setConfirmRemove(false)}>Annulla</button>
        </div>
      )}

      {view.key && view.profiles.length > 0 && (
        <div className="field">
          <span>Quali profili possono usarla</span>
          <ul className="people-list">
            {view.profiles.map((p) => (
              <li key={p.id} className="person-row">
                <label className="check">
                  <input type="checkbox" checked={p.granted} disabled={action.busy}
                    onChange={(e) => {
                      const granted = e.target.checked;
                      void action.run(async () => {
                        setView(await api.grantHouseholdKey(p.id, granted));
                        return grantSaved(p.name, granted, p.using);
                      });
                    }} />
                  {p.name}
                </label>
                {p.using && <span className="hint">la sta usando</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <StatusText msg={action.msg} />
    </>
  );
}
