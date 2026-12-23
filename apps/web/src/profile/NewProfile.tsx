import { useRef, useState } from 'react';
import { Button, Stack, Textfield } from '@viraui/react';
import { PROFILE_LIMITS as LIMITS } from '../../../../shared/rules.ts';
import { relatedGroups } from '../../../../shared/suggestions.ts';
import { api, type Profile } from '../api.ts';
import { Group, Page, Row } from '../components/Section.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { guideList } from '../lib/firstSteps.ts';
import { newProfileMissing, withTyped } from '../lib/newProfile.ts';
import { TermsPicker } from './TermsPicker.tsx';

/**
 * First steps for a new profile: who, where, which jobs. Everything else is set in the Profile tab. «Crea il profilo»
 * is never greyed out (#248): a job typed and not added yet is added, and what is still missing is said under the
 * button, with the focus on its field.
 */
export function NewProfile(props: { first: boolean; manage: boolean; onCreated: (p: Profile) => void; onCancel?: () => void }) {
  const { first, manage, onCreated, onCancel } = props;
  const [name, setName] = useState('');
  const [town, setTown] = useState('');
  const [queries, setQueries] = useState<string[]>([]);
  const create = useAction();
  const nameField = useRef<HTMLInputElement>(null);
  const townField = useRef<HTMLInputElement>(null);
  // The jobs' own field is inside TermsPicker, its only text field
  const jobsBox = useRef<HTMLElement>(null);
  const jobsField = () => jobsBox.current?.querySelector<HTMLInputElement>('input') ?? null;

  return (
    <Page label="Nuovo profilo" title={first ? 'Ti diamo il benvenuto in Job Radar' : 'Nuovo profilo'}
      hint={`${first ? 'Per iniziare servono' : 'Servono'} tre cose; poi i primi passi, uno alla volta: ${guideList(manage)}. `
        + 'Zone, orari e preferenze si scelgono quando vuoi nella scheda Profilo.'}>
      <Stack rowGap="l" render={(
        <form noValidate onSubmit={(e) => {
          e.preventDefault();
          const jobs = withTyped(queries, jobsField()?.value ?? '', LIMITS.queries);
          if (jobs.length !== queries.length) setQueries(jobs);
          const missing = newProfileMissing({ name, town, queries: jobs });
          if (missing) {
            void create.run(async () => {
              throw new Error(missing.text);
            });
            ({ name: nameField.current, town: townField.current, queries: jobsField() })[missing.field]?.focus();
            return;
          }
          void create.run(async () => onCreated(await api.createProfile({ name: name.trim(), town: town.trim(), queries: jobs })));
        }} />
      )}>
        <Textfield ref={nameField} type="text" label="Nome di chi cerca lavoro" description="Basta il nome: l'AI lo usa nelle spiegazioni."
          value={name} maxLength={LIMITS.name} required autoFocus autoComplete="given-name" onValueChange={setName} fullWidth />
        <Textfield ref={townField} type="text" label="Città o paese dove cercare lavoro" description="Le zone precise le scegli dopo."
          value={town} maxLength={LIMITS.town} required placeholder="Per esempio Bologna" onValueChange={setTown} fullWidth />
        <Stack ref={jobsBox}>
          <Group label="Che lavori cerchi?" description="Tocca un suggerimento o scrivi un lavoro e premi Invio. Ogni parola è una ricerca in più.">
            <TermsPicker terms={queries} onChange={setQueries} limit={LIMITS.queries} label="Lavori da cercare" placeholder="es. segreteria"
              suggestions={relatedGroups(queries).map(({ group, related }) => ({ heading: group.area, words: group.words, related }))} />
          </Group>
        </Stack>
        <Stack rowGap="m">
          <Row>
            <Button type="submit" variant="primary" disabled={create.busy}>
              {create.busy ? 'Creo…' : 'Crea il profilo'}
            </Button>
            {onCancel && <Button variant="flat" onClick={onCancel}>Annulla</Button>}
          </Row>
          <StatusText msg={create.msg} />
        </Stack>
      </Stack>
    </Page>
  );
}
