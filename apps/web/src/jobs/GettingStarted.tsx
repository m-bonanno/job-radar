import { useEffect, useState } from 'react';
import { api, type Profile, type Status } from '../api.ts';

type Target = 'profile' | 'settings';

interface Step {
  done: boolean;
  text: string;
  hint: string;
  target: Target;
  optional?: boolean;
}

/**
 * What a new install still needs before jobs arrive and get a score: shown above the jobs
 * while a required step is missing, each with a link to where it is done.
 */
export function GettingStarted(props: { profile: Profile; status: Status | undefined; go: (t: Target) => void }) {
  const { profile, status, go } = props;
  const [hasModel, setHasModel] = useState<boolean>();

  // Asked again when the AI's state changes (a model downloaded or chosen)
  useEffect(() => {
    api.models().then((m) => setHasModel(m.current !== null)).catch(() => setHasModel(undefined));
  }, [status?.llm.healthy]);

  if (!status || hasModel === undefined) return null;
  const steps: Step[] = [
    {
      done: hasModel, target: 'settings', text: 'Scarica il modello AI',
      hint: "Impostazioni → Modello AI. Serve a dare un punteggio agli annunci; resta su questo computer.",
    },
    {
      done: status.sources.some((s) => s.enabled), target: 'settings', text: 'Attiva almeno una fonte di annunci',
      hint: 'Impostazioni → Fonti: la chiave Jooble è gratuita.',
    },
    {
      done: profile.cvFiles.length > 0, target: 'profile', text: 'Carica il CV',
      hint: "Profilo → Curriculum. L'AI lo legge per capire quanto ogni annuncio è adatto.",
    },
    {
      done: Boolean(profile.home?.address), target: 'profile', text: "Scrivi l'indirizzo di casa", optional: true,
      hint: 'Profilo → Dove. Per la distanza da casa di ogni annuncio.',
    },
    {
      done: status.telegram.configured, target: 'settings', text: 'Collega Telegram', optional: true,
      hint: 'Impostazioni → Telegram. Per ricevere i migliori annunci sul telefono.',
    },
  ];
  if (steps.every((s) => s.done || s.optional)) return null;

  return (
    <section className="getting-started" aria-label="Per iniziare">
      <h2>Per iniziare</h2>
      <ol>
        {steps.map((s) => (
          <li key={s.text} className={s.done ? 'done' : ''}>
            <span className="gs-mark" aria-hidden="true">{s.done ? '✓' : ''}</span>
            <div>
              {s.done ? <span>{s.text}</span> : (
                <button type="button" className="link" onClick={() => go(s.target)}>{s.text}</button>
              )}
              {s.optional && <span className="muted small"> (facoltativo)</span>}
              {!s.done && <p className="muted small">{s.hint}</p>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
