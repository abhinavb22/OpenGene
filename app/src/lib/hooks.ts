import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

/** Tracks an element's content size. */
export function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

/** Returns a function that measures text width in pixels for a CSS font. */
export function useTextWidth(font: string) {
  const ctx = useMemo(() => {
    const c = document.createElement("canvas").getContext("2d")!;
    c.font = font;
    return c;
  }, [font]);
  return useCallback((text: string) => ctx.measureText(text).width, [ctx]);
}
