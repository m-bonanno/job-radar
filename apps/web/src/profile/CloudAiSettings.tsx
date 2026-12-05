import { useEffect, useId, useState } from 'react';
import { DEFAULT_CLOUD_MODEL } from '../../../../shared/cloudAi.ts';
import { api, type ProfileAi } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { cloudAiChanged } from '../hooks/useCloudAi.ts';
import { ESTIMATE_NOTE, keyError, keyText, modelName, modelOptions, usageLine } from '../lib/cloudAi.ts';

/**
 * Profilo, «Quale AI usa»: the AI on this computer (the default) or Claude on the internet, with the person's own key
 * or the household's when an admin lets the profile use it, after a warning that the CV and the postings go to
 * Anthropic. Saved on its own, apart from «Salva».
 */
export function CloudAiSettings({ profileId, name }: { profileId: string; name: string }) {
  const [view, setView] = useState<ProfileAi>();
  const [loadError, setLoadError] = useState<string>();
  useEffect(() => {
    let stale = false;
    api.profileAi(profileId).then((v) => {
      if (!stale) setView(v);
    }, (err: unknown) => {
      if (!stale) setLoadError(err instanceof Error ? err.message : String(err));
    });
    return () => {
      stale = true;
    };
  }, [profileId]);
  // The privacy hints elsewhere in Profilo follow the choice at once
  useEffect(() => {
    if (view) cloudAiChanged(profileId, view.cloud !== null);
  }, [view, profileId]);

  // The form: to turn it on (the warning, a model, a key) or to change the key
  const [form, setForm] = useState<null | 'on' | 'key'>(null);
  const [model, setModel] = useState(DEFAULT_CLOUD_MODEL);
  // Turning it on: with the household's key (when there is one for this profile) or a key of one's own
  const [withHousehold, setWithHousehold] = useState(true);
  const [key, setKey] = useState('');
  const [understood, setUnderstood] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  // From one's own key to the household's: the own key is deleted, so it is asked first
  const [confirmHousehold, setConfirmHousehold] = useState(false);
  const action = useAction(8000);
  const ids = { model: useId(), key: useId(), warning: useId(), whose: useId() };
  const typedError = key ? keyError(key) : null;

  const close = () => {
    setForm(null);
    setKey('');
    setUnderstood(false);
  };
  /** Claude with a model, and a key of one's own or the household's (neither: the key stays, the model changes) */
  const choose = (chosen: string, how?: { key: string } | 'household') => action.run(async () => {
    const turningOn = !view?.cloud;
    const wasHousehold = view?.cloud?.keyFrom === 'household';
    const next = await api.chooseCloudAi(profileId, {
      provider: 'anthropic', model: chosen, ...(how === 'household' ? { household: true } : how ? { key: how.key.trim() } : {}),
    });
    setView(next);
    close();
    if (turningOn) {
      return `Da adesso i nuovi annunci li valuta ${modelName(chosen)}. Per rivalutare quelli già trovati usa «Rivaluta gli annunci» qui sotto.`;
    }
    if (how === 'household') return 'Ora usa la chiave di casa.';
    if (how) return wasHousehold ? 'Ora usa la tua chiave.' : 'Chiave cambiata.';
    return `Ora valuta ${modelName(chosen)}.`;
  });

  if (loadError) return <p className="hint bad">Non riesco a leggere quale AI usa: {loadError}</p>;
  if (!view) return <p className="hint">Caricamento…</p>;
  const cloud = view.cloud;
  const ownKey = cloud?.keyFrom !== 'household';
  // Turning it on with the household's key: no key to paste
  const household = form === 'on' && view.household && withHousehold;

  return (
    <div className="field cloud-ai">
      <span>Quale AI usa</span>
      {!cloud ? (
        <small className="hint">
          L&apos;AI di questo computer: il CV e gli annunci di {name} non escono da qui. È la scelta consigliata.
        </small>
      ) : (
        <>
          <small className="hint">
            {modelName(cloud.model)} su internet (Anthropic), {keyText(cloud)}. Il CV e gli annunci di {name} vanno ad
            Anthropic. {usageLine(view.usage.month, view.usage.total)}
          </small>
          {cloud.problem && <p className="hint bad" role="alert">{cloud.problem}</p>}
        </>
      )}

      {form === null && !confirmOff && !confirmHousehold && (
        <div className="add-row">
          {!cloud ? (
            <button type="button" className="btn" onClick={() => setForm('on')}>Usa un&apos;AI su internet…</button>
          ) : (
            <>
              <select aria-label="Modello" value={cloud.model} disabled={action.busy} onChange={(e) => choose(e.target.value)}>
                {modelOptions().map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
              {ownKey && view.household && (
                <button type="button" className="btn" onClick={() => setConfirmHousehold(true)}>Usa la chiave di casa</button>
              )}
              <button type="button" className="btn" onClick={() => setForm('key')}>{ownKey ? 'Cambia chiave' : 'Usa una chiave tua'}</button>
              <button type="button" className="btn" onClick={() => setConfirmOff(true)}>Torna all&apos;AI di questo computer</button>
            </>
          )}
        </div>
      )}

      {confirmHousehold && cloud && (
        <div className="add-row">
          <span>Usare la chiave di casa? La tua chiave viene cancellata da questo computer.</span>
          <button type="button" className="btn primary" disabled={action.busy} onClick={() => {
            setConfirmHousehold(false);
            choose(cloud.model, 'household');
          }}>Sì, usa la chiave di casa</button>
          <button type="button" className="btn ghost" autoFocus onClick={() => setConfirmHousehold(false)}>Annulla</button>
        </div>
      )}

      {confirmOff && (
        <div className="add-row">
          <span>
            {ownKey
              ? "Tornare all'AI di questo computer? La chiave viene cancellata da questo computer."
              : "Tornare all'AI di questo computer? La chiave di casa resta, e potrai sceglierla di nuovo."}
          </span>
          <button type="button" className="btn primary" disabled={action.busy} onClick={() => action.run(async () => {
            setView(await api.useLocalAi(profileId));
            setConfirmOff(false);
            return ownKey ? "Fatto: da adesso valuta l'AI di questo computer, e la chiave è cancellata." : "Fatto: da adesso valuta l'AI di questo computer.";
          })}>Sì, torna all&apos;AI di questo computer</button>
          <button type="button" className="btn ghost" autoFocus onClick={() => setConfirmOff(false)}>Annulla</button>
        </div>
      )}

      {form !== null && (
        <form className="stack cloud-ai-form" onSubmit={(e) => {
          e.preventDefault();
          if (household) choose(model, 'household');
          else if (!typedError && key) choose(form === 'on' ? model : cloud?.model ?? model, { key });
        }}>
          {form === 'on' && (
            <>
              <div className="caution" id={ids.warning}>
                <p>
                  Di solito Job Radar usa l&apos;AI di questo computer, e il CV e gli annunci restano qui. Con un&apos;AI su
                  internet, per questo profilo <strong>il CV di {name}, le note del profilo e gli annunci vengono mandati ad
                  Anthropic</strong>, l&apos;azienda che fa Claude, che li elabora sui suoi server.
                </p>
                {household ? (
                  <p>
                    Le richieste si pagano con la chiave di casa, messa da chi amministra Job Radar con il suo credito: anche chi
                    amministra vede quante richieste fa questo profilo e quanto costano. Puoi tornare all&apos;AI di questo
                    computer quando vuoi.
                  </p>
                ) : (
                  <p>
                    Le richieste si pagano con una chiave tua, creata nella{' '}
                    <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">console di Anthropic</a>{' '}
                    con il credito che ci metti. La chiave resta su questo computer, protetta. Puoi tornare all&apos;AI di questo
                    computer quando vuoi: la chiave viene cancellata.
                  </p>
                )}
              </div>
              {view.household && (
                <fieldset className="field" aria-describedby={ids.whose}>
                  <legend>Con quale chiave</legend>
                  <small className="hint" id={ids.whose}>Chi amministra Job Radar ha messo una chiave di casa e la concede a questo profilo.</small>
                  <label className="check">
                    <input type="radio" name={ids.whose} checked={withHousehold} onChange={() => setWithHousehold(true)} />
                    La chiave di casa
                  </label>
                  <label className="check">
                    <input type="radio" name={ids.whose} checked={!withHousehold} onChange={() => setWithHousehold(false)} />
                    Una chiave tua
                  </label>
                </fieldset>
              )}
              <label className="field" htmlFor={ids.model}>
                <span>Modello</span>
                <select id={ids.model} value={model} onChange={(e) => setModel(e.target.value)}>
                  {modelOptions().map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                </select>
                <small className="hint">{ESTIMATE_NOTE}</small>
              </label>
            </>
          )}
          {!household && (
            <label className="field" htmlFor={ids.key}>
              <span>{form === 'on' ? 'Chiave API di Anthropic' : ownKey ? 'Nuova chiave API di Anthropic' : 'La tua chiave API di Anthropic'}</span>
              <input id={ids.key} type="password" autoComplete="off" spellCheck={false} placeholder="sk-ant-…" value={key}
                onChange={(e) => setKey(e.target.value)} aria-invalid={typedError ? true : undefined} />
              {typedError && <small className="hint bad">{typedError}</small>}
            </label>
          )}
          {form === 'on' && (
            <label className="check">
              <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} aria-describedby={ids.warning} />
              Ho capito: il CV di {name} e gli annunci vanno ad Anthropic
            </label>
          )}
          <div className="add-row">
            <button type="submit" className="btn primary"
              disabled={action.busy || (!household && (!key || typedError !== null)) || (form === 'on' && !understood)}>
              {action.busy ? 'Controllo la chiave…' : form === 'on' ? 'Usa Claude' : ownKey ? 'Cambia chiave' : 'Usa la tua chiave'}
            </button>
            <button type="button" className="btn ghost" disabled={action.busy} onClick={close}>Annulla</button>
          </div>
        </form>
      )}
      <StatusText msg={action.msg} />
    </div>
  );
}
