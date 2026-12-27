import { useEffect, useRef } from 'preact/hooks';

let openModalCount = 0;
let savedBodyOverflow = '';

/**
 * Shared modal UX:
 * - Closes on Escape key (only the topmost listener when stopped via capture/order).
 * - Locks body scroll while any modal is open (safe for stacked modals).
 */
export function useModalBehavior(onClose: () => void, active = true): void {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!active) return;

    if (openModalCount === 0) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    openModalCount++;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeRef.current();
      }
    };
    window.addEventListener('keydown', onKey);

    return () => {
      window.removeEventListener('keydown', onKey);
      openModalCount = Math.max(0, openModalCount - 1);
      if (openModalCount === 0) {
        document.body.style.overflow = savedBodyOverflow;
      }
    };
  }, [active]);
}
