import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

export function useLiveClock(intervalMs = 30_000, onResume?: () => void) {
  const [now, setNow] = useState(() => new Date());
  const onResumeRef = useRef(onResume);
  onResumeRef.current = onResume;

  useEffect(() => {
    const refresh = () => setNow(new Date());
    const timer = setInterval(refresh, intervalMs);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        refresh();
        onResumeRef.current?.();
      }
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [intervalMs]);

  return now;
}
