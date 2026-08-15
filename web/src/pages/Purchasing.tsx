import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CircleCheck, FilePlus2, PackageCheck, Plus, Send, Store, Trash2 } from 'lucide-react';
import { api, fmtDate, money, num, post, timeAgo } from '../api';
import { errMsg, useInvalidate } from '../hooks';
import { useAuth } from '../auth';
import {
  Badge, Button, Card, Drawer, EmptyState, Field, Input, Modal, Select, Spinner, Textarea, cx, useToast, type Tone,
} from '../ui';
import type { Item } from './Inventory';

interface PO {
  id: number; po_number: string; vendor_name: string; status: string; total: number; line_count: number;
  expected_date: string | null; created_by_name: string | null; approved_by_name: string | null; created_at: string;
  notes: string;
}
interface POLine { id: number; item_id: number; item_name: string; sku: string; unit: string; qty: number; unit_cost: number; received_qty: number }
interface Requisition {
  id: number; department: string; status: string; needed_by: string | null; notes: string;
  requested_by_name: string | null; decided_by_name: string | null; line_count: number; created_at: string; po_id: number | null;
}
interface Vendor { id: number; name: string; contact_name: string; email: string; phone: string; terms: string }
interface Location { id: number; name: string }

const PO_TONE: Record<string, Tone> = {
  draft: 'neutral', submitted: 'occupied', approved: 'brass', partially_received: 'dirty', received: 'ready', cancelled: 'neutral',
};
const PO_LABEL: Record<string, string> = {
  draft: 'draft', submitted: 'awaiting approval', approved: 'approved — ordering', partially_received: 'partially received',
  received: 'received', cancelled: 'cancelled',
};
const REQ_TONE: Record<string, Tone> = {
  pending: 'occupied', approved: 'brass', rejected: 'neutral', fulfilled: 'ready', converted: 'ready',
};

// ---------- PO detail ----------

