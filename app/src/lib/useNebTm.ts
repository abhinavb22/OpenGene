// Asking NEB for melting temperatures from a React view: debounced, cached,
// and quiet about primers NEB would refuse anyway.

import { useEffect, useMemo, useRef, useState } from "react";
import {
  cachedNebTm,
  loadNebTm,
  nebKey,
  nebSequenceProblem,
  type NebPair,
  type NebTm,
  type TmSettings,
} from "./nebTm";

export interface NebTmView {
  /** NEB's answer for a pair, once it is in. */
  tm: (pair: NebPair) => NebTm | undefined;
  /** A request is on its way. */
  loading: boolean;
  /** Why the last request failed, if it did. */
  error: string | null;
}

/**
 * NEB's Tm for every pair given, fetched when the settings say to. Typing in
 * a primer changes the pairs on every keystroke, so requests wait `delay` ms
 * for the typing to stop, and an answer already seen is never asked for twice.
 */
export function useNebTm(pairs: NebPair[], settings: TmSettings, { delay = 350 } = {}): NebTmView {
  const usable = useMemo(
    () => pairs.filter((p) => !nebSequenceProblem(p.seq1) && (!p.seq2 || !nebSequenceProblem(p.seq2))),
    [pairs],
  );
  // One string standing for the whole request, so the effect only runs again
  // when something about it really changed.
  const keys = usable.map((p) => nebKey(p, settings)).join("\n");

  const latest = useRef({ usable, settings });
  latest.current = { usable, settings };
  const [arrived, setArrived] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const on = settings.method === "neb";
  useEffect(() => {
    if (!on || !keys) {
      setLoading(false);
      setError(null);
      return;
    }
    const { usable: want, settings: now } = latest.current;
    const missing = want.filter((p) => !cachedNebTm(p, now));
    if (!missing.length) {
      setLoading(false);
      setError(null);
      return;
    }
    let dropped = false;
    setLoading(true);
    const timer = setTimeout(() => {
      void loadNebTm(missing, now).then(
        () => {
          if (dropped) return;
          setError(null);
          setLoading(false);
          setArrived((n) => n + 1);
        },
        (err: unknown) => {
          if (dropped) return;
          setError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        },
      );
    }, delay);
    return () => {
      dropped = true;
      clearTimeout(timer);
    };
  }, [keys, on, delay]);

  const answers = useMemo(() => {
    const map = new Map<string, NebTm>();
    if (!on) return map;
    for (const pair of usable) {
      const answer = cachedNebTm(pair, settings);
      if (answer) map.set(nebKey(pair, settings), answer);
    }
    return map;
    // `keys` stands for the pairs and the settings; `arrived` for new answers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys, on, arrived]);

  return {
    tm: (pair) => (on ? answers.get(nebKey(pair, settings)) : undefined),
    loading,
    error,
  };
}
