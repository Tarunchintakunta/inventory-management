import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  BedDouble, Boxes, CalendarDays, ScrollText, ShoppingCart, Sparkles, UserRound, Wrench,
} from 'lucide-react';
import { api, fmtDate, fmtTime } from '../api';
import { Card, EmptyState, Select, Spinner, cx } from '../ui';
import { ENTITY_LABELS, describeAudit } from '../audit-lang';

interface Entry {
  id: number;
  action: string;
  entity_type: string;
  entity_id: number | null;
  details: string;
  created_at: string;
  user_name: string | null;
}

const ICONS: Record<string, typeof BedDouble> = {
  reservation: CalendarDays, room: BedDouble, hk_task: Sparkles, ticket: Wrench,
  item: Boxes, po: ShoppingCart, requisition: ShoppingCart, user: UserRound,
};

const ACTION_GROUPS = [
  { value: '', label: 'All actions' },
  { value: 'reservation.', label: 'Reservations' },
  { value: 'room.', label: 'Room status' },
  { value: 'hk.', label: 'Housekeeping' },
  { value: 'maintenance.', label: 'Maintenance' },
  { value: 'inventory.', label: 'Inventory' },
  { value: 'po.', label: 'Purchase orders' },
  { value: 'requisition.', label: 'Requisitions' },
  { value: 'user.', label: 'Team changes' },
];

export default function Audit() {
  const [action, setAction] = useState('');

  const { data: entries, isLoading } = useQuery({
    queryKey: ['audit', action],
    queryFn: () => api<Entry[]>(`/audit?action=${encodeURIComponent(action)}`),
  });

  const byDay = new Map<string, Entry[]>();
  for (const e of entries ?? []) {
    const day = e.created_at.slice(0, 10);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day)!.push(e);
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[12.5px] text-sage">
          Every state change, signed and timestamped. Nothing here can be edited or deleted.
        </p>
        <Select value={action} onChange={(e) => setAction(e.target.value)} className="!h-8 !w-auto text-[12.5px]">
          {ACTION_GROUPS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
        </Select>
      </div>

      {isLoading ? <Spinner label="Opening the ledger…" /> : (entries ?? []).length === 0 ? (
        <EmptyState icon={<ScrollText size={20} className="text-sage" />}>No entries match this filter.</EmptyState>
      ) : (
        [...byDay.entries()].map(([day, list]) => (
          <div key={day}>
            <div className="eyebrow sticky top-14 z-10 bg-porcelain/90 py-1.5 backdrop-blur-sm">
              {fmtDate(day, { weekday: 'long', month: 'long', day: 'numeric' })}
            </div>
            <Card className="divide-y divide-line">
              {list.map((e) => {
                const Icon = ICONS[e.entity_type] ?? ScrollText;
                return (
                  <div key={e.id} className="flex items-start gap-3 px-4 py-2.5">
                    <span className={cx('mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md',
                      e.action.includes('fail') || e.action.includes('out_of_order') ? 'bg-ooo/10 text-ooo' : 'bg-viridian/10 text-viridian')}
                    >
                      <Icon size={13} />
                    </span>
                    <div className="min-w-0 flex-1 text-[13px] leading-snug">
                      <span className="font-medium">{e.user_name ?? 'System'}</span>{' '}
                      <span className="text-ink/80">{describeAudit(e.action, e.details)}</span>
                      <div className="mt-0.5 text-[11px] text-sage">
                        {ENTITY_LABELS[e.entity_type] ?? e.entity_type} · {fmtTime(e.created_at)}
                      </div>
                    </div>
                  </div>
                );
              })}
            </Card>
          </div>
        ))
      )}
    </div>
  );
}
