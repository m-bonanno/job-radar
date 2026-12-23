import { useEffect, useRef, useState } from 'react';
import { Avatar, Button, Stack, Text } from '@viraui/react';
import { api, type Profile } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { jpegUrl, photoOfCv, photoOfFile } from '../lib/photo.ts';

/**
 * The profile's photo (#337): from a file, or one found in its CV, only after a yes. Saved at once. `photo`: the one in use,
 * kept by the page for the CV made there. `onPhoto`: it was read (`changed` false) or changed
 */
export function PhotoField({ profile, photo, onPhoto }: {
  profile: Profile; photo: string | null; onPhoto: (photo: string | null, changed: boolean) => void;
}) {
  // JPEGs in base64, as they would be kept; none: still looking
  const [fromCv, setFromCv] = useState<string[]>();
  const input = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const action = useAction(4000);
  const cvs = profile.cvFiles.join('|');
  useEffect(() => {
    if (photo) return;
    let alive = true;
    setFromCv(undefined);
    void (async () => {
      const read = await api.photo(profile.id, { cv: '1' });
      const found = await Promise.all(read.fromCv.map(photoOfCv));
      if (!alive) return;
      if (read.photo) onPhoto(read.photo, false);
      setFromCv(found);
    })().catch(() => alive && setFromCv([]));
    return () => {
      alive = false;
    };
  }, [cvs, photo === null]);

  const use = (jpeg: Promise<string> | string) => action.run(async () => {
    onPhoto((await api.savePhoto(profile.id, await jpeg)).photo, true);
    // The button pressed may be gone with the CV's pictures
    choose.current?.focus();
    return 'Foto salvata.';
  });
  const remove = () => action.run(async () => {
    onPhoto((await api.removePhoto(profile.id)).photo, true);
    choose.current?.focus();
    return 'Foto tolta.';
  });

  return (
    <Stack rowGap="m">
      {photo ? <Avatar size="l" src={photo} alt={`Foto di ${profile.name}`} fallback={null} /> : (
        <>
          {fromCv === undefined && cvs && <Text tone="muted">Guardo se nel CV c&apos;è una foto…</Text>}
          {fromCv !== undefined && fromCv.length > 0 && (
            <>
              <Text>{fromCv.length === 1 ? "Nel CV c'è questa foto. Vuoi usarla?" : 'Nel CV ci sono queste foto. Vuoi usarne una?'}</Text>
              <Stack direction="row" columnGap="l" rowGap="m" wrap>
                {fromCv.map((jpeg, i) => (
                  <Stack key={jpeg} direction="row" vAlign="center" columnGap="s">
                    <Avatar size="l" src={jpegUrl(jpeg)} alt={`Foto ${i + 1} trovata nel CV`} fallback={null} />
                    <Button variant="secondary" disabled={action.busy} onClick={() => void use(jpeg)}
                      aria-label={fromCv.length === 1 ? undefined : `Usa questa foto (${i + 1})`}>Usa questa foto</Button>
                  </Stack>
                ))}
              </Stack>
            </>
          )}
        </>
      )}
      <Stack direction="row" vAlign="center" columnGap="s" rowGap="s" wrap>
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void use(photoOfFile(file));
        }} />
        <Button ref={choose} variant="secondary" disabled={action.busy} onClick={() => input.current?.click()}>{photo ? 'Cambia' : 'Scegli un file'}</Button>
        {photo && <Button variant="flat" disabled={action.busy} onClick={() => void remove()}>Togli</Button>}
      </Stack>
      <StatusText msg={action.msg} />
    </Stack>
  );
}
