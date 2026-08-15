import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCheck, ClipboardPlus, Play, ShieldCheck, ShieldX, Sparkles } from 'lucide-react';
import { api, fmtTime, post, todayStr } from '../api';
import { errMsg, useInvalidate } from '../hooks';
import { useAuth } from '../auth';
import {
  Badge, Button, Card, EmptyState, Field, Initials, Input, Modal, Plate, Select, Spinner, Textarea, cx, useToast,
} from '../ui';

interface Task {
  id: number;
  room_id: number;
  room_number: string;
  floor: number;
  type: string;
  status: 'pending' | 'in_progress' | 'done' | 'inspected' | 'failed' | 'cancelled';
  priority: 'low' | 'normal' | 'high';
  assigned_to: number | null;
  assigned_name: string | null;
  due_date: string;
  notes: string;
  started_at: string | null;
  completed_at: string | null;
  inspection_status: string | null;
  inspection_notes: string | null;
  inspected_by_name: string | null;
  room_occupancy: string;
}

interface Attendant { id: number; name: string; open_tasks: number }

const TYPE_LABEL: Record<string, string> = {
  checkout_clean: 'Departure clean', stayover: 'Stayover', deep_clean: 'Deep clean', recheck: 'Recheck',
};

function PriorityBadge({ p }: { p: Task['priority'] }) {
  if (p === 'high') return <Badge tone="ooo">high</Badge>;
  if (p === 'low') return <Badge tone="neutral">low</Badge>;
  return null;
}

