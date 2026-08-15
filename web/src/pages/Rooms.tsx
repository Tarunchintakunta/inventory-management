import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  BedDouble, CalendarClock, ClipboardList, ShieldCheck, Sparkles, Star, Wrench,
} from 'lucide-react';
import { api, fmtDate, post, timeAgo, todayStr } from '../api';
import { errMsg, useInvalidate } from '../hooks';
import { useAuth } from '../auth';
import {
  Badge, Button, Card, Drawer, EmptyState, Field, Input, Modal, Plate, Select, Spinner, Textarea, cx, useToast, type Tone,
} from '../ui';
import { describeAudit } from '../audit-lang';

export interface Room {
  id: number;
  number: string;
  floor: number;
  hk_status: 'dirty' | 'clean' | 'inspected';
  occupancy: 'vacant' | 'occupied';
  ooo: number;
  ooo_reason: string | null;
  room_type: string;
  room_type_code: string;
  base_rate: number;
  current_stay: { id: number; confirmation: string; guest: string; check_out_date: string; vip: number } | null;
  arriving: { id: number; confirmation: string; guest: string; vip: number } | null;
  departing_today: boolean;
}

type RackState = 'ooo' | 'occupied' | 'dirty' | 'clean' | 'ready';

export function rackState(r: Room): RackState {
  if (r.ooo) return 'ooo';
  if (r.occupancy === 'occupied') return 'occupied';
  if (r.hk_status === 'dirty') return 'dirty';
  if (r.hk_status === 'inspected') return 'ready';
  return 'clean';
}

const STATE_META: Record<RackState, { label: string; rail: string; tone: Tone }> = {
  occupied: { label: 'Occupied', rail: 'bg-occupied', tone: 'occupied' },
  ready: { label: 'Ready', rail: 'bg-ready', tone: 'ready' },
  clean: { label: 'Clean — awaiting inspection', rail: 'bg-ready/45', tone: 'clean' },
  dirty: { label: 'Dirty', rail: 'bg-dirty', tone: 'dirty' },
  ooo: { label: 'Out of order', rail: 'bg-ooo', tone: 'ooo' },
};

function RackCard({ room, onOpen }: { room: Room; onOpen: () => void }) {
  const state = rackState(room);
  const meta = STATE_META[state];
  return (
    <button
      onClick={onOpen}
      className={cx(
        'group relative flex min-h-[108px] flex-col rounded-xl border border-line bg-paper p-2.5 pl-3.5 text-left',
        'transition-all duration-150 hover:-translate-y-px hover:border-linedark hover:shadow-lift',
        state === 'ooo' && 'bg-ooo/4',
      )}
    >
      <span className={cx('absolute inset-y-2 left-0 w-[3px] rounded-r-full', meta.rail)} aria-hidden />
      <div className="flex items-start justify-between gap-1">
        <Plate number={room.number} />
        <div className="flex items-center gap-1 pt-0.5">
          {(room.current_stay?.vip === 1 || room.arriving?.vip === 1) && <Star size={12} className="fill-brass text-brass" />}
          {state === 'ooo' && <Wrench size={13} className="text-ooo" />}
          {state === 'ready' && <ShieldCheck size={13} className="text-ready" />}
        </div>
      </div>
      <div className="mt-1.5 text-[10.5px] font-medium uppercase tracking-[0.07em] text-sage">{room.room_type_code} · Fl {room.floor}</div>
      <div className="mt-auto pt-1.5 text-[12px] leading-tight">
        {room.current_stay ? (
          <>
            <div className="truncate font-medium text-ink">{room.current_stay.guest}</div>
            <div className={cx('text-[11px]', room.departing_today ? 'font-medium text-dirty' : 'text-sage')}>
              {room.departing_today ? 'Due out today' : `Out ${fmtDate(room.current_stay.check_out_date)}`}
            </div>
          </>
        ) : room.arriving ? (
          <>
            <div className="truncate font-medium text-ink">{room.arriving.guest}</div>
            <div className="text-[11px] text-occupied font-medium">Arriving today</div>
          </>
        ) : (
          <div className={cx('text-[11px] font-medium', {
            ready: 'text-ready', clean: 'text-ready/80', dirty: 'text-dirty', ooo: 'text-ooo', occupied: 'text-sage',
          }[state])}
          >
            {state === 'ooo' ? room.ooo_reason ?? 'Out of order' : meta.label}
          </div>
        )}
      </div>
    </button>
  );
}

