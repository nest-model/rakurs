import { NavLink, Outlet, Route, Routes, Link } from 'react-router-dom';
import { useApp, Wordmark } from './lib/app';
import { Afisha, DemoHall, FilmPage } from './pages/Afisha';
import { SessionPage } from './pages/SessionPage';
import { Checkout, DemoPay, MailBox, MyTickets, OrderPage } from './pages/Order';
import { lazy, Suspense } from 'react';
const staff = () => import('./pages/staff/Staff');
const Admin = lazy(() => staff().then((m) => ({ default: m.Admin })));
const Cashier = lazy(() => staff().then((m) => ({ default: m.Cashier })));
const Scanner = lazy(() => staff().then((m) => ({ default: m.Scanner })));
const StaffLogin = lazy(() => staff().then((m) => ({ default: m.StaffLogin })));

function Shell() {
  const { t, lang, setLang, cfg } = useApp();
  return (
    <>
      {cfg.environment !== 'live' && <div className="demo-strip">{t('demo_banner')}</div>}
      <header className="topbar">
        <Link to="/" className="wordmark" style={{ textDecoration: 'none' }}>
          <Wordmark />
        </Link>
        <span className="spacer" />
        <nav aria-label="Навигация">
          <NavLink to="/" end>{t('nav_afisha')}</NavLink>
          <NavLink to="/tickets">{t('nav_tickets')}</NavLink>
          <NavLink to="/staff/login">{t('nav_staff')}</NavLink>
        </nav>
        <button className="chip" onClick={() => setLang(lang === 'ru' ? 'kk' : 'ru')} aria-label="Тіл / Язык">
          {t('lang')}
        </button>
      </header>
      <main>
        <Suspense fallback={<div className="page empty">…</div>}>
          <Outlet />
        </Suspense>
      </main>
      <footer className="footer">
        {cfg.name} · {cfg.address} · {cfg.phone} · {cfg.email}
        <br />
        {t('demo_note')}
      </footer>
    </>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="/session/:id" element={<SessionPage />} />
      <Route path="/demo/hall" element={<DemoHall />} />
      <Route element={<Shell />}>
        <Route index element={<Afisha />} />
        <Route path="/film/:id" element={<FilmPage />} />
        <Route path="/checkout/:id" element={<Checkout />} />
        <Route path="/pay/demo/:attemptId" element={<DemoPay />} />
        <Route path="/order/:id" element={<OrderPage />} />
        <Route path="/tickets" element={<MyTickets />} />
        <Route path="/mail" element={<MailBox />} />
        <Route path="/staff/login" element={<StaffLogin />} />
        <Route path="/staff/scan" element={<Scanner />} />
        <Route path="/staff/cashier" element={<Cashier />} />
        <Route path="/staff/admin" element={<Admin />} />
        <Route path="*" element={<div className="page empty">404</div>} />
      </Route>
    </Routes>
  );
}
