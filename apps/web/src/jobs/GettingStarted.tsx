import { useId, useState } from 'react';
import { Button, Disclosure } from '@viraui/react';
import { PageLink } from '../components/PageLink.tsx';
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
  // Hidden a moment ago, on this page: one line says where they went, with «Annulla»
  const [justHid, setJustHid] = useState(false);
  // «Nascondi» goes with the box and «Annulla» with that line: the focus moves to what takes their place
  const line = useReturnFocus<HTMLParagraphElement>(!hidden);
  const title = useReturnFocus(hidden);

  if (!steps) return null;
  if (hidden && justHid && onHide) {
    return (
      <p className="gs-hidden muted small" ref={line} tabIndex={-1}>
        Primi passi nascosti: «Mostra di nuovo i primi passi», in fondo alla pagina, li riporta qui.{' '}
        <Button size="s" variant="secondary" onClick={() => onHide(false)}>Annulla</Button>
      </p>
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
    <>
      {!required && <p className="muted small">Job Radar è pronto. Questi passi sono facoltativi.</p>}
      <ol>
        {view.steps.map((s) => (
          <li key={s.id} className={s.done ? 'done' : inGuide && s === next ? 'next' : ''}>
            <span className="gs-mark" aria-hidden="true">{s.done ? '✓' : ''}</span>
            <div>
              {s.done ? <span><span className="sr-only">Fatto: </span>{s.text}</span> : inGuide && s === next ? action : (
                <PageLink tab={s.tab} section={s.section} go={() => open(s)}>{s.text}</PageLink>
              )}
              {required && s.optional && <span className="muted small"> (facoltativo)</span>}
              {!s.done && <p className="muted small">{s.hint}</p>}
            </div>
          </li>
        ))}
      </ol>
    </>
  );

  if (inGuide) return <div className={`getting-started ${required ? '' : 'later'}`}>{list}</div>;
  return (
    <section className={`getting-started ${required ? '' : 'later'}`} aria-labelledby={headId}>
      <Disclosure>
        <div className="gs-row">
          <h2>
            <Disclosure.Trigger id={headId} ref={title} className="gs-title" iconPosition="start" hPadding="s" radius="s">
              <span>{SETUP_TITLE} <span className="gs-progress">· {view.progress}</span></span>
            </Disclosure.Trigger>
          </h2>
          {action}
          <p className="gs-why muted small">{next.hint}</p>
          {view.canHide && onHide && (
            <Button size="s" variant="secondary" onClick={() => {
              setJustHid(true);
              onHide(true);
            }}>Nascondi</Button>
          )}
        </div>
        <Disclosure.Panel><div className="gs-steps">{list}</div></Disclosure.Panel>
      </Disclosure>
    </section>
  );
}
