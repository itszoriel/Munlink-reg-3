/**
 * Cached data fetching with quiet background refresh.
 *
 * - First load: `loading` is true and the page shows a skeleton.
 * - Afterwards the cached data stays on screen. When the tab regains focus
 *   (and the data is older than `focusThrottle`), or every `refreshInterval`
 *   while the tab is visible, the data reloads in the background and
 *   `refreshing` is true; the screen updates in place with no spinner.
 * - `refetch()` forces a reload, e.g. after an approve or a delete.
 *
 * The same file lives in apps/web and apps/admin; keep them identical.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useDataStore } from './dataStore'

export type CachedFetchOptions = {
  /** Data younger than this is not refetched on mount (default 5 minutes). */
  staleTime?: number
  enabled?: boolean
  /** Values that make up a filter-specific cache key. */
  dependencies?: unknown[]
  /** Reload in the background on this interval while the tab is visible (ms). */
  refreshInterval?: number
  /** Reload in the background when the tab regains focus (default true). */
  revalidateOnFocus?: boolean
  /** Minimum age before a focus reload (default 30 s). */
  focusThrottle?: number
}

export function useCachedFetch<T>(cacheKey: string, fetcher: () => Promise<T>, options?: CachedFetchOptions) {
  const store = useDataStore
  const staleTime = options?.staleTime ?? 5 * 60 * 1000
  const enabled = options?.enabled !== false
  const revalidateOnFocus = options?.revalidateOnFocus !== false
  const focusThrottle = options?.focusThrottle ?? 30 * 1000
  const refreshInterval = options?.refreshInterval
  const fetchingRef = useRef(false)

  const finalCacheKey = useMemo(() => {
    const deps = (options?.dependencies || []).filter((d) => d !== undefined && d !== null && d !== '').map(String).join('_')
    return deps ? `${cacheKey}_${deps}` : cacheKey
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, ...(options?.dependencies || [])])

  // Subscribe to this key only, so other keys loading do not re-render the page.
  const cacheEntry = useDataStore((s) => s.cache[finalCacheKey])

  const fetcherRef = useRef(fetcher)
  useEffect(() => { fetcherRef.current = fetcher }, [fetcher])

  const load = useCallback(async (force: boolean) => {
    if (!enabled || fetchingRef.current) return
    const state = store.getState()
    if (!force && state.isFresh(finalCacheKey, staleTime) && state.getCached(finalCacheKey) !== null) return
    fetchingRef.current = true
    state.setLoading(finalCacheKey, true)
    try {
      const result = await fetcherRef.current()
      store.getState().setData(finalCacheKey, result)
      store.getState().setError(finalCacheKey, null)
    } catch (e: any) {
      store.getState().setError(finalCacheKey, e?.response?.data?.error || e?.message || 'Failed to fetch')
    } finally {
      store.getState().setLoading(finalCacheKey, false)
      fetchingRef.current = false
    }
  }, [enabled, finalCacheKey, staleTime, store])

  // Load when the key changes or when fetching becomes enabled (after auth bootstrap).
  useEffect(() => { void load(false) }, [load])

  // Reload in the background after another screen invalidated this data.
  const stale = !!cacheEntry?.stale && !cacheEntry?.isLoading
  useEffect(() => { if (stale) void load(true) }, [stale, load])

  // Background refresh on focus / tab visible.
  useEffect(() => {
    if (!enabled || !revalidateOnFocus) return
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      const fetchedAt = store.getState().cache[finalCacheKey]?.fetchedAt || 0
      if (Date.now() - fetchedAt >= focusThrottle) void load(true)
    }
    window.addEventListener('focus', onVisible)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('focus', onVisible)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [enabled, revalidateOnFocus, focusThrottle, finalCacheKey, load, store])

  // Optional polling while visible.
  useEffect(() => {
    if (!enabled || !refreshInterval) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load(true)
    }, refreshInterval)
    return () => window.clearInterval(timer)
  }, [enabled, refreshInterval, load])

  const data = (cacheEntry?.data ?? null) as T | null
  const isLoading = cacheEntry?.isLoading ?? false

  return {
    data,
    /** True only on the first load, when there is nothing to show yet. */
    loading: isLoading && data === null,
    /** True while fresh data loads behind content already on screen. */
    refreshing: isLoading && data !== null,
    error: cacheEntry?.error ?? null,
    refetch: () => load(true),
    invalidate: () => store.getState().invalidate(finalCacheKey),
    update: (updater: (data: T) => T) => store.getState().updateCached(finalCacheKey, updater),
  }
}
