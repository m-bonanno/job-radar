import { useEffect, useRef } from 'react';
import { Button } from '@viraui/react';
import { CV_MAX_BYTES, PROFILE_LIMITS } from '../../../../shared/rules.ts';
import { api, type Profile } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { focusTarget, nextInList } from '../lib/a11y.ts';

/** File contents as base64 (without the data: URL prefix) */
function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(new Error('Non riesco a leggere il file'));
    reader.readAsDataURL(file);
  });
}

/**
 * The profile's CVs: the AI reads them (on this PC only) to judge each posting. Uploading or
 * removing one saves the profile at once; the caller keeps its draft in sync through onChange. `first`: the first one is
 * what the page is about («Primi passi»), so its button is the strong one.
 */
export function CvFiles(props: { profile: Profile; onChange: (p: Profile) => void; first?: boolean }) {
  const { profile, onChange, first } = props;
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const action = useAction(12000);
  // A CV removed takes its button with it: the focus goes to the next CV's, else the one before, else «Aggiungi»
  // once the list is drawn again (#166)
  const refocus = useRef<{ key: string | undefined } | null>(null);
  useEffect(() => {
    const r = refocus.current;
    if (!r || action.busy) return;
    refocus.current = null;
    (focusTarget(box.current, 'cv', r.key) ?? addButton.current)?.focus();
  });
  const full = profile.cvFiles.length >= PROFILE_LIMITS.cvFiles;

  const upload = (file: File) => action.run(async () => {
    if (file.size > CV_MAX_BYTES) throw new Error(`Il file supera ${PROFILE_LIMITS.cvMb} MB`);
    const { profile: updated, chars } = await api.uploadCv(profile.id, file.name, await readBase64(file));
    onChange(updated);
    if (chars === 0) {
      throw new Error("CV salvato, ma non contiene testo leggibile (forse è una scansione): l'AI non può leggerlo. Esporta il CV come PDF da Word o simili.");
    }
    return `CV aggiunto: letti ${chars.toLocaleString('it-IT')} caratteri.`;
  });
  const remove = (file: string) => action.run(async () => {
    const updated = await api.removeCv(profile.id, file);
    refocus.current = { key: nextInList(profile.cvFiles, updated.cvFiles, file) };
    onChange(updated);
    return 'CV tolto.';
  });

  return (
    <div className="stack" ref={box}>
      {profile.cvFiles.length === 0 ? (
        <p className="muted">Nessun CV. Senza CV l'AI giudica solo dalle preferenze scritte nel profilo.</p>
      ) : (
        <ul className="cv-list">
          {profile.cvFiles.map((f) => (
            <li key={f}>
              <span className="cv-name">{f.split('/').pop()}</span>
              <Button variant="flat" addon={<Icon d={ICON.x} />} disabled={action.busy} onClick={() => remove(f)} data-cv={f}
                aria-label={`Togli ${f.split('/').pop()}`}>
                Togli
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="add-row">
        <input ref={input} type="file" accept="application/pdf,.pdf" hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void upload(file);
          }} />
        <Button variant={first && !profile.cvFiles.length ? 'primary' : 'secondary'} addon={<Icon d={ICON.plus} />}
          disabled={action.busy || full} onClick={() => input.current?.click()} ref={addButton}>
          {action.busy ? 'Carico…' : 'Aggiungi un CV (PDF)'}
        </Button>
        {full && <small className="hint">Al massimo {PROFILE_LIMITS.cvFiles} CV: togline uno per aggiungerne un altro.</small>}
      </div>
      <StatusText msg={action.msg} />
    </div>
  );
}
