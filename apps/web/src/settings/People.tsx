import { useEffect, useId, useRef, useState } from 'react';
import { Textfield } from '@viraui/react';
import { api, type Household, type Person, type PersonDetail, type UserRole } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { focusLost } from '../lib/a11y.ts';
import { ownerOfProfile, ROLE_LABEL } from '../lib/auth.ts';
import { ownerChangeWarning, ownerSaved } from '../lib/cloudAi.ts';
import { promoteText, removePersonText } from '../lib/settingsPage.ts';
import { HouseholdSwitch } from './DesktopApp.tsx';

const ROLES: UserRole[] = ['member', 'admin'];

/**
 * One person: what they may do, a forgotten PIN taken away, and «Togli». Each row has its own message, next to its
 * buttons (#248). Asked first, with what it costs: a PIN taken away, the person removed, someone made to manage
 * Job Radar; «Annulla» gives the focus back to what asked. A person removed takes the row away: the section says it
 * (`onRemoved`), before the list is reloaded
 */
export function PersonRow({ p, me, reload, onRemoved }: {
  p: Person; me: Person; reload: () => Promise<void>; onRemoved?: (text: string) => void;
}) {
  const action = useAction(8000);
  const [ask, setAsk] = useState<'pin' | 'remove' | 'promote'>();
  const mine = p.id === me.id;
  const roleSelect = useReturnFocus<HTMLSelectElement>(ask === 'promote');
  const pin = useReturnFocus(ask === 'pin');
  const togli = useReturnFocus(ask === 'remove');
  const change = (fn: () => Promise<unknown>, done: string, gone = false) => void action.run(async () => {
    setAsk(undefined);
    await fn();
    if (gone) onRemoved?.(done);
    await reload();
    return gone ? undefined : done;
  });
  const confirm = (text: string, label: string, onYes: () => void) => (
    <span className="add-row confirm">
      <span>{text}</span>
      <button type="button" className="btn danger" disabled={action.busy} onClick={onYes}>{label}</button>
      <button type="button" className="btn ghost" autoFocus disabled={action.busy} onClick={() => setAsk(undefined)}>Annulla</button>
    </span>
  );
  return (
    <li className="person-row">
      <strong>{p.name}{mine && ' (tu)'}</strong>
      {/* Not one's own: an admin who made themself a member would lose Impostazioni at once */}
      <select ref={roleSelect} aria-label={`Cosa può fare ${p.name}`} value={ask === 'promote' ? 'admin' : p.role} disabled={action.busy || mine}
        title={mine ? 'Il tuo ruolo lo può cambiare solo un\'altra persona che gestisce Job Radar' : undefined}
        onChange={(e) => {
          const role = e.target.value as UserRole;
          if (role === 'admin') setAsk('promote');
          else change(() => api.updateUser(p.id, { role }), `Salvato: ${p.name} usa Job Radar, senza Impostazioni né Stato.`);
        }}>
        {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
      </select>
      <span className="hint">{p.hasPin ? 'con PIN' : 'senza PIN'}</span>
      {p.hasPin && !mine && ask !== 'pin' && (
        <button type="button" className="btn ghost" ref={pin} disabled={action.busy} onClick={() => setAsk('pin')}>Togli il PIN</button>
      )}
      {!mine && ask !== 'remove' && (
        <button type="button" className="btn ghost" ref={togli} disabled={action.busy} onClick={() => setAsk('remove')}>Togli</button>
      )}
      {ask === 'promote' && confirm(promoteText(p.name), 'Sì, cambia', () => change(
        () => api.updateUser(p.id, { role: 'admin' }), `Salvato: ora anche ${p.name} gestisce Job Radar.`,
      ))}
      {ask === 'pin' && confirm(
        `Senza PIN chiunque usi questo computer può entrare come ${p.name}, finché non ne sceglie uno nuovo.`, 'Sì, togli il PIN',
        () => change(() => api.updateUser(p.id, { clearPin: true }),
          `PIN di ${p.name} tolto: entra con il solo nome e può sceglierne uno nuovo da «Metti un PIN», sotto il suo nome in alto.`),
      )}
      {ask === 'remove' && confirm(removePersonText(p.name), `Sì, togli ${p.name}`, () => change(
        () => api.removeUser(p.id), `${p.name} non può più entrare.`, true,
      ))}
      <StatusText msg={action.msg} />
    </li>
  );
}

/** Whose a profile is: changing hands turns its AI on the internet off, so that one is asked first */
function OwnerRow({ pr, people, reload }: { pr: Household['profiles'][number]; people: PersonDetail[]; reload: () => Promise<void> }) {
  const action = useAction(8000);
  const [moving, setMoving] = useState<string>();
  const give = (to: string) => void action.run(async () => {
    setMoving(undefined);
    const { aiOff } = await api.setOwner(pr.id, to || null);
    await reload();
    return ownerSaved(pr.name, aiOff);
  });
  return (
    <li className="person-row">
      <span>{pr.name}</span>
      <select aria-label={`Di chi è il profilo ${pr.name}`} value={moving ?? ownerOfProfile(people, pr.id)} disabled={action.busy}
        onChange={(e) => (pr.cloud ? setMoving(e.target.value) : give(e.target.value))}>
        <option value="">Nessuno (lo vede chi gestisce Job Radar)</option>
        {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      {moving !== undefined && pr.cloud && (
        <span className="add-row confirm">
          <span>{ownerChangeWarning(pr.name, pr.cloud)}</span>
          <button type="button" className="btn danger" disabled={action.busy} onClick={() => give(moving)}>Sì, cambia</button>
          <button type="button" className="btn ghost" autoFocus onClick={() => setMoving(undefined)}>Annulla</button>
        </span>
      )}
      <StatusText msg={action.msg} />
    </li>
  );
}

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
  const load = useAction(8000);
  const add = useAction(8000);
  // A person removed: their row goes, so the message is the section's, and the focus comes to its heading
  const removed = useAction(8000);
  const heading = useRef<HTMLHeadingElement>(null);
  const nameId = useId();

  const reload = async () => setHousehold(await api.users());
  const onRemoved = (text: string) => void removed.run(async () => text);
  useEffect(() => {
    if (removed.msg?.ok && focusLost(document.activeElement, document.body)) heading.current?.focus();
  }, [removed.msg, people]);
  useEffect(() => {
    void load.run(reload);
  }, []);

  return (
    <div className="section" id="persone">
      <h2 ref={heading} tabIndex={-1}>Persone</h2>
      <p className="hint">
        Chi può entrare in Job Radar. Ogni persona entra con il proprio nome e, se lo sceglie, un PIN, e vede solo i
        propri profili; chi gestisce Job Radar vede anche Impostazioni e Stato. Dagli altri dispositivi si entra con la
        password{desktop ? ' scelta in «Dal telefono»' : ' di casa (UI_PASSWORD nel file .env)'} più il PIN.
      </p>
      <StatusText msg={load.msg} />
      <StatusText msg={removed.msg} />
      {people && (
        <ul className="people-list">
          {people.map((p) => <PersonRow key={p.id} p={p} me={me} reload={reload} onRemoved={onRemoved} />)}
        </ul>
      )}

      <form className="add-row" onSubmit={(e) => {
        e.preventDefault();
        void add.run(async () => {
          await api.addUser({ name, role });
          setName('');
          await reload();
          return 'Fatto: ora può entrare scegliendo il suo nome.';
        });
      }}>
        <label className="sr-only" htmlFor={nameId}>Nome della persona</label>
        <div className="grow"><Textfield id={nameId} value={name} onValueChange={setName} placeholder="Nome" required /></div>
        <select aria-label="Cosa può fare" value={role} onChange={(e) => setRole(e.target.value as UserRole)}>
          {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
        </select>
        <button type="submit" className="btn" disabled={add.busy}>Aggiungi</button>
      </form>
      <StatusText msg={add.msg} />

      {people && profiles.length > 0 && (
        <div className="field">
          <span>Di chi è ogni profilo</span>
          <ul className="people-list">
            {profiles.map((pr) => <OwnerRow key={pr.id} pr={pr} people={people} reload={reload} />)}
          </ul>
        </div>
      )}
      {desktop && <HouseholdSwitch on />}
    </div>
  );
}
