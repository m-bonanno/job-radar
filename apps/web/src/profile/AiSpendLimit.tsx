import { useId, useState } from 'react';
import { Textfield } from '@viraui/react';
import { api, type ProfileAi } from '../api.ts';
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
  const ids = { field: useId(), hint: useId() };
  if (!cloud) return null;
  const { limit, balance } = cloud;
  const own = limit.from === 'own';
  const field = typed ?? limitField(limit.monthly);
  const value = typedLimit(field);
  const unchanged = value === limit.monthly;

  const save = (monthly: number | null) => void action.run(async () => {
    onView(await api.setAiLimit(profileId, monthly));
    setTyped(undefined);
    return monthly === null ? 'Massimo tolto.' : `Salvato: al massimo ${dollars(monthly)} al mese.`;
  });

  return (
    <>
      <small className={limit.reached ? 'hint bad' : 'hint'} role={limit.reached ? 'alert' : undefined}>
        {limitLine(limit, view.usage.month.cost)}
      </small>
      {balance && <small className={balance.low ? 'hint bad' : 'hint'}>{balanceLine(balance)}</small>}
      {own && (
        <form className="add-row" onSubmit={(e) => {
          e.preventDefault();
          if (value !== undefined && !unchanged) save(value);
        }}>
          <label htmlFor={ids.field}>Massimo al mese ($)</label>
          <div className="grow">
            <Textfield id={ids.field} inputMode="decimal" size={8} value={field} placeholder="nessuno" aria-describedby={ids.hint}
              invalid={value === undefined ? true : undefined} onValueChange={setTyped} />
          </div>
          <button type="submit" className="btn" disabled={action.busy || value === undefined || unchanged}>Salva</button>
          {limit.monthly !== null && (
            <button type="button" className="btn ghost" disabled={action.busy} onClick={() => save(null)}>Togli il massimo</button>
          )}
        </form>
      )}
      {own && (
        <small className={value === undefined ? 'hint bad' : 'hint'} id={ids.hint}>
          {value === undefined ? LIMIT_HINT : limitNote(cloud.provider)}
        </small>
      )}
      <StatusText msg={action.msg} />
    </>
  );
}
