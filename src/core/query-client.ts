import { QueryClient } from '@tanstack/react-query';

export const ERROR_COOLDOWN_MS = 30_000;

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export function isErrorCooldownActive(
  queryKey: readonly unknown[],
  cooldownMs = ERROR_COOLDOWN_MS,
): boolean {
  const state = queryClient.getQueryState(queryKey);
  return state?.status === 'error' && Date.now() - state.errorUpdatedAt < cooldownMs;
}

export async function fetchWithFallback<T>(
  queryKey: readonly unknown[],
  queryFn: () => Promise<T>,
  staleTime: number | ((data: T | undefined) => number),
  fallback: T,
  gcTime?: number,
): Promise<T> {
  if (isErrorCooldownActive(queryKey)) return fallback;

  try {
    return await queryClient.fetchQuery({
      queryKey,
      queryFn,
      retry: false,
      ...(gcTime !== undefined ? { gcTime } : {}),
      staleTime:
        typeof staleTime === 'function'
          ? (query) => staleTime(query.state.data as T | undefined)
          : staleTime,
    });
  } catch {
    return fallback;
  }
}
