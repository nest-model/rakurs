import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { DEFAULT_CONFIG, formatMoney, translate, type I18nKey, type Lang, type PublicConfig } from '@shared';
import { api } from '../api';

interface Ctx {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (k: I18nKey | string, v?: Record<string, string | number>) => string;
  cfg: PublicConfig;
  money: (minor: number) => string;
}

const AppCtx = createContext<Ctx | null>(null);

function safeGet(k: string) {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function safeSet(k: string, v: string | null) {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* приватный режим */
  }
}
export const storage = { get: safeGet, set: safeSet };

export function AppProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => (safeGet('rakurs.lang') === 'kk' ? 'kk' : 'ru'));
  const [cfg, setCfg] = useState<PublicConfig>({ ...DEFAULT_CONFIG, environment: 'local', paymentProviders: [] });
  useEffect(() => {
    api.getConfig().then(setCfg).catch(() => undefined);
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang === 'kk' ? 'kk' : 'ru';
    document.documentElement.style.setProperty('--accent', cfg.accent);
  }, [lang, cfg.accent]);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    safeSet('rakurs.lang', l);
  }, []);
  const value = useMemo<Ctx>(
    () => ({
      lang,
      setLang,
      t: (k, v) => translate(lang, k, v),
      cfg,
      money: (m) => formatMoney(m, cfg),
    }),
    [lang, setLang, cfg],
  );
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}

export function useApp() {
  const c = useContext(AppCtx);
  if (!c) throw new Error('AppProvider missing');
  return c;
}

export function useReducedMotion() {
  const q = typeof window !== 'undefined' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const [v, setV] = useState(!!q?.matches);
  useEffect(() => {
    if (!q) return;
    const h = () => setV(q.matches);
    q.addEventListener('change', h);
    return () => q.removeEventListener('change', h);
  }, [q]);
  return v;
}

export function useMedia(query: string) {
  const [v, setV] = useState(() => (typeof window !== 'undefined' ? window.matchMedia(query).matches : false));
  useEffect(() => {
    const q = window.matchMedia(query);
    const h = () => setV(q.matches);
    h();
    q.addEventListener('change', h);
    return () => q.removeEventListener('change', h);
  }, [query]);
  return v;
}

/** Рост пользователя хранится локально, с возможностью очистить. */
export function useStoredHeight() {
  const [h, setH] = useState<number>(() => {
    const v = Number(safeGet('rakurs.heightCm'));
    return v >= 110 && v <= 210 ? v : 175;
  });
  const [trim, setTrim] = useState<number>(() => {
    const v = Number(safeGet('rakurs.eyeTrimCm'));
    return v >= -10 && v <= 10 ? v : 0;
  });
  const set = useCallback((v: number) => {
    const c = Math.max(110, Math.min(210, Math.round(v)));
    setH(c);
    safeSet('rakurs.heightCm', String(c));
  }, []);
  const setT = useCallback((v: number) => {
    const c = Math.max(-10, Math.min(10, Math.round(v)));
    setTrim(c);
    safeSet('rakurs.eyeTrimCm', String(c));
  }, []);
  const clear = useCallback(() => {
    safeSet('rakurs.heightCm', null);
    safeSet('rakurs.eyeTrimCm', null);
    setH(175);
    setTrim(0);
  }, []);
  return { heightCm: h, setHeight: set, trimCm: trim, setTrim: setT, clear };
}

export function webglAvailable() {
  try {
    if (new URLSearchParams(location.search).has('no3d')) return false;
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

export function Wordmark({ size = 18 }: { size?: number }) {
  const { cfg } = useApp();
  return (
    <span className="wordmark" style={{ fontSize: size }} aria-label={cfg.name}>
      <svg width={size * 1.15} height={size * 1.15} viewBox="0 0 24 24" aria-hidden>
        {/* знак «ракурс»: точка зрения и угол обзора на экран */}
        <path d="M4 19 L20 6 M4 19 L21 19" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" />
        <path d="M11 19 A7 7 0 0 0 9.4 14.6" stroke="var(--accent)" strokeWidth="1.6" fill="none" />
        <circle cx="4" cy="19" r="2.4" fill="var(--accent)" />
      </svg>
      <span>{cfg.name}</span>
    </span>
  );
}
