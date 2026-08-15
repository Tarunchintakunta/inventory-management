import { useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  Boxes, CalendarDays, ChartNoAxesColumn, DoorOpen, KeyRound, LogOut, Menu,
  ScrollText, Settings2, ShoppingCart, Sparkles, Sunrise, Wrench, X,
} from 'lucide-react';
import { ACCESS, roleHome } from './App';
import { ROLE_LABELS, useAuth } from './auth';
import { cx, Initials } from './ui';

const NAV: { group: string; items: { to: string; label: string; icon: typeof Sunrise; title: string }[] }[] = [
  { group: 'Today', items: [{ to: '/', label: 'Dashboard', icon: Sunrise, title: 'Today' }] },
  {
    group: 'Front office',
    items: [
      { to: '/reservations', label: 'Reservations', icon: CalendarDays, title: 'Reservations' },
      { to: '/rooms', label: 'Room rack', icon: DoorOpen, title: 'Room rack' },
    ],
  },
  {
    group: 'Operations',
    items: [
      { to: '/housekeeping', label: 'Housekeeping', icon: Sparkles, title: 'Housekeeping' },
      { to: '/maintenance', label: 'Maintenance', icon: Wrench, title: 'Maintenance' },
    ],
  },
  {
    group: 'Supply',
    items: [
      { to: '/inventory', label: 'Inventory', icon: Boxes, title: 'Inventory' },
      { to: '/purchasing', label: 'Purchasing', icon: ShoppingCart, title: 'Purchasing' },
    ],
  },
  {
    group: 'Insight',
    items: [
      { to: '/reports', label: 'Reports', icon: ChartNoAxesColumn, title: 'Reports' },
      { to: '/audit', label: 'Audit trail', icon: ScrollText, title: 'Audit trail' },
    ],
  },
  { group: 'Admin', items: [{ to: '/settings', label: 'Team & settings', icon: Settings2, title: 'Team & settings' }] },
];

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { user, role, property, properties, switchProperty, logout } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const groups = useMemo(
    () => NAV.map((g) => ({
      ...g,
      items: g.items.filter((i) => (role ? ACCESS[i.to]?.includes(role) : false)),
    })).filter((g) => g.items.length > 0),
    [role],
  );

  const attendantLabels: Record<string, string> = { '/housekeeping': 'My day' };

  return (
    <div className="flex h-full flex-col bg-spruce text-paper">
      <div className="flex items-center gap-2.5 px-5 pt-5 pb-4">
        <span className="flex size-8 items-center justify-center rounded-lg bg-paper/10 border border-paper/10">
          <KeyRound size={15} className="text-brasslight" />
        </span>
        <div>
          <div className="font-display text-[17px] leading-none">HotelOS</div>
          <div className="mt-1 text-[10.5px] tracking-[0.08em] uppercase text-paper/45">The day, in one ledger</div>
        </div>
      </div>

      {properties.length > 1 ? (
        <div className="px-4 pb-2">
          <select
            aria-label="Property"
            value={property?.id ?? ''}
            onChange={(e) => {
              switchProperty(Number(e.target.value));
              queryClient.clear();
              navigate(roleHome(role!));
              onNavigate?.();
            }}
            className="w-full h-8 rounded-lg border border-paper/15 bg-spruce2 px-2.5 text-[12.5px] text-paper focus:outline-none focus:border-brass"
          >
            {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      ) : (
        <div className="px-5 pb-2 text-[12.5px] font-medium text-paper/70">{property?.name}</div>
      )}

      <nav className="flex-1 overflow-y-auto px-3 py-2">
        {groups.map((g) => (
          <div key={g.group} className="mb-4">
            <div className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-paper/35">{g.group}</div>
            {g.items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                onClick={onNavigate}
                className={({ isActive }) => cx(
                  'group relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors',
                  isActive ? 'bg-spruce2 text-paper' : 'text-paper/60 hover:bg-spruce2/60 hover:text-paper/90',
                )}
              >
                {({ isActive }) => (
                  <>
                    <span className={cx('absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-brass transition-opacity', isActive ? 'opacity-100' : 'opacity-0')} />
                    <item.icon size={15.5} className={cx(isActive ? 'text-brasslight' : 'text-paper/45 group-hover:text-paper/70')} />
                    {role === 'attendant' && attendantLabels[item.to] ? attendantLabels[item.to] : item.label}
                  </>
                )}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>

      <div className="border-t border-paper/10 px-4 py-3.5">
        <div className="flex items-center gap-2.5">
          <Initials name={user!.name} className="size-8 bg-paper/12 text-brasslight text-[11px]" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-medium">{user!.name}</div>
            <div className="truncate text-[11px] text-paper/50">{role ? ROLE_LABELS[role] : ''}</div>
          </div>
          <button
            onClick={() => logout()}
            className="rounded-md p-1.5 text-paper/50 hover:bg-spruce2 hover:text-paper"
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}

export default function AppShell() {
  const { property } = useAuth();
  const location = useLocation();
  const [mobileNav, setMobileNav] = useState(false);

  const title = useMemo(() => {
    for (const g of NAV) {
      for (const item of g.items) {
        if (item.to === '/' ? location.pathname === '/' : location.pathname.startsWith(item.to)) return item.title;
      }
    }
    return 'HotelOS';
  }, [location.pathname]);

  const dateLabel = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

  return (
    <div className="flex min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[232px] lg:block">
        <Sidebar />
      </aside>

      {mobileNav && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-spruce/50" onClick={() => setMobileNav(false)} />
          <div className="absolute inset-y-0 left-0 w-[260px] shadow-pop">
            <Sidebar onNavigate={() => setMobileNav(false)} />
            <button
              className="absolute right-3 top-4 rounded-md p-1 text-paper/70"
              onClick={() => setMobileNav(false)}
              aria-label="Close menu"
            >
              <X size={18} />
            </button>
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col lg:pl-[232px]">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-line bg-porcelain/85 px-4 backdrop-blur-sm lg:px-7">
          <button className="rounded-md p-1.5 text-sage hover:bg-ink/5 lg:hidden" onClick={() => setMobileNav(true)} aria-label="Open menu">
            <Menu size={18} />
          </button>
          <h1 className="font-display text-[19px] font-medium">{title}</h1>
          <div className="ml-auto flex items-center gap-3 text-[12.5px] text-sage">
            <span className="hidden sm:block">{dateLabel}</span>
            <span className="hidden md:flex items-center gap-1.5 rounded-full border border-line bg-paper px-2.5 py-1 font-medium text-ink">
              {property?.code}
              <span className="text-sage font-normal">{property?.name}</span>
            </span>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-5 lg:px-7 lg:py-6">
          <div className="page-enter" key={location.pathname}>
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
