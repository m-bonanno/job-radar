import { ClampText, Stack, Text } from '@viraui/react';
import { personalize } from '../../../../shared/rules.ts';
import { Icon, ICON } from '../components/Icon.tsx';

/** The LLM's reasons: what fits (green tick) and what to watch out for (amber warning). `brief`: in the list, two lines each */
export function Reasons({ name, pros, cons, brief = false }: { name: string; pros: string[]; cons: string[]; brief?: boolean }) {
  const reason = (kind: 'pro' | 'con') => (r: string, i: number) => {
    const words = <Text size={brief ? 's' : 'm'} tone={brief ? 'muted' : undefined} trim={brief ? false : undefined} />;
    return (
      <Stack key={`${kind}${i}`} direction="row" columnGap="s" className={kind} render={<li />}>
        {kind === 'pro' ? <Icon d={ICON.check} label="A favore" /> : <Icon d={ICON.alert} label="Attenzione" />}
        {brief ? <ClampText rows={2} render={words}>{personalize(r, name)}</ClampText> : <Text size="m">{personalize(r, name)}</Text>}
      </Stack>
    );
  };
  return (
    <Stack rowGap={brief ? 's' : 'm'} hPadding={[0, 0]} render={<ul className="card-reasons" />}>
      {pros.map(reason('pro'))}
      {cons.map(reason('con'))}
    </Stack>
  );
}
