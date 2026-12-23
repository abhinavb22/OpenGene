import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";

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

/** WebKit's own trackpad event, which TypeScript does not know. */
interface GestureEvent extends UIEvent {
  /** Relative to where the fingers were when the gesture began. */
  scale: number;
  clientX: number;
}

/**
 * Calls `onPinch` with the new zoom and the pointer's clientX as a trackpad
 * pinch goes on over the element. WebKit (the Mac app) sends gesture events;
 * the Windows engine sends a pinch as wheel events with Ctrl held.
 * `ready` says the element is on the page.
 */
export function usePinchZoom(
  ref: RefObject<HTMLElement | null>,
  ready: boolean,
  getZoom: () => number,
  onPinch: (zoom: number, clientX: number) => void,
) {
  const latest = useRef({ getZoom, onPinch });
  useLayoutEffect(() => {
    latest.current = { getZoom, onPinch };
  });
  useEffect(() => {
    const el = ref.current;
    if (!el || !ready) return;
    let from = 1;
    const onStart = (e: Event) => {
      e.preventDefault();
      from = latest.current.getZoom();
    };
    const onChange = (e: Event) => {
      e.preventDefault();
      const { scale, clientX } = e as GestureEvent;
      latest.current.onPinch(from * scale, clientX);
    };
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      // A mouse wheel notch is far larger than a pinch step, so it is capped.
      const delta = Math.max(-25, Math.min(25, e.deltaY));
      latest.current.onPinch(latest.current.getZoom() * Math.exp(-delta / 100), e.clientX);
    };
    el.addEventListener("gesturestart", onStart, { passive: false });
    el.addEventListener("gesturechange", onChange, { passive: false });
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("gesturestart", onStart);
      el.removeEventListener("gesturechange", onChange);
      el.removeEventListener("wheel", onWheel);
    };
  }, [ref, ready]);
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
