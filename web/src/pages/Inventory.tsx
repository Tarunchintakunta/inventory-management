import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, ClipboardCheck, PackagePlus, Pencil, Search, ShoppingCart, TriangleAlert } from 'lucide-react';
import { api, money, num, patch, post, timeAgo } from '../api';
import { errMsg, useInvalidate } from '../hooks';
import { useAuth } from '../auth';
import {
  Badge, Button, Card, Drawer, EmptyState, Field, Input, Modal, Select, Spinner, Textarea, cx, useToast,
} from '../ui';

export interface Item {
  id: number;
  name: string;
  sku: string;
  unit: string;
  category: string;
  category_id: number;
  cost_per_unit: number;
  par_level: number;
  reorder_point: number;
  reorder_qty: number;
  vendor_name: string | null;
  on_hand: number;
  low: boolean;
  suggested_order: number;
}

interface Location { id: number; name: string; kind: string }

const MOVE_TYPES = [
  { key: 'receive', label: 'Receive', hint: 'Delivery or found stock — adds to a location' },
  { key: 'consume', label: 'Consume', hint: 'Used in operations — subtracts' },
  { key: 'waste', label: 'Waste', hint: 'Broken, expired, written off — subtracts' },
  { key: 'adjust', label: 'Adjust', hint: 'Correction with a signed quantity (+/-)' },
  { key: 'count', label: 'Count', hint: 'Cycle count — sets the absolute quantity' },
];

