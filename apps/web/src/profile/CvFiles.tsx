import { useRef } from 'react';
import { CV_MAX_BYTES, PROFILE_LIMITS } from '../../../../shared/rules.ts';
import { api, type Profile } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';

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
 * removing one saves the profile at once; the caller keeps its draft in sync through onChange.
 */
export function CvFiles(props: { profile: Profile; onChange: (p: Profile) => void }) {
  const { profile, onChange } = props;
  const input = useRef<HTMLInputElement>(null);
  const action = useAction(12000);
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
    onChange(await api.removeCv(profile.id, file));
    return 'CV rimosso.';
  });

  return (
    <div className="stack">
      {profile.cvFiles.length === 0 ? (
        <p className="muted">Nessun CV. Senza CV l'AI giudica solo dalle preferenze scritte nel profilo.</p>
      ) : (
        <ul className="cv-list">
          {profile.cvFiles.map((f) => (
            <li key={f}>
              <span className="cv-name">{f.split('/').pop()}</span>
              <button type="button" className="btn ghost" disabled={action.busy} onClick={() => remove(f)}>
                <Icon d={ICON.x} /> Rimuovi
              </button>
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
        <button type="button" className="btn" disabled={action.busy || full} onClick={() => input.current?.click()}>
          <Icon d={ICON.plus} /> {action.busy ? 'Carico…' : 'Aggiungi un CV (PDF)'}
        </button>
        {full && <small className="hint">Al massimo {PROFILE_LIMITS.cvFiles} CV: togline uno per aggiungerne un altro.</small>}
      </div>
      <StatusText msg={action.msg} />
    </div>
  );
}
