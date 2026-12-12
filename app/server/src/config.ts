import { DEFAULT_CONFIG, type CinemaConfig } from '@shared';

export type Env = 'local' | 'sandbox' | 'live';

/** Конфигурация из переменных окружения. Секреты остаются на сервере. */
export function loadConfig(env = process.env) {
  const appEnv = (env.APP_ENV ?? 'local') as Env;
  if (!['local', 'sandbox', 'live'].includes(appEnv)) throw new Error(`APP_ENV must be local|sandbox|live, got ${appEnv}`);
  const cinema: CinemaConfig = {
    ...DEFAULT_CONFIG,
    name: env.CINEMA_NAME ?? DEFAULT_CONFIG.name,
    nameLatin: env.CINEMA_NAME_LATIN ?? DEFAULT_CONFIG.nameLatin,
    city: env.CINEMA_CITY ?? DEFAULT_CONFIG.city,
    address: env.CINEMA_ADDRESS ?? DEFAULT_CONFIG.address,
    phone: env.CINEMA_PHONE ?? DEFAULT_CONFIG.phone,
    email: env.CINEMA_EMAIL ?? DEFAULT_CONFIG.email,
    currency: env.CINEMA_CURRENCY ?? DEFAULT_CONFIG.currency,
    currencySymbol: env.CINEMA_CURRENCY_SYMBOL ?? DEFAULT_CONFIG.currencySymbol,
    timeZone: env.CINEMA_TIMEZONE ?? DEFAULT_CONFIG.timeZone,
    accent: env.CINEMA_ACCENT ?? DEFAULT_CONFIG.accent,
    holdMinutes: Number(env.HOLD_MINUTES ?? DEFAULT_CONFIG.holdMinutes),
  };
  const fp = {
    merchantId: env.FREEDOMPAY_MERCHANT_ID ?? '',
    secret: env.FREEDOMPAY_SECRET ?? '',
    apiBase: env.FREEDOMPAY_API_BASE ?? 'https://api.freedompay.kz',
    // имя «скрипта» для подписи уведомления result_url — требует подтверждения у провайдера
    resultScriptName: env.FREEDOMPAY_RESULT_SCRIPT ?? 'result',
  };
  const publicUrl = env.PUBLIC_URL ?? 'http://localhost:5173';
  const apiUrl = env.API_PUBLIC_URL ?? 'http://localhost:8787';
  const diagnostics: string[] = [];
  if (!fp.merchantId || !fp.secret) diagnostics.push('FREEDOMPAY_MERCHANT_ID/FREEDOMPAY_SECRET не заданы');
  if (appEnv === 'live' && !apiUrl.startsWith('https://')) diagnostics.push('API_PUBLIC_URL должен быть https:// для live');
  if (appEnv === 'live' && !env.SMTP_URL) diagnostics.push('SMTP_URL не задан');
  if (appEnv === 'live' && env.FREEDOMPAY_CONFIRMED !== 'yes') diagnostics.push('Интеграция Freedom Pay не подтверждена тестами эквайринга (FREEDOMPAY_CONFIRMED=yes)');
  if (appEnv === 'live' && env.INVENTORY_SOURCE_CONFIRMED !== 'yes')
    diagnostics.push('Не подтверждён единый источник доступности (касса/квота): INVENTORY_SOURCE_CONFIRMED=yes');
  return {
    appEnv,
    port: Number(env.PORT ?? 8787),
    databaseUrl: env.DATABASE_URL ?? 'postgres://rakurs:rakurs@localhost:5432/rakurs',
    sessionSecret: env.SESSION_SECRET ?? (appEnv === 'live' ? '' : 'local-dev-only-secret'),
    corsOrigins: (env.CORS_ORIGINS ?? publicUrl).split(',').map((s) => s.trim()),
    publicUrl,
    apiUrl,
    smtpUrl: env.SMTP_URL ?? 'smtp://localhost:1025',
    mailFrom: env.MAIL_FROM ?? `${cinema.name} <tickets@rakurs.local>`,
    cinema,
    freedompay: fp,
    freedompayEnabled: diagnostics.length === 0 || (appEnv !== 'live' && !!fp.merchantId && !!fp.secret),
    liveDiagnostics: diagnostics,
    demoRoutes: appEnv !== 'live',
  };
}
export type AppConfig = ReturnType<typeof loadConfig>;
