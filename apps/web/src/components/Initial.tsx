import { Avatar } from '@viraui/react';

/** Someone of the home by their initial: in the header, and beside their name in «Chi sei?» */
export function Initial({ name }: { name: string }) {
  return <Avatar size="xs" radius="pill" aria-hidden="true" fallback={<span className="who-initial">{Array.from(name)[0]?.toUpperCase()}</span>} />;
}
