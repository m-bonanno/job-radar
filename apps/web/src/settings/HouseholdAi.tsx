import { useEffect, useId, useRef, useState } from 'react';
import { Button, Stack, Text, Textfield } from '@viraui/react';
import { CLOUD_PROVIDERS, PROVIDER, type CloudProvider } from '../../../../shared/cloudAi.ts';
import { api, type HouseholdAi } from '../api.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { Group, Hint, Item, Row, Strong, Words } from '../components/Section.tsx';
import { StatusText } from '../components/Status.tsx';
import { Toggle } from '../components/Toggle.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { useDirty } from '../lib/dirty.ts';
import {
  balanceLine, dollars, grantSaved, householdRemoveAsk, keyError, LIMIT_HINT, limitField, typedLimit,
} from '../lib/cloudAi.ts';
import { FORM_WIDTH } from './SecretField.tsx';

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

  if (loadError) return <Words color="var(--bad)">Non riesco a leggere le chiavi di casa: {loadError}</Words>;
  if (!view) return <Hint>Caricamento…</Hint>;
  const keys = view.keys.length;

  return (
    <>
      <Hint>
        Di solito ogni profilo usa l&apos;AI di questo computer. Chi vuole un&apos;AI su internet, Claude (di Anthropic) o
        DeepSeek, la sceglie in Profilo → AI e voti → «Quale AI usa» con una chiave sua. Qui puoi mettere una{' '}
        <Strong>chiave di casa</Strong> per ciascuna, pagata con il tuo credito, e dire quali profili possono usarle. Ogni
        profilo decide comunque da sé: finché non ne sceglie una, il suo CV resta su questo computer.
      </Hint>

      {CLOUD_PROVIDERS.map((provider) => (
        <HouseholdKey key={provider} provider={provider} view={view} onView={setView} />
      ))}

      {keys > 0 && view.profiles.length > 0 && (
        <Group label={keys > 1 ? 'Quali profili possono usarle' : 'Quali profili possono usarla'}
          description={'Per ciascuno puoi mettere un massimo di spesa al mese, in dollari: raggiunto quello, i suoi nuovi annunci aspettano '
              + 'il 1° del mese. Job Radar fa il conto da sé, con i prezzi di listino: per un tetto sicuro su Claude mettine uno anche '
              + 'nella console di Anthropic; DeepSeek si paga in anticipo e non spende più del credito.'}>
          <Stack rowGap="l" hPadding={[0, 0]} render={<ul />}>
            {view.profiles.map((p) => (
              <Stack key={p.id} rowGap="m" render={<li />}>
                <Toggle label={p.name} checked={p.granted} disabled={action.busy}
                  description={p.using ? (keys > 1 ? `Usa quella per ${PROVIDER[p.using].ai}` : 'La sta usando') : undefined}
                  onCheckedChange={(granted) => void action.run(async () => {
                    setView(await api.grantHouseholdKey(p.id, granted));
                    return grantSaved(p.name, granted, p.using !== null, keys);
                  })} />
                {p.granted && <HouseholdLimit profile={p} onView={setView} />}
              </Stack>
            ))}
          </Stack>
        </Group>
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
  const [asking, setAsking] = useState(false);
  const id = useId();
  const typedError = key ? keyError(key, provider) : null;
  useDirty(id, key !== '');
  const using = view.profiles.filter((p) => p.using === provider).map((p) => p.name);
  const line = set && !open;
  // Saved or cancelled, the field gives its place, and the focus, to the line
  const change = useReturnFocus(!line);
  const field = useRef<HTMLInputElement>(null);
  const close = () => {
    setOpen(false);
    setKey('');
  };

  return (
    <Stack rowGap="s">
      {line ? (
        <Item actions={(
          <>
            <Button size="s" variant="secondary" ref={change} aria-label={`Cambia: chiave di casa per ${company.ai}`} onClick={() => setOpen(true)}>Cambia</Button>
            <Button size="s" variant="secondary" aria-label={`Togli: chiave di casa per ${company.ai}`} disabled={action.busy}
              onClick={() => setAsking(true)}>Togli</Button>
          </>
        )}>
          <Text size="s" weight="semibold">Chiave di casa per {company.ai}</Text>
          <Hint>{set.keyHint}</Hint>
          {set.problem && <Words color="var(--bad)" role="alert">{set.problem}</Words>}
          {set.balance && <Hint color={set.balance.low ? 'var(--bad)' : undefined}>{balanceLine(set.balance)}</Hint>}
        </Item>
      ) : (
        <form onSubmit={(e) => {
          e.preventDefault();
          if (!key || typedError) return;
          void action.run(async () => {
            onView(await api.saveHouseholdKey(provider, key.trim()));
            close();
            return open ? 'Chiave di casa cambiata.' : 'Chiave di casa salvata. Ora scegli quali profili possono usarla.';
          });
        }}>
          <Stack rowGap="m" maxWidth={FORM_WIDTH}>
            <Textfield ref={field} type="password" autoComplete="off" spellCheck={false} placeholder={`${company.keyStart}…`} value={key} fullWidth
              label={open ? `Nuova chiave di casa per ${company.ai}` : `Chiave di casa per ${company.ai} (facoltativa)`}
              onValueChange={setKey} autoFocus={open} invalid={typedError !== null} error={typedError} description={(
                <>
                  Una chiave API di {company.company}, creata{' '}
                  <a href={company.keyUrl} target="_blank" rel="noreferrer">{company.inConsole}</a>{' '}
                  con il credito che ci metti. Resta su questo computer, protetta: nessuno la può rileggere.
                  {provider === 'deepseek' && (
                    <> DeepSeek è un&apos;azienda cinese: il CV e gli annunci dei profili che la scelgono vanno {company.servers}.
                      Ogni profilo vede l&apos;avviso completo prima di sceglierla.</>
                  )}
                </>
              )} />
            <Row>
              <Button type="submit" variant="secondary" disabled={action.busy || !key || typedError !== null}>
                {action.busy ? 'Controllo la chiave…' : 'Salva'}
              </Button>
              {open && <Button variant="flat" disabled={action.busy} onClick={close}>Annulla</Button>}
            </Row>
          </Stack>
        </form>
      )}
      <ConfirmDialog {...householdRemoveAsk(using, provider)} open={asking} confirm="Sì, togli la chiave" cancel="Annulla" back={field}
        onCancel={() => setAsking(false)} onConfirm={() => void action.run(async () => {
          onView(await api.removeHouseholdKey(provider));
          return 'Chiave di casa tolta.';
        }).then(() => setAsking(false))} />
      <StatusText msg={action.msg} />
    </Stack>
  );
}

/** A profile's monthly limit on the household's keys, with what it spent this month: saved on its own */
function HouseholdLimit({ profile, onView }: { profile: HouseholdAi['profiles'][number]; onView: (v: HouseholdAi) => void }) {
  const action = useAction(8000);
  const [typed, setTyped] = useState<string>();
  const id = useId();
  const field = typed ?? limitField(profile.monthlyLimit);
  const value = typedLimit(field);
  useDirty(id, typed !== undefined && value !== profile.monthlyLimit);
  const wrong = value === undefined;
  const save = () => {
    if (value === undefined || value === profile.monthlyLimit) return;
    void action.run(async () => {
      onView(await api.householdLimit(profile.id, value));
      setTyped(undefined);
      return value === null ? `Massimo tolto per ${profile.name}.` : `Salvato: ${profile.name} al massimo ${dollars(value)} al mese.`;
    });
  };
  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      save();
    }}>
      <Stack rowGap="s" maxWidth="20rem">
        <Textfield label="Massimo al mese ($)" description={`Questo mese ${dollars(profile.spent)}.`} invalid={wrong} error={wrong && LIMIT_HINT}
          inputMode="decimal" value={field} placeholder="nessuno" onValueChange={setTyped} fullWidth
          endAddon={(
            <Button type="button" size="s" variant="secondary" disabled={action.busy || wrong || value === profile.monthlyLimit} onClick={save}>Salva</Button>
          )} />
        <StatusText msg={action.msg} />
      </Stack>
    </form>
  );
}