interface RoomDetail {
  room: Room & { notes: string };
  stays: { id: number; confirmation: string; status: string; check_in_date: string; check_out_date: string; guest: string }[];
  tasks: { id: number; type: string; status: string; assigned_name: string | null; created_at: string }[];
  tickets: { id: number; title: string; status: string; priority: string; created_at: string }[];
  activity: { id: number; action: string; details: string; created_at: string; user_name: string | null }[];
}

function RoomDrawer({ roomId, onClose }: { roomId: number; onClose: () => void }) {
  const { role } = useAuth();
  const toast = useToast();
  const inv = useInvalidate();
  const [oooModal, setOooModal] = useState(false);
  const [oooReason, setOooReason] = useState('');
  const [issueModal, setIssueModal] = useState(false);
  const [issue, setIssue] = useState({ title: '', description: '', priority: 'medium', category: 'general' });

  const { data, isLoading } = useQuery({
    queryKey: ['room', roomId],
    queryFn: () => api<RoomDetail>(`/rooms/${roomId}`),
  });

  const refresh = () => inv('room', 'rooms', 'overview', 'hk-tasks', 'maintenance');

  const setHk = useMutation({
    mutationFn: (hk_status: string) => post(`/rooms/${roomId}/hk-status`, { hk_status }),
    onSuccess: (_d, s) => { toast.success(`Marked ${s}`); refresh(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });

  const setOoo = useMutation({
    mutationFn: (args: { ooo: boolean; reason?: string }) => post(`/rooms/${roomId}/ooo`, args),
    onSuccess: (_d, args) => {
      toast.success(args.ooo ? 'Room taken out of order' : 'Room back in service — clean queued');
      setOooModal(false); setOooReason('');
      refresh();
    },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });

  const reportIssue = useMutation({
    mutationFn: () => post('/maintenance', { ...issue, room_id: roomId }),
    onSuccess: () => {
      toast.success('Work order created');
      setIssueModal(false);
      setIssue({ title: '', description: '', priority: 'medium', category: 'general' });
      refresh();
    },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });

  const canStatus = ['owner', 'gm', 'front_desk', 'hk_supervisor'].includes(role ?? '');
  const canInspect = ['owner', 'gm', 'hk_supervisor'].includes(role ?? '');
  const canOoo = ['owner', 'gm', 'maintenance'].includes(role ?? '');
  const canReport = role !== 'finance' && role !== 'inventory';

  if (isLoading || !data) {
    return <Drawer title="Room" onClose={onClose}><Spinner /></Drawer>;
  }
  const r = data.room;
  const state = rackState(r);
  const meta = STATE_META[state];

  return (
    <Drawer
      title={(
        <span className="flex items-center gap-2.5">
          <Plate number={r.number} size="lg" />
          <span>
            {r.room_type}
            <span className="block text-[11.5px] font-sans font-normal text-sage">Floor {r.floor} · ${r.base_rate}/night</span>
          </span>
        </span>
      )}
      subtitle={<Badge tone={meta.tone}>{state === 'ooo' ? `Out of order — ${r.ooo_reason}` : meta.label}</Badge>}
      onClose={onClose}
      footer={(
        <div className="flex flex-wrap gap-2">
          {canStatus && r.hk_status !== 'dirty' && (
            <Button size="sm" onClick={() => setHk.mutate('dirty')}>Mark dirty</Button>
          )}
          {canStatus && r.hk_status === 'dirty' && !r.ooo && (
            <Button size="sm" onClick={() => setHk.mutate('clean')}><Sparkles size={13} /> Mark clean</Button>
          )}
          {canInspect && r.hk_status === 'clean' && (
            <Button size="sm" variant="primary" onClick={() => setHk.mutate('inspected')}>
              <ShieldCheck size={13} /> Pass inspection
            </Button>
          )}
          {canOoo && !r.ooo && r.occupancy === 'vacant' && (
            <Button size="sm" variant="danger" onClick={() => setOooModal(true)}><Wrench size={13} /> Out of order</Button>
          )}
          {canOoo && r.ooo === 1 && (
            <Button size="sm" variant="primary" onClick={() => setOoo.mutate({ ooo: false })}>Return to service</Button>
          )}
          {canReport && (
            <Button size="sm" variant="ghost" onClick={() => setIssueModal(true)}><Wrench size={13} /> Report issue</Button>
          )}
        </div>
      )}
    >
      {r.current_stay && (
        <Card className="mb-4 bg-occupied/5 border-occupied/20 px-3.5 py-3">
          <div className="eyebrow !text-occupied">In house</div>
          <div className="mt-1 flex items-center gap-1.5 text-[14px] font-medium">
            {r.current_stay.guest}
            {r.current_stay.vip === 1 && <Star size={12} className="fill-brass text-brass" />}
          </div>
          <div className="text-[12px] text-sage">
            <span className="font-mono">{r.current_stay.confirmation}</span> · due out {fmtDate(r.current_stay.check_out_date)}
          </div>
        </Card>
      )}
      {r.arriving && (
        <Card className="mb-4 border-occupied/20 px-3.5 py-3">
          <div className="eyebrow !text-occupied">Arriving today</div>
          <div className="mt-1 text-[14px] font-medium">{r.arriving.guest}</div>
          <div className="text-[12px] text-sage font-mono">{r.arriving.confirmation}</div>
        </Card>
      )}

      <div className="space-y-5">
        <section>
          <div className="eyebrow mb-2 flex items-center gap-1.5"><BedDouble size={12} /> Recent stays</div>
          {data.stays.length === 0 && <div className="text-[12.5px] text-sage">No stays on record.</div>}
          <div className="space-y-1">
            {data.stays.slice(0, 5).map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-2 text-[12.5px]">
                <span className="truncate">{s.guest}</span>
                <span className="text-sage whitespace-nowrap">{fmtDate(s.check_in_date)} → {fmtDate(s.check_out_date)}</span>
              </div>
            ))}
          </div>
        </section>

        <section>
          <div className="eyebrow mb-2 flex items-center gap-1.5"><ClipboardList size={12} /> Housekeeping</div>
          {data.tasks.length === 0 && <div className="text-[12.5px] text-sage">No tasks yet.</div>}
          <div className="space-y-1">
            {data.tasks.slice(0, 5).map((t) => (
              <div key={t.id} className="flex items-center justify-between gap-2 text-[12.5px]">
                <span className="capitalize">{t.type.replace('_', ' ')} — {t.assigned_name ?? 'unassigned'}</span>
                <Badge tone={t.status === 'inspected' ? 'ready' : t.status === 'failed' ? 'ooo' : t.status === 'done' ? 'clean' : 'neutral'}>
                  {t.status.replace('_', ' ')}
                </Badge>
              </div>
            ))}
          </div>
        </section>

        <section>
          <div className="eyebrow mb-2 flex items-center gap-1.5"><Wrench size={12} /> Work orders</div>
          {data.tickets.length === 0 && <div className="text-[12.5px] text-sage">Nothing reported.</div>}
          <div className="space-y-1">
            {data.tickets.slice(0, 5).map((t) => (
              <div key={t.id} className="flex items-center justify-between gap-2 text-[12.5px]">
                <span className="truncate">{t.title}</span>
                <Badge tone={['resolved', 'closed'].includes(t.status) ? 'ready' : t.priority === 'urgent' ? 'ooo' : 'dirty'}>
                  {t.status.replace('_', ' ')}
                </Badge>
              </div>
            ))}
          </div>
        </section>

        <section>
          <div className="eyebrow mb-2 flex items-center gap-1.5"><CalendarClock size={12} /> Room ledger</div>
          <div className="space-y-1.5">
            {data.activity.slice(0, 8).map((a) => (
              <div key={a.id} className="text-[12px] leading-snug text-ink/75">
                <span className="font-medium text-ink">{a.user_name ?? 'System'}</span> {describeAudit(a.action, a.details)}
                <span className="text-sage"> · {timeAgo(a.created_at)}</span>
              </div>
            ))}
            {data.activity.length === 0 && <div className="text-[12.5px] text-sage">No entries yet.</div>}
          </div>
        </section>
      </div>

      {oooModal && (
        <Modal title={`Take room ${r.number} out of order`} onClose={() => setOooModal(false)} width="max-w-md">
          <Field label="Reason" required>
            <Textarea value={oooReason} onChange={(e) => setOooReason(e.target.value)} placeholder="e.g. Water damage near window — drying out" />
          </Field>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOooModal(false)}>Never mind</Button>
            <Button variant="danger" disabled={!oooReason.trim()} busy={setOoo.isPending}
              onClick={() => setOoo.mutate({ ooo: true, reason: oooReason.trim() })}
            >
              Take out of order
            </Button>
          </div>
        </Modal>
      )}

      {issueModal && (
        <Modal title={`Report an issue in room ${r.number}`} onClose={() => setIssueModal(false)} width="max-w-md">
          <div className="space-y-3.5">
            <Field label="What’s wrong?" required>
              <Input value={issue.title} onChange={(e) => setIssue({ ...issue, title: e.target.value })} placeholder="e.g. Shower drains slowly" />
            </Field>
            <Field label="Details">
              <Textarea value={issue.description} onChange={(e) => setIssue({ ...issue, description: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Category">
                <Select value={issue.category} onChange={(e) => setIssue({ ...issue, category: e.target.value })}>
                  {['general', 'plumbing', 'electrical', 'hvac', 'furniture', 'appliance'].map((c) => <option key={c}>{c}</option>)}
                </Select>
              </Field>
              <Field label="Priority">
                <Select value={issue.priority} onChange={(e) => setIssue({ ...issue, priority: e.target.value })}>
                  {['low', 'medium', 'high', 'urgent'].map((c) => <option key={c}>{c}</option>)}
                </Select>
              </Field>
            </div>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setIssueModal(false)}>Cancel</Button>
            <Button variant="primary" disabled={!issue.title.trim()} busy={reportIssue.isPending} onClick={() => reportIssue.mutate()}>
              Create work order
            </Button>
          </div>
        </Modal>
      )}
    </Drawer>
  );
}

const FILTERS: { key: 'all' | RackState; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'ready', label: 'Ready' },
  { key: 'clean', label: 'Clean' },
  { key: 'dirty', label: 'Dirty' },
  { key: 'occupied', label: 'Occupied' },
  { key: 'ooo', label: 'Out of order' },
];

