import { useState } from 'react';
import { cx } from './ui';

/**
 * Chart marks follow the dataviz spec: thin bars with 4px rounded data-ends,
 * single-hue magnitude encoding, recessive axes, hover tooltips, selective
 * direct labels (today / max only) — never a number on every mark.
 */

export interface BarDatum {
  key: string;
  label: string;      // x-axis tick
  value: number;
  highlight?: boolean;
  tooltip: string[];
}

export function Bars({ data, height = 150, formatValue }: {
  data: BarDatum[]; height?: number; formatValue?: (v: number) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(...data.map((d) => d.value), 1);
  const fmt = formatValue ?? ((v: number) => String(v));

  return (
    <div className="relative">
      {hover !== null && data[hover] && (
        <div
          className="pointer-events-none absolute -top-1 z-10 -translate-x-1/2 -translate-y-full rounded-lg bg-spruce px-2.5 py-1.5 text-[11.5px] text-paper shadow-pop whitespace-nowrap"
          style={{ left: `${((hover + 0.5) / data.length) * 100}%` }}
        >
          {data[hover].tooltip.map((line, i) => (
            <div key={i} className={i === 0 ? 'font-semibold' : 'text-paper/75'}>{line}</div>
          ))}
        </div>
      )}
      <div className="flex items-end gap-[3px]" style={{ height }}>
        {data.map((d, i) => (
          <div
            key={d.key}
            className="group relative flex h-full flex-1 cursor-default flex-col justify-end"
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
          >
            {(d.highlight || d.value === max) && d.value > 0 && (
              <span className="mb-1 text-center text-[10px] font-semibold tabular-nums text-ink">{fmt(d.value)}</span>
            )}
            <div
              className={cx(
                'w-full rounded-t-[4px] transition-colors',
                d.highlight ? 'bg-viridian' : 'bg-viridian/45 group-hover:bg-viridian/70',
              )}
              style={{ height: `${Math.max((d.value / max) * 100, d.value > 0 ? 3 : 0)}%` }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-[3px] border-t border-line pt-1">
        {data.map((d, i) => (
          <div key={d.key} className={cx('flex-1 text-center text-[10px] tabular-nums', d.highlight ? 'font-semibold text-ink' : 'text-sage')}>
            {data.length > 10 && i % 2 === 1 && !d.highlight ? '' : d.label}
          </div>
        ))}
      </div>
    </div>
  );
}

export function HBars({ data, formatValue }: {
  data: { key: string; label: string; value: number; sub?: string }[];
  formatValue?: (v: number) => string;
}) {
  const max = Math.max(...data.map((d) => d.value), 1);
  const fmt = formatValue ?? ((v: number) => String(v));
  return (
    <div className="space-y-2.5">
      {data.map((d) => (
        <div key={d.key}>
          <div className="mb-1 flex items-baseline justify-between gap-2 text-[12.5px]">
            <span className="truncate">{d.label}{d.sub && <span className="text-sage"> · {d.sub}</span>}</span>
            <span className="shrink-0 font-semibold tabular-nums">{fmt(d.value)}</span>
          </div>
          <div className="h-[7px] w-full overflow-hidden rounded-full bg-ink/6">
            <div className="h-full rounded-full bg-viridian/70" style={{ width: `${(d.value / max) * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}
