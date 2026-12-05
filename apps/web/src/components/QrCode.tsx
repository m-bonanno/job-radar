import { useMemo } from 'react';
import { qrShape } from '../lib/qr.ts';

/** Room around the code, in modules: the 4 the standard asks for, so a camera finds its edges */
const QUIET = 4;

/**
 * A QR code as an SVG, black on white in both themes (a camera needs the contrast and the white edge). `label` says
 * what it holds, for screen readers
 */
export function QrCode(props: { text: string; label: string }) {
  const { size, path } = useMemo(() => qrShape(props.text), [props.text]);
  const side = size + 2 * QUIET;
  return (
    <svg className="qr" viewBox={`${-QUIET} ${-QUIET} ${side} ${side}`} role="img" aria-label={props.label}
      shapeRendering="crispEdges">
      <rect x={-QUIET} y={-QUIET} width={side} height={side} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
