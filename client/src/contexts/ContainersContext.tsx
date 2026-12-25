/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '../hooks/useAuth';
import { apiRequest, parseApiResponse } from '../utils/request';
import { ContainersResponse, ScanStartResponse, type Container, type ScanState } from '../types';

export const ContainersContext = createContext<ReturnType<typeof useContainerStatus> | null>(null);

function useContainerStatus() {
  const { checkAuth } = useAuth();
  const [containers, setContainers] = useState<Container[]>([]);
  const [scan, setScan] = useState<ScanState | null>(null);
  const [isScanStarting, setIsScanStarting] = useState(false);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isFetching = useRef(false);

  const refetch = useCallback(async () => {
    if (isFetching.current || document.hidden) return;
    isFetching.current = true;

    try {
      const response = await apiRequest('/api/status', { signal: AbortSignal.timeout(8000) });
      if (response.status === 401) {
        await checkAuth();
        return;
      }

      const result = await parseApiResponse(response, ContainersResponse);
      if (!result.ok) throw new Error(result.error.error);

      setContainers(result.data.containers);
      setScan(result.data.scan);
      setHasLoadedOnce(true);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred');
    } finally {
      isFetching.current = false;
    }
  }, [checkAuth]);

  useEffect(() => {
    const onVisibilityChange = () => void refetch();

    void refetch();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [refetch]);

  const pollInterval = scan?.isScanning ? 2000 : 10000;
  useEffect(() => {
    const interval = setInterval(refetch, pollInterval);
    return () => clearInterval(interval);
  }, [refetch, pollInterval]);

  const scanNow = useCallback(async () => {
    setIsScanStarting(true);
    try {
      const response = await apiRequest('/api/scan', { method: 'POST' });
      const result = await parseApiResponse(response, ScanStartResponse);
      if (!result.ok) throw new Error(result.error.error);

      setScan(result.data.scan);
    } finally {
      setIsScanStarting(false);
    }
  }, []);

  return { containers, scan, isScanStarting, hasLoadedOnce, error, refetch, scanNow };
}

export function ContainersProvider({ children }: { children: ReactNode }) {
  const status = useContainerStatus();
  return <ContainersContext.Provider value={status}>{children}</ContainersContext.Provider>;
}
