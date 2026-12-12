import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { type Film, type SessionDef, addDaysKey, formatDate, formatTime, localDateKey } from '@shared';
import { api } from '../api';
import { useApp } from '../lib/app';
import { Poster } from '../components/Poster';

function useCatalog() {
  const [films, setFilms] = useState<Film[] | null>(null);
  const [sessions, setSessions] = useState<SessionDef[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    Promise.all([api.listFilms(), api.listSessions()])
      .then(([f, s]) => {
        setFilms(f);
        setSessions(s);
      })
      .catch((e) => setErr(String(e.message || e)));
  }, []);
  return { films, sessions, err };
}

export function Afisha() {
  const { t, lang, cfg } = useApp();
  const { films, sessions, err } = useCatalog();
  const today = localDateKey(new Date(), cfg.timeZone);
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDaysKey(today, i)), [today]);
  const [day, setDay] = useState(today);
  const loc = lang === 'kk' ? 'kk-KZ' : 'ru-RU';
  const now = Date.now();
  const byFilm = useMemo(() => {
    const m = new Map<string, SessionDef[]>();
    for (const s of sessions ?? []) {
      if (localDateKey(new Date(s.startsAt), cfg.timeZone) !== day) continue;
      if (!m.has(s.filmId)) m.set(s.filmId, []);
      m.get(s.filmId)!.push(s);
    }
    return m;
  }, [sessions, day, cfg.timeZone]);

  return (
    <div className="page">
      <h1>{t('nav_afisha')}</h1>
      <div className="days" role="group" aria-label={t('choose_time')}>
        {days.map((d, i) => (
          <button key={d} aria-pressed={d === day} onClick={() => setDay(d)}>
            <span className="d1">{i === 0 ? t('today') : i === 1 ? t('tomorrow') : formatDate(`${d}T12:00:00Z`, 'UTC', loc, { weekday: 'short' })}</span>
            {formatDate(`${d}T12:00:00Z`, 'UTC', loc, { day: 'numeric', month: 'short' })}
          </button>
        ))}
      </div>
      {err && <p className="empty">{t('error')}: {err}</p>}
      {!films && !err && (
        <div className="films">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton" style={{ height: 190 }} />
          ))}
        </div>
      )}
      {films && byFilm.size === 0 && <p className="empty">{t('no_sessions')}</p>}
      <div className="films">
        {films
          ?.filter((f) => byFilm.has(f.id))
          .map((f) => (
            <article className="film" key={f.id}>
              <Link to={`/film/${f.id}`} className="poster" aria-label={f.title[lang]}>
                <Poster film={f} lang={lang} />
              </Link>
              <div>
                <h3>
                  <Link to={`/film/${f.id}`}>{f.title[lang]}</Link>
                </h3>
                <div className="small muted">
                  {f.age} · {f.durationMin} {t('min')} · {f.format}
                </div>
                <div className="tiny faint">{f.language}</div>
                <div className="times">
                  {byFilm.get(f.id)!.map((s) => (
                    <Link key={s.id} to={`/session/${s.id}`} className={`time-btn ${Date.parse(s.startsAt) < now ? 'past' : ''}`} aria-disabled={Date.parse(s.startsAt) < now}>
                      {formatTime(s.startsAt, cfg.timeZone)}
                      <small>{s.hallId === 'hall-3' ? `${t('hall')} 3` : `${t('hall')} 1`}</small>
                    </Link>
                  ))}
                </div>
              </div>
            </article>
          ))}
      </div>
      <p className="tiny faint" style={{ marginTop: 28 }}>
        {t('demo_note')} <Link to="/demo/hall">/demo/hall</Link>
      </p>
    </div>
  );
}

export function FilmPage() {
  const { id = '' } = useParams();
  const { t, lang, cfg } = useApp();
  const { films, sessions } = useCatalog();
  const film = films?.find((f) => f.id === id);
  const loc = lang === 'kk' ? 'kk-KZ' : 'ru-RU';
  if (!films) return <div className="page"><div className="skeleton" style={{ height: 300, marginTop: 20 }} /></div>;
  if (!film) return <div className="page"><p className="empty">404</p></div>;
  const upcoming = (sessions ?? []).filter((s) => s.filmId === film.id && Date.parse(s.startsAt) > Date.now());
  const byDay = new Map<string, SessionDef[]>();
  for (const s of upcoming) {
    const k = localDateKey(new Date(s.startsAt), cfg.timeZone);
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k)!.push(s);
  }
  return (
    <div className="page">
      <div className="film-hero">
        <div className="poster">
          <Poster film={film} lang={lang} />
        </div>
        <div>
          <h1 style={{ marginTop: 0 }}>{film.title[lang]}</h1>
          <p className="muted">{film.description[lang]}</p>
          <div className="facts">
            <div><b>{film.age}</b><span>{t('age')}</span></div>
            <div><b>{film.durationMin} {t('min')}</b><span>{t('duration')}</span></div>
            <div><b>{film.language}</b><span>{t('language')}</span></div>
            <div><b>{film.format}</b><span>{t('format')}</span></div>
          </div>
          <p className="tiny faint">{t('demo_note')}</p>
        </div>
      </div>
      <h2>{t('nearest_sessions')}</h2>
      {byDay.size === 0 && <p className="empty">{t('no_sessions')}</p>}
      {[...byDay.entries()].map(([d, list]) => (
        <div key={d} style={{ marginBottom: 14 }}>
          <div className="small muted">{formatDate(list[0].startsAt, cfg.timeZone, loc, { weekday: 'long', day: 'numeric', month: 'long' })}</div>
          <div className="times">
            {list.map((s) => (
              <Link key={s.id} to={`/session/${s.id}`} className="time-btn">
                {formatTime(s.startsAt, cfg.timeZone)}
                <small>{s.hallId === 'hall-3' ? `${t('hall')} 3` : `${t('hall')} 1`}</small>
              </Link>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** /demo/hall — ближайший доступный показ контрольного зала (19:45, зал 3). */
export function DemoHall() {
  const nav = useNavigate();
  const [msg, setMsg] = useState('…');
  useEffect(() => {
    api
      .listSessions()
      .then((list) => {
        const now = Date.now();
        const ctrl = list.find((s) => s.hallId === 'hall-3' && s.id.endsWith('-1945') && Date.parse(s.startsAt) > now);
        const any = ctrl ?? list.find((s) => s.hallId === 'hall-3' && Date.parse(s.startsAt) > now);
        if (any) nav(`/session/${any.id}`, { replace: true });
        else setMsg('Нет доступных показов');
      })
      .catch((e) => setMsg(String(e)));
  }, [nav]);
  return <div className="page empty">{msg}</div>;
}
