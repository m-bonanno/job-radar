import { useId, useState } from 'react';
import { Button, ClampText, Disclosure, SROnly, Stack, Surface, Text, useBreakpoints } from '@viraui/react';
import { PageLink } from '../components/PageLink.tsx';
import { Hint, Row } from '../components/Section.tsx';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import type { FirstStepId } from '../lib/firstSteps.ts';
import { onboardingView, SETUP_TITLE, type Step } from '../lib/onboarding.ts';
import type { Go } from '../lib/sections.ts';

/**
 * «Primi passi» above the jobs (#159, one row since #315): how many steps of a new install are done, which opens them all
 * under it, and one button for the next one. The steps are the guide's, in the same order and counted alike
 * (hooks/useOnboarding.ts): `onGuide` opens the guide at a step it can do; the others (the Telegram switch) open their
 * section. Once the required steps are done, the title says how many optional ones are left, and they stay until done or
 * hidden; hidden, «Mostra di nuovo i primi passi» at the bottom of the page brings them back. `inGuide`: the guide's last
 * screen, which has its own title and count: the list only, the next step's button in it.
 */
export function GettingStarted(props: {
  steps: Step[] | undefined;
  go: Go;
  onGuide?: (step: FirstStepId) => void;
  inGuide?: boolean;
  /** The optional steps were hidden («Nascondi»), and how to hide them or show them again */
  hidden?: boolean;
  onHide?: (hidden: boolean) => void;
}) {
  const { steps, go, onGuide, inGuide, hidden = false, onHide } = props;
  const headId = useId();
  const wide = useBreakpoints('small');
  // Hidden a moment ago, on this page: one line says where they went, with «Annulla»
  const [justHid, setJustHid] = useState(false);
  // «Nascondi» goes with the box and «Annulla» with that line: the focus moves to what takes their place
  const line = useReturnFocus<HTMLParagraphElement>(!hidden);
  const title = useReturnFocus(hidden);

  if (!steps) return null;
  if (hidden && justHid && onHide) {
    return (
      <Row vPadding={['m', 0]}>
        <Hint ref={line} tabIndex={-1}>Primi passi nascosti: «Mostra di nuovo i primi passi», in fondo alla pagina, li riporta qui.</Hint>
        <Button size="s" variant="secondary" onClick={() => onHide(false)}>Annulla</Button>
      </Row>
    );
  }
  const view = onboardingView(steps, hidden);
  if (!view) return null;

  const open = (step: Step) => {
    if (step.guide && onGuide) onGuide(step.id);
    else go(step.tab, step.section);
  };
  const { next, required } = view;
  const action = <Button variant={required ? 'primary' : 'secondary'} size="s" onClick={() => open(next)}>{next.text}</Button>;
  const list = (
    <Stack rowGap="m">
      {!required && <Hint>Job Radar è pronto. Questi passi sono facoltativi.</Hint>}
      <Stack rowGap="m" hPadding={[0, 0]} render={<ol />}>
        {view.steps.map((s) => (
          <Stack key={s.id} direction="row" columnGap="s" render={<li />}>
            <span className={`gs-mark${s.done ? ' done' : required ? ' needed' : ''}`} aria-hidden="true">{s.done ? '✓' : ''}</span>
            <Stack rowGap="s" minWidth="0">
              {s.done ? <Text tone="muted" trim={false}><SROnly>Fatto: </SROnly>{s.text}</Text> : inGuide && s === next ? <Row>{action}</Row> : (
                <Text trim={false}>
                  <PageLink tab={s.tab} section={s.section} go={() => open(s)}>{s.text}</PageLink>
                  {required && s.optional && <Text size="s" tone="muted"> (facoltativo)</Text>}
                </Text>
              )}
              {!s.done && <Hint>{s.hint}</Hint>}
            </Stack>
          </Stack>
        ))}
      </Stack>
    </Stack>
  );

  if (inGuide) return list;
  return (
    <Stack vPadding={['m', 0]}>
      <Surface className="getting-started" border="all" color={1} radius="l" hPadding="m" vPadding="s" render={<section aria-labelledby={headId} />}>
        <Disclosure>
          <Row wrap={!wide} hAlign="space-between">
            <h2>
              <Disclosure.Trigger id={headId} ref={title} className="gs-title" iconPosition="start" hPadding="s" radius="s">
                <Text weight="semibold" whiteSpace="nowrap">{SETUP_TITLE} <Text size="s" tone="muted" weight="regular">· {view.progress}</Text></Text>
              </Disclosure.Trigger>
            </h2>
            {action}
            {/* Why, where the row has room for it; the list and the guide's screen say it too */}
            {wide && <ClampText data-grow render={<Text size="s" tone="muted" trim={false} render={<p />} />}>{next.hint}</ClampText>}
            {view.canHide && onHide && (
              <Button size="s" variant="secondary" onClick={() => {
                setJustHid(true);
                onHide(true);
              }}>Nascondi</Button>
            )}
          </Row>
          <Disclosure.Panel><Stack vPadding={['m', 's']}>{list}</Stack></Disclosure.Panel>
        </Disclosure>
      </Surface>
    </Stack>
  );
}
