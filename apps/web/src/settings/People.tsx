import { useEffect, useId, useRef, useState } from 'react';
import { Button, Stack, Text, Textfield } from '@viraui/react';
import { api, type Household, type Person, type PersonDetail, type UserRole } from '../api.ts';
import { Choice } from '../components/Choice.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { Group, Hint, Item, Row, Section } from '../components/Section.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { focusLost } from '../lib/a11y.ts';
import { ownerOfProfile, ROLE_LABEL } from '../lib/auth.ts';
import { ownerChangeWarning, ownerSaved } from '../lib/cloudAi.ts';
import { useDirty } from '../lib/dirty.ts';
import { promoteText, removePersonText } from '../lib/settingsPage.ts';
import { HouseholdSwitch } from './DesktopApp.tsx';

const ROLES: UserRole[] = ['member', 'admin'];

/**
 * One person: what they may do, a forgotten PIN taken away, and «Togli». Each row has its own message, under its
 * buttons (#248). Asked first, with what it costs: a PIN taken away, the person removed, someone made to manage
 * Job Radar. A person removed takes the row away: the section says it (`onRemoved`), before the list is reloaded
 */
export function PersonRow({ p, me, reload, onRemoved }: {
  p: Person; me: Person; reload: () => Promise<void>; onRemoved?: (text: string) => void;
}) {
  const action = useAction(8000);
  const [ask, setAsk] = useState<'pin' | 'remove' | 'promote'>();
  const row = useRef<HTMLButtonElement>(null);
  const mine = p.id === me.id;
  const change = (fn: () => Promise<unknown>, done: string, gone = false) => void action.run(async () => {
    await fn();
    if (gone) onRemoved?.(done);
    await reload();
    return gone ? undefined : done;
  }).then(() => setAsk(undefined));
  const question = (what: typeof ask, words: { title: string; text: string; confirm: string; tone?: 'primary' }, onConfirm: () => void) => (
    <ConfirmDialog {...words} open={ask === what} cancel="Annulla" back={row} onCancel={() => setAsk(undefined)} onConfirm={onConfirm} />
  );
  return (
    <Stack rowGap="s" render={<li />}>
      <Item actions={(
        <>
          {p.hasPin && !mine && <Button size="s" variant="secondary" disabled={action.busy} onClick={() => setAsk('pin')}>Togli il PIN</Button>}
          {!mine && <Button size="s" variant="secondary" disabled={action.busy} onClick={() => setAsk('remove')}>Togli</Button>}
          {/* Not one's own: an admin who made themself a member would lose Impostazioni at once */}
          <Choice ref={row} aria-label={`Cosa può fare ${p.name}`} value={ask === 'promote' ? 'admin' : p.role} disabled={action.busy || mine}
            onChange={(role) => {
              if (role === 'admin') setAsk('promote');
              else change(() => api.updateUser(p.id, { role }), `Salvato: ${p.name} usa Job Radar, senza Impostazioni né Stato.`);
            }}
            options={ROLES.map((r) => [r, ROLE_LABEL[r]])} minWidth="14rem" />
        </>
      )}>
        <Text weight="semibold">{p.name}{mine && ' (tu)'}</Text>
        <Hint>{p.hasPin ? 'Con PIN' : 'Senza PIN'}</Hint>
      </Item>
      <StatusText msg={action.msg} />
      {question('promote', { title: `Far gestire Job Radar a ${p.name}?`, text: promoteText(p.name), confirm: 'Sì, cambia', tone: 'primary' },
        () => change(() => api.updateUser(p.id, { role: 'admin' }), `Salvato: ora anche ${p.name} gestisce Job Radar.`))}
      {question('pin', {
        title: `Togliere il PIN di ${p.name}?`,
        text: `Senza PIN chiunque usi questo computer può entrare come ${p.name}, finché non ne sceglie uno nuovo.`, confirm: 'Sì, togli il PIN',
      }, () => change(() => api.updateUser(p.id, { clearPin: true }),
        `PIN di ${p.name} tolto: entra con il solo nome e può sceglierne uno nuovo da «PIN», sotto il suo nome in alto.`))}
      {question('remove', { title: `Togliere ${p.name}?`, text: removePersonText(p.name), confirm: `Sì, togli ${p.name}` },
        () => change(() => api.removeUser(p.id), `${p.name} non può più entrare.`, true))}
    </Stack>
  );
}

