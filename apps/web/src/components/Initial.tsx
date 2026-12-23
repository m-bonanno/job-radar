import { Avatar } from '@viraui/react';

/** Someone of the home by their photo, else their initial: in the header, and beside their name in «Chi sei?» */
export function Initial({ name, photo, size = 'xs' }: { name: string; photo?: string | null; size?: 'xs' | 's' | 'm' }) {
  return (
    <Avatar size={size} radius="pill" aria-hidden="true" src={photo ?? undefined} alt=""
      fallback={<span className={size === 'm' ? undefined : 'who-initial'}>{Array.from(name)[0]?.toUpperCase()}</span>} />
  );
}
