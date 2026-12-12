// Демонстрационные фильмы, сеансы и настройки. Это НЕ настоящая афиша.

export interface CinemaConfig {
  name: string;
  nameLatin: string;
  city: string;
  address: string;
  phone: string;
  email: string;
  currency: string; // ISO 4217
  currencySymbol: string;
  minorUnit: number; // 100 тиын = 1 тенге
  timeZone: string;
  locale: string;
  accent: string;
  refundPolicy: string;
  holdMinutes: number;
  cleaningMinutes: number;
  admissionOpensMin: number; // за сколько минут до начала пускают
  admissionClosesMin: number; // сколько минут после начала ещё пускают
}

export const DEFAULT_CONFIG: CinemaConfig = {
  name: 'Ракурс',
  nameLatin: 'RAKURS',
  city: 'Шымкент',
  address: 'Шымкент, демо-адрес: ул. Примерная, 1',
  phone: '+7 700 000 00 00',
  email: 'hello@rakurs.local',
  currency: 'KZT',
  currencySymbol: '₸',
  minorUnit: 100,
  timeZone: 'Asia/Almaty',
  locale: 'ru-KZ',
  accent: '#F0B44C',
  refundPolicy: 'refund_policy_default',
  holdMinutes: 10,
  cleaningMinutes: 20,
  admissionOpensMin: 30,
  admissionClosesMin: 20,
};

export interface Film {
  id: string;
  title: { ru: string; kk: string };
  tagline: { ru: string; kk: string };
  description: { ru: string; kk: string };
  age: string;
  durationMin: number;
  language: string;
  format: string;
  genres: string[];
  poster: { hue: number; motif: 'dunes' | 'orbit' | 'city' | 'wave' | 'forest' };
}

export const DEMO_FILMS: Film[] = [
  {
    id: 'peski-vremeni',
    title: { ru: 'Последний поезд', kk: 'Соңғы пойыз' },
    tagline: { ru: 'Демо-сеанс', kk: 'Демо-сеанс' },
    description: {
      ru: 'Вымышленный фильм для демонстрации зала: путник идёт через вечернюю степь, чтобы успеть к последнему поезду. Медленное, созерцательное кино.',
      kk: 'Залды көрсетуге арналған ойдан шығарылған фильм: жолаушы соңғы пойызға үлгеру үшін кешкі даланы кесіп өтеді.',
    },
    age: '12+',
    durationMin: 112,
    language: 'RU, субтитры KZ',
    format: '2D',
    genres: ['drama', 'adventure'],
    poster: { hue: 28, motif: 'dunes' },
  },
  {
    id: 'orbita',
    title: { ru: 'Орбита', kk: 'Орбита' },
    tagline: { ru: 'Демо-сеанс', kk: 'Демо-сеанс' },
    description: {
      ru: 'Вымышленная история инженера, который чинит станцию на дальней орбите и слушает радио с Земли.',
      kk: 'Алыс орбитадағы станцияны жөндеп, Жерден келетін радионы тыңдайтын инженер туралы ойдан шығарылған оқиға.',
    },
    age: '6+',
    durationMin: 104,
    language: 'RU',
    format: '2D',
    genres: ['sci-fi', 'family'],
    poster: { hue: 220, motif: 'orbit' },
  },
  {
    id: 'nochnoy-gorod',
    title: { ru: 'Ночной город', kk: 'Түнгі қала' },
    tagline: { ru: 'Демо-сеанс', kk: 'Демо-сеанс' },
    description: {
      ru: 'Вымышленный нуар: таксист за одну ночь узнаёт тайну старого кинотеатра.',
      kk: 'Ойдан шығарылған нуар: таксист бір түнде ескі кинотеатрдың құпиясын біледі.',
    },
    age: '16+',
    durationMin: 116,
    language: 'KZ, субтитры RU',
    format: '2D',
    genres: ['thriller'],
    poster: { hue: 345, motif: 'city' },
  },
  {
    id: 'volna',
    title: { ru: 'Волна', kk: 'Толқын' },
    tagline: { ru: 'Демо-сеанс', kk: 'Демо-сеанс' },
    description: {
      ru: 'Вымышленная комедия о семье, которая едет к Каспию и всё время опаздывает.',
      kk: 'Каспийге бара жатып, үнемі кешігетін отбасы туралы ойдан шығарылған комедия.',
    },
    age: '0+',
    durationMin: 96,
    language: 'RU',
    format: '2D',
    genres: ['comedy', 'family'],
    poster: { hue: 190, motif: 'wave' },
  },
];

