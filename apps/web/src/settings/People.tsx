import { useEffect, useId, useState } from 'react';
import { api, type Household, type Person, type UserRole } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { ownerOfProfile, ROLE_LABEL } from '../lib/auth.ts';
import { ownerChangeWarning, ownerSaved } from '../lib/cloudAi.ts';
import { HouseholdSwitch } from './DesktopApp.tsx';

const ROLES: UserRole[] = ['member', 'admin'];

/**
 * Impostazioni → «Persone» (AUTH_MODE=household, admins only): who can enter, what they may do, a forgotten PIN
 * taken away, and whose each profile is (every profile by name: an admin doesn't see the others' postings). In the
 * desktop app's window (`desktop`) the password is the one of «Dal telefono», and sign-in can be turned off here
 */
export function People({ me, desktop = false }: { me: Person; desktop?: boolean }) {
  const [household, setHousehold] = useState<Household>();
  const people = household?.people;
  const profiles = household?.profiles ?? [];
  const [name, setName] = useState('');
  const [role, setRole] = useState<UserRole>('member');
  const [removing, setRemoving] = useState<string>();
  // Asked first, with what it costs: a PIN taken away, a profile changing hands that turns its AI on the internet off
  const [unpinning, setUnpinning] = useState<string>();
  const [moving, setMoving] = useState<{ profile: string; to: string }>();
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
        {desktop ? ' scelta in «Dal telefono»' : ' di casa (UI_PASSWORD)'} più il PIN.
      </p>
      {people && (
        <ul className="people-list">
          {people.map((p) => (
            <li key={p.id} className="person-row">
              <strong>{p.name}{p.id === me.id && ' (tu)'}</strong>
              {/* Not one's own: an admin who made themself a member would lose Impostazioni at once */}
              <select aria-label={`Cosa può fare ${p.name}`} value={p.role} disabled={action.busy || p.id === me.id}
                title={p.id === me.id ? 'Il tuo ruolo lo può cambiare solo un\'altra persona che amministra' : undefined}
                onChange={(e) => void change(() => api.updateUser(p.id, { role: e.target.value as UserRole }), 'Salvato.')}>
                {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
              </select>
              <span className="hint">{p.hasPin ? 'con PIN' : 'senza PIN'}</span>
              {p.hasPin && p.id !== me.id && (unpinning === p.id ? (
                <span className="add-row confirm">
                  <span>Senza PIN chiunque usi questo computer può entrare come {p.name}, finché non ne sceglie uno nuovo.</span>
                  <button type="button" className="btn danger" disabled={action.busy} onClick={() => {
                    setUnpinning(undefined);
                    void change(() => api.updateUser(p.id, { clearPin: true }), `PIN di ${p.name} tolto: entra con il solo nome e può sceglierne uno nuovo da «Metti un PIN», sotto il suo nome in alto.`);
                  }}>Sì, togli il PIN</button>
                  <button type="button" className="btn ghost" onClick={() => setUnpinning(undefined)}>Annulla</button>
                </span>
              ) : (
                <button type="button" className="btn ghost" disabled={action.busy} onClick={() => setUnpinning(p.id)}>Togli il PIN</button>
              ))}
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
            {profiles.map((pr) => {
              const give = (to: string) => void action.run(async () => {
                setMoving(undefined);
                const { aiOff } = await api.setOwner(pr.id, to || null);
                await reload();
                return ownerSaved(pr.name, aiOff);
              });
              const asking = moving?.profile === pr.id ? moving : undefined;
              return (
                <li key={pr.id} className="person-row">
                  <span>{pr.name}</span>
                  <select aria-label={`Di chi è il profilo ${pr.name}`} value={asking?.to ?? ownerOfProfile(people, pr.id)}
                    disabled={action.busy}
                    onChange={(e) => (pr.cloud ? setMoving({ profile: pr.id, to: e.target.value }) : give(e.target.value))}>
                    <option value="">Nessuno (lo vede chi amministra)</option>
                    {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                  {asking && pr.cloud && (
                    <span className="add-row confirm">
                      <span>{ownerChangeWarning(pr.name, pr.cloud)}</span>
                      <button type="button" className="btn danger" disabled={action.busy} onClick={() => give(asking.to)}>Sì, cambia</button>
                      <button type="button" className="btn ghost" onClick={() => setMoving(undefined)}>Annulla</button>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <StatusText msg={action.msg} />
      {desktop && <HouseholdSwitch on />}
    </div>
  );
}
