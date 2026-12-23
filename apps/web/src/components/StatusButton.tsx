import { useEffect, useRef, useState } from 'react';
import { Badge, Button, ButtonLink, Chip, Gauge, GaugeArc, GaugeTrack, IconButton, Separator, Stack, Text } from '@viraui/react';
import { activityLine, type ActivityLine } from '../../../../shared/activity.ts';
import type { Activity, AiSetup, Status } from '../api.ts';
import { SOURCE_LABEL } from '../lib/constants.ts';
import { clock } from '../lib/format.ts';
import { hashOf, TAB_LABEL, type Trouble } from '../lib/nav.ts';
import { sourceTimes } from '../lib/settingsPage.ts';
import { announce, heldPercent, NOT_HELD, statusIcon, statusLines, type Said, type StatusLook } from '../lib/statusIcon.ts';
import { newerVersion } from '../lib/updates.ts';
import { Updates } from '../status/Updates.tsx';
import { Icon, ICON } from './Icon.tsx';
import { Popover } from './Popover.tsx';
import { inPage } from './SectionNav.tsx';

const LOOK_ICON: Record<StatusLook, string> = { bad: ICON.alert, todo: ICON.attention, busy: ICON.refresh, ok: ICON.check };
const TITLE = 'Cosa sta facendo Job Radar';

interface PanelProps {
  lines: ActivityLine[];
  status: Status | undefined;
  now: number;
  /** For whoever manages Job Radar: where a step is taken, by its line, with that place's name, and «Stato» */
  open?: { step: (line: ActivityLine['id']) => void; stepName: (line: ActivityLine['id']) => string; status: () => void };
}

/** Everything going on, when each source searches, and the way to «Stato» */
export function StatusPanel({ lines, status, now, open }: PanelProps) {
  const sources = status?.sources.filter((s) => s.enabled) ?? [];
  return (
    <Stack rowGap="m">
      {/* Where «Nuova versione» has no room in the header (viraui-theme.css) */}
      {open && status && newerVersion(status.update) && (
        <Stack rowGap="m" className="status-update"><Updates update={status.update} version={status.version} inPanel /><Separator /></Stack>
      )}
      {lines.map((l) => (
        <Stack key={l.id} rowGap="m" hAlign="start">
          <Text>{l.detail}</Text>
          {open && l.tone === 'setup' && <Button size="s" variant="secondary" onClick={() => open.step(l.id)}>Apri {open.stepName(l.id)}</Button>}
        </Stack>
      ))}
      {sources.length > 0 && (
        <>
          <Separator />
          <Stack rowGap="m" hPadding={[0, 0]} render={<ul aria-label="Fonti accese" />}>
            {sources.map((s) => (
              <Stack key={s.id} rowGap="s" render={<li />}>
                <Stack direction="row" vAlign="center" columnGap="s">
                  <Text weight="semibold">{s.label}</Text>
                  {s.health.state !== 'ok' && <Chip variant="outline" render={<span />}>{s.health.label}</Chip>}
                </Stack>
                <Text size="s" tone="muted">{sourceTimes(s, now)}</Text>
              </Stack>
            ))}
          </Stack>
        </>
      )}
      {open && (
        <Stack hAlign="start">
          <ButtonLink size="s" variant="secondary" href={hashOf('status')} onClick={(e) => {
            if (!inPage(e)) return;
            e.preventDefault();
            open.status();
          }}>Apri {TAB_LABEL.status}</ButtonLink>
        </Stack>
      )}
    </Stack>
  );
}

/**
 * What Job Radar is doing in the background (#336): an icon beside the bell, red when something doesn't work and amber for a
 * step to take, with a ring that fills while the AI works through a round; a click says all of it (StatusPanel). A member of
 * the household, who has neither «Stato» nor Impostazioni, reads whom to ask (`open` is only for whoever manages Job Radar).
 * `setup`: the AI still to install (llm.setup). `trouble`: a step nobody else on the page shows (troubleOf)
 */
export function StatusButton({ activity, live, setup, trouble, open, ...panel }: Omit<PanelProps, 'lines'> & {
  activity: Activity | undefined; live: boolean; setup: AiSetup | null; trouble: Trouble | null;
}) {
  // "Connessione persa" only after the page was connected once (not while it is still opening)
  const seen = useRef(false);
  if (activity) seen.current = true;
  const connected = live || !seen.current;
  const manage = open !== undefined;
  const line = activityLine(activity, connected, SOURCE_LABEL, clock, setup, manage);
  const newer = manage && panel.status !== undefined && newerVersion(panel.status.update) !== null;
  const { look, name } = statusIcon({ line, trouble, newer });

  const kept = useRef(NOT_HELD);
  const { percent, held } = heldPercent(kept.current, activity, line?.percent ?? null);
  kept.current = held;

  const [said, setSaid] = useState('');
  const last = useRef<Said>({ at: 0 });
  useEffect(() => {
    if (!activity) return;
    const next = announce(last.current, activity, setup, Date.now());
    last.current = next.last;
    if (next.say) setSaid(next.say);
  }, [activity, setup]);

  return (
    <>
      <Badge show={newer} className="status-badge">
        <Popover className="doing" title={TITLE} trigger={(
          <IconButton variant="flat" className="status-button" aria-label={name} title={TITLE} icon={(
            <span className={`status-icon is-${look}`}>
              <Icon d={LOOK_ICON[look]} />
              {/* The name says the number: nothing of the drawing is read out */}
              {percent !== null && (
                <span className="status-ring" aria-hidden="true">
                  <Gauge value={percent} startAngle={180} endAngle={540} radius={13} padding={1} transition>
                    <GaugeTrack width={2} color="var(--header-track)" />
                    <GaugeArc width={2} color="currentColor" />
                  </Gauge>
                </span>
              )}
            </span>
          )} />
        )}>
          {(close) => (
            <StatusPanel {...panel} lines={statusLines(activity, connected, setup, manage, trouble)} open={open && {
              ...open,
              step: (id) => {
                close();
                open.step(id);
              },
              status: () => {
                close();
                open.status();
              },
            }} />
          )}
        </Popover>
      </Badge>
      <span className="sr-only" role="status">{said}</span>
    </>
  );
}
