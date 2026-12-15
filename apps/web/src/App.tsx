import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, NavLink, Route, Routes } from 'react-router';
import { useLogout, useMe } from './lib/auth';
import { LoginPage } from './pages/LoginPage';
import { PlannerPage } from './pages/PlannerPage';
import { ScanPage } from './pages/ScanPage';
import { StockPage } from './pages/StockPage';
import { TodayPage } from './pages/TodayPage';
import { VarietiesPage } from './pages/VarietiesPage';

function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

export function App() {
  const { t } = useTranslation();
  const me = useMe();
  const logout = useLogout();
  const online = useOnline();

  if (me.isLoading) return <p className="center">{t('common.loading')}</p>;
  if (!me.data) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  return (
    <div className="shell">
      <header className="topbar">
        <strong>{t('app.name')}</strong>
        <span className="tenant">{me.data.tenantName}</span>
        <nav>
          <NavLink to="/" end>{t('nav.today')}</NavLink>
          <NavLink to="/scanner">{t('nav.scan')}</NavLink>
          <NavLink to="/stocks">{t('nav.stock')}</NavLink>
          <NavLink to="/varietes">{t('nav.varieties')}</NavLink>
          <NavLink to="/planificateur">{t('nav.planner')}</NavLink>
        </nav>
        <button className="link" onClick={() => void logout()}>{t('nav.logout')}</button>
      </header>
      {!online && <div className="banner">{t('common.offline')}</div>}
      <main>
        <Routes>
          <Route path="/" element={<TodayPage name={me.data.name} />} />
          <Route path="/varietes" element={<VarietiesPage canEdit={['owner', 'grower'].includes(me.data.role)} />} />
          <Route path="/planificateur" element={<PlannerPage />} />
          <Route path="/scanner" element={<ScanPage />} />
          <Route
            path="/stocks"
            element={<StockPage canEdit={['owner', 'grower'].includes(me.data.role)} canMove={['owner', 'grower', 'packer'].includes(me.data.role)} />}
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}
