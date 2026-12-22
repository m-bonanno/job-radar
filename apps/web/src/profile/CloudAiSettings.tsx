import { useEffect, useId, useState } from 'react';
import { Field } from '@base-ui/react/field';
import { Radio, RadioGroup, Textfield } from '@viraui/react';
import { CLOUD_PROVIDERS, defaultModelOf, PROVIDER, type CloudProvider } from '../../../../shared/cloudAi.ts';
import { api, type ProfileAi } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { AiSpendLimit } from './AiSpendLimit.tsx';
import { cloudAiChanged } from '../hooks/useCloudAi.ts';
import { cloudWhere, estimateNote, keyError, keyText, modelName, modelOptions, PROVIDER_CHOICE, usageLine } from '../lib/cloudAi.ts';
import { Check } from '../components/Check.tsx';

/**
 * Profilo, «Quale AI usa»: the AI on this computer (the default) or one on the internet, Claude or DeepSeek (#187),
 * with the person's own key or the household's for that company when an admin set one and lets the profile use it,
 * after a warning that the CV and the postings go to that company. Saved on its own, apart from «Salva».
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
    if (view) cloudAiChanged(profileId, view.cloud?.provider ?? false);
  }, [view, profileId]);

  // The form: to turn it on or move to the other company (the warning, a model, a key), or to change the key
  const [form, setForm] = useState<null | 'on' | 'key'>(null);
  const [provider, setProvider] = useState<CloudProvider>('anthropic');
  const [model, setModel] = useState(defaultModelOf('anthropic'));
  const pick = (p: CloudProvider) => {
    setProvider(p);
    setModel(defaultModelOf(p));
    setUnderstood(false);
  };
  // Turning it on: with the household's key (when there is one for this profile) or a key of one's own
  const [withHousehold, setWithHousehold] = useState(true);
  const [key, setKey] = useState('');
  const [understood, setUnderstood] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  // From one's own key to the household's: the own key is deleted, so it is asked first
  const [confirmHousehold, setConfirmHousehold] = useState(false);
  const action = useAction(8000);
  const ids = { model: useId(), key: useId(), warning: useId(), whose: useId(), which: useId() };
  // The company the key is for: the one being chosen, or the one in use when only the key changes
  const keyFor: CloudProvider = form === 'key' ? view?.cloud?.provider ?? provider : provider;
  const typedError = key ? keyError(key, keyFor) : null;

  const close = () => {
    setForm(null);
    setKey('');
    setUnderstood(false);
  };
  /** A company's model, and a key of one's own or the household's (neither: the key stays, the model changes) */
  const choose = (company: CloudProvider, chosen: string, how?: { key: string } | 'household') => action.run(async () => {
    const turningOn = !view?.cloud || view.cloud.provider !== company;
    const wasHousehold = view?.cloud?.keyFrom === 'household';
    const next = await api.chooseCloudAi(profileId, {
      provider: company, model: chosen, ...(how === 'household' ? { household: true } : how ? { key: how.key.trim() } : {}),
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
  // The household's key for the company being chosen, when there is one for this profile
  const householdOffered = view.household.includes(provider);
  // Turning it on with the household's key: no key to paste
  const household = form === 'on' && householdOffered && withHousehold;
  const company = PROVIDER[provider];
  const other = CLOUD_PROVIDERS.find((p) => p !== cloud?.provider) ?? 'anthropic';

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
            {modelName(cloud.model)} su internet ({PROVIDER[cloud.provider].company}), {keyText(cloud)}. Il CV e gli
            annunci di {name} vanno {cloudWhere(cloud.provider)}. {usageLine(view.usage.month, view.usage.total)}
          </small>
          {cloud.problem && <p className="hint bad" role="alert">{cloud.problem}</p>}
          <AiSpendLimit profileId={profileId} view={view} onView={setView} />
        </>
      )}

      {form === null && !confirmOff && !confirmHousehold && (
        <div className="add-row">
          {!cloud ? (
            <button type="button" className="btn" onClick={() => {
              pick('anthropic');
              setForm('on');
            }}>Usa un&apos;AI su internet…</button>
          ) : (
            <>
              <select aria-label="Modello" value={cloud.model} disabled={action.busy}
                onChange={(e) => choose(cloud.provider, e.target.value)}>
                {modelOptions(cloud.provider).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
              {ownKey && view.household.includes(cloud.provider) && (
                <button type="button" className="btn" onClick={() => setConfirmHousehold(true)}>Usa la chiave di casa</button>
              )}
              <button type="button" className="btn" onClick={() => setForm('key')}>{ownKey ? 'Cambia chiave' : 'Usa una chiave tua'}</button>
              <button type="button" className="btn" onClick={() => {
                pick(other);
                setForm('on');
              }}>Passa a {PROVIDER[other].ai}…</button>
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
            choose(cloud.provider, cloud.model, 'household');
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
          if (household) choose(provider, model, 'household');
          else if (!typedError && key) {
            if (form === 'on') choose(provider, model, { key });
            else if (cloud) choose(cloud.provider, cloud.model, { key });
          }
        }}>
          {form === 'on' && (
            <>
              <div className="field">
                <span id={ids.which}>Quale AI su internet</span>
                <Field.Root>
                  <RadioGroup<CloudProvider> value={provider} onValueChange={pick} aria-labelledby={ids.which}>
                    {CLOUD_PROVIDERS.map((p) => <Radio key={p} size="m" value={p} label={PROVIDER_CHOICE[p]} />)}
                  </RadioGroup>
                </Field.Root>
              </div>
              <div className="caution" id={ids.warning}>
                <p>
                  Di solito Job Radar usa l&apos;AI di questo computer, e il CV e gli annunci restano qui. Con {company.ai},
                  per questo profilo <strong>il CV di {name}, le note del profilo e gli annunci vengono mandati{' '}
                  {company.toCompany}</strong>
                  {provider === 'deepseek' ? ", un'azienda cinese, che li elabora e li conserva " : ", l'azienda che fa Claude, che li elabora "}
                  {company.servers}.
                </p>
                {provider === 'deepseek' && (
                  <p>
                    Nel gennaio 2025 il Garante per la protezione dei dati personali ha ordinato a DeepSeek di non trattare
                    più i dati delle persone in Italia, perché non aveva spiegato quali dati raccoglie, perché e dove li
                    conserva; per quanto se ne sa, la questione non è chiusa. Sceglila solo se per {name} va bene così.
                  </p>
                )}
                {household ? (
                  <p>
                    Le richieste si pagano con la chiave di casa, messa da chi gestisce Job Radar con il suo credito, che
                    vede anche quante richieste fa questo profilo e quanto costano. Puoi tornare all&apos;AI di questo
                    computer quando vuoi.
                  </p>
                ) : (
                  <p>
                    Le richieste si pagano con una chiave tua, creata{' '}
                    <a href={company.keyUrl} target="_blank" rel="noreferrer">{company.inConsole}</a>{' '}
                    con il credito che ci metti. La chiave resta su questo computer, protetta. Puoi tornare all&apos;AI di questo
                    computer quando vuoi: la chiave viene cancellata.
                  </p>
                )}
              </div>
              {householdOffered && (
                <div className="field">
                  <span id={`${ids.whose}-name`}>Con quale chiave</span>
                  <small className="hint" id={ids.whose}>Chi gestisce Job Radar ha messo una chiave di casa e la concede a questo profilo.</small>
                  <Field.Root>
                    <RadioGroup<boolean> value={withHousehold} onValueChange={setWithHousehold} aria-labelledby={`${ids.whose}-name`} aria-describedby={ids.whose}>
                      <Radio size="m" value={true} label="La chiave di casa" />
                      <Radio size="m" value={false} label="Una chiave tua" />
                    </RadioGroup>
                  </Field.Root>
                </div>
              )}
              <label className="field" htmlFor={ids.model}>
                <span>Modello</span>
                <select id={ids.model} value={model} onChange={(e) => setModel(e.target.value)}>
                  {modelOptions(provider).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                </select>
                <small className="hint">{estimateNote(provider)}</small>
              </label>
            </>
          )}
          {!household && (
            <label className="field" htmlFor={ids.key}>
              <span>
                {form === 'on' ? 'Chiave API di ' : ownKey ? 'Nuova chiave API di ' : 'La tua chiave API di '}{PROVIDER[keyFor].company}
              </span>
              <Textfield id={ids.key} type="password" autoComplete="off" spellCheck={false} placeholder={`${PROVIDER[keyFor].keyStart}…`} value={key}
                onValueChange={setKey} invalid={typedError ? true : undefined} fullWidth />
              {typedError && <small className="hint bad">{typedError}</small>}
            </label>
          )}
          {form === 'on' && (
            <Check checked={understood} onCheckedChange={setUnderstood} aria-describedby={ids.warning}
              label={`Ho capito: il CV di ${name} e gli annunci vanno ${cloudWhere(provider)}`} />
          )}
          <div className="add-row">
            <button type="submit" className="btn primary"
              disabled={action.busy || (!household && (!key || typedError !== null)) || (form === 'on' && !understood)}>
              {action.busy ? 'Controllo la chiave…' : form === 'on' ? `Usa ${company.ai}` : ownKey ? 'Cambia chiave' : 'Usa la tua chiave'}
            </button>
            <button type="button" className="btn ghost" disabled={action.busy} onClick={close}>Annulla</button>
          </div>
        </form>
      )}
      <StatusText msg={action.msg} />
    </div>
  );
}
