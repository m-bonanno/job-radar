import { useEffect, useId, useState } from 'react';
import { Button, Switch, Textfield } from '@viraui/react';
import { CLOUD_PROVIDERS, PROVIDER, type CloudProvider } from '../../../../shared/cloudAi.ts';
import { api, type HouseholdAi } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useDirty } from '../lib/dirty.ts';
import {
  balanceLine, dollars, grantSaved, householdRemoveText, keyError, LIMIT_HINT, limitField, typedLimit,
} from '../lib/cloudAi.ts';

/**
 * Impostazioni → «AI su internet» (#133, #187): a household key for Claude and one for DeepSeek, paid with the admin's
 * credit, and the profiles that may use them (every profile by name, as in «Persone»; one leave for both keys). Each
 * profile still chooses in Profilo whether to use one: until it does, its CV stays on this computer.
 */
export function HouseholdAiSettings() {
  const [view, setView] = useState<HouseholdAi>();
  const [loadError, setLoadError] = useState<string>();
  // The profiles' leave has its own message, under the list; each key its own, under the key (#248)
  const action = useAction(8000);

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

  if (loadError) return <p className="hint bad">Non riesco a leggere le chiavi di casa: {loadError}</p>;
  if (!view) return <p className="hint">Caricamento…</p>;
  const keys = view.keys.length;

  return (
    <>
      <p className="hint">
        Di solito ogni profilo usa l&apos;AI di questo computer. Chi vuole un&apos;AI su internet, Claude (di Anthropic) o
        DeepSeek, la sceglie in Profilo → AI e voti → «Quale AI usa» con una chiave sua. Qui puoi mettere una{' '}
        <strong>chiave di casa</strong> per ciascuna, pagata con il tuo credito, e dire quali profili possono usarle. Ogni
        profilo decide comunque da sé: finché non ne sceglie una, il suo CV resta su questo computer.
      </p>

      {CLOUD_PROVIDERS.map((provider) => (
        <HouseholdKey key={provider} provider={provider} view={view} onView={setView} />
      ))}

      {keys > 0 && view.profiles.length > 0 && (
        <div className="field">
          <span>{keys > 1 ? 'Quali profili possono usarle' : 'Quali profili possono usarla'}</span>
          <small className="hint">
            Per ciascuno puoi mettere un massimo di spesa al mese, in dollari: raggiunto quello, i suoi nuovi annunci aspettano
            il 1° del mese. Job Radar fa il conto da sé, con i prezzi di listino: per un tetto sicuro su Claude mettine uno anche
            nella console di Anthropic; DeepSeek si paga in anticipo e non spende più del credito.
          </small>
          <ul className="people-list">
            {view.profiles.map((p) => (
              <li key={p.id} className="person-row">
                <div>
                  <Switch size="m" label={p.name} checked={p.granted} disabled={action.busy}
                    onCheckedChange={(granted) => void action.run(async () => {
                      setView(await api.grantHouseholdKey(p.id, granted));
                      return grantSaved(p.name, granted, p.using !== null, keys);
                    })} />
                </div>
                {p.using && <span className="hint">{keys > 1 ? `usa quella per ${PROVIDER[p.using].ai}` : 'la sta usando'}</span>}
                {p.granted && <HouseholdLimit profile={p} onView={setView} />}
              </li>
            ))}
          </ul>
        </div>
      )}
      <StatusText msg={action.msg} />
    </>
  );
}

