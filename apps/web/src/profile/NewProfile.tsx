import { useState } from 'react';
import { api, type Profile } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';

/** First steps for a new profile: who, where, which jobs. Everything else is set in the Profile tab. */
export function NewProfile(props: { first: boolean; onCreated: (p: Profile) => void; onCancel?: () => void }) {
  const { first, onCreated, onCancel } = props;
  const [name, setName] = useState('');
  const [town, setTown] = useState('');
  const [jobs, setJobs] = useState('');
  const create = useAction();
  const queries = jobs.split(/[,\n]/).map((q) => q.trim()).filter(Boolean);

  return (
    <section className="profile" aria-label="Nuovo profilo">
      <form className="section stack" onSubmit={(e) => {
        e.preventDefault();
        void create.run(async () => onCreated(await api.createProfile({ name: name.trim(), town: town.trim(), queries })));
      }}>
        <h2>{first ? 'Benvenuto in Job Radar' : 'Nuovo profilo'}</h2>
        <p className="hint">
          {first ? 'Per iniziare servono tre cose. ' : ''}Dopo potrai aggiungere il CV, le zone, gli orari e le preferenze nella scheda Profilo.
        </p>
        <label className="field">
          <span>Nome</span>
          <input type="text" value={name} maxLength={80} required autoFocus onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>Città o paese dove cercare</span>
          <input type="text" value={town} maxLength={100} required placeholder="Per esempio Bologna"
            onChange={(e) => setTown(e.target.value)} />
        </label>
        <label className="field">
          <span>Lavori da cercare</span>
          <small className="hint">Separati da virgole, come li scriveresti su un sito di annunci.</small>
          <textarea rows={3} value={jobs} required placeholder="segretaria, receptionist, impiegata amministrativa"
            onChange={(e) => setJobs(e.target.value)} />
        </label>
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
