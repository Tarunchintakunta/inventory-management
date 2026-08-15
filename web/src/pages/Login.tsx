import { useState, type FormEvent } from 'react';
import { KeyRound } from 'lucide-react';
import { useAuth } from '../auth';
import { Button, Field, Input } from '../ui';

const CAST: { username: string; name: string; role: string }[] = [
  { username: 'marcus', name: 'Marcus Hale', role: 'General manager' },
  { username: 'priya', name: 'Priya Nair', role: 'Front desk' },
  { username: 'rosa', name: 'Rosa Delgado', role: 'HK supervisor' },
  { username: 'lena', name: 'Lena Kowalski', role: 'Room attendant' },
  { username: 'sam', name: 'Sam Whitaker', role: 'Maintenance' },
  { username: 'noah', name: 'Noah Berg', role: 'Inventory' },
  { username: 'grace', name: 'Grace Lin', role: 'Finance' },
  { username: 'amelia', name: 'Amelia Voss', role: 'Owner · both properties' },
];

export default function Login() {
  const { login } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(username.trim(), password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen">
      <div className="relative hidden w-[46%] flex-col justify-between overflow-hidden bg-spruce p-10 text-paper lg:flex">
        <div className="flex items-center gap-2.5">
          <span className="flex size-9 items-center justify-center rounded-lg bg-paper/10 border border-paper/10">
            <KeyRound size={16} className="text-brasslight" />
          </span>
          <span className="font-display text-[19px]">HotelOS</span>
        </div>

        <div className="relative z-10">
          <h1 className="font-display text-[44px] leading-[1.08] font-medium">
            The whole house,<br />on one rack.
          </h1>
          <p className="mt-4 max-w-[400px] text-[14.5px] leading-relaxed text-paper/60">
            Rooms, arrivals, housekeeping, maintenance, and the storeroom —
            every team sees the same day, and every change signs the ledger.
          </p>
        </div>

        {/* Room-rack motif */}
        <div className="grid grid-cols-8 gap-1.5 opacity-90" aria-hidden>
          {['occupied', 'ready', 'ready', 'dirty', 'occupied', 'ready', 'ooo', 'ready',
            'ready', 'occupied', 'dirty', 'ready', 'occupied', 'ready', 'ready', 'dirty'].map((s, i) => (
            <div key={i} className="flex h-9 items-end rounded-[5px] border border-paper/12 bg-paper/6 p-1">
              <span className={`h-1 w-full rounded-full ${
                s === 'occupied' ? 'bg-occupied' : s === 'ready' ? 'bg-ready' : s === 'dirty' ? 'bg-dirty' : 'bg-ooo'
              }`}
              />
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-1 items-center justify-center bg-porcelain px-6">
        <div className="w-full max-w-[400px]">
          <div className="mb-7">
            <div className="eyebrow">The Meridian House · Casa Azul</div>
            <h2 className="font-display mt-1 text-[26px] font-medium">Sign in to the desk</h2>
          </div>

          <form onSubmit={submit} className="space-y-4">
            <Field label="Username" required>
              <Input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. priya"
                autoFocus
                autoComplete="username"
              />
            </Field>
            <Field label="Password" required>
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="demo1234"
                autoComplete="current-password"
              />
            </Field>
            {error && <p className="text-[12.5px] font-medium text-ooo">{error}</p>}
            <Button type="submit" variant="primary" busy={busy} className="w-full">Open the ledger</Button>
          </form>

          <div className="mt-8">
            <div className="eyebrow mb-2">Demo cast — password is demo1234</div>
            <div className="grid grid-cols-2 gap-1.5">
              {CAST.map((c) => (
                <button
                  key={c.username}
                  type="button"
                  onClick={() => { setUsername(c.username); setPassword('demo1234'); }}
                  className="rounded-lg border border-line bg-paper px-2.5 py-2 text-left transition-colors hover:border-viridian/50 hover:bg-viridian/4"
                >
                  <div className="text-[12.5px] font-medium text-ink">{c.name}</div>
                  <div className="text-[11px] text-sage">{c.role}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
