import { useId, useState } from 'react';
import { Button } from '@viraui/react';
import type { FirstStepId } from '../lib/firstSteps.ts';
import { onboardingView, SETUP_TITLE, type Step } from '../lib/onboarding.ts';
import type { Go } from '../lib/sections.ts';

/**
 * «Primi passi» above the jobs (#159): what a new install still needs before jobs arrive and get a score, how many
 * steps are done, one strong button for the next one, and the whole list folded under it. The steps are the guide's,
 * in the same order and counted alike (hooks/useOnboarding.ts): `onGuide` opens the guide at a step it can do; the
 * others (the sources, the Telegram switch) open their section. Once the required steps are done, the optional ones
 * still open stay until done or hidden; hidden, «Mostra di nuovo i primi passi» at the bottom of the page brings them
 * back. `inGuide`: the guide's last screen, which has its own title, with the list open.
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

  if (!steps) return null;
  if (hidden && justHid && onHide) {
    return (
      <p className="gs-hidden muted small" role="status">
        Primi passi nascosti: «Mostra di nuovo i primi passi», in fondo alla pagina, li riporta qui.{' '}
        <button type="button" className="link" onClick={() => onHide(false)}>Annulla</button>
      </p>
    );
  }
  const view = onboardingView(steps, hidden);
  if (!view) return null;

  const open = (step: Step) => {
    if (step.guide && onGuide) onGuide(step.id);
    else go(step.tab, step.section);
  };
  const { next } = view;

  return (
    <section className={`getting-started ${view.required ? '' : 'later'}`} aria-labelledby={inGuide ? undefined : headId}>
      {!inGuide && (
        <div className="gs-head">
          <h2 id={headId}>{SETUP_TITLE} <span className="gs-progress">· {view.progress}</span></h2>
          {view.canHide && onHide && (
            <button type="button" className="link small" onClick={() => {
              setJustHid(true);
              onHide(true);
            }}>Nascondi</button>
          )}
        </div>
      )}
      {!view.required && <p className="muted small">Job Radar è pronto. Questi passi sono facoltativi.</p>}
      <div className="gs-next">
        <Button variant="primary" onClick={() => open(next)}>{next.text}</Button>
        <p className="muted small">
          {next.optional && view.required && 'Facoltativo. '}{next.hint}
        </p>
      </div>
      <details className="more-options" open={inGuide || undefined}>
        <summary>{view.required ? 'Tutti i passi' : 'Tutti quelli rimasti'}</summary>
        <ol>
          {view.steps.map((s) => (
            <li key={s.id} className={s.done ? 'done' : ''}>
              <span className="gs-mark" aria-hidden="true">{s.done ? '✓' : ''}</span>
              <div>
                {s.done ? <span><span className="sr-only">Fatto: </span>{s.text}</span> : (
                  <button type="button" className="link" onClick={() => open(s)}>{s.text}</button>
                )}
                {view.required && s.optional && <span className="muted small"> (facoltativo)</span>}
                {!s.done && <p className="muted small">{s.hint}</p>}
              </div>
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}
