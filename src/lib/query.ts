import { QueryClient } from '@tanstack/react-query';

// One client for the app. Cache persistence and Realtime patching arrive with the first real data in M1.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1 },
  },
});
