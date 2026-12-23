import { useState } from 'react';
import { Button, Stack, Textfield } from '@viraui/react';
import { api, type ProfileAi } from '../api.ts';
import { Hint, Row } from '../components/Section.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { balanceLine, dollars, LIMIT_HINT, limitField, limitLine, limitNote, typedLimit } from '../lib/cloudAi.ts';

/**
 * Profilo, under «Quale AI usa»: the most the AI on the internet may cost in a month, and DeepSeek's credit as its
 * own API gives it. With the person's own key they set the limit here; with the household's it is the admin's, in
 * Impostazioni, and only shown. At the limit the profile's new postings wait until the 1st of the month.
 */
export function AiSpendLimit({ profileId, view, onView }: { profileId: string; view: ProfileAi; onView: (v: ProfileAi) => void }) {
  const cloud = view.cloud;
  const action = useAction(8000);
  const [typed, setTyped] = useState<string>();
  if (!cloud) return null;
  const { limit, balance } = cloud;
  const own = limit.from === 'own';
  const field = typed ?? limitField(limit.monthly);
  const value = typedLimit(field);
  const wrong = value === undefined;
  const ready = !action.busy && !wrong && value !== limit.monthly;

  const save = (monthly: number | null) => void action.run(async () => {
    onView(await api.setAiLimit(profileId, monthly));
    setTyped(undefined);
    return monthly === null ? 'Massimo tolto.' : `Salvato: al massimo ${dollars(monthly)} al mese.`;
  });

  return (
    <Stack rowGap="m" maxWidth="24rem">
      <Hint color={limit.reached ? 'var(--bad)' : undefined} role={limit.reached ? 'alert' : undefined}>{limitLine(limit, view.usage.month.cost)}</Hint>
      {balance && <Hint color={balance.low ? 'var(--bad)' : undefined}>{balanceLine(balance)}</Hint>}
      {own && (
        <form onSubmit={(e) => {
          e.preventDefault();
          if (ready) save(value);
        }}>
          <Stack rowGap="s">
            <Textfield label="Massimo al mese ($)" description={limitNote(cloud.provider)} invalid={wrong} error={wrong && LIMIT_HINT}
              inputMode="decimal" value={field} placeholder="nessuno" onValueChange={setTyped} fullWidth
              endAddon={<Button type="button" size="s" variant="secondary" disabled={!ready} onClick={() => ready && save(value)}>Salva</Button>} />
            {limit.monthly !== null && (
              <Row><Button size="s" variant="secondary" disabled={action.busy} onClick={() => save(null)}>Togli il massimo</Button></Row>
            )}
          </Stack>
        </form>
      )}
      <StatusText msg={action.msg} />
    </Stack>
  );
}
