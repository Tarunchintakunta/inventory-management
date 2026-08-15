import {
  createContext, useCallback, useContext, useEffect, useRef, useState,
  type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode,
  type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, CircleAlert, Loader2, X } from 'lucide-react';

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

// ---------- buttons ----------

type ButtonVariant = 'primary' | 'quiet' | 'danger' | 'ghost' | 'brass';
const BTN: Record<ButtonVariant, string> = {
  primary: 'bg-viridian text-paper hover:bg-viridian2 border border-viridian shadow-[inset_0_1px_0_rgb(255_255_255/0.12)]',
  quiet: 'bg-paper text-ink border border-linedark hover:border-sage hover:bg-porcelain',
  danger: 'bg-ooo text-paper border border-ooo hover:brightness-95',
  ghost: 'bg-transparent text-sage hover:text-ink hover:bg-ink/5 border border-transparent',
  brass: 'bg-brass text-paper border border-brass hover:brightness-95',
};

export function Button({
  variant = 'quiet', size = 'md', busy, className, children, disabled, ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: 'sm' | 'md'; busy?: boolean }) {
  return (
    <button
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-all duration-150 select-none',
        'disabled:opacity-45 disabled:pointer-events-none active:translate-y-px',
        size === 'sm' ? 'h-7 px-2.5 text-[12.5px]' : 'h-9 px-3.5 text-[13.5px]',
        BTN[variant], className,
      )}
      disabled={disabled || busy}
      {...rest}
    >
      {busy && <Loader2 size={14} className="animate-spin" />}
      {children}
    </button>
  );
}

// ---------- badges & status ----------

export type Tone = 'neutral' | 'occupied' | 'ready' | 'clean' | 'dirty' | 'ooo' | 'brass' | 'ink' | 'blue';
const TONES: Record<Tone, string> = {
  neutral: 'bg-ink/5 text-sage border-transparent',
  occupied: 'bg-occupied/10 text-occupied border-occupied/25',
  blue: 'bg-occupied/10 text-occupied border-occupied/25',
  ready: 'bg-ready/10 text-ready border-ready/25',
  clean: 'bg-paper text-ready border-ready/40',
  dirty: 'bg-dirty/10 text-dirty border-dirty/30',
  ooo: 'bg-ooo/10 text-ooo border-ooo/25',
  brass: 'bg-brass/12 text-brass border-brass/30',
  ink: 'bg-spruce text-paper border-spruce',
};

export function Badge({ tone = 'neutral', className, children }: { tone?: Tone; className?: string; children: ReactNode }) {
  return (
    <span className={cx(
      'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11.5px] font-medium whitespace-nowrap',
      TONES[tone], className,
    )}
    >
      {children}
    </span>
  );
}

export function Dot({ tone, className }: { tone: Tone; className?: string }) {
  const map: Record<Tone, string> = {
    neutral: 'bg-sage', occupied: 'bg-occupied', blue: 'bg-occupied', ready: 'bg-ready',
    clean: 'bg-ready/50', dirty: 'bg-dirty', ooo: 'bg-ooo', brass: 'bg-brass', ink: 'bg-spruce',
  };
  return <span className={cx('inline-block size-2 rounded-full shrink-0', map[tone], className)} />;
}

// ---------- surfaces ----------

export function Card({ className, children, onClick }: { className?: string; children: ReactNode; onClick?: () => void }) {
  return (
    <div
      onClick={onClick}
      className={cx(
        'rounded-xl border border-line bg-paper',
        onClick && 'cursor-pointer transition-all duration-150 hover:shadow-lift hover:border-linedark',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function SectionHead({ title, hint, action }: { title: ReactNode; hint?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-3 mb-3">
      <div>
        <div className="eyebrow">{hint}</div>
        <h2 className="font-display text-[19px] font-medium text-ink leading-snug">{title}</h2>
      </div>
      {action}
    </div>
  );
}

export function EmptyState({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-10 text-center text-sage text-[13px]">
      {icon}
      <div>{children}</div>
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-12 text-sage text-[13px]">
      <Loader2 size={16} className="animate-spin" /> {label ?? 'Loading…'}
    </div>
  );
}

// ---------- form fields ----------

const FIELD = 'w-full h-9 rounded-lg border border-linedark bg-paper px-3 text-[13.5px] text-ink placeholder:text-sage/70 focus:border-viridian focus:outline-none focus:ring-2 focus:ring-viridian/15 transition-shadow';

export function Field({ label, children, required, className }: { label: string; children: ReactNode; required?: boolean; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1.5 block text-[12px] font-medium text-sage">
        {label}
        {required && <span className="text-ooo"> *</span>}
      </span>
      {children}
    </label>
  );
}

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(FIELD, props.className)} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cx(FIELD, 'pr-8 appearance-auto', props.className)} />;
}

export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cx(FIELD, 'h-auto min-h-20 py-2', props.className)} />;
}

