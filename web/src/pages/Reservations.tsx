import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CalendarPlus, Search, Star } from 'lucide-react';
import { addDaysStr, api, fmtDate, money, nights, post, todayStr } from '../api';
import { errMsg, useInvalidate } from '../hooks';
import { useAuth } from '../auth';
import {
  Badge, Button, Card, Confirm, EmptyState, Field, Input, Modal, Plate, Select, Spinner, Textarea, cx, useToast, type Tone,
} from '../ui';

interface Reservation {
  id: number;
  confirmation: string;
  guest: string;
  vip: number;
  status: 'booked' | 'checked_in' | 'checked_out' | 'cancelled' | 'no_show';
  check_in_date: string;
  check_out_date: string;
  adults: number;
  children: number;
  rate: number;
  source: string;
  room_type: string;
  room_type_id: number;
  room_id: number | null;
  room_number: string | null;
  notes: string;
}

interface RoomType { id: number; name: string; code: string; base_rate: number }

const STATUS_TONE: Record<Reservation['status'], Tone> = {
  booked: 'occupied', checked_in: 'ready', checked_out: 'neutral', cancelled: 'neutral', no_show: 'ooo',
};
const STATUS_LABEL: Record<Reservation['status'], string> = {
  booked: 'booked', checked_in: 'in house', checked_out: 'departed', cancelled: 'cancelled', no_show: 'no-show',
};

const VIEWS = [
  { key: 'arrivals', label: 'Arrivals' },
  { key: 'in_house', label: 'In house' },
  { key: 'departures', label: 'Departures' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'all', label: 'All' },
];

