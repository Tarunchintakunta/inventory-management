import { useQuery } from '@tanstack/react-query';
import { api, fmtDate, money, num } from '../api';
import { Card, SectionHead, Spinner, cx } from '../ui';
import { Bars, HBars } from '../charts';

interface OccupancyReport {
  series: { date: string; occupied: number; total: number; pct: number; revenue: number; is_today: boolean }[];
  total_rooms: number;
}
interface HkReport {
  by_day: { date: string; completed: number; avg_minutes: number }[];
  inspections: { passed: number; failed: number };
  by_attendant: { name: string; completed: number; failed: number }[];
}
interface InvReport {
  valuation: { category: string; value: number; items: number }[];
  top_consumption: { name: string; unit: string; used: number; cost: number }[];
  waste_cost_30d: number;
}
interface PurchReport {
  spend_by_vendor_30d: { vendor: string; received_value: number; pos: number }[];
  open_pos: { status: string; n: number; value: number }[];
}

function Tile({ label, value, sub, warn }: { label: string; value: string; sub?: string; warn?: boolean }) {
  return (
    <Card className="px-4 py-3">
      <div className="eyebrow">{label}</div>
      <div className={cx('font-display mt-1 text-[24px] font-medium tabular-nums', warn ? 'text-dirty' : 'text-ink')}>{value}</div>
      {sub && <div className="mt-0.5 text-[11.5px] text-sage">{sub}</div>}
    </Card>
  );
}