// ---------- overlay primitives ----------

function Overlay({ onClose, children, align = 'center' }: { onClose: () => void; children: ReactNode; align?: 'center' | 'right' }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [onClose]);
  return createPortal(
    <div
      className={cx('fixed inset-0 z-50 flex bg-spruce/45 backdrop-blur-[2px]',
        align === 'center' ? 'items-start justify-center overflow-y-auto p-4 pt-[7vh]' : 'justify-end')}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      {children}
    </div>,
    document.body,
  );
}

export function Modal({ title, subtitle, onClose, children, width = 'max-w-lg' }: {
  title: ReactNode; subtitle?: ReactNode; onClose: () => void; children: ReactNode; width?: string;
}) {
  return (
    <Overlay onClose={onClose}>
      <div className={cx('modal-enter w-full rounded-2xl border border-line bg-paper shadow-pop', width)} role="dialog" aria-modal>
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div>
            <h3 className="font-display text-[17px] font-medium">{title}</h3>
            {subtitle && <p className="mt-0.5 text-[12.5px] text-sage">{subtitle}</p>}
          </div>
          <button onClick={onClose} className="rounded-md p-1 text-sage hover:bg-ink/5 hover:text-ink" aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
      </div>
    </Overlay>
  );
}

export function Drawer({ title, subtitle, onClose, children, footer }: {
  title: ReactNode; subtitle?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode;
}) {
  return (
    <Overlay onClose={onClose} align="right">
      <div className="drawer-enter flex h-full w-full max-w-[460px] flex-col border-l border-line bg-paper shadow-pop" role="dialog" aria-modal>
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <div className="font-display text-[17px] font-medium">{title}</div>
            {subtitle && <div className="mt-0.5 text-[12.5px] text-sage">{subtitle}</div>}
          </div>
          <button onClick={onClose} className="rounded-md p-1 text-sage hover:bg-ink/5 hover:text-ink" aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="border-t border-line px-5 py-3.5 bg-porcelain/60">{footer}</div>}
      </div>
    </Overlay>
  );
}

// ---------- toasts ----------

interface Toast { id: number; kind: 'success' | 'error'; text: string }
const ToastCtx = createContext<{ push: (kind: Toast['kind'], text: string) => void } | null>(null);
let toastSeq = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((kind: Toast['kind'], text: string) => {
    const id = toastSeq++;
    setToasts((t) => [...t, { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);
  return (
    <ToastCtx.Provider value={{ push }}>
      {children}
      {createPortal(
        <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={cx(
                'toast-enter flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-[13px] font-medium shadow-pop bg-spruce text-paper',
                t.kind === 'success' ? 'border-ready/40' : 'border-ooo/50',
              )}
            >
              {t.kind === 'success'
                ? <CheckCircle2 size={15} className="text-[#5fb583]" />
                : <CircleAlert size={15} className="text-[#e08373]" />}
              {t.text}
            </div>
          ))}
        </div>,
        document.body,
      )}
    </ToastCtx.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastCtx);
  if (!ctx) throw new Error('useToast outside provider');
  return {
    success: (text: string) => ctx.push('success', text),
    error: (text: string) => ctx.push('error', text),
  };
}

// ---------- confirm ----------

export function Confirm({ title, body, confirmLabel, danger, busy, onConfirm, onClose }: {
  title: string; body: ReactNode; confirmLabel: string; danger?: boolean; busy?: boolean;
  onConfirm: () => void; onClose: () => void;
}) {
  return (
    <Modal title={title} onClose={onClose} width="max-w-sm">
      <div className="text-[13.5px] text-ink/80 leading-relaxed">{body}</div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Keep as is</Button>
        <Button variant={danger ? 'danger' : 'primary'} busy={busy} onClick={onConfirm}>{confirmLabel}</Button>
      </div>
    </Modal>
  );
}

// ---------- misc ----------

export function Plate({ number, size = 'md', className }: { number: string; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const s = size === 'lg' ? 'h-10 min-w-13 px-2.5 text-[19px]' : size === 'sm' ? 'h-6 min-w-8 px-1.5 text-[12px]' : 'h-7.5 min-w-10 px-2 text-[14.5px]';
  return <span className={cx('plate font-medium tabular-nums', s, className)}>{number}</span>;
}

export function Initials({ name, className }: { name: string; className?: string }) {
  const parts = name.split(' ');
  const init = (parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '');
  return (
    <span className={cx('inline-flex size-6 items-center justify-center rounded-full bg-viridian/12 text-[10px] font-semibold text-viridian', className)}>
      {init.toUpperCase()}
    </span>
  );
}
