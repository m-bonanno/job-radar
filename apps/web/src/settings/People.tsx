import { useEffect, useId, useState } from 'react';
import { api, type Household, type Person, type UserRole } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { ownerOfProfile, ROLE_LABEL } from '../lib/auth.ts';
import { ownerSaved } from '../lib/cloudAi.ts';

const ROLES: UserRole[] = ['member', 'admin'];

/**
 * Impostazioni → «Persone» (AUTH_MODE=household, admins only): who can enter, what they may do, a forgotten PIN
 * taken away, and whose each profile is (every profile by name: an admin doesn't see the others' postings)
 */
export function People({ me }: { me: Person }) {
  const [household, setHousehold] = useState<Household>();
  const people = household?.people;
  const profiles = household?.profiles ?? [];
  const [name, setName] = useState('');
  const [role, setRole] = useState<UserRole>('member');
  const [removing, setRemoving] = useState<string>();
  const action = useAction(8000);
  const nameId = useId();

  const reload = async () => setHousehold(await api.users());
  useEffect(() => {
    void action.run(reload);
  }, []);
  const change = (fn: () => Promise<unknown>, done: string) => action.run(async () => {
    await fn();
    await reload();
    return done;
  });

  return (
    <div className="section" id="persone">
      <h2>Persone</h2>
      <p className="hint">
        Chi può entrare in Job Radar. Ogni persona entra con il proprio nome e, se lo sceglie, un PIN, e vede solo i
        propri profili; chi amministra vede anche Impostazioni e Stato. Dagli altri dispositivi si entra con la password
        di casa (UI_PASSWORD) più il PIN.
      </p>
      {people && (
        <ul className="people-list">
          {people.map((p) => (
            <li key={p.id} className="person-row">
              <strong>{p.name}{p.id === me.id && ' (tu)'}</strong>
              <select aria-label={`Cosa può fare ${p.name}`} value={p.role} disabled={action.busy}
                onChange={(e) => void change(() => api.updateUser(p.id, { role: e.target.value as UserRole }), 'Salvato.')}>
                {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
              </select>
              <span className="hint">{p.hasPin ? 'con PIN' : 'senza PIN'}</span>
              {p.hasPin && p.id !== me.id && (
                <button type="button" className="btn ghost" disabled={action.busy}
                  onClick={() => void change(() => api.updateUser(p.id, { clearPin: true }), `PIN di ${p.name} tolto: entra con il solo nome e può sceglierne uno nuovo da «Il tuo PIN».`)}>
                  Togli il PIN
                </button>
              )}
              {removing === p.id ? (
                <span className="add-row">
                  <button type="button" className="btn danger" disabled={action.busy} onClick={() => {
                    setRemoving(undefined);
                    void change(() => api.removeUser(p.id), `${p.name} non può più entrare. I suoi profili restano, senza nessuno, con l'AI di questo computer.`);
                  }}>Sì, rimuovi</button>
                  <button type="button" className="btn ghost" onClick={() => setRemoving(undefined)}>Annulla</button>
                </span>
              ) : (
                p.id !== me.id && <button type="button" className="btn ghost" onClick={() => setRemoving(p.id)}>Rimuovi</button>
              )}
            </li>
          ))}
        </ul>
      )}

      <form className="add-row" onSubmit={(e) => {
        e.preventDefault();
        void change(async () => {
          await api.addUser({ name, role });
          setName('');
        }, 'Fatto: ora può entrare scegliendo il suo nome.');
      }}>
        <label className="sr-only" htmlFor={nameId}>Nome della persona</label>
        <input id={nameId} value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome" required />
        <select aria-label="Cosa può fare" value={role} onChange={(e) => setRole(e.target.value as UserRole)}>
          {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
        </select>
        <button type="submit" className="btn" disabled={action.busy}>Aggiungi</button>
      </form>

      {people && profiles.length > 0 && (
        <div className="field">
          <span>Di chi è ogni profilo</span>
          <ul className="people-list">
            {profiles.map((pr) => (
              <li key={pr.id} className="person-row">
                <span>{pr.name}</span>
                <select aria-label={`Di chi è il profilo ${pr.name}`} value={ownerOfProfile(people, pr.id)} disabled={action.busy}
                  onChange={(e) => void action.run(async () => {
                    const { aiOff } = await api.setOwner(pr.id, e.target.value || null);
                    await reload();
                    return ownerSaved(pr.name, aiOff);
                  })}>
                  <option value="">Nessuno (lo vede chi amministra)</option>
                  {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </li>
            ))}
          </ul>
        </div>
      )}
      <StatusText msg={action.msg} />
    </div>
  );
}
