import { useState } from 'react';
import { Button } from '@viraui/react';
import { api } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { hasAfter } from '../lib/requirements.ts';
import {
  REQUIREMENT_GROUP_LABEL, TICKABLE, type Requirement, type RequirementGroup,
} from '../../../../shared/requirements.ts';
import { Check } from '../components/Check.tsx';
import { Columns } from './Columns.tsx';

const GROUPS = Object.keys(REQUIREMENT_GROUP_LABEL) as RequirementGroup[];

/**
 * «Cosa hai» (#265): the licences, certificates and availability to tick, so each card can say «ce l'hai» or «non ce
 * l'hai». «Suggerisci dal CV» marks what the CVs name (fixed rules, no AI), for the person to tick: never ticked by
 * itself. Nothing ticked is «not said» (no card judges it), not «has nothing»
 */
export function HasSettings(props: { profileId: string; hasCv: boolean; has?: Requirement[]; onChange: (has?: Requirement[]) => void }) {
  const { profileId, hasCv, has, onChange } = props;
  const [fromCv, setFromCv] = useState<Requirement[]>([]);
  const suggest = useAction();
  const ticked = has ?? [];

  const fromTheCv = () => suggest.run(async () => {
    const { found } = await api.hasFromCv(profileId);
    setFromCv(found);
    const fresh = found.filter((id) => !ticked.includes(id));
    if (!found.length) return 'Nel CV non ci sono patenti o attestati che Job Radar sappia riconoscere.';
    if (!fresh.length) return 'Quelli che il CV nomina sono già spuntati.';
    return `Il CV nomina ${fresh.length === 1 ? 'una cosa non spuntata' : `${fresh.length} cose non spuntate`} (segnate «dal CV»): spunta quelle che hai ancora.`;
  });

  return (
    <>
      <div className="add-row">
        <Button variant="secondary" disabled={!hasCv || suggest.busy} onClick={() => void fromTheCv()}>Suggerisci dal CV</Button>
        {!hasCv && <small className="hint">Carica un CV qui sopra per avere i suggerimenti.</small>}
        <StatusText msg={suggest.msg} />
      </div>
      <Columns colMinWidth="15rem">
        {GROUPS.map((g) => (
          <div key={g} className="preset-group">
            <h3>{REQUIREMENT_GROUP_LABEL[g]}</h3>
            <ul className="presets" aria-label={REQUIREMENT_GROUP_LABEL[g]}>
              {TICKABLE.filter((r) => r.group === g).map((r) => (
                <li key={r.id}>
                  <Check checked={ticked.includes(r.id)} onCheckedChange={(on) => onChange(hasAfter(has, r.id, on))}
                    label={<>{r.label}{fromCv.includes(r.id) && !ticked.includes(r.id) && <> <span className="fact-tag is-attention">dal CV</span></>}</>} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Columns>
    </>
  );
}
