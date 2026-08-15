import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { UserRoundPlus } from 'lucide-react';
import { api, patch, post } from '../api';
import { errMsg, useInvalidate } from '../hooks';
import { ROLE_LABELS, useAuth, type Role } from '../auth';
import { Badge, Button, Card, Field, Initials, Input, Modal, SectionHead, Select, Spinner, useToast } from '../ui';

interface Member { id: number; name: string; email: string; username: string; active: number; role: Role }

const ROLES = Object.entries(ROLE_LABELS) as [Role, string][];

function NewUserModal({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const inv = useInvalidate();
  const [form, setForm] = useState({ name: '', username: '', email: '', password: '', role: 'front_desk' as Role });
  const create = useMutation({
    mutationFn: () => post('/users', form),
    onSuccess: () => { toast.success(`${form.name} added to the team`); inv('users'); onClose(); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });
  return (
    <Modal title="Add a teammate" onClose={onClose} width="max-w-md">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Full name" required className="col-span-2"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus /></Field>
        <Field label="Username" required><Input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></Field>
        <Field label="Temporary password" required><Input value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></Field>
        <Field label="Email"><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
        <Field label="Role">
          <Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
            {ROLES.map(([r, label]) => <option key={r} value={r}>{label}</option>)}
          </Select>
        </Field>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button
          variant="primary"
          busy={create.isPending}
          disabled={!form.name.trim() || !form.username.trim() || !form.password}
          onClick={() => create.mutate()}
        >
          Add teammate
        </Button>
      </div>
    </Modal>
  );
}

export default function Settings() {
  const { property, user: me } = useAuth();
  const toast = useToast();
  const inv = useInvalidate();
  const [showNew, setShowNew] = useState(false);

  const { data: users, isLoading } = useQuery({ queryKey: ['users'], queryFn: () => api<Member[]>('/users') });

  const update = useMutation({
    mutationFn: (args: { id: number; role?: Role; active?: boolean }) => patch(`/users/${args.id}`, args),
    onSuccess: () => { toast.success('Saved'); inv('users'); },
    onError: (e: unknown) => toast.error(errMsg(e)),
  });

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Card className="p-5">
        <div className="eyebrow">Property</div>
        <div className="mt-1 font-display text-[20px] font-medium">{property?.name}</div>
        <div className="mt-1 text-[12.5px] text-sage">Code {property?.code} · roles below apply to this property only</div>
      </Card>

      <div>
        <SectionHead
          hint="Access control"
          title="The team"
          action={<Button variant="primary" size="sm" onClick={() => setShowNew(true)}><UserRoundPlus size={14} /> Add teammate</Button>}
        />
        <Card>
          {isLoading ? <Spinner /> : (
            <div className="divide-y divide-line">
              {(users ?? []).map((u) => (
                <div key={u.id} className="flex items-center gap-3 px-4 py-3">
                  <Initials name={u.name} className="size-8 text-[11px]" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-[13.5px] font-medium">
                      {u.name}
                      {u.id === me?.id && <Badge tone="brass">you</Badge>}
                      {u.active === 0 && <Badge tone="neutral">deactivated</Badge>}
                    </div>
                    <div className="text-[11.5px] text-sage">@{u.username} · {u.email}</div>
                  </div>
                  <Select
                    className="!h-8 !w-auto text-[12.5px]"
                    value={u.role}
                    disabled={u.id === me?.id}
                    onChange={(e) => update.mutate({ id: u.id, role: e.target.value as Role })}
                  >
                    {ROLES.map(([r, label]) => <option key={r} value={r}>{label}</option>)}
                  </Select>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={u.id === me?.id}
                    onClick={() => update.mutate({ id: u.id, active: u.active === 0 })}
                  >
                    {u.active === 0 ? 'Reactivate' : 'Deactivate'}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {showNew && <NewUserModal onClose={() => setShowNew(false)} />}
    </div>
  );
}