function PODrawer({ id, onClose }: { id: number; onClose: () => void }) {
  const { role } = useAuth();
  const toast = useToast();
  const inv = useInvalidate();
  const [receiving, setReceiving] = useState(false);
  const [receiveQty, setReceiveQty] = useState<Record<number, string>>({});
  const [receiveLoc, setReceiveLoc] = useState<number | null>(null);

  const canManage = ['owner', 'gm', 'inventory'].includes(role ?? '');
  const canApprove = ['owner', 'gm', 'inventory', 'finance'].includes(role ?? '');
  const canReceive = ['owner', 'gm', 'inventory'].includes(role ?? '');

  const { data: po, isLoading } = useQuery({
    queryKey: ['po', id],
    queryFn: () => api<PO & { lines: POLine[] }>(`/purchasing/pos/${id}`),
  });
  const { data: locations } = useQuery({ queryKey: ['locations'], queryFn: () => api<Location[]>('/inventory/locations') });

  const refresh = () => inv('pos', 'po', 'items', 'overview', 'reports');
  const act = (path: string, okMsg: string) => useMutation({
    mutationFn: () => post(`/purchasing/pos/${id}/${path}`),
    onSuccess: () => { toast.success(okMsg); refresh(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });
  const submit = act('submit', 'Sent for approval');
  const approve = act('approve', 'Approved — ready to order');
  const cancel = act('cancel', 'Cancelled');

  const receive = useMutation({
    mutationFn: () => post<{ status: string }>(`/purchasing/pos/${id}/receive`, {
      location_id: receiveLoc,
      lines: Object.entries(receiveQty)
        .map(([lineId, qty]) => ({ line_id: Number(lineId), qty: Number(qty) }))
        .filter((l) => l.qty > 0),
    }),
    onSuccess: (d) => {
      toast.success(d.status === 'received' ? 'Delivery complete — stock updated' : 'Partial delivery recorded');
      setReceiving(false); setReceiveQty({});
      refresh();
    },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });

  if (isLoading || !po) return <Drawer title="Purchase order" onClose={onClose}><Spinner /></Drawer>;

  const anyToReceive = Object.values(receiveQty).some((v) => Number(v) > 0);

  return (
    <Drawer
      title={<span className="font-mono">{po.po_number}</span>}
      subtitle={(
        <span className="flex items-center gap-2">
          {po.vendor_name} · <Badge tone={PO_TONE[po.status]}>{PO_LABEL[po.status]}</Badge>
        </span>
      )}
      onClose={onClose}
      footer={(
        <div className="flex flex-wrap items-center gap-2">
          {canManage && po.status === 'draft' && (
            <Button size="sm" variant="primary" busy={submit.isPending} onClick={() => submit.mutate()}><Send size={13} /> Send for approval</Button>
          )}
          {canApprove && po.status === 'submitted' && (
            <Button size="sm" variant="primary" busy={approve.isPending} onClick={() => approve.mutate()}><CircleCheck size={13} /> Approve</Button>
          )}
          {canReceive && ['approved', 'partially_received'].includes(po.status) && (
            <Button size="sm" variant="primary" onClick={() => { setReceiving(true); setReceiveLoc(locations?.[0]?.id ?? null); }}>
              <PackageCheck size={13} /> Receive delivery
            </Button>
          )}
          {canManage && ['draft', 'submitted'].includes(po.status) && (
            <Button size="sm" variant="ghost" busy={cancel.isPending} onClick={() => cancel.mutate()}>Cancel PO</Button>
          )}
          <span className="ml-auto text-[13px] font-semibold tabular-nums">{money(po.total)}</span>
        </div>
      )}
    >
      <div className="mb-4 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[12.5px]">
        <span className="text-sage">Raised by</span><span>{po.created_by_name ?? '—'}</span>
        <span className="text-sage">Approved by</span><span>{po.approved_by_name ?? '—'}</span>
        <span className="text-sage">Expected</span><span>{po.expected_date ? fmtDate(po.expected_date) : '—'}</span>
        {po.notes && (<><span className="text-sage">Notes</span><span>{po.notes}</span></>)}
      </div>

      <div className="eyebrow mb-2">Lines</div>
      <div className="space-y-1.5">
        {po.lines.map((l) => {
          const remaining = l.qty - l.received_qty;
          return (
            <div key={l.id} className="rounded-lg border border-line px-3 py-2">
              <div className="flex items-center justify-between gap-2 text-[13px]">
                <span className="font-medium">{l.item_name}</span>
                <span className="tabular-nums">{num(l.qty)} × {money(l.unit_cost)}</span>
              </div>
              <div className="mt-0.5 flex items-center justify-between text-[11.5px] text-sage">
                <span className="font-mono">{l.sku}</span>
                {l.received_qty > 0 && (
                  <span className={remaining === 0 ? 'text-ready font-medium' : 'text-dirty font-medium'}>
                    {remaining === 0 ? 'fully received' : `${num(l.received_qty)} of ${num(l.qty)} in`}
                  </span>
                )}
              </div>
              {receiving && remaining > 0 && (
                <div className="mt-2 flex items-center gap-2">
                  <Input
                    type="number" min={0} max={remaining} step="any"
                    placeholder={`up to ${num(remaining)}`}
                    className="!h-8 text-[12.5px]"
                    value={receiveQty[l.id] ?? ''}
                    onChange={(e) => setReceiveQty({ ...receiveQty, [l.id]: e.target.value })}
                  />
                  <Button size="sm" variant="ghost" onClick={() => setReceiveQty({ ...receiveQty, [l.id]: String(remaining) })}>All</Button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {receiving && (
        <div className="mt-4 rounded-xl border border-brass/40 bg-brass/6 p-3">
          <Field label="Deliver into">
            <Select value={receiveLoc ?? ''} onChange={(e) => setReceiveLoc(Number(e.target.value))}>
              {(locations ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Field>
          <div className="mt-3 flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => { setReceiving(false); setReceiveQty({}); }}>Not now</Button>
            <Button size="sm" variant="primary" disabled={!anyToReceive || !receiveLoc} busy={receive.isPending} onClick={() => receive.mutate()}>
              Book in delivery
            </Button>
          </div>
        </div>
      )}
    </Drawer>
  );
}

// ---------- new PO ----------

function NewPOModal({ presetLines, onClose }: { presetLines?: { item_id: number; qty: number }[]; onClose: () => void }) {
  const toast = useToast();
  const inv = useInvalidate();
  const { data: vendors } = useQuery({ queryKey: ['vendors'], queryFn: () => api<Vendor[]>('/purchasing/vendors') });
  const { data: items } = useQuery({ queryKey: ['items'], queryFn: () => api<Item[]>('/inventory/items') });
  const [vendorId, setVendorId] = useState('');
  const [expected, setExpected] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<{ item_id: string; qty: string; unit_cost: string }[]>(
    presetLines?.map((l) => ({ item_id: String(l.item_id), qty: String(l.qty), unit_cost: '' })) ?? [{ item_id: '', qty: '', unit_cost: '' }],
  );

  const itemById = useMemo(() => new Map((items ?? []).map((i) => [String(i.id), i])), [items]);
  const setLine = (idx: number, key: string, val: string) => {
    setLines((ls) => ls.map((l, i) => {
      if (i !== idx) return l;
      const next = { ...l, [key]: val };
      if (key === 'item_id' && val && !l.unit_cost) next.unit_cost = String(itemById.get(val)?.cost_per_unit ?? '');
      return next;
    }));
  };
  const total = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unit_cost) || 0), 0);
  const valid = vendorId && lines.some((l) => l.item_id && Number(l.qty) > 0);

  const create = useMutation({
    mutationFn: () => post<{ id: number }>('/purchasing/pos', {
      vendor_id: Number(vendorId),
      expected_date: expected || undefined,
      notes,
      lines: lines
        .filter((l) => l.item_id && Number(l.qty) > 0)
        .map((l) => ({ item_id: Number(l.item_id), qty: Number(l.qty), unit_cost: Number(l.unit_cost) || undefined })),
    }),
    onSuccess: () => { toast.success('Draft PO created'); inv('pos'); onClose(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });

  return (
    <Modal title="New purchase order" subtitle="Drafts don’t commit anything — send for approval when ready." onClose={onClose} width="max-w-2xl">
      <div className="grid grid-cols-3 gap-3">
        <Field label="Vendor" required>
          <Select value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
            <option value="">Pick…</option>
            {(vendors ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </Select>
        </Field>
        <Field label="Expected date"><Input type="date" value={expected} onChange={(e) => setExpected(e.target.value)} /></Field>
        <Field label="Notes"><Input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      </div>

      <div className="eyebrow mt-4 mb-2">Lines</div>
      <div className="space-y-2">
        {lines.map((l, idx) => (
          <div key={idx} className="flex items-center gap-2">
            <Select value={l.item_id} onChange={(e) => setLine(idx, 'item_id', e.target.value)} className="flex-1">
              <option value="">Item…</option>
              {(items ?? []).map((i) => (
                <option key={i.id} value={i.id}>{i.name}{i.low ? ` — LOW (${num(i.on_hand)} left, order ${num(i.suggested_order)})` : ''}</option>
              ))}
            </Select>
            <Input type="number" min={0} step="any" placeholder="Qty" className="w-24" value={l.qty} onChange={(e) => setLine(idx, 'qty', e.target.value)} />
            <Input type="number" min={0} step="any" placeholder="$/unit" className="w-28" value={l.unit_cost} onChange={(e) => setLine(idx, 'unit_cost', e.target.value)} />
            <span className="w-20 text-right text-[12.5px] tabular-nums text-sage">
              {money((Number(l.qty) || 0) * (Number(l.unit_cost) || 0))}
            </span>
            <button onClick={() => setLines((ls) => ls.filter((_, i) => i !== idx))} className="rounded p-1 text-sage hover:text-ooo" aria-label="Remove line">
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
      <Button size="sm" variant="ghost" className="mt-2" onClick={() => setLines((ls) => [...ls, { item_id: '', qty: '', unit_cost: '' }])}>
        <Plus size={13} /> Add line
      </Button>

      <div className="mt-4 flex items-center justify-between border-t border-line pt-3">
        <span className="text-[13.5px] font-semibold tabular-nums">Total {money(total)}</span>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onClose}>Discard</Button>
          <Button variant="primary" disabled={!valid} busy={create.isPending} onClick={() => create.mutate()}>Create draft</Button>
        </div>
      </div>
    </Modal>
  );
}

// ---------- requisitions ----------

function NewRequisitionModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const inv = useInvalidate();
  const { data: items } = useQuery({ queryKey: ['items'], queryFn: () => api<Item[]>('/inventory/items') });
  const [department, setDepartment] = useState('Housekeeping');
  const [neededBy, setNeededBy] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<{ item_id: string; qty: string }[]>([{ item_id: '', qty: '' }]);
  const valid = department && lines.some((l) => l.item_id && Number(l.qty) > 0);

  const create = useMutation({
    mutationFn: () => post('/purchasing/requisitions', {
      department, needed_by: neededBy || undefined, notes,
      lines: lines.filter((l) => l.item_id && Number(l.qty) > 0).map((l) => ({ item_id: Number(l.item_id), qty: Number(l.qty) })),
    }),
    onSuccess: () => { toast.success('Requisition sent to inventory'); inv('requisitions'); onClose(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });

  return (
    <Modal title="Request supplies" onClose={onClose} width="max-w-lg">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Department" required>
          <Select value={department} onChange={(e) => setDepartment(e.target.value)}>
            {['Housekeeping', 'Maintenance', 'Kitchen', 'Front desk', 'Bar'].map((d) => <option key={d}>{d}</option>)}
          </Select>
        </Field>
        <Field label="Needed by"><Input type="date" value={neededBy} onChange={(e) => setNeededBy(e.target.value)} /></Field>
        <Field label="Notes" className="col-span-2"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      </div>
      <div className="eyebrow mt-4 mb-2">Items</div>
      <div className="space-y-2">
        {lines.map((l, idx) => (
          <div key={idx} className="flex items-center gap-2">
            <Select value={l.item_id} onChange={(e) => setLines((ls) => ls.map((x, i) => (i === idx ? { ...x, item_id: e.target.value } : x)))} className="flex-1">
              <option value="">Item…</option>
              {(items ?? []).map((i) => <option key={i.id} value={i.id}>{i.name} ({num(i.on_hand)} {i.unit} in stock)</option>)}
            </Select>
            <Input type="number" min={0} step="any" placeholder="Qty" className="w-24" value={l.qty}
              onChange={(e) => setLines((ls) => ls.map((x, i) => (i === idx ? { ...x, qty: e.target.value } : x)))}
            />
            <button onClick={() => setLines((ls) => ls.filter((_, i) => i !== idx))} className="rounded p-1 text-sage hover:text-ooo" aria-label="Remove line">
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
      <Button size="sm" variant="ghost" className="mt-2" onClick={() => setLines((ls) => [...ls, { item_id: '', qty: '' }])}><Plus size={13} /> Add item</Button>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!valid} busy={create.isPending} onClick={() => create.mutate()}>Send request</Button>
      </div>
    </Modal>
  );
}

function RequisitionDrawer({ id, onClose }: { id: number; onClose: () => void }) {
  const { role } = useAuth();
  const toast = useToast();
  const inv = useInvalidate();
  const canDecide = ['owner', 'gm', 'inventory'].includes(role ?? '');
  const [fulfillOpen, setFulfillOpen] = useState(false);
  const [convertOpen, setConvertOpen] = useState(false);
  const [fromLoc, setFromLoc] = useState('');
  const [toLoc, setToLoc] = useState('');
  const [vendorId, setVendorId] = useState('');

  const { data: rq, isLoading } = useQuery({
    queryKey: ['requisition', id],
    queryFn: () => api<Requisition & { lines: { id: number; item_name: string; unit: string; qty: number }[] }>(`/purchasing/requisitions/${id}`),
  });
  const { data: locations } = useQuery({ queryKey: ['locations'], queryFn: () => api<Location[]>('/inventory/locations') });
  const { data: vendors } = useQuery({ queryKey: ['vendors'], queryFn: () => api<Vendor[]>('/purchasing/vendors') });

  const refresh = () => inv('requisitions', 'requisition', 'items', 'pos');
  const decide = useMutation({
    mutationFn: (approve: boolean) => post(`/purchasing/requisitions/${id}/decide`, { approve }),
    onSuccess: (_d, approve) => { toast.success(approve ? 'Approved' : 'Rejected'); refresh(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });
  const fulfill = useMutation({
    mutationFn: () => post(`/purchasing/requisitions/${id}/fulfill`, { from_location_id: Number(fromLoc), to_location_id: Number(toLoc) }),
    onSuccess: () => { toast.success('Fulfilled from the store — stock moved'); setFulfillOpen(false); refresh(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });
  const convert = useMutation({
    mutationFn: () => post<{ po_id: number }>(`/purchasing/requisitions/${id}/convert-to-po`, { vendor_id: Number(vendorId) }),
    onSuccess: () => { toast.success('Draft PO created from requisition'); setConvertOpen(false); refresh(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });

  if (isLoading || !rq) return <Drawer title="Requisition" onClose={onClose}><Spinner /></Drawer>;

  return (
    <Drawer
      title={`${rq.department} request`}
      subtitle={(
        <span className="flex items-center gap-2">
          <Badge tone={REQ_TONE[rq.status]}>{rq.status}</Badge>
          {rq.needed_by && <span className="text-sage">needed by {fmtDate(rq.needed_by)}</span>}
        </span>
      )}
      onClose={onClose}
      footer={canDecide ? (
        <div className="flex flex-wrap gap-2">
          {rq.status === 'pending' && (
            <>
              <Button size="sm" variant="primary" busy={decide.isPending} onClick={() => decide.mutate(true)}>Approve</Button>
              <Button size="sm" variant="ghost" onClick={() => decide.mutate(false)}>Reject</Button>
            </>
          )}
          {rq.status === 'approved' && (
            <>
              <Button size="sm" variant="primary" onClick={() => { setFulfillOpen(true); setFromLoc(String(locations?.[0]?.id ?? '')); setToLoc(String(locations?.[1]?.id ?? '')); }}>
                <Store size={13} /> Fulfill from store
              </Button>
              <Button size="sm" onClick={() => setConvertOpen(true)}><FilePlus2 size={13} /> Convert to PO</Button>
            </>
          )}
        </div>
      ) : undefined}
    >
      <div className="mb-4 text-[12.5px] text-sage">
        Requested by {rq.requested_by_name ?? '—'} · {timeAgo(rq.created_at)}
        {rq.decided_by_name && <> · decided by {rq.decided_by_name}</>}
      </div>
      {rq.notes && <p className="mb-4 text-[13px] text-ink/85">{rq.notes}</p>}
      <div className="eyebrow mb-2">Requested items</div>
      <div className="space-y-1">
        {rq.lines.map((l) => (
          <div key={l.id} className="flex items-center justify-between rounded-lg bg-porcelain px-3 py-2 text-[13px]">
            <span>{l.item_name}</span>
            <span className="font-medium tabular-nums">{num(l.qty)} {l.unit}</span>
          </div>
        ))}
      </div>

      {fulfillOpen && (
        <Modal title="Fulfill from the store" subtitle="Moves stock between locations for every line." onClose={() => setFulfillOpen(false)} width="max-w-sm">
          <div className="grid grid-cols-2 gap-3">
            <Field label="From">
              <Select value={fromLoc} onChange={(e) => setFromLoc(e.target.value)}>
                {(locations ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </Select>
            </Field>
            <Field label="To">
              <Select value={toLoc} onChange={(e) => setToLoc(e.target.value)}>
                {(locations ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </Select>
            </Field>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setFulfillOpen(false)}>Back</Button>
            <Button variant="primary" disabled={!fromLoc || !toLoc || fromLoc === toLoc} busy={fulfill.isPending} onClick={() => fulfill.mutate()}>
              Move stock
            </Button>
          </div>
        </Modal>
      )}
      {convertOpen && (
        <Modal title="Convert to purchase order" onClose={() => setConvertOpen(false)} width="max-w-sm">
          <Field label="Vendor" required>
            <Select value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
              <option value="">Pick…</option>
              {(vendors ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </Select>
          </Field>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConvertOpen(false)}>Back</Button>
            <Button variant="primary" disabled={!vendorId} busy={convert.isPending} onClick={() => convert.mutate()}>Create draft PO</Button>
          </div>
        </Modal>
      )}
    </Drawer>
  );
}

// ---------- vendors ----------

function NewVendorModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const inv = useInvalidate();
  const [form, setForm] = useState({ name: '', contact_name: '', email: '', phone: '', terms: '' });
  const create = useMutation({
    mutationFn: () => post('/purchasing/vendors', form),
    onSuccess: () => { toast.success(`${form.name} added`); inv('vendors'); onClose(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });
  return (
    <Modal title="Add a vendor" onClose={onClose} width="max-w-md">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Company" required className="col-span-2"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus /></Field>
        <Field label="Contact"><Input value={form.contact_name} onChange={(e) => setForm({ ...form, contact_name: e.target.value })} /></Field>
        <Field label="Terms"><Input value={form.terms} onChange={(e) => setForm({ ...form, terms: e.target.value })} placeholder="Net 30" /></Field>
        <Field label="Email"><Input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
        <Field label="Phone"><Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!form.name.trim()} busy={create.isPending} onClick={() => create.mutate()}>Add vendor</Button>
      </div>
    </Modal>
  );
}

// ---------- page ----------

export default function Purchasing() {
  const { role } = useAuth();
  const canManage = ['owner', 'gm', 'inventory'].includes(role ?? '');
  const canRequest = ['owner', 'gm', 'hk_supervisor', 'maintenance', 'inventory'].includes(role ?? '');
  const [tab, setTab] = useState<'pos' | 'requisitions' | 'vendors'>(
    ['hk_supervisor', 'maintenance'].includes(role ?? '') ? 'requisitions' : 'pos',
  );
  const [openPO, setOpenPO] = useState<number | null>(null);
  const [openReq, setOpenReq] = useState<number | null>(null);
  const [showNewPO, setShowNewPO] = useState(false);
  const [showNewReq, setShowNewReq] = useState(false);
  const [showNewVendor, setShowNewVendor] = useState(false);

  const { data: pos, isLoading: posLoading } = useQuery({ queryKey: ['pos'], queryFn: () => api<PO[]>('/purchasing/pos') });
  const { data: reqs, isLoading: reqsLoading } = useQuery({ queryKey: ['requisitions'], queryFn: () => api<Requisition[]>('/purchasing/requisitions') });
  const { data: vendors, isLoading: vendorsLoading } = useQuery({ queryKey: ['vendors'], queryFn: () => api<Vendor[]>('/purchasing/vendors') });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {([['pos', 'Purchase orders'], ['requisitions', 'Requisitions'], ['vendors', 'Vendors']] as const).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={cx(
              'rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors',
              tab === key ? 'border-spruce bg-spruce text-paper' : 'border-line bg-paper text-sage hover:border-linedark hover:text-ink',
            )}
          >
            {label}
          </button>
        ))}
        <div className="ml-auto flex gap-2">
          {tab === 'pos' && canManage && <Button variant="primary" size="sm" onClick={() => setShowNewPO(true)}><Plus size={14} /> New PO</Button>}
          {tab === 'requisitions' && canRequest && <Button variant="primary" size="sm" onClick={() => setShowNewReq(true)}><Plus size={14} /> Request supplies</Button>}
          {tab === 'vendors' && canManage && <Button variant="primary" size="sm" onClick={() => setShowNewVendor(true)}><Plus size={14} /> Add vendor</Button>}
        </div>
      </div>

      {tab === 'pos' && (
        <Card>
          {posLoading ? <Spinner /> : (pos ?? []).length === 0 ? <EmptyState>No purchase orders yet.</EmptyState> : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-line text-left">
                    {['PO', 'Vendor', 'Status', 'Lines', 'Total', 'Expected', 'Raised by'].map((h) => (
                      <th key={h} className="eyebrow whitespace-nowrap px-4 py-2.5 font-semibold">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {(pos ?? []).map((po) => (
                    <tr key={po.id} onClick={() => setOpenPO(po.id)} className="cursor-pointer transition-colors hover:bg-porcelain/60">
                      <td className="px-4 py-2.5 font-mono text-[12.5px] font-medium">{po.po_number}</td>
                      <td className="px-4 py-2.5">{po.vendor_name}</td>
                      <td className="px-4 py-2.5"><Badge tone={PO_TONE[po.status]}>{PO_LABEL[po.status]}</Badge></td>
                      <td className="px-4 py-2.5 tabular-nums text-sage">{po.line_count}</td>
                      <td className="px-4 py-2.5 font-semibold tabular-nums">{money(po.total)}</td>
                      <td className="px-4 py-2.5 text-sage">{po.expected_date ? fmtDate(po.expected_date) : '—'}</td>
                      <td className="px-4 py-2.5 text-sage">{po.created_by_name ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === 'requisitions' && (
        <Card>
          {reqsLoading ? <Spinner /> : (reqs ?? []).length === 0 ? <EmptyState>No requisitions yet — departments request supplies here.</EmptyState> : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-line text-left">
                    {['Department', 'Requested by', 'Needed by', 'Items', 'Status', 'Decided by'].map((h) => (
                      <th key={h} className="eyebrow whitespace-nowrap px-4 py-2.5 font-semibold">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {(reqs ?? []).map((rq) => (
                    <tr key={rq.id} onClick={() => setOpenReq(rq.id)} className="cursor-pointer transition-colors hover:bg-porcelain/60">
                      <td className="px-4 py-2.5 font-medium">{rq.department}</td>
                      <td className="px-4 py-2.5 text-sage">{rq.requested_by_name ?? '—'}</td>
                      <td className="px-4 py-2.5 text-sage">{rq.needed_by ? fmtDate(rq.needed_by) : '—'}</td>
                      <td className="px-4 py-2.5 tabular-nums text-sage">{rq.line_count}</td>
                      <td className="px-4 py-2.5"><Badge tone={REQ_TONE[rq.status]}>{rq.status}</Badge></td>
                      <td className="px-4 py-2.5 text-sage">{rq.decided_by_name ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === 'vendors' && (
        vendorsLoading ? <Spinner /> : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {(vendors ?? []).map((v) => (
              <Card key={v.id} className="p-4">
                <div className="text-[14px] font-medium">{v.name}</div>
                <div className="mt-1 space-y-0.5 text-[12.5px] text-sage">
                  {v.contact_name && <div>{v.contact_name}</div>}
                  {v.email && <div>{v.email}</div>}
                  {v.phone && <div>{v.phone}</div>}
                </div>
                {v.terms && <Badge tone="neutral" className="mt-2.5">{v.terms}</Badge>}
              </Card>
            ))}
          </div>
        )
      )}

      {openPO !== null && <PODrawer id={openPO} onClose={() => setOpenPO(null)} />}
      {openReq !== null && <RequisitionDrawer id={openReq} onClose={() => setOpenReq(null)} />}
      {showNewPO && <NewPOModal onClose={() => setShowNewPO(false)} />}
      {showNewReq && <NewRequisitionModal onClose={() => setShowNewReq(false)} />}
      {showNewVendor && <NewVendorModal onClose={() => setShowNewVendor(false)} />}
    </div>
  );
}
