import { useEffect, useState } from 'react';

/** Now, to the minute */
const thisMinute = () => Math.floor(Date.now() / 60_000) * 60_000;

/** The page's clock, to the minute: it moves on by itself, and at once when a tab left in the background comes back into view */
export function useMinute(): number {
  const [now, setNow] = useState(thisMinute);
  useEffect(() => {
    const tick = () => setNow(thisMinute());
    const timer = window.setInterval(tick, 60_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);
  return now;
}
