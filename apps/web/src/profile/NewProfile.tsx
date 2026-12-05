import { useState } from 'react';
import { PROFILE_LIMITS as LIMITS } from '../../../../shared/rules.ts';
import { relatedGroups } from '../../../../shared/suggestions.ts';
import { api, type Profile } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { guideList } from '../lib/firstSteps.ts';
import { TermsPicker } from './TermsPicker.tsx';

/** First steps for a new profile: who, where, which jobs. Everything else is set in the Profile tab. */
export function NewProfile(props: { first: boolean; manage: boolean; onCreated: (p: Profile) => void; onCancel?: () => void }) {
  const { first, manage, onCreated, onCancel } = props;
  const [name, setName] = useState('');
  const [town, setTown] = useState('');
  const [queries, setQueries] = useState<string[]>([]);
  const create = useAction();

  return (
    <section className="page" aria-label="Nuovo profilo">
      <form className="section stack" onSubmit={(e) => {
        e.preventDefault();
        void create.run(async () => onCreated(await api.createProfile({ name: name.trim(), town: town.trim(), queries })));
      }}>
        <h2>{first ? 'Ti diamo il benvenuto in Job Radar' : 'Nuovo profilo'}</h2>
        <p className="hint">
          {first ? 'Per iniziare servono' : 'Servono'} tre cose; poi i primi passi, uno alla volta: {guideList(manage)}.
          Zone, orari e preferenze si scelgono quando vuoi nella scheda Profilo.
        </p>
        <label className="field">
          <span>Nome di chi cerca lavoro</span>
          <small className="hint">Basta il nome: l'AI lo usa nelle spiegazioni.</small>
          <input type="text" value={name} maxLength={LIMITS.name} required autoFocus autoComplete="given-name"
            onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>Città o paese dove cercare lavoro</span>
          <small className="hint">Le zone precise le scegli dopo.</small>
          <input type="text" value={town} maxLength={LIMITS.town} required placeholder="Per esempio Bologna"
            onChange={(e) => setTown(e.target.value)} />
        </label>
        <div className="field">
          <span>Che lavori cerchi?</span>
          <small className="hint">Tocca un suggerimento o scrivi un lavoro e premi Invio. Ogni parola è una ricerca in più.</small>
          <TermsPicker terms={queries} onChange={setQueries} limit={LIMITS.queries} label="Lavori da cercare" placeholder="Scrivi un lavoro, es. segreteria"
            suggestions={relatedGroups(queries).map(({ group, related }) => ({ heading: group.area, words: group.words, related }))} />
        </div>
        <div className="add-row">
          <button type="submit" className="btn primary" disabled={create.busy || !name.trim() || !town.trim() || !queries.length}>
            {create.busy ? 'Creo…' : 'Crea il profilo'}
          </button>
          {onCancel && <button type="button" className="btn ghost" onClick={onCancel}>Annulla</button>}
        </div>
        <StatusText msg={create.msg} />
      </form>
    </section>
  );
}
