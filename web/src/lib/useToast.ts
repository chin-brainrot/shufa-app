import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

export function useToast(durationMs = 2200): { toast: string; showToast: (msg: string) => void } {
  const [toast, setToast] = useState('');
  const timerRef = useRef<number | null>(null);

  const showToast = useCallback(
    (msg: string) => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      setToast(msg);
      timerRef.current = window.setTimeout(() => {
        setToast('');
        timerRef.current = null;
      }, durationMs);
    },
    [durationMs],
  );

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  return { toast, showToast };
}
