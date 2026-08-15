import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, post, setActiveProperty } from './api';

export type Role =
  | 'owner' | 'gm' | 'front_desk' | 'hk_supervisor' | 'attendant' | 'maintenance' | 'inventory' | 'finance';

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner',
  gm: 'General manager',
  front_desk: 'Front desk',
  hk_supervisor: 'Housekeeping supervisor',
  attendant: 'Room attendant',
  maintenance: 'Maintenance',
  inventory: 'Inventory manager',
  finance: 'Finance',
};

export interface SessionUser {
  id: number;
  name: string;
  username: string;
  email: string;
}

export interface PropertyMembership {
  id: number;
  name: string;
  code: string;
  role: Role;
}

interface AuthState {
  loading: boolean;
  user: SessionUser | null;
  properties: PropertyMembership[];
  property: PropertyMembership | null;
  role: Role | null;
  switchProperty: (id: number) => void;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthCtx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [properties, setProperties] = useState<PropertyMembership[]>([]);
  const [propertyId, setPropertyId] = useState<number | null>(null);

  const adopt = useCallback((u: SessionUser | null, props: PropertyMembership[]) => {
    setUser(u);
    setProperties(props);
    const stored = Number(localStorage.getItem('hotelos.property'));
    const pick = props.find((p) => p.id === stored) ?? props[0] ?? null;
    setPropertyId(pick?.id ?? null);
    setActiveProperty(pick?.id ?? null);
  }, []);

  useEffect(() => {
    api<{ user: SessionUser; properties: PropertyMembership[] }>('/auth/me')
      .then((data) => adopt(data.user, data.properties))
      .catch(() => adopt(null, []))
      .finally(() => setLoading(false));
  }, [adopt]);

  const login = useCallback(async (username: string, password: string) => {
    await post('/auth/login', { username, password });
    const data = await api<{ user: SessionUser; properties: PropertyMembership[] }>('/auth/me');
    adopt(data.user, data.properties);
  }, [adopt]);

  const logout = useCallback(async () => {
    await post('/auth/logout');
    adopt(null, []);
  }, [adopt]);

  const switchProperty = useCallback((id: number) => {
    setPropertyId(id);
    setActiveProperty(id);
    localStorage.setItem('hotelos.property', String(id));
  }, []);

  const value = useMemo<AuthState>(() => {
    const property = properties.find((p) => p.id === propertyId) ?? null;
    return {
      loading, user, properties, property,
      role: property?.role ?? null,
      switchProperty, login, logout,
    };
  }, [loading, user, properties, propertyId, switchProperty, login, logout]);

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error('useAuth outside provider');
  return ctx;
}