function AssignRoomModal({ res, onClose }: { res: Reservation; onClose: () => void }) {
  const toast = useToast();
  const inv = useInvalidate();
  const { data: rooms, isLoading } = useQuery({
    queryKey: ['assignable', res.id],
    queryFn: () => api<{ id: number; number: string; floor: number; hk_status: string; room_type: string; room_type_id: number }[]>(
      `/reservations/${res.id}/assignable-rooms`,
    ),
  });
  const assign = useMutation({
    mutationFn: (room_id: number) => post(`/reservations/${res.id}/assign-room`, { room_id }),
    onSuccess: () => { toast.success('Room assigned'); inv('reservations', 'rooms', 'overview', 'assignable'); onClose(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });

  const matches = (rooms ?? []).filter((r) => r.room_type_id === res.room_type_id);
  const others = (rooms ?? []).filter((r) => r.room_type_id !== res.room_type_id);

  return (
    <Modal title={`Assign a room — ${res.guest}`} subtitle={`${res.room_type} · ${fmtDate(res.check_in_date)} → ${fmtDate(res.check_out_date)}`} onClose={onClose}>
      {isLoading ? <Spinner /> : (
        <div className="space-y-4">
          {[{ label: `Matching ${res.room_type}`, list: matches }, { label: 'Other room types', list: others }].map((group) => group.list.length > 0 && (
            <div key={group.label}>
              <div className="eyebrow mb-2">{group.label}</div>
              <div className="grid grid-cols-2 gap-2">
                {group.list.map((r) => (
                  <button
                    key={r.id}
                    onClick={() => assign.mutate(r.id)}
                    disabled={assign.isPending}
                    className="flex items-center gap-2.5 rounded-lg border border-line bg-paper px-3 py-2 text-left transition-all hover:border-viridian/60 hover:shadow-lift"
                  >
                    <Plate number={r.number} size="sm" />
                    <span className="min-w-0">
                      <span className="block truncate text-[12.5px] font-medium">{r.room_type}</span>
                      <Badge tone={r.hk_status === 'inspected' ? 'ready' : r.hk_status === 'clean' ? 'clean' : 'dirty'} className="mt-0.5">
                        {r.hk_status}
                      </Badge>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ))}
          {(rooms ?? []).length === 0 && <EmptyState>No rooms free for those dates.</EmptyState>}
        </div>
      )}
    </Modal>
  );
}

function NewReservationModal({ types, onClose }: { types: RoomType[]; onClose: () => void }) {
  const toast = useToast();
  const inv = useInvalidate();
  const [form, setForm] = useState({
    first_name: '', last_name: '', email: '', phone: '', vip: false,
    room_type_id: types[0]?.id ?? 0,
    check_in_date: todayStr(),
    check_out_date: addDaysStr(todayStr(), 1),
    adults: 2, children: 0,
    rate: types[0]?.base_rate ?? 0,
    source: 'direct', notes: '',
  });
  const set = (k: string, v: unknown) => setForm((f) => ({ ...f, [k]: v }));

  const create = useMutation({
    mutationFn: () => post<Reservation>('/reservations', {
      guest: {
        first_name: form.first_name, last_name: form.last_name, email: form.email, phone: form.phone, vip: form.vip,
      },
      room_type_id: Number(form.room_type_id),
      check_in_date: form.check_in_date,
      check_out_date: form.check_out_date,
      adults: Number(form.adults),
      children: Number(form.children),
      rate: Number(form.rate),
      source: form.source,
      notes: form.notes,
    }),
    onSuccess: (r) => { toast.success(`Booked — ${r.confirmation}`); inv('reservations', 'overview'); onClose(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });

  return (
    <Modal title="New reservation" onClose={onClose} width="max-w-xl">
      <div className="grid grid-cols-2 gap-3.5">
        <Field label="First name" required><Input value={form.first_name} onChange={(e) => set('first_name', e.target.value)} autoFocus /></Field>
        <Field label="Last name" required><Input value={form.last_name} onChange={(e) => set('last_name', e.target.value)} /></Field>
        <Field label="Email"><Input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} /></Field>
        <Field label="Phone"><Input value={form.phone} onChange={(e) => set('phone', e.target.value)} /></Field>
        <Field label="Room type" className="col-span-2">
          <Select
            value={form.room_type_id}
            onChange={(e) => {
              const t = types.find((x) => x.id === Number(e.target.value));
              setForm((f) => ({ ...f, room_type_id: Number(e.target.value), rate: t?.base_rate ?? f.rate }));
            }}
          >
            {types.map((t) => <option key={t.id} value={t.id}>{t.name} — ${t.base_rate}/night</option>)}
          </Select>
        </Field>
        <Field label="Check-in" required><Input type="date" value={form.check_in_date} onChange={(e) => set('check_in_date', e.target.value)} /></Field>
        <Field label="Check-out" required><Input type="date" value={form.check_out_date} onChange={(e) => set('check_out_date', e.target.value)} /></Field>
        <Field label="Adults"><Input type="number" min={1} value={form.adults} onChange={(e) => set('adults', e.target.value)} /></Field>
        <Field label="Nightly rate"><Input type="number" min={0} step="1" value={form.rate} onChange={(e) => set('rate', e.target.value)} /></Field>
        <Field label="Source">
          <Select value={form.source} onChange={(e) => set('source', e.target.value)}>
            <option value="direct">Direct</option>
            <option value="ota">OTA</option>
            <option value="phone">Phone</option>
            <option value="walk_in">Walk-in</option>
          </Select>
        </Field>
        <label className="flex items-end gap-2 pb-2 text-[13px] font-medium">
          <input type="checkbox" checked={form.vip} onChange={(e) => set('vip', e.target.checked)} className="size-4 accent-[#a17e3c]" />
          VIP guest
        </label>
        <Field label="Notes" className="col-span-2"><Textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Preferences, occasion, requests…" /></Field>
      </div>
      <div className="mt-4 flex items-center justify-between">
        <span className="text-[12.5px] text-sage">
          {nights(form.check_in_date, form.check_out_date)} nights · est. {money(nights(form.check_in_date, form.check_out_date) * Number(form.rate || 0))}
        </span>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            busy={create.isPending}
            disabled={!form.first_name.trim() || !form.last_name.trim()}
            onClick={() => create.mutate()}
          >
            Book stay
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export default function Reservations() {
  const { role } = useAuth();
  const toast = useToast();
  const inv = useInvalidate();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') ?? 'arrivals';
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [assignFor, setAssignFor] = useState<Reservation | null>(null);
  const [cancelFor, setCancelFor] = useState<Reservation | null>(null);
  const [override, setOverride] = useState<{ res: Reservation; error: string } | null>(null);
  const [overrideReason, setOverrideReason] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q), 250);
    return () => clearTimeout(t);
  }, [q]);

  const canManage = ['owner', 'gm', 'front_desk'].includes(role ?? '');

  const { data: rows, isLoading } = useQuery({
    queryKey: ['reservations', view, debouncedQ],
    queryFn: () => api<Reservation[]>(`/reservations?view=${view}&q=${encodeURIComponent(debouncedQ)}`),
  });

  const { data: types } = useQuery({
    queryKey: ['room-types-from-rooms'],
    queryFn: async () => {
      const rooms = await api<{ room_type_id?: number; room_type: string; room_type_code: string; base_rate: number }[]>('/rooms');
      const seen = new Map<string, RoomType>();
      rooms.forEach((r, i) => {
        if (!seen.has(r.room_type)) {
          seen.set(r.room_type, {
            id: (r as { room_type_id?: number }).room_type_id ?? i,
            name: r.room_type, code: r.room_type_code, base_rate: r.base_rate,
          });
        }
      });
      return [...seen.values()];
    },
  });

  const refresh = () => inv('reservations', 'rooms', 'overview', 'hk-tasks');

  const checkIn = useMutation({
    mutationFn: (args: { res: Reservation; override?: boolean; reason?: string }) =>
      post<{ room: string }>(`/reservations/${args.res.id}/check-in`, { override: args.override, reason: args.reason }),
    onSuccess: (d) => {
      toast.success(`Checked in — key for room ${d.room}`);
      setOverride(null); setOverrideReason('');
      refresh();
    },
    onError: (e: unknown, args) => {
      const msg = errMsg(e);
      if (!args.override && /dirty/i.test(msg)) setOverride({ res: args.res, error: msg });
      else toast.error(msg);
    },
  });

  const checkOut = useMutation({
    mutationFn: (res: Reservation) => post<{ room: string }>(`/reservations/${res.id}/check-out`),
    onSuccess: (d) => { toast.success(`Room ${d.room} checked out — sent to housekeeping`); refresh(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });

  const cancel = useMutation({
    mutationFn: (res: Reservation) => post(`/reservations/${res.id}/cancel`, { reason: 'Cancelled from desk' }),
    onSuccess: () => { toast.success('Reservation cancelled'); setCancelFor(null); refresh(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {VIEWS.map((v) => (
          <button
            key={v.key}
            onClick={() => setParams(v.key === 'arrivals' ? {} : { view: v.key })}
            className={cx(
              'rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors',
              view === v.key ? 'border-spruce bg-spruce text-paper' : 'border-line bg-paper text-sage hover:border-linedark hover:text-ink',
            )}
          >
            {v.label}
          </button>
        ))}
        <div className="relative ml-auto">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sage" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Guest or confirmation…" className="!h-8 w-52 pl-8 text-[12.5px]" />
        </div>
        {canManage && (
          <Button variant="primary" size="sm" onClick={() => setShowNew(true)}>
            <CalendarPlus size={14} /> New reservation
          </Button>
        )}
      </div>

      <Card>
        {isLoading ? <Spinner /> : (rows ?? []).length === 0 ? (
          <EmptyState>Nothing here — try another view or search.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-line text-left">
                  {['Guest', 'Confirmation', 'Dates', 'Room type', 'Room', 'Rate', 'Status', ''].map((h) => (
                    <th key={h} className="eyebrow whitespace-nowrap px-4 py-2.5 font-semibold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {(rows ?? []).map((r) => (
                  <tr key={r.id} className="group hover:bg-porcelain/60 transition-colors">
                    <td className="px-4 py-2.5">
                      <span className="flex items-center gap-1.5 font-medium">
                        {r.guest}
                        {r.vip === 1 && <Star size={11} className="fill-brass text-brass" />}
                      </span>
                      <span className="text-[11px] text-sage capitalize">{r.source.replace('_', ' ')} · {r.adults + r.children} guests</span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[12px] text-sage">{r.confirmation}</td>
                    <td className="whitespace-nowrap px-4 py-2.5">
                      {fmtDate(r.check_in_date)} → {fmtDate(r.check_out_date)}
                      <span className="block text-[11px] text-sage">{nights(r.check_in_date, r.check_out_date)} nights</span>
                    </td>
                    <td className="px-4 py-2.5">{r.room_type}</td>
                    <td className="px-4 py-2.5">
                      {r.room_number
                        ? <Plate number={r.room_number} size="sm" />
                        : canManage && ['booked'].includes(r.status)
                          ? <Button size="sm" variant="ghost" className="!text-viridian" onClick={() => setAssignFor(r)}>Assign</Button>
                          : <span className="text-sage">—</span>}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">{money(r.rate)}<span className="text-[11px] text-sage">/nt</span></td>
                    <td className="px-4 py-2.5"><Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge></td>
                    <td className="px-4 py-2.5">
                      {canManage && (
                        <div className="flex justify-end gap-1.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                          {r.status === 'booked' && r.room_id && (
                            <Button size="sm" variant="primary" busy={checkIn.isPending && checkIn.variables?.res.id === r.id}
                              onClick={() => checkIn.mutate({ res: r })}
                            >
                              Check in
                            </Button>
                          )}
                          {r.status === 'booked' && !r.room_id && (
                            <Button size="sm" onClick={() => setAssignFor(r)}>Assign room</Button>
                          )}
                          {r.status === 'checked_in' && (
                            <Button size="sm" busy={checkOut.isPending && checkOut.variables?.id === r.id} onClick={() => checkOut.mutate(r)}>
                              Check out
                            </Button>
                          )}
                          {r.status === 'booked' && (
                            <Button size="sm" variant="ghost" onClick={() => setCancelFor(r)}>Cancel</Button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {showNew && types && <NewReservationModal types={types} onClose={() => setShowNew(false)} />}
      {assignFor && <AssignRoomModal res={assignFor} onClose={() => setAssignFor(null)} />}
      {cancelFor && (
        <Confirm
          title="Cancel this reservation?"
          body={<>This releases {cancelFor.guest}’s hold{cancelFor.room_number ? ` on room ${cancelFor.room_number}` : ''}. The record stays on the ledger.</>}
          confirmLabel="Cancel reservation"
          danger
          busy={cancel.isPending}
          onConfirm={() => cancel.mutate(cancelFor)}
          onClose={() => setCancelFor(null)}
        />
      )}
      {override && (
        <Modal title="Room isn’t turned yet" subtitle={override.error} onClose={() => { setOverride(null); setOverrideReason(''); }} width="max-w-md">
          <p className="text-[13px] text-ink/80">
            You can still check {override.res.guest} in with an override. The reason goes on the audit trail.
          </p>
          <Textarea
            className="mt-3"
            placeholder="e.g. Guest accepted the room as-is"
            value={overrideReason}
            onChange={(e) => setOverrideReason(e.target.value)}
          />
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => { setOverride(null); setOverrideReason(''); }}>Hold on</Button>
            <Button variant="primary" disabled={!overrideReason.trim()} busy={checkIn.isPending}
              onClick={() => checkIn.mutate({ res: override.res, override: true, reason: overrideReason.trim() })}
            >
              Check in anyway
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
