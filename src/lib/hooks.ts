import { useEffect, useMemo, useState } from 'react';
import { makeTranslator, type Translator } from './i18n';
import { useSettings } from '../state/settings';
import { todayKey, type DateKey } from './datetime';

export function useT(): Translator {
  const language = useSettings((s) => s.language);
  return useMemo(() => makeTranslator(language), [language]);
}

/** Current time, re-rendering every `intervalMs`. */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function useToday(): DateKey {
  const tz = useSettings((s) => s.timeZone);
  const now = useNow(60_000);
  return useMemo(() => todayKey(tz), [tz, now]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    mql.addEventListener('change', onChange);
    onChange();
    return () => mql.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

export const COMPACT_QUERY = '(max-width: 720px)';

export function useCompact(): boolean {
  return useMediaQuery(COMPACT_QUERY);
}
