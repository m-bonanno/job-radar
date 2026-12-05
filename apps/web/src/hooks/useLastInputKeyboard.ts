import { useEffect, useRef, type RefObject } from 'react';

/**
 * Whether the last thing the person did was a key press rather than a click or a touch: an action's answer then
 * moves the focus where a keyboard user needs it (a mouse user's eyes are already there)
 */
export function useLastInputKeyboard(): RefObject<boolean> {
  const keyboard = useRef(false);
  useEffect(() => {
    const key = () => {
      keyboard.current = true;
    };
    const pointer = () => {
      keyboard.current = false;
    };
    document.addEventListener('keydown', key, true);
    document.addEventListener('pointerdown', pointer, true);
    return () => {
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('pointerdown', pointer, true);
    };
  }, []);
  return keyboard;
}
