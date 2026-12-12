import { CinemaConfig, DEFAULT_CONFIG } from './catalog';

/** Деньги хранятся целыми числами в минимальных единицах (тиын). Перевод — только на границе API. */
export function formatMoney(minor: number, cfg: Pick<CinemaConfig, 'minorUnit' | 'currencySymbol'> = DEFAULT_CONFIG) {
  const major = minor / cfg.minorUnit;
  const s = Number.isInteger(major)
    ? major.toLocaleString('ru-RU').replace(/ /g, ' ')
    : major.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/ /g, ' ');
  return `${s} ${cfg.currencySymbol}`;
}

/** Для платёжного API: тиын → строка в тенге «2500» или «2500.50». */
export function minorToApiAmount(minor: number, minorUnit = 100) {
  if (!Number.isInteger(minor) || minor < 0) throw new Error('amount must be non-negative integer minor units');
  const major = Math.floor(minor / minorUnit);
  const rest = minor % minorUnit;
  return rest === 0 ? String(major) : `${major}.${String(rest).padStart(2, '0')}`;
}

export function apiAmountToMinor(s: string, minorUnit = 100) {
  if (!/^\d+(\.\d{1,2})?$/.test(s.trim())) throw new Error(`bad amount: ${s}`);
  const [a, b = ''] = s.trim().split('.');
  return Number(a) * minorUnit + Number((b + '00').slice(0, 2));
}

export function formatTime(iso: string, tz: string, locale = 'ru-RU') {
  return new Intl.DateTimeFormat(locale, { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
}

export function formatDate(iso: string, tz: string, locale = 'ru-RU', opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) {
  return new Intl.DateTimeFormat(locale, { timeZone: tz, ...opts }).format(new Date(iso));
}
