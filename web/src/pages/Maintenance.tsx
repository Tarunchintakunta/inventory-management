import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Hammer, Plus, Wrench } from 'lucide-react';
import { api, post, patch, timeAgo } from '../api';
import { errMsg, useInvalidate } from '../hooks';
import { useAuth } from '../auth';
import {
  Badge, Button, Card, Drawer, EmptyState, Field, Input, Modal, Plate, Select, Spinner, Textarea, cx, useToast, type Tone,
} from '../ui';

interface Ticket {
  id: number;
  title: string;
  description: string;
  location: string;
  room_id: number | null;
  room_number: string | null;
  category: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'open' | 'in_progress' | 'on_hold' | 'resolved' | 'closed';
  set_room_ooo: number;
  reported_by_name: string | null;
  assigned_name: string | null;
  assigned_to: number | null;
  created_at: string;
  resolved_at: string | null;
  resolution_notes: string | null;
}

const PRI_TONE: Record<Ticket['priority'], Tone> = { urgent: 'ooo', high: 'dirty', medium: 'occupied', low: 'neutral' };
const STATUS_LABEL: Record<Ticket['status'], string> = {
  open: 'open', in_progress: 'in progress', on_hold: 'on hold', resolved: 'resolved', closed: 'closed',
};

function NewTicketModal({ onClose }: { onClose: () => void }) {
  const { role } = useAuth();
  const toast = useToast();
  const inv = useInvalidate();
  const canOoo = ['owner', 'gm', 'maintenance'].includes(role ?? '');
  const { data: rooms } = useQuery({
    queryKey: ['rooms'],
    queryFn: () => api<{ id: number; number: string; occupancy: string }[]>('/rooms'),
  });
  const [form, setForm] = useState({
    title: '', description: '', room_id: '', location: '', category: 'general', priority: 'medium', set_room_ooo: false,
  });

  const create = useMutation({
    mutationFn: () => post('/maintenance', {
      ...form,
      room_id: form.room_id ? Number(form.room_id) : null,
    }),
    onSuccess: () => { toast.success('Work order created'); inv('maintenance', 'overview', 'rooms'); onClose(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });

  return (
    <Modal title="New work order" onClose={onClose} width="max-w-md">
      <div className="space-y-3.5">
        <Field label="What needs fixing?" required>
          <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Balcony door won’t latch" autoFocus />
        </Field>
        <Field label="Details">
          <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Room (optional)">
            <Select value={form.room_id} onChange={(e) => setForm({ ...form, room_id: e.target.value })}>
              <option value="">Not room-specific</option>
              {(rooms ?? []).map((r) => <option key={r.id} value={r.id}>Room {r.number}</option>)}
            </Select>
          </Field>
          <Field label="Or a place">
            <Input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Lobby, pool…" />
          </Field>
          <Field label="Category">
            <Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {['general', 'plumbing', 'electrical', 'hvac', 'furniture', 'appliance'].map((c) => <option key={c}>{c}</option>)}
            </Select>
          </Field>
          <Field label="Priority">
            <Select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
              {['low', 'medium', 'high', 'urgent'].map((c) => <option key={c}>{c}</option>)}
            </Select>
          </Field>
        </div>
        {canOoo && form.room_id && (
          <label className="flex items-center gap-2 text-[13px] font-medium">
            <input
              type="checkbox"
              checked={form.set_room_ooo}
              onChange={(e) => setForm({ ...form, set_room_ooo: e.target.checked })}
              className="size-4 accent-[#a63d2f]"
            />
            Take the room out of order until this is fixed
          </label>
        )}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!form.title.trim()} busy={create.isPending} onClick={() => create.mutate()}>
          Create work order
        </Button>
      </div>
    </Modal>
  );
}

function TicketDrawer({ id, onClose }: { id: number; onClose: () => void }) {
  const { role } = useAuth();
  const toast = useToast();
  const inv = useInvalidate();
  const canWork = ['owner', 'gm', 'maintenance'].includes(role ?? '');
  const [resolveOpen, setResolveOpen] = useState(false);
  const [notes, setNotes] = useState('');

  const { data: t, isLoading } = useQuery({
    queryKey: ['maintenance', 'ticket', id],
    queryFn: () => api<Ticket>(`/maintenance/${id}`),
  });
  const { data: techs } = useQuery({
    queryKey: ['technicians'],
    queryFn: () => api<{ id: number; name: string }[]>('/maintenance/technicians'),
    enabled: canWork,
  });

  const refresh = () => inv('maintenance', 'rooms', 'overview', 'hk-tasks');

  const update = useMutation({
    mutationFn: (body: Record<string, unknown>) => patch(`/maintenance/${id}`, body),
    onSuccess: () => { toast.success('Updated'); refresh(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });
  const resolve = useMutation({
    mutationFn: () => post(`/maintenance/${id}/resolve`, { notes }),
    onSuccess: () => {
      toast.success(t?.set_room_ooo ? `Resolved — room ${t.room_number} back in service` : 'Resolved');
      setResolveOpen(false);
      refresh();
    },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });
  const close = useMutation({
    mutationFn: () => post(`/maintenance/${id}/close`),
    onSuccess: () => { toast.success('Closed'); refresh(); onClose(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });

  if (isLoading || !t) return <Drawer title="Work order" onClose={onClose}><Spinner /></Drawer>;

  return (
    <Drawer
      title={t.title}
      subtitle={(
        <span className="flex flex-wrap items-center gap-1.5">
          <Badge tone={PRI_TONE[t.priority]}>{t.priority}</Badge>
          <Badge tone={['resolved', 'closed'].includes(t.status) ? 'ready' : 'neutral'}>{STATUS_LABEL[t.status]}</Badge>
          {t.set_room_ooo === 1 && !['resolved', 'closed'].includes(t.status) && <Badge tone="ooo">room out of order</Badge>}
        </span>
      )}
      onClose={onClose}
      footer={canWork ? (
        <div className="flex flex-wrap gap-2">
          {['open', 'on_hold'].includes(t.status) && (
            <Button size="sm" variant="primary" onClick={() => update.mutate({ status: 'in_progress' })}><Hammer size={13} /> Start work</Button>
          )}
          {t.status === 'in_progress' && (
            <Button size="sm" onClick={() => update.mutate({ status: 'on_hold' })}>Put on hold</Button>
          )}
          {['open', 'in_progress', 'on_hold'].includes(t.status) && (
            <Button size="sm" variant="primary" onClick={() => setResolveOpen(true)}>Resolve…</Button>
          )}
          {t.status === 'resolved' && (
            <Button size="sm" variant="primary" busy={close.isPending} onClick={() => close.mutate()}>Close out</Button>
          )}
        </div>
      ) : undefined}
    >
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          {t.room_number ? <Plate number={t.room_number} /> : <Badge tone="neutral">{t.location || 'Property'}</Badge>}
          <div className="text-[12.5px] text-sage">
            {t.category} · reported {timeAgo(t.created_at)} by {t.reported_by_name ?? '—'}
          </div>
        </div>
        {t.description && <p className="text-[13.5px] leading-relaxed text-ink/85">{t.description}</p>}

        {canWork && !['resolved', 'closed'].includes(t.status) && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Assigned to">
              <Select
                value={t.assigned_to ?? ''}
                onChange={(e) => update.mutate({ assigned_to: e.target.value ? Number(e.target.value) : null })}
              >
                <option value="">Unassigned</option>
                {(techs ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </Select>
            </Field>
            <Field label="Priority">
              <Select value={t.priority} onChange={(e) => update.mutate({ priority: e.target.value })}>
                {['low', 'medium', 'high', 'urgent'].map((c) => <option key={c}>{c}</option>)}
              </Select>
            </Field>
          </div>
        )}

        {t.resolution_notes && (
          <div className="rounded-lg bg-ready/8 border border-ready/25 px-3 py-2.5 text-[13px]">
            <div className="eyebrow !text-ready mb-1">Resolution</div>
            {t.resolution_notes}
          </div>
        )}
      </div>

      {resolveOpen && (
        <Modal title="Resolve this work order" onClose={() => setResolveOpen(false)} width="max-w-md">
          {t.set_room_ooo === 1 && (
            <p className="mb-3 rounded-lg bg-dirty/10 px-3 py-2 text-[12.5px] text-dirty">
              Room {t.room_number} returns to service as dirty, and a post-maintenance clean is queued automatically.
            </p>
          )}
          <Field label="What was done?" required>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Parts replaced, tests run…" autoFocus />
          </Field>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setResolveOpen(false)}>Back</Button>
            <Button variant="primary" disabled={!notes.trim()} busy={resolve.isPending} onClick={() => resolve.mutate()}>
              Mark resolved
            </Button>
          </div>
        </Modal>
      )}
    </Drawer>
  );
}

export default function Maintenance() {
  const { role, user } = useAuth();
  const [filter, setFilter] = useState<'open' | 'all' | 'mine'>('open');
  const [showNew, setShowNew] = useState(false);
  const [openTicket, setOpenTicket] = useState<number | null>(null);
  const canCreate = role !== 'finance' && role !== 'inventory';
  const isTech = role === 'maintenance';

  const { data: tickets, isLoading } = useQuery({
    queryKey: ['maintenance', filter],
    queryFn: () => api<Ticket[]>(`/maintenance?${filter === 'open' ? 'status=open' : filter === 'mine' ? 'mine=1' : ''}`),
    refetchInterval: 30_000,
  });

  if (isLoading) return <Spinner label="Loading work orders…" />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {(['open', 'all', ...(isTech ? ['mine' as const] : [])] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={cx(
              'rounded-full border px-3 py-1.5 text-[12.5px] font-medium capitalize transition-colors',
              filter === f ? 'border-spruce bg-spruce text-paper' : 'border-line bg-paper text-sage hover:border-linedark hover:text-ink',
            )}
          >
            {f === 'mine' ? `Mine (${user?.name.split(' ')[0]})` : f}
          </button>
        ))}
        {canCreate && (
          <Button variant="primary" size="sm" className="ml-auto" onClick={() => setShowNew(true)}>
            <Plus size={14} /> New work order
          </Button>
        )}
      </div>

      {(tickets ?? []).length === 0 ? (
        <EmptyState icon={<Wrench size={20} className="text-sage" />}>The board is clear.</EmptyState>
      ) : (
        <div className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">
          {(tickets ?? []).map((t) => (
            <Card key={t.id} onClick={() => setOpenTicket(t.id)} className={cx('relative p-3.5 pl-4', t.priority === 'urgent' && !['resolved', 'closed'].includes(t.status) && 'border-ooo/40')}>
              <span className={cx('absolute inset-y-2.5 left-0 w-[3px] rounded-r-full', {
                urgent: 'bg-ooo', high: 'bg-dirty', medium: 'bg-occupied', low: 'bg-sage/40',
              }[t.priority])}
              />
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-[13.5px] font-medium">{t.title}</div>
                  <div className="mt-0.5 text-[11.5px] text-sage">
                    {t.room_number ? `Room ${t.room_number}` : t.location || 'Property'} · {t.category} · {timeAgo(t.created_at)}
                  </div>
                </div>
                <Badge tone={PRI_TONE[t.priority]}>{t.priority}</Badge>
              </div>
              <div className="mt-2.5 flex items-center justify-between text-[11.5px] text-sage">
                <span>{t.assigned_name ? `→ ${t.assigned_name.split(' ')[0]}` : 'Unassigned'}</span>
                <Badge tone={['resolved', 'closed'].includes(t.status) ? 'ready' : t.status === 'in_progress' ? 'occupied' : 'neutral'}>
                  {STATUS_LABEL[t.status]}
                </Badge>
              </div>
            </Card>
          ))}
        </div>
      )}

      {showNew && <NewTicketModal onClose={() => setShowNew(false)} />}
      {openTicket !== null && <TicketDrawer id={openTicket} onClose={() => setOpenTicket(null)} />}
    </div>
  );
}