function TaskCard({ task, mine }: { task: Task; mine: boolean }) {
  const { role, user } = useAuth();
  const toast = useToast();
  const inv = useInvalidate();
  const [inspecting, setInspecting] = useState<null | boolean>(null);
  const [notes, setNotes] = useState('');

  const refresh = () => inv('hk-tasks', 'rooms', 'overview', 'hk-attendants');
  const isSupervisor = ['owner', 'gm', 'hk_supervisor'].includes(role ?? '');
  const isMine = task.assigned_to === user?.id;
  const canWork = isSupervisor || (role === 'attendant' && isMine);

  const start = useMutation({
    mutationFn: () => post(`/housekeeping/tasks/${task.id}/start`),
    onSuccess: () => { toast.success(`Started room ${task.room_number}`); refresh(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });
  const complete = useMutation({
    mutationFn: () => post(`/housekeeping/tasks/${task.id}/complete`),
    onSuccess: () => { toast.success(`Room ${task.room_number} marked clean`); refresh(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });
  const inspect = useMutation({
    mutationFn: (passed: boolean) => post(`/housekeeping/tasks/${task.id}/inspect`, { passed, notes }),
    onSuccess: (_d, passed) => {
      toast.success(passed ? `Room ${task.room_number} passed — ready for guests` : `Room ${task.room_number} sent back`);
      setInspecting(null); setNotes('');
      refresh();
    },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });

  const { data: attendants } = useQuery({
    queryKey: ['hk-attendants'],
    queryFn: () => api<Attendant[]>('/housekeeping/attendants'),
    enabled: isSupervisor,
  });
  const assign = useMutation({
    mutationFn: (user_id: number | null) => post(`/housekeeping/tasks/${task.id}/assign`, { user_id }),
    onSuccess: () => { toast.success('Reassigned'); refresh(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });

  return (
    <Card className={cx('p-3', task.status === 'failed' && 'border-ooo/40 bg-ooo/4')}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <Plate number={task.room_number} />
          <div>
            <div className="flex items-center gap-1.5 text-[13px] font-medium">
              {TYPE_LABEL[task.type] ?? task.type}
              <PriorityBadge p={task.priority} />
            </div>
            <div className="text-[11.5px] text-sage">
              Floor {task.floor}
              {task.room_occupancy === 'occupied' && ' · guest in house'}
              {task.started_at && task.status === 'in_progress' && ` · started ${fmtTime(task.started_at)}`}
              {task.completed_at && (task.status === 'done' || task.status === 'inspected') && ` · finished ${fmtTime(task.completed_at)}`}
            </div>
          </div>
        </div>
        {!mine && (
          isSupervisor && !['done', 'inspected', 'cancelled'].includes(task.status) ? (
            <Select
              className="!h-7 !w-auto text-[11.5px]"
              value={task.assigned_to ?? ''}
              onChange={(e) => assign.mutate(e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">Unassigned</option>
              {(attendants ?? []).map((a) => (
                <option key={a.id} value={a.id}>{a.name.split(' ')[0]} ({a.open_tasks})</option>
              ))}
            </Select>
          ) : task.assigned_name && (
            <span className="flex items-center gap-1.5 text-[11.5px] text-sage">
              <Initials name={task.assigned_name} /> {task.assigned_name.split(' ')[0]}
            </span>
          )
        )}
      </div>

      {task.notes && <p className="mt-2 text-[12px] text-ink/70 leading-snug">{task.notes}</p>}
      {task.status === 'failed' && task.inspection_notes && (
        <p className="mt-2 rounded-lg bg-ooo/8 px-2.5 py-1.5 text-[12px] text-ooo">Sent back: {task.inspection_notes}</p>
      )}

      {(canWork || (task.status === 'done' && ['owner', 'gm', 'hk_supervisor'].includes(role ?? ''))) && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {canWork && (task.status === 'pending' || task.status === 'failed') && (
            <Button size="sm" variant="primary" busy={start.isPending} onClick={() => start.mutate()}>
              <Play size={12} /> Start
            </Button>
          )}
          {canWork && task.status === 'in_progress' && (
            <Button size="sm" variant="primary" busy={complete.isPending} onClick={() => complete.mutate()}>
              <CheckCheck size={13} /> Finished — room clean
            </Button>
          )}
          {task.status === 'done' && ['owner', 'gm', 'hk_supervisor'].includes(role ?? '') && (
            <>
              <Button size="sm" variant="primary" onClick={() => setInspecting(true)}><ShieldCheck size={13} /> Pass</Button>
              <Button size="sm" variant="danger" onClick={() => setInspecting(false)}><ShieldX size={13} /> Send back</Button>
            </>
          )}
        </div>
      )}

      {task.status === 'inspected' && (
        <div className="mt-2 text-[11.5px] text-ready font-medium">Passed inspection · {task.inspected_by_name}</div>
      )}

      {inspecting !== null && (
        <Modal
          title={inspecting ? `Pass room ${task.room_number}?` : `Send room ${task.room_number} back?`}
          onClose={() => setInspecting(null)}
          width="max-w-sm"
        >
          <Field label={inspecting ? 'Notes (optional)' : 'What needs redoing?'} required={!inspecting}>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={inspecting ? 'Spotless' : 'e.g. Mirror streaks, remake bed'} />
          </Field>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setInspecting(null)}>Back</Button>
            <Button
              variant={inspecting ? 'primary' : 'danger'}
              busy={inspect.isPending}
              disabled={!inspecting && !notes.trim()}
              onClick={() => inspect.mutate(inspecting)}
            >
              {inspecting ? 'Pass — room ready' : 'Fail — recheck queued'}
            </Button>
          </div>
        </Modal>
      )}
    </Card>
  );
}

function NewTaskModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const inv = useInvalidate();
  const { data: rooms } = useQuery({ queryKey: ['rooms'], queryFn: () => api<{ id: number; number: string }[]>('/rooms') });
  const { data: attendants } = useQuery({ queryKey: ['hk-attendants'], queryFn: () => api<Attendant[]>('/housekeeping/attendants') });
  const [form, setForm] = useState({ room_id: 0, type: 'checkout_clean', priority: 'normal', assigned_to: '', due_date: todayStr(), notes: '' });

  const create = useMutation({
    mutationFn: () => post('/housekeeping/tasks', {
      ...form,
      room_id: Number(form.room_id),
      assigned_to: form.assigned_to ? Number(form.assigned_to) : null,
    }),
    onSuccess: () => { toast.success('Task queued'); inv('hk-tasks', 'overview'); onClose(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });

  return (
    <Modal title="Queue a housekeeping task" onClose={onClose} width="max-w-md">
      <div className="grid grid-cols-2 gap-3.5">
        <Field label="Room" required className="col-span-2">
          <Select value={form.room_id} onChange={(e) => setForm({ ...form, room_id: Number(e.target.value) })}>
            <option value={0}>Pick a room…</option>
            {(rooms ?? []).map((r) => <option key={r.id} value={r.id}>Room {r.number}</option>)}
          </Select>
        </Field>
        <Field label="Type">
          <Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
            {Object.entries(TYPE_LABEL).filter(([k]) => k !== 'recheck').map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
        </Field>
        <Field label="Priority">
          <Select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
            {['low', 'normal', 'high'].map((x) => <option key={x}>{x}</option>)}
          </Select>
        </Field>
        <Field label="Assign to">
          <Select value={form.assigned_to} onChange={(e) => setForm({ ...form, assigned_to: e.target.value })}>
            <option value="">Unassigned</option>
            {(attendants ?? []).map((a) => <option key={a.id} value={a.id}>{a.name} ({a.open_tasks} open)</option>)}
          </Select>
        </Field>
        <Field label="Due"><Input type="date" value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} /></Field>
        <Field label="Notes" className="col-span-2"><Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!form.room_id} busy={create.isPending} onClick={() => create.mutate()}>Queue task</Button>
      </div>
    </Modal>
  );
}

export default function Housekeeping() {
  const { role, user } = useAuth();
  const isSupervisor = ['owner', 'gm', 'hk_supervisor'].includes(role ?? '');
  const isAttendant = role === 'attendant';
  const [showNew, setShowNew] = useState(false);

  const { data: tasks, isLoading } = useQuery({
    queryKey: ['hk-tasks'],
    queryFn: () => api<Task[]>('/housekeeping/tasks?open=1'),
    refetchInterval: 20_000,
  });

  const { data: doneToday } = useQuery({
    queryKey: ['hk-tasks', 'inspected'],
    queryFn: () => api<Task[]>('/housekeeping/tasks?status=inspected'),
    enabled: isAttendant,
  });

  const buckets = useMemo(() => {
    const t = tasks ?? [];
    return {
      pending: t.filter((x) => x.status === 'pending' || x.status === 'failed'),
      in_progress: t.filter((x) => x.status === 'in_progress'),
      done: t.filter((x) => x.status === 'done'),
    };
  }, [tasks]);

  if (isLoading) return <Spinner label="Loading the board…" />;

  if (isAttendant) {
    const mineDone = (doneToday ?? []).filter((t) => t.assigned_to === user?.id).slice(0, 5);
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <div>
          <div className="eyebrow">Good shift, {user?.name.split(' ')[0]}</div>
          <h2 className="font-display text-[22px] font-medium">
            {buckets.pending.length + buckets.in_progress.length > 0
              ? `${buckets.pending.length + buckets.in_progress.length} rooms on your list`
              : 'All caught up'}
          </h2>
        </div>
        {[...buckets.in_progress, ...buckets.pending].map((t) => <TaskCard key={t.id} task={t} mine />)}
        {buckets.done.length > 0 && (
          <>
            <div className="eyebrow pt-2">Waiting on inspection</div>
            {buckets.done.map((t) => <TaskCard key={t.id} task={t} mine />)}
          </>
        )}
        {mineDone.length > 0 && (
          <>
            <div className="eyebrow pt-2">Passed today</div>
            {mineDone.map((t) => (
              <div key={t.id} className="flex items-center gap-2.5 rounded-lg border border-line bg-paper/60 px-3 py-2 text-[12.5px] text-sage">
                <Plate number={t.room_number} size="sm" />
                {TYPE_LABEL[t.type]} · passed <Sparkles size={12} className="text-ready" />
              </div>
            ))}
          </>
        )}
        {buckets.pending.length + buckets.in_progress.length + buckets.done.length === 0 && (
          <EmptyState icon={<Sparkles size={20} className="text-ready" />}>Nothing assigned right now — check with Rosa.</EmptyState>
        )}
      </div>
    );
  }

  const cols: { key: keyof typeof buckets; title: string; hint: string }[] = [
    { key: 'pending', title: 'To clean', hint: `${buckets.pending.length} waiting` },
    { key: 'in_progress', title: 'In progress', hint: `${buckets.in_progress.length} running` },
    { key: 'done', title: 'Awaiting inspection', hint: `${buckets.done.length} to check` },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-[12.5px] text-sage">
          Departure cleans outrank stayovers; failed rechecks jump the queue.
        </p>
        {isSupervisor && (
          <Button variant="primary" size="sm" onClick={() => setShowNew(true)}><ClipboardPlus size={14} /> Queue task</Button>
        )}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        {cols.map((c) => (
          <div key={c.key}>
            <div className="mb-2.5 flex items-baseline justify-between">
              <h3 className="font-display text-[16px] font-medium">{c.title}</h3>
              <span className="text-[11.5px] text-sage">{c.hint}</span>
            </div>
            <div className="space-y-2.5">
              {buckets[c.key].map((t) => <TaskCard key={t.id} task={t} mine={false} />)}
              {buckets[c.key].length === 0 && (
                <div className="rounded-xl border border-dashed border-linedark px-4 py-8 text-center text-[12.5px] text-sage">
                  {c.key === 'pending' ? 'Queue is clear.' : c.key === 'in_progress' ? 'No one mid-room.' : 'Nothing to inspect.'}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
      {showNew && <NewTaskModal onClose={() => setShowNew(false)} />}
    </div>
  );
}
