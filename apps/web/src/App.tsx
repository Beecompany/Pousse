import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, Route, Routes } from 'react-router';
import { Shell } from './components/Shell';
import { useMe } from './lib/auth';
import { AccountPage } from './pages/AccountPage';
import { BillingSettingsPage } from './pages/BillingSettingsPage';
import { CatalogPage } from './pages/CatalogPage';
import { CustomersPage } from './pages/CustomersPage';
import { DashboardPage } from './pages/DashboardPage';
import { DriverPage } from './pages/DriverPage';
import { GanttPage } from './pages/GanttPage';
import { HygienePage } from './pages/HygienePage';
import { InvoicesPage } from './pages/InvoicesPage';
import { LoginPage } from './pages/LoginPage';
import { OrdersPage } from './pages/OrdersPage';
import { PortalApp } from './pages/PortalApp';
import { PlannerPage } from './pages/PlannerPage';
import { PreparationPage } from './pages/PreparationPage';
import { RoutesPage } from './pages/RoutesPage';
import { ScanPage } from './pages/ScanPage';
import { SeedCatalogPage } from './pages/SeedCatalogPage';
import { SetupPage } from './pages/SetupPage';
import { ShelvesPage } from './pages/ShelvesPage';
import { IrrigationPage } from './pages/IrrigationPage';
import { StockPage } from './pages/StockPage';
import { TracePage } from './pages/TracePage';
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

  if (me.data.role === 'customer') return <PortalApp name={me.data.name} />;
  const role = me.data.role;
  const isOwner = role === 'owner';

  return (
    <Shell me={me.data} online={online}>
      {role === 'accountant' ? (
        <Routes>
          <Route path="/tableau-de-bord" element={<DashboardPage canEdit={false} />} />
          <Route path="/factures" element={<InvoicesPage canEdit={false} />} />
          <Route path="/compte" element={<AccountPage name={me.data.name} email={me.data.email} />} />
          <Route path="*" element={<Navigate to="/tableau-de-bord" replace />} />
        </Routes>
      ) : (
      <Routes>
        <Route path="/" element={role === 'driver' ? <DriverPage /> : <TodayPage name={me.data.name} isOwner={isOwner} />} />
        <Route path="/varietes" element={<VarietiesPage canEdit={['owner', 'grower'].includes(me.data.role)} />} />
        <Route path="/semences" element={<SeedCatalogPage canEdit={['owner', 'grower'].includes(me.data.role)} currency={me.data.currency} />} />
        <Route path="/planificateur" element={<PlannerPage canEdit={['owner', 'grower'].includes(me.data.role)} />} />
        <Route path="/gantt" element={<GanttPage canEdit={['owner', 'grower'].includes(me.data.role)} />} />
        <Route path="/scanner" element={<ScanPage />} />
        <Route path="/arrosage" element={<IrrigationPage isOwner={isOwner} canEdit={['owner', 'grower'].includes(me.data.role)} />} />
        <Route path="/etageres" element={<ShelvesPage canEdit={['owner', 'grower'].includes(me.data.role)} />} />
        <Route
          path="/stocks"
          element={<StockPage canEdit={['owner', 'grower'].includes(me.data.role)} canMove={['owner', 'grower', 'packer'].includes(me.data.role)} />}
        />
        <Route path="/commandes" element={<OrdersPage canEdit={role !== 'driver'} />} />
        <Route path="/clients" element={<CustomersPage canEdit={isOwner} />} />
        <Route path="/catalogue" element={<CatalogPage canEdit={isOwner} />} />
        <Route path="/preparation" element={<PreparationPage canEdit />} />
        <Route path="/tournees" element={<RoutesPage canEdit={isOwner} />} />
        <Route path="/livraisons" element={<DriverPage />} />
        <Route path="/tracabilite" element={<TracePage />} />
        <Route path="/hygiene" element={<HygienePage isOwner={isOwner} />} />
        {isOwner && <Route path="/tableau-de-bord" element={<DashboardPage canEdit />} />}
        {isOwner && <Route path="/factures" element={<InvoicesPage canEdit />} />}
        {isOwner && <Route path="/parametres" element={<BillingSettingsPage selfId={me.data.userId} />} />}
        {isOwner && <Route path="/configuration/:step?" element={<SetupPage me={me.data} />} />}
        <Route path="/compte" element={<AccountPage name={me.data.name} email={me.data.email} />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      )}
    </Shell>
  );
}
