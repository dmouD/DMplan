import React, { useEffect, useRef, useState } from 'react';

interface AnimatedNumberProps {
  value: number;
  duration?: number;
  suffix?: string;
}

function canAnimate(): boolean {
  if (typeof window === 'undefined' || typeof requestAnimationFrame !== 'function') {
    return false;
  }
  return !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** Smoothly counts up/down to `value` with an ease-out curve. */
export const AnimatedNumber: React.FC<AnimatedNumberProps> = ({
  value,
  duration = 700,
  suffix = '',
}) => {
  const [display, setDisplay] = useState<number>(() => (canAnimate() ? 0 : value));
  const displayRef = useRef(display);

  useEffect(() => {
    const from = displayRef.current;
    if (from === value || !canAnimate()) {
      displayRef.current = value;
      setDisplay(value);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = Math.round(from + (value - from) * eased);
      displayRef.current = next;
      setDisplay(next);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);

  return (
    <>
      {display}
      {suffix}
    </>
  );
};