/** Whose a profile is: changing hands turns its AI on the internet off, so that one is asked first */
function OwnerRow({ pr, people, reload }: { pr: Household['profiles'][number]; people: PersonDetail[]; reload: () => Promise<void> }) {
  const action = useAction(8000);
  const [moving, setMoving] = useState<string>();
  const give = (to: string) => void action.run(async () => {
    const { aiOff } = await api.setOwner(pr.id, to || null);
    await reload();
    return ownerSaved(pr.name, aiOff);
  }).then(() => setMoving(undefined));
  return (
    <Stack rowGap="s" render={<li />}>
      <Item actions={(
        <Choice aria-label={`Di chi è il profilo ${pr.name}`} value={moving ?? ownerOfProfile(people, pr.id)} disabled={action.busy}
          onChange={(to) => (pr.cloud ? setMoving(to) : give(to))} minWidth="14rem"
          options={[['', 'Nessuno (lo vede chi gestisce Job Radar)'], ...people.map((p) => [p.id, p.name] as const)]} />
      )}>
        <Text>{pr.name}</Text>
      </Item>
      <StatusText msg={action.msg} />
      {pr.cloud && (
        <ConfirmDialog open={moving !== undefined} title={`Cambiare la persona del profilo ${pr.name}?`} text={ownerChangeWarning(pr.name, pr.cloud)}
          confirm="Sì, cambia" cancel="Annulla" onCancel={() => setMoving(undefined)} onConfirm={() => give(moving!)} />
      )}
    </Stack>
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
  useDirty(nameId, name.trim() !== '');

  const reload = async () => setHousehold(await api.users());
  const onRemoved = (text: string) => void removed.run(async () => text);
  useEffect(() => {
    if (removed.msg?.ok && focusLost(document.activeElement, document.body)) heading.current?.focus();
  }, [removed.msg, people]);
  useEffect(() => {
    void load.run(reload);
  }, []);

  return (
    <Section id="persone" title="Persone" titleRef={heading} hint={<>
      Chi può entrare in Job Radar. Ogni persona entra con il proprio nome e, se lo sceglie, un PIN, e vede solo i
      propri profili; chi gestisce Job Radar vede anche Impostazioni e Stato. Dagli altri dispositivi si entra con la
      password{desktop ? ' scelta in «Dal telefono»' : ' di casa (UI_PASSWORD nel file .env)'} più il PIN. Il tuo ruolo lo
      può cambiare solo un&apos;altra persona che gestisce Job Radar.
    </>}>
      <StatusText msg={load.msg} />
      <StatusText msg={removed.msg} />
      {people && (
        <Stack rowGap="m" hPadding={[0, 0]} render={<ul />}>
          {people.map((p) => <PersonRow key={p.id} p={p} me={me} reload={reload} onRemoved={onRemoved} />)}
        </Stack>
      )}

      <Stack rowGap="s">
        <Row render={<form onSubmit={(e) => {
          e.preventDefault();
          void add.run(async () => {
            await api.addUser({ name, role });
            setName('');
            await reload();
            return 'Fatto: ora può entrare scegliendo il suo nome.';
          });
        }} />}>
          <Textfield aria-label="Nome della persona" value={name} onValueChange={setName} placeholder="Nome" required />
          <Choice aria-label="Cosa può fare" value={role} onChange={setRole} options={ROLES.map((r) => [r, ROLE_LABEL[r]])} minWidth="14rem" />
          <Button type="submit" variant="secondary" disabled={add.busy}>Aggiungi</Button>
        </Row>
        <StatusText msg={add.msg} />
      </Stack>

      {people && profiles.length > 0 && (
        <Group label="Di chi è ogni profilo">
          <Stack rowGap="m" hPadding={[0, 0]} render={<ul />}>
            {profiles.map((pr) => <OwnerRow key={pr.id} pr={pr} people={people} reload={reload} />)}
          </Stack>
        </Group>
      )}
      {desktop && <HouseholdSwitch on />}
    </Section>
  );
}
