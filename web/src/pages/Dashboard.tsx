import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  ArrowDownToLine, ArrowUpFromLine, CircleAlert, PackageOpen, Star, Wrench,
} from 'lucide-react';
import { api, post, timeAgo } from '../api';
import { errMsg, useInvalidate } from '../hooks';
import { useAuth } from '../auth';
import { Badge, Button, Card, Dot, EmptyState, Modal, Plate, SectionHead, Spinner, Textarea, useToast, cx } from '../ui';
import { describeAudit } from '../audit-lang';

interface Overview {
  date: string;
  rooms: { total: number; occupied: number; ooo: number; ready: number; clean: number; dirty: number; dirty_queue: number };
  occupancy_pct: number;
  in_house: number;
  arrivals: {
    id: number; confirmation: string; status: string; guest: string; vip: number;
    room_type: string; room_number: string | null; room_hk_status: string | null; room_ooo: number | null;
  }[];
  departures: { id: number; confirmation: string; status: string; guest: string; room_number: string | null }[];
  housekeeping: { pending: number; in_progress: number; awaiting_inspection: number; failed: number; inspected_today: number };
  maintenance: { open: number; urgent: number };
  urgent_tickets: { id: number; title: string; priority: string; status: string; room_number: string | null }[];
  low_stock: { id: number; name: string; unit: string; reorder_point: number; on_hand: number }[];
  low_stock_count: number;
  purchasing: { awaiting_approval: number; inbound: number };
  activity: { id: number; action: string; entity_type: string; details: string; created_at: string; user_name: string | null }[];
}

function Stat({ label, value, sub, tone }: { label: string; value: string | number; sub?: string; tone?: 'ok' | 'warn' | 'bad' }) {
  return (
    <Card className="px-4 py-3">
      <div className="eyebrow">{label}</div>
      <div className={cx('font-display mt-1 text-[26px] font-medium leading-none tabular-nums',
        tone === 'bad' ? 'text-ooo' : tone === 'warn' ? 'text-dirty' : 'text-ink')}
      >
        {value}
      </div>
      {sub && <div className="mt-1 text-[11.5px] text-sage">{sub}</div>}
    </Card>
  );
}

