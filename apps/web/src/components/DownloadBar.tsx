import { LinearProgress } from '@viraui/react';

/** A download on its way (the AI's model, the timetables, the new version): the bar, and how far it is in words under it */
export function DownloadBar({ label, percent, text = `${percent}%` }: { label: string; percent: number; text?: string }) {
  return <LinearProgress aria-label={label} value={Math.min(100, percent)} getAriaValueText={() => text} description={text} />;
}
