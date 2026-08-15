import { Navigate, Route, Routes } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useAuth, type Role } from './auth';
import AppShell from './AppShell';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Rooms from './pages/Rooms';
import Reservations from './pages/Reservations';
import Housekeeping from './pages/Housekeeping';
import Maintenance from './pages/Maintenance';
import Inventory from './pages/Inventory';
import Purchasing from './pages/Purchasing';
import Reports from './pages/Reports';
import Audit from './pages/Audit';
import Settings from './pages/Settings';

/** Where each role lands after sign-in (PRD: attendants and technicians live in their work queues). */
export function roleHome(role: Role): string {
  if (role === 'attendant') return '/housekeeping';
  if (role === 'maintenance') return '/maintenance';
  return '/';
}

export const ACCESS: Record<string, Role[]> = {
  '/': ['owner', 'gm', 'front_desk', 'hk_supervisor', 'inventory', 'finance'],
  '/rooms': ['owner', 'gm', 'front_desk', 'hk_supervisor', 'maintenance'],
  '/reservations': ['owner', 'gm', 'front_desk', 'finance'],
  '/housekeeping': ['owner', 'gm', 'hk_supervisor', 'attendant', 'front_desk'],
  '/maintenance': ['owner', 'gm', 'front_desk', 'hk_supervisor', 'attendant', 'maintenance'],
  '/inventory': ['owner', 'gm', 'inventory', 'hk_supervisor', 'maintenance', 'finance'],
  '/purchasing': ['owner', 'gm', 'inventory', 'finance', 'hk_supervisor', 'maintenance'],
  '/reports': ['owner', 'gm', 'inventory', 'finance'],
  '/audit': ['owner', 'gm', 'finance'],
  '/settings': ['owner', 'gm'],
};

function Allow({ path, children }: { path: string; children: ReactNode }) {
  const { role } = useAuth();
  if (!role || !ACCESS[path]?.includes(role)) return <Navigate to={roleHome(role ?? 'front_desk')} replace />;
  return <>{children}</>;
}

export default function App() {
  const { loading, user, role } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-spruce">
        <div className="font-display text-[22px] text-paper/80 animate-pulse">HotelOS</div>
      </div>
    );
  }
  if (!user || !role) return <Login />;

  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<Allow path="/"><Dashboard /></Allow>} />
        <Route path="/rooms" element={<Allow path="/rooms"><Rooms /></Allow>} />
        <Route path="/reservations" element={<Allow path="/reservations"><Reservations /></Allow>} />
        <Route path="/housekeeping" element={<Allow path="/housekeeping"><Housekeeping /></Allow>} />
        <Route path="/maintenance" element={<Allow path="/maintenance"><Maintenance /></Allow>} />
        <Route path="/inventory" element={<Allow path="/inventory"><Inventory /></Allow>} />
        <Route path="/purchasing" element={<Allow path="/purchasing"><Purchasing /></Allow>} />
        <Route path="/reports" element={<Allow path="/reports"><Reports /></Allow>} />
        <Route path="/audit" element={<Allow path="/audit"><Audit /></Allow>} />
        <Route path="/settings" element={<Allow path="/settings"><Settings /></Allow>} />
        <Route path="*" element={<Navigate to={roleHome(role)} replace />} />
      </Route>
    </Routes>
  );
}