export default function Rooms() {
  const [filter, setFilter] = useState<'all' | RackState>('all');
  const [floor, setFloor] = useState<'all' | number>('all');
  const [open, setOpen] = useState<number | null>(null);

  const { data: rooms, isLoading } = useQuery({
    queryKey: ['rooms'],
    queryFn: () => api<Room[]>('/rooms'),
    refetchInterval: 20_000,
  });

  const floors = useMemo(() => [...new Set((rooms ?? []).map((r) => r.floor))].sort(), [rooms]);
  const filtered = (rooms ?? []).filter((r) =>
    (filter === 'all' || rackState(r) === filter) && (floor === 'all' || r.floor === floor));

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: rooms?.length ?? 0 };
    for (const r of rooms ?? []) c[rackState(r)] = (c[rackState(r)] ?? 0) + 1;
    return c;
  }, [rooms]);

  if (isLoading) return <Spinner label="Pulling the rack…" />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            onClick={() => setFilter(f.key)}
            className={cx(
              'rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors',
              filter === f.key
                ? 'border-spruce bg-spruce text-paper'
                : 'border-line bg-paper text-sage hover:border-linedark hover:text-ink',
            )}
          >
            {f.label}
            <span className={cx('ml-1.5 tabular-nums', filter === f.key ? 'text-paper/60' : 'text-sage/70')}>
              {counts[f.key] ?? 0}
            </span>
          </button>
        ))}
        <div className="ml-auto">
          <Select value={String(floor)} onChange={(e) => setFloor(e.target.value === 'all' ? 'all' : Number(e.target.value))} className="!h-8 w-auto text-[12.5px]">
            <option value="all">All floors</option>
            {floors.map((f) => <option key={f} value={f}>Floor {f}</option>)}
          </Select>
        </div>
      </div>

      {filtered.length === 0
        ? <EmptyState>No rooms match this view.</EmptyState>
        : (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
            {filtered.map((r) => <RackCard key={r.id} room={r} onOpen={() => setOpen(r.id)} />)}
          </div>
        )}

      {open !== null && <RoomDrawer roomId={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
