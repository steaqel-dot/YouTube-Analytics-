import { useEffect, useRef, useState } from "react";

/** Animates a number from its previous value to `value` (ease-out), then renders it through `fmt`. */
export function CountUp({ value, fmt, ms = 900 }: { value: number; fmt: (n: number) => string | null; ms?: number }) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const start = performance.now(), a = from.current;
    let raf = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / ms);
      const v = a + (value - a) * (1 - Math.pow(1 - k, 3));
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(step);
      else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); from.current = value; };
  }, [value, ms]);
  return <>{fmt(Math.round(shown))}</>;
}
