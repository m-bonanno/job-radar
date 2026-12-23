import { useEffect, useRef, useState } from 'react';
import { Button } from '@viraui/react';
import { Icon, ICON } from './Icon.tsx';

/**
 * Copies text, like the button on a code block. The clipboard API only works on secure pages
 * (localhost or https): from another device on the home network (http) it falls back to a
 * hidden textarea and the old copy command.
 */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall back below
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  const ok = document.execCommand('copy');
  area.remove();
  return ok;
}

export function CopyButton(props: { text: string; label?: string; size?: 's'; variant?: 'secondary' | 'flat' }) {
  const { text, label = 'Copia', size, variant = 'secondary' } = props;
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <Button size={size} variant={variant} disabled={!text} addon={<Icon d={state === 'done' ? ICON.check : ICON.copy} />}
      onClick={async () => {
        setState((await copyText(text)) ? 'done' : 'failed');
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setState('idle'), 2000);
      }}>
      <span aria-live="polite">{state === 'done' ? 'Copiato' : state === 'failed' ? 'Non riesco a copiare' : label}</span>
    </Button>
  );
}