function MovementModal({ item, locations, initialType, onClose }: {
  item: Item; locations: Location[]; initialType: string; onClose: () => void;
}) {
  const { role } = useAuth();
  const toast = useToast();
  const inv = useInvalidate();
  const canFull = ['owner', 'gm', 'inventory'].includes(role ?? '');
  const types = canFull ? MOVE_TYPES : MOVE_TYPES.filter((t) => ['consume', 'waste'].includes(t.key));
  const [form, setForm] = useState({ type: initialType, location_id: locations[0]?.id ?? 0, qty: '', reason: '' });
  const meta = MOVE_TYPES.find((t) => t.key === form.type);

  const record = useMutation({
    mutationFn: () => post('/inventory/movements', {
      item_id: item.id,
      location_id: Number(form.location_id),
      type: form.type,
      qty: Number(form.qty),
      reason: form.reason,
    }),
    onSuccess: () => { toast.success(`${meta?.label} recorded for ${item.name}`); inv('items', 'item', 'overview', 'reports'); onClose(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });

  const reasonRequired = form.type === 'adjust';
  const qtyLabel = form.type === 'count' ? 'Counted quantity' : form.type === 'adjust' ? 'Change (+/-)' : 'Quantity';

  return (
    <Modal title={`Record a movement — ${item.name}`} subtitle={`${num(item.on_hand)} ${item.unit} on hand across locations`} onClose={onClose} width="max-w-md">
      <div className="space-y-3.5">
        <Field label="Type">
          <Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
            {types.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
          </Select>
          {meta && <p className="mt-1 text-[11.5px] text-sage">{meta.hint}</p>}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Location">
            <Select value={form.location_id} onChange={(e) => setForm({ ...form, location_id: Number(e.target.value) })}>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select>
          </Field>
          <Field label={`${qtyLabel} (${item.unit})`} required>
            <Input
              type="number"
              step="any"
              value={form.qty}
              onChange={(e) => setForm({ ...form, qty: e.target.value })}
              placeholder={form.type === 'adjust' ? 'e.g. -3' : 'e.g. 24'}
            />
          </Field>
        </div>
        <Field label={reasonRequired ? 'Reason (required for adjustments)' : 'Reason'} required={reasonRequired}>
          <Textarea value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="e.g. Broken in transit" />
        </Field>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          busy={record.isPending}
          disabled={form.qty === '' || Number.isNaN(Number(form.qty)) || (reasonRequired && !form.reason.trim())}
          onClick={() => record.mutate()}
        >
          Record {meta?.label.toLowerCase()}
        </Button>
      </div>
    </Modal>
  );
}

function TransferModal({ item, locations, onClose }: { item: Item; locations: Location[]; onClose: () => void }) {
  const toast = useToast();
  const inv = useInvalidate();
  const [form, setForm] = useState({
    from_location_id: locations[0]?.id ?? 0,
    to_location_id: locations[1]?.id ?? 0,
    qty: '', reason: '',
  });
  const transfer = useMutation({
    mutationFn: () => post('/inventory/transfers', { item_id: item.id, ...form, qty: Number(form.qty) }),
    onSuccess: () => { toast.success('Transfer recorded'); inv('items', 'item'); onClose(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });
  return (
    <Modal title={`Transfer — ${item.name}`} onClose={onClose} width="max-w-md">
      <div className="grid grid-cols-2 gap-3">
        <Field label="From">
          <Select value={form.from_location_id} onChange={(e) => setForm({ ...form, from_location_id: Number(e.target.value) })}>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </Select>
        </Field>
        <Field label="To">
          <Select value={form.to_location_id} onChange={(e) => setForm({ ...form, to_location_id: Number(e.target.value) })}>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </Select>
        </Field>
        <Field label={`Quantity (${item.unit})`} required>
          <Input type="number" step="any" min={0} value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} />
        </Field>
        <Field label="Reason">
          <Input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="e.g. Pantry top-up" />
        </Field>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          busy={transfer.isPending}
          disabled={!Number(form.qty) || form.from_location_id === form.to_location_id}
          onClick={() => transfer.mutate()}
        >
          Move stock
        </Button>
      </div>
    </Modal>
  );
}

/** One click: low stock → draft POs grouped by preferred vendor. */
function ReorderModal({ items, onClose }: { items: Item[]; onClose: () => void }) {
  const toast = useToast();
  const inv = useInvalidate();
  const low = items.filter((i) => i.low);
  const withVendor = low.filter((i) => i.vendor_name);
  const skipped = low.filter((i) => !i.vendor_name);
  const byVendor = useMemo(() => {
    const map = new Map<string, Item[]>();
    for (const i of withVendor) {
      if (!map.has(i.vendor_name!)) map.set(i.vendor_name!, []);
      map.get(i.vendor_name!)!.push(i);
    }
    return [...map.entries()];
  }, [withVendor]);

  const draft = useMutation({
    mutationFn: () => post<{ created: { po_number: string; vendor_name: string; total: number }[]; skipped: { name: string }[] }>(
      '/purchasing/reorder-draft',
    ),
    onSuccess: (d) => {
      toast.success(d.created.length
        ? `${d.created.length} draft ${d.created.length === 1 ? 'PO' : 'POs'} created — review in Purchasing`
        : 'No POs created — low items are missing vendors');
      inv('pos', 'items');
      onClose();
    },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });

  return (
    <Modal
      title="Draft reorder purchase orders"
      subtitle="One draft per preferred vendor, at suggested quantities. Nothing is sent until you submit and approve."
      onClose={onClose}
      width="max-w-lg"
    >
      {byVendor.length === 0 ? (
        <p className="text-[13px] text-sage">Every low item is missing a preferred vendor — set vendors on the items first.</p>
      ) : (
        <div className="space-y-3">
          {byVendor.map(([vendor, list]) => (
            <div key={vendor} className="rounded-lg border border-line px-3 py-2.5">
              <div className="mb-1.5 flex items-center justify-between text-[13px] font-medium">
                {vendor}
                <span className="tabular-nums text-sage font-normal">
                  {money(list.reduce((s, i) => s + i.suggested_order * i.cost_per_unit, 0))}
                </span>
              </div>
              {list.map((i) => (
                <div key={i.id} className="flex items-center justify-between text-[12.5px] text-ink/80">
                  <span>{i.name}</span>
                  <span className="tabular-nums">{num(i.suggested_order)} {i.unit} · {num(i.on_hand)} left</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {skipped.length > 0 && (
        <p className="mt-3 text-[12px] text-dirty">
          No preferred vendor (will be skipped): {skipped.map((i) => i.name).join(', ')}
        </p>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Not now</Button>
        <Button variant="primary" disabled={byVendor.length === 0} busy={draft.isPending} onClick={() => draft.mutate()}>
          Create {byVendor.length || ''} draft {byVendor.length === 1 ? 'PO' : 'POs'}
        </Button>
      </div>
    </Modal>
  );
}

/** Guided cycle count for one location — only variances move stock. */
function CountModal({ locations, onClose }: { locations: Location[]; onClose: () => void }) {
  const toast = useToast();
  const inv = useInvalidate();
  const [locationId, setLocationId] = useState(locations[0]?.id ?? 0);
  const [counts, setCounts] = useState<Record<number, string>>({});

  const { data: rows, isLoading } = useQuery({
    queryKey: ['location-stock', locationId],
    queryFn: () => api<{ item_id: number; qty: number; name: string; sku: string; unit: string }[]>(
      `/inventory/locations/${locationId}/stock`,
    ),
    enabled: !!locationId,
  });

  const entered = Object.entries(counts).filter(([, v]) => v !== '' && !Number.isNaN(Number(v)));

  const submit = useMutation({
    mutationFn: () => post<{ counted: number; variances: { name: string; delta: number }[] }>('/inventory/counts', {
      location_id: locationId,
      lines: entered.map(([itemId, v]) => ({ item_id: Number(itemId), counted_qty: Number(v) })),
    }),
    onSuccess: (d) => {
      toast.success(d.variances.length === 0
        ? `Counted ${d.counted} items — everything matched`
        : `Counted ${d.counted} items — ${d.variances.length} variance${d.variances.length === 1 ? '' : 's'} posted`);
      inv('items', 'item', 'location-stock', 'reports', 'overview');
      onClose();
    },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });

  return (
    <Modal
      title="Cycle count"
      subtitle="Enter what you physically see. Blank lines are skipped; only differences post as count movements."
      onClose={onClose}
      width="max-w-lg"
    >
      <Field label="Location">
        <Select value={locationId} onChange={(e) => { setLocationId(Number(e.target.value)); setCounts({}); }}>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </Select>
      </Field>
      <div className="mt-3 max-h-[46vh] space-y-1.5 overflow-y-auto pr-1">
        {isLoading && <Spinner />}
        {(rows ?? []).map((r) => (
          <div key={r.item_id} className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px]">{r.name}</div>
              <div className="text-[11px] text-sage">expected <span className="tabular-nums font-medium">{num(r.qty)}</span> {r.unit}</div>
            </div>
            <Input
              type="number"
              min={0}
              step="any"
              placeholder="counted"
              className="!h-8 !w-28 shrink-0 text-[12.5px]"
              value={counts[r.item_id] ?? ''}
              onChange={(e) => setCounts({ ...counts, [r.item_id]: e.target.value })}
            />
          </div>
        ))}
        {!isLoading && (rows ?? []).length === 0 && (
          <p className="py-4 text-center text-[12.5px] text-sage">Nothing is shelved at this location yet.</p>
        )}
      </div>
      <div className="mt-4 flex items-center justify-between">
        <span className="text-[12px] text-sage">{entered.length} of {(rows ?? []).length} lines entered</span>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={entered.length === 0} busy={submit.isPending} onClick={() => submit.mutate()}>
            <ClipboardCheck size={14} /> Post count
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function EditItemModal({ item, onClose }: { item: Item; onClose: () => void }) {
  const toast = useToast();
  const inv = useInvalidate();
  const { data: vendors } = useQuery({ queryKey: ['vendors'], queryFn: () => api<{ id: number; name: string }[]>('/purchasing/vendors') });
  const [form, setForm] = useState({
    name: item.name,
    unit: item.unit,
    cost_per_unit: String(item.cost_per_unit),
    par_level: String(item.par_level),
    reorder_point: String(item.reorder_point),
    reorder_qty: String(item.reorder_qty),
  });
  const [vendorId, setVendorId] = useState<string | null>(null);
  useEffect(() => {
    if (vendors && vendorId === null) {
      const match = vendors.find((v) => v.name === item.vendor_name);
      setVendorId(match ? String(match.id) : '');
    }
  }, [vendors, vendorId, item.vendor_name]);

  const save = useMutation({
    mutationFn: () => patch(`/inventory/items/${item.id}`, {
      name: form.name,
      unit: form.unit,
      cost_per_unit: Number(form.cost_per_unit),
      par_level: Number(form.par_level),
      reorder_point: Number(form.reorder_point),
      reorder_qty: Number(form.reorder_qty),
      vendor_id: vendorId ? Number(vendorId) : null,
    }),
    onSuccess: () => { toast.success('Item updated'); inv('items', 'item'); onClose(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });

  return (
    <Modal title={`Edit — ${item.name}`} subtitle={<span className="font-mono text-[11.5px]">{item.sku}</span>} onClose={onClose} width="max-w-md">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name" className="col-span-2"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="Unit"><Input value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} /></Field>
        <Field label="Unit cost ($)"><Input type="number" step="any" min={0} value={form.cost_per_unit} onChange={(e) => setForm({ ...form, cost_per_unit: e.target.value })} /></Field>
        <Field label="Par level"><Input type="number" step="any" min={0} value={form.par_level} onChange={(e) => setForm({ ...form, par_level: e.target.value })} /></Field>
        <Field label="Reorder point"><Input type="number" step="any" min={0} value={form.reorder_point} onChange={(e) => setForm({ ...form, reorder_point: e.target.value })} /></Field>
        <Field label="Reorder qty"><Input type="number" step="any" min={0} value={form.reorder_qty} onChange={(e) => setForm({ ...form, reorder_qty: e.target.value })} /></Field>
        <Field label="Preferred vendor">
          <Select value={vendorId ?? ''} onChange={(e) => setVendorId(e.target.value)}>
            <option value="">None</option>
            {(vendors ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </Select>
        </Field>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!form.name.trim()} busy={save.isPending} onClick={() => save.mutate()}>Save changes</Button>
      </div>
    </Modal>
  );
}

function ItemDrawer({ itemId, onClose }: { itemId: number; onClose: () => void }) {
  const { role } = useAuth();
  const [moveModal, setMoveModal] = useState<string | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const canMove = ['owner', 'gm', 'inventory', 'hk_supervisor', 'maintenance'].includes(role ?? '');
  const canFull = ['owner', 'gm', 'inventory'].includes(role ?? '');

  const { data, isLoading } = useQuery({
    queryKey: ['item', itemId],
    queryFn: () => api<{
      item: Item;
      stock: { location_id: number; location: string; qty: number }[];
      movements: { id: number; delta: number; type: string; reason: string; location: string; by_name: string | null; created_at: string }[];
    }>(`/inventory/items/${itemId}`),
  });
  const { data: locations } = useQuery({ queryKey: ['locations'], queryFn: () => api<Location[]>('/inventory/locations') });

  if (isLoading || !data) return <Drawer title="Item" onClose={onClose}><Spinner /></Drawer>;
  const { item, stock, movements } = data;

  return (
    <Drawer
      title={item.name}
      subtitle={(
        <span className="flex items-center gap-2">
          <span className="font-mono text-[11.5px]">{item.sku}</span>
          <Badge tone="neutral">{item.category}</Badge>
          {item.low && <Badge tone="dirty"><TriangleAlert size={11} /> low stock</Badge>}
        </span>
      )}
      onClose={onClose}
      footer={canMove && locations ? (
        <div className="flex flex-wrap gap-2">
          {canFull && <Button size="sm" variant="primary" onClick={() => setMoveModal('receive')}>Receive</Button>}
          <Button size="sm" onClick={() => setMoveModal('consume')}>Consume</Button>
          <Button size="sm" onClick={() => setMoveModal('waste')}>Waste</Button>
          {canFull && <Button size="sm" onClick={() => setMoveModal('adjust')}>Adjust</Button>}
          {canFull && <Button size="sm" onClick={() => setMoveModal('count')}>Count</Button>}
          {canFull && <Button size="sm" variant="ghost" onClick={() => setTransferOpen(true)}><ArrowLeftRight size={13} /> Transfer</Button>}
          {canFull && <Button size="sm" variant="ghost" onClick={() => setEditOpen(true)}><Pencil size={13} /> Edit</Button>}
        </div>
      ) : undefined}
    >
      <div className="mb-4 grid grid-cols-3 gap-2.5">
        <Card className="px-3 py-2.5">
          <div className="eyebrow">On hand</div>
          <div className={cx('font-display mt-0.5 text-[20px] font-medium tabular-nums', item.low && 'text-dirty')}>
            {num(item.on_hand)}<span className="text-[12px] text-sage font-sans"> {item.unit}</span>
          </div>
        </Card>
        <Card className="px-3 py-2.5">
          <div className="eyebrow">Par / reorder</div>
          <div className="font-display mt-0.5 text-[20px] font-medium tabular-nums">{num(item.par_level)}<span className="text-[12px] text-sage font-sans"> / {num(item.reorder_point)}</span></div>
        </Card>
        <Card className="px-3 py-2.5">
          <div className="eyebrow">Unit cost</div>
          <div className="font-display mt-0.5 text-[20px] font-medium tabular-nums">{money(item.cost_per_unit)}</div>
        </Card>
      </div>

      {item.low && (
        <div className="mb-4 rounded-lg border border-dirty/30 bg-dirty/8 px-3 py-2.5 text-[12.5px] text-dirty">
          Below reorder point — suggest ordering <strong>{num(item.suggested_order)} {item.unit}</strong>
          {item.vendor_name ? ` from ${item.vendor_name}` : ''}.
        </div>
      )}

      <section className="mb-5">
        <div className="eyebrow mb-2">Where it lives</div>
        <div className="space-y-1">
          {stock.filter((s) => s.qty > 0).map((s) => (
            <div key={s.location_id} className="flex items-center justify-between rounded-lg bg-porcelain px-3 py-2 text-[13px]">
              <span>{s.location}</span>
              <span className="font-medium tabular-nums">{num(s.qty)} {item.unit}</span>
            </div>
          ))}
          {stock.filter((s) => s.qty > 0).length === 0 && <div className="text-[12.5px] text-sage">Nothing on the shelves.</div>}
        </div>
      </section>

      <section>
        <div className="eyebrow mb-2">Recent movements</div>
        <div className="space-y-1.5">
          {movements.slice(0, 15).map((m) => (
            <div key={m.id} className="flex items-center gap-2.5 text-[12.5px]">
              <span className={cx('w-14 shrink-0 text-right font-semibold tabular-nums', m.delta > 0 ? 'text-ready' : 'text-ooo')}>
                {m.delta > 0 ? '+' : ''}{num(m.delta)}
              </span>
              <span className="min-w-0 flex-1 truncate text-ink/75 capitalize">
                {m.type} · {m.location}{m.reason ? ` — ${m.reason}` : ''}
              </span>
              <span className="shrink-0 text-[11px] text-sage">{timeAgo(m.created_at)}</span>
            </div>
          ))}
        </div>
      </section>

      {moveModal && locations && (
        <MovementModal item={item} locations={locations} initialType={moveModal} onClose={() => setMoveModal(null)} />
      )}
      {transferOpen && locations && (
        <TransferModal item={item} locations={locations} onClose={() => setTransferOpen(false)} />
      )}
      {editOpen && <EditItemModal item={item} onClose={() => setEditOpen(false)} />}
    </Drawer>
  );
}

function NewItemModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const inv = useInvalidate();
  const { data: cats } = useQuery({ queryKey: ['categories'], queryFn: () => api<{ id: number; name: string }[]>('/inventory/categories') });
  const { data: vendors } = useQuery({ queryKey: ['vendors'], queryFn: () => api<{ id: number; name: string }[]>('/purchasing/vendors') });
  const [form, setForm] = useState({
    name: '', sku: '', unit: 'each', category_id: '', vendor_id: '',
    cost_per_unit: '0', par_level: '0', reorder_point: '0', reorder_qty: '0',
  });
  const create = useMutation({
    mutationFn: () => post('/inventory/items', { ...form, category_id: Number(form.category_id), vendor_id: form.vendor_id ? Number(form.vendor_id) : null }),
    onSuccess: () => { toast.success(`${form.name} added to the catalog`); inv('items'); onClose(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });
  return (
    <Modal title="Add an item" onClose={onClose} width="max-w-md">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name" required className="col-span-2"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus /></Field>
        <Field label="SKU" required><Input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} placeholder="e.g. AME-011" /></Field>
        <Field label="Unit"><Input value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} placeholder="each, kg, roll…" /></Field>
        <Field label="Category" required>
          <Select value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
            <option value="">Pick…</option>
            {(cats ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Preferred vendor">
          <Select value={form.vendor_id} onChange={(e) => setForm({ ...form, vendor_id: e.target.value })}>
            <option value="">None</option>
            {(vendors ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </Select>
        </Field>
        <Field label="Unit cost ($)"><Input type="number" step="any" value={form.cost_per_unit} onChange={(e) => setForm({ ...form, cost_per_unit: e.target.value })} /></Field>
        <Field label="Par level"><Input type="number" step="any" value={form.par_level} onChange={(e) => setForm({ ...form, par_level: e.target.value })} /></Field>
        <Field label="Reorder point"><Input type="number" step="any" value={form.reorder_point} onChange={(e) => setForm({ ...form, reorder_point: e.target.value })} /></Field>
        <Field label="Reorder qty"><Input type="number" step="any" value={form.reorder_qty} onChange={(e) => setForm({ ...form, reorder_qty: e.target.value })} /></Field>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={create.isPending} disabled={!form.name.trim() || !form.sku.trim() || !form.category_id} onClick={() => create.mutate()}>
          Add item
        </Button>
      </div>
    </Modal>
  );
}

export default function Inventory() {
  const { role } = useAuth();
  const [params] = useSearchParams();
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [lowOnly, setLowOnly] = useState(params.get('low') === '1');
  const [openItem, setOpenItem] = useState<number | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [showReorder, setShowReorder] = useState(false);
  const [showCount, setShowCount] = useState(false);
  const canManage = ['owner', 'gm', 'inventory'].includes(role ?? '');

  useEffect(() => { setLowOnly(params.get('low') === '1'); }, [params]);

  const { data: items, isLoading } = useQuery({
    queryKey: ['items'],
    queryFn: () => api<Item[]>('/inventory/items'),
  });
  const { data: locations } = useQuery({
    queryKey: ['locations'],
    queryFn: () => api<Location[]>('/inventory/locations'),
    enabled: canManage,
  });

  const cats = useMemo(() => [...new Set((items ?? []).map((i) => i.category))].sort(), [items]);
  const filtered = (items ?? []).filter((i) =>
    (!lowOnly || i.low)
    && (!category || i.category === category)
    && (!q || i.name.toLowerCase().includes(q.toLowerCase()) || i.sku.toLowerCase().includes(q.toLowerCase())));

  const lowCount = (items ?? []).filter((i) => i.low).length;
  const value = (items ?? []).reduce((s, i) => s + i.on_hand * i.cost_per_unit, 0);

  if (isLoading) return <Spinner label="Counting the shelves…" />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sage" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or SKU…" className="!h-8 w-52 pl-8 text-[12.5px]" />
        </div>
        <Select value={category} onChange={(e) => setCategory(e.target.value)} className="!h-8 !w-auto text-[12.5px]">
          <option value="">All categories</option>
          {cats.map((c) => <option key={c}>{c}</option>)}
        </Select>
        <button
          onClick={() => setLowOnly(!lowOnly)}
          className={cx(
            'flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px] font-medium transition-colors',
            lowOnly ? 'border-dirty bg-dirty text-paper' : 'border-line bg-paper text-sage hover:border-linedark',
          )}
        >
          <TriangleAlert size={13} /> Low stock · {lowCount}
        </button>
        <div className="ml-auto flex items-center gap-2">
          <span className="mr-1 text-[12.5px] text-sage">Stock value {money(Math.round(value))}</span>
          {canManage && lowCount > 0 && (
            <Button size="sm" variant="brass" onClick={() => setShowReorder(true)}>
              <ShoppingCart size={14} /> Draft reorder POs
            </Button>
          )}
          {canManage && (
            <Button size="sm" onClick={() => setShowCount(true)}><ClipboardCheck size={14} /> Count</Button>
          )}
          {canManage && <Button variant="primary" size="sm" onClick={() => setShowNew(true)}><PackagePlus size={14} /> Add item</Button>}
        </div>
      </div>

      <Card>
        {filtered.length === 0 ? <EmptyState>No items match.</EmptyState> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-line text-left">
                  {['Item', 'Category', 'On hand', 'Par / reorder', 'Status', 'Vendor', 'Unit cost'].map((h) => (
                    <th key={h} className="eyebrow whitespace-nowrap px-4 py-2.5 font-semibold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filtered.map((i) => (
                  <tr key={i.id} onClick={() => setOpenItem(i.id)} className="cursor-pointer transition-colors hover:bg-porcelain/60">
                    <td className="px-4 py-2.5">
                      <div className="font-medium">{i.name}</div>
                      <div className="font-mono text-[11px] text-sage">{i.sku}</div>
                    </td>
                    <td className="px-4 py-2.5 text-sage">{i.category}</td>
                    <td className={cx('px-4 py-2.5 font-semibold tabular-nums', i.low && 'text-dirty')}>
                      {num(i.on_hand)} <span className="font-normal text-sage">{i.unit}</span>
                    </td>
                    <td className="px-4 py-2.5 tabular-nums text-sage">{num(i.par_level)} / {num(i.reorder_point)}</td>
                    <td className="px-4 py-2.5">
                      {i.low
                        ? <Badge tone="dirty"><TriangleAlert size={11} /> order {num(i.suggested_order)}</Badge>
                        : <Badge tone="ready">stocked</Badge>}
                    </td>
                    <td className="px-4 py-2.5 text-sage">{i.vendor_name ?? '—'}</td>
                    <td className="px-4 py-2.5 tabular-nums">{money(i.cost_per_unit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {openItem !== null && <ItemDrawer itemId={openItem} onClose={() => setOpenItem(null)} />}
      {showNew && <NewItemModal onClose={() => setShowNew(false)} />}
      {showReorder && items && <ReorderModal items={items} onClose={() => setShowReorder(false)} />}
      {showCount && locations && locations.length > 0 && <CountModal locations={locations} onClose={() => setShowCount(false)} />}
    </div>
  );
}
