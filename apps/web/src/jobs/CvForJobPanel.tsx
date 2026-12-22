import { useId, useRef, useState } from 'react';
import { Button } from '@viraui/react';
import type { CvForJob } from '../../../../shared/types.ts';
import { api, type Match } from '../api.ts';
import { CvPreview } from '../components/CvPreview.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { printOnly } from '../components/printOnly.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';

/**
 * «CV per questo annuncio» (#264), in «Dettagli» of a saved posting or an application: the CV made in Profilo, its
 * experiences and their points in the order the profile's AI picked for this posting, and what moved. The AI only
 * picks an order (shared/cv.ts): nothing is added. Not saved: printed or saved as a PDF from here
 */
export function CvForJobPanel({ m }: { m: Match }) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<CvForJob>();
  const id = useId();
  const sheet = useRef<HTMLDivElement>(null);
  const make = useAction();
  return (
    <section className="detail-box interview">
      <h4>
        <button type="button" className="commute-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
          <Icon d={ICON.file} /> CV per questo annuncio
          <Icon d={ICON.chevron} />
        </button>
      </h4>
      {open && (
        <div className="interview-sheet" id={id}>
          <p className="hint">
            L&apos;AI mette prima le esperienze e le attività che contano di più per questo annuncio. Cambia solo l&apos;ordine
            del tuo CV (Profilo → Chi sei → «Il tuo CV»): non aggiunge e non riscrive niente.
          </p>
          <div className="add-row">
            <Button variant="secondary" disabled={make.busy} onClick={() => make.run(async () => setResult(await api.cvForJob(m)))}>
              {make.busy ? "L'AI sta scegliendo l'ordine…" : result ? 'Rifai' : 'Prepara il CV per questo annuncio'}
            </Button>
            {result && (
              <Button variant="secondary" addon={<Icon d={ICON.file} />} onClick={() => printOnly(sheet.current)}>
                Stampa o salva in PDF
              </Button>
            )}
            <StatusText msg={make.msg} />
          </div>
          {result && (
            <>
              <h5>Cosa è cambiato</h5>
              <ul>{result.changes.map((c) => <li key={c}>{c}</li>)}</ul>
              <div ref={sheet} className="cv-print"><CvPreview doc={result.doc} /></div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
