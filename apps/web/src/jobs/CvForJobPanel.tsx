import { useEffect, useRef, useState } from 'react';
import { Button } from '@viraui/react';
import type { CvForJob } from '../../../../shared/types.ts';
import { api, type Match } from '../api.ts';
import { CvPreview } from '../components/CvPreview.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { printOnly } from '../components/printOnly.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { madeFor } from '../lib/cvForm.ts';

/**
 * «CV per questo annuncio» (#264), in the open posting when it is saved or an application: the CV made in Profilo, its
 * experiences and their points in the order the profile's AI picked for this posting, and what moved. The AI only
 * picks an order (shared/cv.ts): nothing is added. Not saved: printed or saved as a PDF from here
 */
export function CvForJobPanel({ m }: { m: Match }) {
  const [result, setResult] = useState<CvForJob>();
  const [photo, setPhoto] = useState<string | null>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const make = useAction();
  const key = `${m.profileId}|${m.jobId}`;
  // One that fails leaves the one made before it
  const show = (cv: Promise<CvForJob>, before?: Promise<CvForJob>) => make.run(async () => {
    const made = await cv.catch((err) => {
      if (madeFor.get(key) === cv) {
        if (before) madeFor.set(key, before);
        else madeFor.delete(key);
      }
      throw err;
    });
    setPhoto(made.doc.photo ? await api.photo(m.profileId).then((r) => r.photo, () => null) : null);
    setResult(made);
  });
  useEffect(() => {
    const cv = madeFor.get(key);
    if (cv) void show(cv);
  }, []);
  const prepare = () => {
    const before = madeFor.get(key);
    const cv = api.cvForJob(m);
    madeFor.set(key, cv);
    void show(cv, before);
  };
  return (
    <div className="interview-sheet">
          <p className="hint">
            L&apos;AI mette prima le esperienze e le attività che contano di più per questo annuncio. Cambia solo l&apos;ordine
            del tuo CV (Profilo → Chi sei → «Il tuo CV»): non aggiunge e non riscrive niente.
          </p>
          <div className="add-row">
            <Button variant="secondary" disabled={make.busy} onClick={prepare}>
              {make.busy ? "L'AI sceglie l'ordine…" : result ? 'Rifai' : 'Prepara il CV'}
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
              <div ref={sheet} className="cv-print"><CvPreview doc={result.doc} photo={photo} /></div>
            </>
          )}
    </div>
  );
}