/** The mini room rack — one stacked strip of mutually exclusive states, labeled, with 2px gaps. */
function RackStrip({ rooms }: { rooms: Overview['rooms'] }) {
  const segments = [
    { label: 'Occupied', n: rooms.occupied, cls: 'bg-occupied' },
    { label: 'Ready', n: rooms.ready, cls: 'bg-ready' },
    { label: 'Clean, awaiting inspection', n: rooms.clean, cls: 'bg-ready/45' },
    { label: 'Dirty', n: rooms.dirty, cls: 'bg-dirty' },
    { label: 'Out of order', n: rooms.ooo, cls: 'bg-ooo' },
  ].filter((s) => s.n > 0);
  return (
    <div>
      <div className="flex h-7 w-full gap-[2px] overflow-hidden rounded-lg">
        {segments.map((s) => (
          <Link
            key={s.label}
            to="/rooms"
            className={cx('flex items-center justify-center text-[11px] font-semibold text-paper transition-opacity hover:opacity-85', s.cls)}
            style={{ width: `${(s.n / rooms.total) * 100}%` }}
            title={`${s.label}: ${s.n}`}
          >
            {s.n >= 2 ? s.n : ''}
          </Link>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-sage">
        {segments.map((s) => (
          <span key={s.label} className="inline-flex items-center gap-1.5">
            <span className={cx('size-2 rounded-[3px]', s.cls)} /> {s.label} · {s.n}
          </span>
        ))}
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { role, property } = useAuth();
  const toast = useToast();
  const inv = useInvalidate();
  const canFrontDesk = ['owner', 'gm', 'front_desk'].includes(role ?? '');
  const [override, setOverride] = useState<{ id: number; guest: string; error: string } | null>(null);
  const [overrideReason, setOverrideReason] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['overview'],
    queryFn: () => api<Overview>('/reports/overview'),
    refetchInterval: 30_000,
  });

  const refreshOps = () => inv('overview', 'reservations', 'rooms', 'hk-tasks');

  const checkIn = useMutation({
    mutationFn: (args: { id: number; override?: boolean; reason?: string }) =>
      post<{ room: string }>(`/reservations/${args.id}/check-in`, { override: args.override, reason: args.reason }),
    onSuccess: (d, args) => {
      toast.success(`Checked in — key for room ${d.room}`);
      setOverride(null);
      setOverrideReason('');
      refreshOps();
      void args;
    },
    onError: (e: unknown, args) => {
      const msg = errMsg(e);
      if (!args.override && /dirty/i.test(msg)) {
        const guest = data?.arrivals.find((a) => a.id === args.id)?.guest ?? '';
        setOverride({ id: args.id, guest, error: msg });
      } else {
        toast.error(msg);
      }
    },
  });

  const checkOut = useMutation({
    mutationFn: (id: number) => post<{ room: string }>(`/reservations/${id}/check-out`),
    onSuccess: (d) => { toast.success(`Room ${d.room} checked out — sent to housekeeping`); refreshOps(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });

  if (isLoading || !data) return <Spinner label="Opening the day…" />;

  const arrivalsRemaining = data.arrivals.filter((a) => a.status === 'booked').length;
  const departuresRemaining = data.departures.filter((d) => d.status === 'checked_in').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="eyebrow">{new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</div>
          <h2 className="font-display text-[24px] font-medium">Today at {property?.name}</h2>
        </div>
        <div className="text-[12.5px] text-sage">
          {data.in_house} in house · {data.occupancy_pct}% occupancy
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <Stat label="Arrivals due" value={arrivalsRemaining} sub={`${data.arrivals.length - arrivalsRemaining} already in`} />
        <Stat label="Departures due" value={departuresRemaining} sub={`${data.departures.length - departuresRemaining} already out`} />
        <Stat label="Rooms ready" value={data.rooms.ready} sub={`${data.rooms.clean} clean to inspect · ${data.rooms.dirty_queue} dirty`} />
        <Stat
          label="Awaiting inspection"
          value={data.housekeeping.awaiting_inspection}
          sub={`${data.housekeeping.inspected_today} passed today`}
        />
        <Stat
          label="Open maintenance"
          value={data.maintenance.open}
          sub={data.maintenance.urgent ? `${data.maintenance.urgent} urgent` : 'nothing urgent'}
          tone={data.maintenance.urgent ? 'bad' : undefined}
        />
        <Stat
          label="Low stock"
          value={data.low_stock_count}
          sub={data.purchasing.inbound ? `${data.purchasing.inbound} orders inbound` : 'no orders inbound'}
          tone={data.low_stock_count > 0 ? 'warn' : undefined}
        />
      </div>

      <Card className="px-4 py-4">
        <div className="mb-3 flex items-center justify-between">
          <span className="eyebrow">The rack — {data.rooms.total} rooms</span>
          <Link to="/rooms" className="text-[12.5px] font-medium text-viridian hover:underline">Open the rack →</Link>
        </div>
        <RackStrip rooms={data.rooms} />
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Arrivals */}
        <Card className="p-4">
          <SectionHead hint="Front door" title={<span className="flex items-center gap-2"><ArrowDownToLine size={16} className="text-occupied" /> Arrivals</span>} />
          {data.arrivals.length === 0 && <EmptyState>No arrivals today — the porch is yours.</EmptyState>}
          <div className="divide-y divide-line">
            {data.arrivals.map((a) => (
              <div key={a.id} className="flex items-center gap-3 py-2.5">
                {a.room_number ? <Plate number={a.room_number} size="sm" /> : <Badge tone="neutral">unassigned</Badge>}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[13.5px] font-medium">
                    {a.guest}
                    {a.vip === 1 && <Star size={12} className="fill-brass text-brass" />}
                  </div>
                  <div className="text-[11.5px] text-sage">{a.room_type} · <span className="font-mono">{a.confirmation}</span></div>
                </div>
                {a.status === 'checked_in' ? (
                  <Badge tone="ready">in house</Badge>
                ) : a.room_number && a.room_hk_status === 'dirty' ? (
                  <Badge tone="dirty">room dirty</Badge>
                ) : null}
                {canFrontDesk && a.status === 'booked' && (
                  a.room_number
                    ? (
                      <Button size="sm" variant="primary" busy={checkIn.isPending && checkIn.variables?.id === a.id}
                        onClick={() => checkIn.mutate({ id: a.id })}
                      >
                        Check in
                      </Button>
                    )
                    : <Link to="/reservations?view=arrivals"><Button size="sm">Assign room</Button></Link>
                )}
              </div>
            ))}
          </div>
        </Card>

        {/* Departures */}
        <Card className="p-4">
          <SectionHead hint="Front door" title={<span className="flex items-center gap-2"><ArrowUpFromLine size={16} className="text-dirty" /> Departures</span>} />
          {data.departures.length === 0 && <EmptyState>No departures today.</EmptyState>}
          <div className="divide-y divide-line">
            {data.departures.map((d) => (
              <div key={d.id} className="flex items-center gap-3 py-2.5">
                {d.room_number && <Plate number={d.room_number} size="sm" />}
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-medium">{d.guest}</div>
                  <div className="text-[11.5px] text-sage font-mono">{d.confirmation}</div>
                </div>
                {d.status === 'checked_out' ? (
                  <Badge tone="neutral">departed</Badge>
                ) : canFrontDesk ? (
                  <Button size="sm" busy={checkOut.isPending && checkOut.variables === d.id} onClick={() => checkOut.mutate(d.id)}>
                    Check out
                  </Button>
                ) : <Badge tone="occupied">due out</Badge>}
              </div>
            ))}
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Needs attention */}
        <Card className="p-4">
          <SectionHead hint="Maintenance" title={<span className="flex items-center gap-2"><Wrench size={15} className="text-ooo" /> Needs attention</span>} />
          {data.urgent_tickets.length === 0 && <EmptyState>Nothing urgent on the board.</EmptyState>}
          <div className="space-y-2">
            {data.urgent_tickets.map((t) => (
              <Link key={t.id} to="/maintenance" className="flex items-center gap-2.5 rounded-lg border border-line px-3 py-2 hover:border-linedark hover:shadow-lift transition-all">
                <Dot tone={t.priority === 'urgent' ? 'ooo' : 'dirty'} />
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{t.title}</span>
                {t.room_number && <Plate number={t.room_number} size="sm" />}
              </Link>
            ))}
          </div>
        </Card>

        {/* Low stock */}
        <Card className="p-4">
          <SectionHead hint="Storeroom" title={<span className="flex items-center gap-2"><PackageOpen size={15} className="text-dirty" /> Running low</span>} />
          {data.low_stock.length === 0 && <EmptyState>Stock is healthy everywhere.</EmptyState>}
          <div className="space-y-1.5">
            {data.low_stock.slice(0, 6).map((i) => (
              <Link key={i.id} to="/inventory?low=1" className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-ink/4 transition-colors">
                <span className="min-w-0 truncate text-[13px]">{i.name}</span>
                <span className="text-[12px] tabular-nums text-sage">
                  <span className={cx('font-semibold', i.on_hand === 0 ? 'text-ooo' : 'text-dirty')}>{i.on_hand}</span>
                  {' / '}{i.reorder_point} {i.unit}
                </span>
              </Link>
            ))}
          </div>
        </Card>

        {/* Activity */}
        <Card className="p-4">
          <SectionHead hint="The ledger" title="Latest activity" />
          <div className="space-y-2.5">
            {data.activity.slice(0, 8).map((a) => {
              const line = describeAudit(a.action, a.details);
              return (
                <div key={a.id} className="flex gap-2.5 text-[12.5px] leading-snug">
                  <CircleAlert size={13} className="mt-0.5 shrink-0 text-sage/50" />
                  <div className="min-w-0">
                    <span className="font-medium">{a.user_name ?? 'System'}</span>{' '}
                    <span className="text-ink/75">{line}</span>
                    <span className="text-sage"> · {timeAgo(a.created_at)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      {override && (
        <Modal
          title="Room isn’t turned yet"
          subtitle={override.error}
          onClose={() => { setOverride(null); setOverrideReason(''); }}
          width="max-w-md"
        >
          <p className="text-[13px] text-ink/80">
            You can still check {override.guest} in with an override. The reason goes on the audit trail.
          </p>
          <Textarea
            className="mt-3"
            placeholder="e.g. Guest accepted the room as-is; drink voucher offered"
            value={overrideReason}
            onChange={(e) => setOverrideReason(e.target.value)}
          />
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => { setOverride(null); setOverrideReason(''); }}>Hold on</Button>
            <Button
              variant="primary"
              disabled={!overrideReason.trim()}
              busy={checkIn.isPending}
              onClick={() => checkIn.mutate({ id: override.id, override: true, reason: overrideReason.trim() })}
            >
              Check in anyway
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