export default function Reports() {
  const occupancy = useQuery({ queryKey: ['reports', 'occupancy'], queryFn: () => api<OccupancyReport>('/reports/occupancy?days=14') });
  const hk = useQuery({ queryKey: ['reports', 'housekeeping'], queryFn: () => api<HkReport>('/reports/housekeeping') });
  const invRep = useQuery({ queryKey: ['reports', 'inventory'], queryFn: () => api<InvReport>('/reports/inventory') });
  const purch = useQuery({ queryKey: ['reports', 'purchasing'], queryFn: () => api<PurchReport>('/reports/purchasing') });

  if (occupancy.isLoading || hk.isLoading || invRep.isLoading || purch.isLoading) {
    return <Spinner label="Adding up the week…" />;
  }
  const occ = occupancy.data!;
  const hkd = hk.data!;
  const inv = invRep.data!;
  const pd = purch.data!;

  const today = occ.series.find((d) => d.is_today);
  const past7 = occ.series.slice(0, 7);
  const avg7 = Math.round(past7.reduce((s, d) => s + d.pct, 0) / Math.max(past7.length, 1));
  const totalInspections = hkd.inspections.passed + hkd.inspections.failed;
  const passRate = totalInspections ? Math.round((hkd.inspections.passed / totalInspections) * 100) : 100;
  const stockValue = inv.valuation.reduce((s, v) => s + v.value, 0);
  const cleansWeek = hkd.by_day.reduce((s, d) => s + d.completed, 0);

  return (
    <div className="space-y-8">
      {/* Occupancy */}
      <section>
        <SectionHead hint="The house" title="Occupancy — last week and the two ahead" />
        <div className="grid gap-3 lg:grid-cols-4">
          <div className="grid grid-cols-1 gap-3">
            <Tile label="Tonight" value={`${today?.pct ?? 0}%`} sub={`${today?.occupied ?? 0} of ${occ.total_rooms} rooms`} />
            <Tile label="Past 7-day average" value={`${avg7}%`} />
            <Tile label="Room revenue tonight" value={money(today?.revenue ?? 0)} sub="booked rates, in-house + due" />
          </div>
          <Card className="p-4 lg:col-span-3">
            <Bars
              height={170}
              data={occ.series.map((d) => ({
                key: d.date,
                label: fmtDate(d.date, { day: 'numeric' }),
                value: d.occupied,
                highlight: d.is_today,
                tooltip: [fmtDate(d.date, { weekday: 'short', month: 'short', day: 'numeric' }), `${d.occupied} rooms · ${d.pct}%`, money(d.revenue)],
              }))}
            />
            <div className="mt-2 text-[11px] text-sage">Rooms occupied per night · today highlighted</div>
          </Card>
        </div>
      </section>

      {/* Housekeeping */}
      <section>
        <SectionHead hint="Rooms division" title="Housekeeping — the last 7 days" />
        <div className="grid gap-3 lg:grid-cols-4">
          <div className="grid grid-cols-1 gap-3">
            <Tile label="Cleans completed" value={String(cleansWeek)} />
            <Tile label="Inspection pass rate" value={`${passRate}%`} sub={`${hkd.inspections.failed} sent back`} warn={passRate < 90} />
          </div>
          <Card className="p-4 lg:col-span-2">
            <Bars
              height={140}
              data={hkd.by_day.map((d, i) => ({
                key: d.date,
                label: fmtDate(d.date, { weekday: 'short' }),
                value: d.completed,
                highlight: i === hkd.by_day.length - 1,
                tooltip: [fmtDate(d.date, { weekday: 'short', month: 'short', day: 'numeric' }), `${d.completed} cleans`, d.avg_minutes ? `${d.avg_minutes} min average` : 'no timing data'],
              }))}
            />
            <div className="mt-2 text-[11px] text-sage">Rooms turned per day</div>
          </Card>
          <Card className="p-4">
            <div className="eyebrow mb-2.5">By attendant</div>
            <div className="space-y-2.5">
              {hkd.by_attendant.map((a) => (
                <div key={a.name} className="flex items-center justify-between text-[13px]">
                  <span>{a.name}</span>
                  <span className="tabular-nums text-sage">
                    <span className="font-semibold text-ink">{a.completed}</span> cleaned
                    {a.failed > 0 && <span className="text-ooo"> · {a.failed} redo</span>}
                  </span>
                </div>
              ))}
              {hkd.by_attendant.length === 0 && <div className="text-[12.5px] text-sage">No completed cleans this week.</div>}
            </div>
          </Card>
        </div>
      </section>

      {/* Inventory */}
      <section>
        <SectionHead hint="Storeroom" title="Inventory — value and burn" />
        <div className="grid gap-3 lg:grid-cols-3">
          <Card className="p-4">
            <div className="mb-3 flex items-baseline justify-between">
              <span className="eyebrow">Stock value by category</span>
              <span className="font-display text-[17px] font-medium tabular-nums">{money(Math.round(stockValue))}</span>
            </div>
            <HBars
              data={inv.valuation.map((v) => ({ key: v.category, label: v.category, value: v.value, sub: `${v.items} items` }))}
              formatValue={(v) => money(Math.round(v))}
            />
          </Card>
          <Card className="p-4">
            <div className="eyebrow mb-3">Top consumption — 30 days</div>
            <div className="space-y-2">
              {inv.top_consumption.slice(0, 8).map((c) => (
                <div key={c.name} className="flex items-center justify-between gap-2 text-[13px]">
                  <span className="min-w-0 truncate">{c.name}</span>
                  <span className="shrink-0 tabular-nums text-sage">{num(c.used)} {c.unit} · <span className="font-semibold text-ink">{money(c.cost)}</span></span>
                </div>
              ))}
            </div>
          </Card>
          <div className="grid grid-cols-1 gap-3">
            <Tile label="Waste written off — 30 days" value={money(inv.waste_cost_30d)} warn={inv.waste_cost_30d > 50} sub="breakage, expiry, loss" />
            <Tile label="Categories tracked" value={String(inv.valuation.length)} />
          </div>
        </div>
      </section>

      {/* Purchasing */}
      <section>
        <SectionHead hint="Buying" title="Purchasing — 30-day spend" />
        <div className="grid gap-3 lg:grid-cols-3">
          <Card className="p-4 lg:col-span-2">
            <div className="eyebrow mb-3">Received value by vendor</div>
            {pd.spend_by_vendor_30d.length === 0
              ? <div className="text-[12.5px] text-sage">No deliveries received in the window.</div>
              : (
                <HBars
                  data={pd.spend_by_vendor_30d.map((v) => ({ key: v.vendor, label: v.vendor, value: v.received_value, sub: `${v.pos} POs` }))}
                  formatValue={(v) => money(Math.round(v))}
                />
              )}
          </Card>
          <Card className="p-4">
            <div className="eyebrow mb-3">Open commitments</div>
            <div className="space-y-2">
              {pd.open_pos.map((o) => (
                <div key={o.status} className="flex items-center justify-between text-[13px]">
                  <span className="capitalize">{o.status.replace('_', ' ')}</span>
                  <span className="tabular-nums text-sage">{o.n} · <span className="font-semibold text-ink">{money(o.value)}</span></span>
                </div>
              ))}
              {pd.open_pos.length === 0 && <div className="text-[12.5px] text-sage">Nothing open.</div>}
            </div>
          </Card>
        </div>
      </section>
    </div>
  );
}
