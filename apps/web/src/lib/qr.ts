import qrcode from 'qrcode-generator';

// A QR code drawn in the page (#159): the one-time link to the Telegram bot, to scan with the phone's camera when
// Telegram is only there. Made here by qrcode-generator, so the link goes nowhere else. Tested in apps/web/test.

export interface QrShape {
  /** Modules per side, without the quiet zone around them */
  size: number;
  /** An SVG path of the dark modules, one rectangle per run of dark modules in a row, in module units */
  path: string;
}

/** The QR code of a text (error correction M: a phone reads it from a screen even a little blurred) */
export function qrShape(text: string): QrShape {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const size = qr.getModuleCount();
  const runs: string[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!qr.isDark(y, x)) continue;
      let end = x;
      while (end + 1 < size && qr.isDark(y, end + 1)) end++;
      const n = end - x + 1;
      runs.push(`M${x} ${y}h${n}v1h-${n}z`);
      x = end;
    }
  }
  return { size, path: runs.join('') };
}