export interface SessionDef {
  id: string;
  filmId: string;
  hallId: string;
  startsAt: string; // ISO UTC
  endsAt: string;
  priceOverrides?: Partial<Record<'standard' | 'recliner', number>>;
  demo: boolean;
}

/** Локальная дата YYYY-MM-DD в часовом поясе кинотеатра. */
export function localDateKey(d: Date, tz: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/** Смещение пояса в минутах для момента времени. */
export function tzOffsetMin(d: Date, tz: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(d);
  const g = (t: string) => +parts.find((p) => p.type === t)!.value;
  const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
  return Math.round((asUtc - d.getTime()) / 60000);
}

/** Перевод «локальная дата + ЧЧ:ММ в поясе кинотеатра» → UTC Date. */
export function zonedToUtc(dateKey: string, hhmm: string, tz: string) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const [hh, mm] = hhmm.split(':').map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d, hh, mm));
  const off = tzOffsetMin(guess, tz);
  return new Date(guess.getTime() - off * 60000);
}

export function addDaysKey(dateKey: string, days: number) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/**
 * Генерация расписания на 7 дней от даты запуска.
 * Контрольный зал 3: 17:30, 19:45, 22:15 — с учётом длительности фильма и уборки (112 + 20 мин уборки помещаются).
 */
export function generateSchedule(now: Date, cfg: CinemaConfig = DEFAULT_CONFIG, days = 7): SessionDef[] {
  const out: SessionDef[] = [];
  const today = localDateKey(now, cfg.timeZone);
  const plan: { hallId: string; slots: { t: string; film: string }[] }[] = [
    {
      hallId: 'hall-3',
      slots: [
        { t: '17:30', film: 'peski-vremeni' },
        { t: '19:45', film: 'peski-vremeni' },
        { t: '22:15', film: 'peski-vremeni' },
      ],
    },
    {
      hallId: 'hall-1',
      slots: [
        { t: '11:00', film: 'volna' },
        { t: '13:00', film: 'orbita' },
        { t: '15:10', film: 'volna' },
        { t: '17:10', film: 'orbita' },
        { t: '19:20', film: 'nochnoy-gorod' },
        { t: '21:40', film: 'nochnoy-gorod' },
      ],
    },
  ];
  for (let d = 0; d < days; d++) {
    const key = addDaysKey(today, d);
    for (const p of plan) {
      let prevEnd = 0;
      for (const s of p.slots) {
        const film = DEMO_FILMS.find((f) => f.id === s.film)!;
        const start = zonedToUtc(key, s.t, cfg.timeZone);
        if (start.getTime() < prevEnd) throw new Error(`Наложение сеансов в ${p.hallId} ${key} ${s.t}`);
        const end = new Date(start.getTime() + film.durationMin * 60000);
        prevEnd = end.getTime() + cfg.cleaningMinutes * 60000;
        out.push({
          id: `${p.hallId}-${key}-${s.t.replace(':', '')}`,
          filmId: film.id,
          hallId: p.hallId,
          startsAt: start.toISOString(),
          endsAt: end.toISOString(),
          demo: true,
        });
      }
    }
  }
  return out;
}

/** Демо-продажи: в контрольном зале на 19:45 проданы 5-8, 6-9, 1-4, 9-13; свободны 2-4, 6-7, 6-8, 9-12. */
export const CONTROL_SOLD = ['5-8', '6-9', '1-4', '9-13'];
export const CONTROL_FREE = ['2-4', '6-7', '6-8', '9-12'];

export function isControlSession(s: SessionDef) {
  return s.hallId === 'hall-3' && s.id.endsWith('-1945');
}

/** Детерминированная рассадка для остальных сеансов. */
export function demoSoldFor(session: SessionDef, seatIds: string[]): string[] {
  if (isControlSession(session)) return [...CONTROL_SOLD];
  let h = 0;
  for (const c of session.id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const rnd = () => ((h = (h * 1664525 + 1013904223) >>> 0) / 4294967296);
  const fill = 0.12 + rnd() * 0.35;
  return seatIds.filter(() => rnd() < fill);
}
