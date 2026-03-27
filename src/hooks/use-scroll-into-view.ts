import { useEffect, useRef } from 'react';

/**
 * Returns a ref to attach to a scrollable container.
 * When an input/textarea inside the container receives focus,
 * it will be scrolled into view after the keyboard finishes appearing.
 */
export function useScrollOnFocus<T extends HTMLElement>() {
  const ref = useRef<T>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const handler = (e: FocusEvent) => {
      const target = e.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
        // Wait for mobile keyboard animation to settle
        setTimeout(() => {
          target.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }, 300);
      }
    };

    el.addEventListener('focusin', handler);
    return () => el.removeEventListener('focusin', handler);
  }, []);

  return ref;
}