/** One company's household key: its last characters, «Cambia» and «Togli»; or the field to put one. Its messages under it */
function HouseholdKey({ provider, view, onView }: {
  provider: CloudProvider; view: HouseholdAi; onView: (v: HouseholdAi) => void;
}) {
  const company = PROVIDER[provider];
  const action = useAction(8000);
  const set = view.keys.find((k) => k.provider === provider);
  // The key's form, while one is set: to change it
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const ids = { key: useId(), hint: useId() };
  const typedError = key ? keyError(key, provider) : null;
  useDirty(ids.key, key !== '');
  const using = view.profiles.filter((p) => p.using === provider).map((p) => p.name);
  const close = () => {
    setOpen(false);
    setKey('');
  };

  return (
    <>
      {set && !open ? (
        <div className="field">
          <p className="key-line">
            <span className="key-label">Chiave di casa per {company.ai}</span>
            <b>{set.keyHint}</b>
            <span aria-hidden="true">·</span>
            <button type="button" className="link" aria-label={`Cambia: chiave di casa per ${company.ai}`} onClick={() => setOpen(true)}>Cambia</button>
            <span aria-hidden="true">·</span>
            <button type="button" className="link" aria-label={`Togli: chiave di casa per ${company.ai}`}
              onClick={() => setConfirmRemove(true)}>Togli</button>
          </p>
          {set.problem && <p className="hint bad" role="alert">{set.problem}</p>}
          {set.balance && <small className={set.balance.low ? 'hint bad' : 'hint'}>{balanceLine(set.balance)}</small>}
        </div>
      ) : (
        <div className="field">
          <label htmlFor={ids.key}>{open ? `Nuova chiave di casa per ${company.ai}` : `Chiave di casa per ${company.ai} (facoltativa)`}</label>
          <small className="hint" id={ids.hint}>
            Una chiave API di {company.company}, creata{' '}
            <a href={company.keyUrl} target="_blank" rel="noreferrer">{company.inConsole}</a>{' '}
            con il credito che ci metti. Resta su questo computer, protetta: nessuno la può rileggere.
            {provider === 'deepseek' && (
              <> DeepSeek è un&apos;azienda cinese: il CV e gli annunci dei profili che la scelgono vanno {company.servers}.
                Ogni profilo vede l&apos;avviso completo prima di sceglierla.</>
            )}
          </small>
          <form className="add-row" onSubmit={(e) => {
            e.preventDefault();
            if (!key || typedError) return;
            void action.run(async () => {
              onView(await api.saveHouseholdKey(provider, key.trim()));
              close();
              return open ? 'Chiave di casa cambiata.' : 'Chiave di casa salvata. Ora scegli quali profili possono usarla.';
            });
          }}>
            <div className="grow">
              <Textfield id={ids.key} type="password" autoComplete="off" spellCheck={false} placeholder={`${company.keyStart}…`} value={key}
                onValueChange={setKey} aria-describedby={ids.hint} invalid={typedError ? true : undefined} />
            </div>
            <Button type="submit" variant="secondary" disabled={action.busy || !key || typedError !== null}>
              {action.busy ? 'Controllo la chiave…' : 'Salva'}
            </Button>
            {open && <Button variant="flat" disabled={action.busy} onClick={close}>Annulla</Button>}
          </form>
          {typedError && <small className="hint bad">{typedError}</small>}
        </div>
      )}

      {confirmRemove && (
        <div className="add-row confirm">
          <span>{householdRemoveText(using, provider)}</span>
          <Button variant="destructive" disabled={action.busy} onClick={() => void action.run(async () => {
            onView(await api.removeHouseholdKey(provider));
            setConfirmRemove(false);
            return 'Chiave di casa tolta.';
          })}>Sì, togli la chiave</Button>
          <Button variant="flat" autoFocus onClick={() => setConfirmRemove(false)}>Annulla</Button>
        </div>
      )}
      <StatusText msg={action.msg} />
    </>
  );
}

/** A profile's monthly limit on the household's keys, with what it spent this month: saved on its own */
function HouseholdLimit({ profile, onView }: { profile: HouseholdAi['profiles'][number]; onView: (v: HouseholdAi) => void }) {
  const action = useAction(8000);
  const [typed, setTyped] = useState<string>();
  const ids = { field: useId(), hint: useId() };
  const field = typed ?? limitField(profile.monthlyLimit);
  const value = typedLimit(field);
  useDirty(ids.field, typed !== undefined && value !== profile.monthlyLimit);
  const save = (monthly: number | null) => void action.run(async () => {
    onView(await api.householdLimit(profile.id, monthly));
    setTyped(undefined);
    return monthly === null ? `Massimo tolto per ${profile.name}.` : `Salvato: ${profile.name} al massimo ${dollars(monthly)} al mese.`;
  });
  return (
    <form className="add-row" onSubmit={(e) => {
      e.preventDefault();
      if (value !== undefined && value !== profile.monthlyLimit) save(value);
    }}>
      <label htmlFor={ids.field}>Massimo al mese ($)</label>
      <div className="grow">
        <Textfield id={ids.field} inputMode="decimal" size={8} value={field} placeholder="nessuno" aria-describedby={ids.hint}
          invalid={value === undefined ? true : undefined} onValueChange={setTyped} />
      </div>
      <Button type="submit" variant="secondary" disabled={action.busy || value === undefined || value === profile.monthlyLimit}>Salva</Button>
      <small className={value === undefined ? 'hint bad' : 'hint'} id={ids.hint}>
        {value === undefined ? LIMIT_HINT : `Questo mese ${dollars(profile.spent)}.`}
      </small>
      <StatusText msg={action.msg} />
    </form>
  );
}
