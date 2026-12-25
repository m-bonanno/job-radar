import { useEffect, useId, useRef, useState } from 'react';
import { Button, Radio, RadioGroup, Stack, Textfield } from '@viraui/react';
import { CLOUD_PROVIDERS, defaultModelOf, PROVIDER, type CloudProvider } from '../../../../shared/cloudAi.ts';
import { api, type ProfileAi } from '../api.ts';
import { Check } from '../components/Check.tsx';
import { Choice } from '../components/Choice.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { Group, Hint, Notice, Row, Strong, Words } from '../components/Section.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { cloudAiChanged } from '../hooks/useCloudAi.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { cloudWhere, estimateNote, keyError, keyText, modelName, modelOptions, PROVIDER_CHOICE, usageLine } from '../lib/cloudAi.ts';
import { AiSpendLimit } from './AiSpendLimit.tsx';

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
  // Both delete one's own key, so they are asked first: back to this computer's AI, or to the household's key
  const [asking, setAsking] = useState<null | 'off' | 'household'>(null);
  const action = useAction(8000);
  const warning = useId();
  // The form takes the buttons' place, and the focus; closed, it gives it back to the first of them
  const start = useReturnFocus(form !== null);
  const fields = useRef<HTMLElement>(null);
  useEffect(() => {
    if (form) fields.current?.querySelector<HTMLElement>('[role=radio][aria-checked=true], input[type=password]')?.focus();
  }, [form]);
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

  if (loadError) return <Words color="var(--bad)">Non riesco a leggere quale AI usa: {loadError}</Words>;
  if (!view) return <Hint>Caricamento…</Hint>;
  const cloud = view.cloud;
  const ownKey = cloud?.keyFrom !== 'household';
  // The household's key for the company being chosen, when there is one for this profile
  const householdOffered = view.household.includes(provider);
  // Turning it on with the household's key: no key to paste
  const household = form === 'on' && householdOffered && withHousehold;
  const company = PROVIDER[provider];
  const other = CLOUD_PROVIDERS.find((p) => p !== cloud?.provider) ?? 'anthropic';

  return (
    <Group label="Quale AI usa" description={!cloud
      ? `L'AI di questo computer: il CV e gli annunci di ${name} non escono da qui. È la scelta consigliata.`
      : `${modelName(cloud.model)} su internet (${PROVIDER[cloud.provider].company}), ${keyText(cloud)}. Il CV e gli annunci di ${name} vanno `
        + `${cloudWhere(cloud.provider)}. ${usageLine(view.usage.month, view.usage.total)}`}>
      {cloud?.problem && <Words color="var(--bad)" role="alert">{cloud.problem}</Words>}
      {cloud && <AiSpendLimit profileId={profileId} view={view} onView={setView} />}

      {form === null && !cloud && (
        <Row>
          <Button variant="secondary" ref={start} onClick={() => {
            pick('anthropic');
            setForm('on');
          }}>Usa un&apos;AI su internet…</Button>
        </Row>
      )}
      {form === null && cloud && (
        <>
          <Choice label="Modello" value={cloud.model} disabled={action.busy} onChange={(id) => choose(cloud.provider, id)}
            options={modelOptions(cloud.provider).map((m) => [m.id, m.label])} />
          <Row>
            <Button variant="secondary" ref={start} onClick={() => setForm('key')}>{ownKey ? 'Cambia chiave' : 'Usa una chiave tua'}</Button>
            {ownKey && view.household.includes(cloud.provider) && (
              <Button variant="secondary" onClick={() => setAsking('household')}>Usa la chiave di casa</Button>
            )}
            <Button variant="secondary" onClick={() => {
              pick(other);
              setForm('on');
            }}>Passa a {PROVIDER[other].ai}…</Button>
            <Button variant="secondary" onClick={() => setAsking('off')}>Torna all&apos;AI di questo computer</Button>
          </Row>
        </>
      )}

      {/* They close once done: by then the button that asked is gone */}
      <ConfirmDialog open={asking === 'household'} tone="primary" title="Usare la chiave di casa?" text="La tua chiave viene cancellata da questo computer."
        confirm="Sì, usa la chiave di casa" cancel="Annulla" back={start} onCancel={() => setAsking(null)}
        onConfirm={() => void (cloud && choose(cloud.provider, cloud.model, 'household').then(() => setAsking(null)))} />
      <ConfirmDialog open={asking === 'off'} tone="primary" title="Tornare all'AI di questo computer?"
        text={ownKey ? 'La chiave viene cancellata da questo computer.' : 'La chiave di casa resta, e potrai sceglierla di nuovo.'}
        confirm="Sì, torna all'AI di questo computer" cancel="Annulla" back={start} onCancel={() => setAsking(null)}
        onConfirm={() => void action.run(async () => {
          setView(await api.useLocalAi(profileId));
          return ownKey ? "Fatto: da adesso valuta l'AI di questo computer, e la chiave è cancellata." : "Fatto: da adesso valuta l'AI di questo computer.";
        }).then(() => setAsking(null))} />

      {form !== null && (
        <form onSubmit={(e) => {
          e.preventDefault();
          if (household) choose(provider, model, 'household');
          else if (!typedError && key) {
            if (form === 'on') choose(provider, model, { key });
            else if (cloud) choose(cloud.provider, cloud.model, { key });
          }
        }}>
          <Stack rowGap="l" ref={fields}>
            {form === 'on' && (
              <>
                <Group label="Quale AI su internet" render={<RadioGroup<CloudProvider> value={provider} onValueChange={pick} />}>
                  {CLOUD_PROVIDERS.map((p) => <Radio key={p} size="m" value={p} label={PROVIDER_CHOICE[p]} />)}
                </Group>
                <Notice tone="attention" id={warning}>
                  <Words>
                    Di solito Job Radar usa l&apos;AI di questo computer, e il CV e gli annunci restano qui. Con {company.ai},
                    per questo profilo <Strong>il CV di {name}, le note del profilo e gli annunci vengono mandati{' '}
                    {company.toCompany}</Strong>
                    {provider === 'deepseek' ? ", un'azienda cinese, che li elabora e li conserva " : ", l'azienda che fa Claude, che li elabora "}
                    {company.servers}. Del CV va il testo com&apos;è scritto: anche indirizzo, telefono e data di nascita, se ci sono.
                  </Words>
                  {provider === 'deepseek' && (
                    <Words>
                      Nel gennaio 2025 il Garante per la protezione dei dati personali ha ordinato a DeepSeek di non trattare
                      più i dati delle persone in Italia, perché non aveva spiegato quali dati raccoglie, perché e dove li
                      conserva; per quanto se ne sa, la questione non è chiusa. Sceglila solo se per {name} va bene così.
                    </Words>
                  )}
                  {household ? (
                    <Words>
                      Le richieste si pagano con la chiave di casa, messa da chi gestisce Job Radar con il suo credito, che
                      vede anche quante richieste fa questo profilo e quanto costano. Puoi tornare all&apos;AI di questo
                      computer quando vuoi.
                    </Words>
                  ) : (
                    <Words>
                      Le richieste si pagano con una chiave tua, creata{' '}
                      <a href={company.keyUrl} target="_blank" rel="noreferrer">{company.inConsole}</a>{' '}
                      con il credito che ci metti. La chiave resta su questo computer, protetta. Puoi tornare all&apos;AI di questo
                      computer quando vuoi: la chiave viene cancellata.
                    </Words>
                  )}
                </Notice>
                {householdOffered && (
                  <Group label="Con quale chiave" description="Chi gestisce Job Radar ha messo una chiave di casa e la concede a questo profilo."
                    render={<RadioGroup<boolean> value={withHousehold} onValueChange={setWithHousehold} />}>
                    <Radio size="m" value={true} label="La chiave di casa" />
                    <Radio size="m" value={false} label="Una chiave tua" />
                  </Group>
                )}
                <Choice label="Modello" value={model} onChange={setModel} options={modelOptions(provider).map((m) => [m.id, m.label])}
                  description={estimateNote(provider)} />
              </>
            )}
            {!household && (
              <Stack maxWidth="32rem">
                <Textfield type="password" autoComplete="off" spellCheck={false} placeholder={`${PROVIDER[keyFor].keyStart}…`} value={key} fullWidth
                  label={`${form === 'on' ? 'Chiave API di' : ownKey ? 'Nuova chiave API di' : 'La tua chiave API di'} ${PROVIDER[keyFor].company}`}
                  onValueChange={setKey} invalid={typedError !== null} error={typedError} />
              </Stack>
            )}
            {form === 'on' && (
              <Check checked={understood} onCheckedChange={setUnderstood} aria-describedby={warning}
                label={`Ho capito: il CV di ${name} e gli annunci vanno ${cloudWhere(provider)}`} />
            )}
            <Row>
              <Button type="submit" variant="primary"
                disabled={action.busy || (!household && (!key || typedError !== null)) || (form === 'on' && !understood)}>
                {action.busy ? 'Controllo la chiave…' : form === 'on' ? `Usa ${company.ai}` : ownKey ? 'Cambia chiave' : 'Usa la tua chiave'}
              </Button>
              <Button variant="flat" disabled={action.busy} onClick={close}>Annulla</Button>
            </Row>
          </Stack>
        </form>
      )}
      <StatusText msg={action.msg} />
    </Group>
  );
}
