import { useQueryClient } from '@tanstack/react-query';

/** Invalidate query-key prefixes after a mutation. */
export function useInvalidate() {
  const qc = useQueryClient();
  return (...keys: string[]) => {
    for (const key of keys) qc.invalidateQueries({ queryKey: [key] });
  };
}

export const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');
