import { useEffect, useMemo, useState } from 'react'
import { handleApiError, userApi, mediaUrl, transferAdminApi, showToast, municipalitiesApi, specialStatusAdminApi } from '../lib/api'
import { useLocation } from 'react-router-dom'
import { useAdminStore } from '../lib/store'
import { useCachedFetch } from '../lib/useCachedFetch'
import { CACHE_KEYS, invalidateMultiple } from '../lib/dataStore'
import { Modal, ModalActions, EmptyState, RefreshBar, SkeletonList, SkeletonTable } from '@munlink/ui'
import { ArrowRight, Check, Hourglass, Lock, Search } from 'lucide-react'
import TransferRequestModal from '../components/transfers/TransferRequestModal'
import { WatermarkedImageViewer } from '../components/WatermarkedImageViewer'
import { ViewIDReasonModal } from '../components/ViewIDReasonModal'

type ResidentStatus = 'verified' | 'pending' | 'suspended'
type Tab = 'residents' | 'transfers' | 'special_status'

const STATUS_PILL: Record<ResidentStatus, { label: string; cls: string }> = {
  verified: { label: 'Verified', cls: 'pill-success' },
  pending: { label: 'Waiting for review', cls: 'pill-warning' },
  suspended: { label: 'Suspended', cls: 'pill-error' },
}

const SPECIAL_LABEL: Record<string, string> = { student: 'Student', pwd: 'PWD', senior: 'Senior citizen' }

const TRANSFER_PILL: Record<string, { label: string; cls: string }> = {
  pending: { label: 'Waiting for origin town', cls: 'pill-warning' },
  approved: { label: 'Waiting for new town', cls: 'pill-ocean' },
  rejected: { label: 'Denied', cls: 'pill-error' },
  accepted: { label: 'Completed', cls: 'pill-success' },
}

/** Toolbar controls share one height (40 px) and one radius so they line up. */
const control = 'min-h-[40px] rounded-md border border-slate-300 bg-white text-sm text-slate-800'

export default function Residents() {
  const location = useLocation()
  const adminMunicipalityName = useAdminStore((s) => s.user?.admin_municipality_name || s.user?.municipality_name)
  const adminMunicipalitySlug = useAdminStore((s) => s.user?.admin_municipality_slug || s.user?.municipality_slug)
  const adminMunicipalityId = useAdminStore((s) => (s.user as any)?.admin_municipality_id || (s.user as any)?.municipality_id)
  const [activeTab, setActiveTab] = useState<Tab>('residents')
  const [filter, setFilter] = useState<'all' | ResidentStatus>('all')
  const [specialStatusFilter, setSpecialStatusFilter] = useState<'all' | 'student' | 'pwd' | 'senior' | 'none'>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<any | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const [actionLoading, setActionLoading] = useState<string | null>(null)
  const [pendingStatusType, setPendingStatusType] = useState<'all' | 'student' | 'pwd' | 'senior'>('all')
  const [statusDetail, setStatusDetail] = useState<any | null>(null)
  const [statusDetailOpen, setStatusDetailOpen] = useState(false)
  const [statusActionLoading, setStatusActionLoading] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const perPage = 20
  const [munMap, setMunMap] = useState<Record<number, string>>({})

  // Verified, waiting and suspended residents in this admin's scope.
  const { data: residentsData, loading, refreshing, update: updateResidents } = useCachedFetch(
    CACHE_KEYS.RESIDENTS,
    async () => {
      const [verifiedRes, pendingRes, suspendedRes] = await Promise.all([
        userApi.getVerifiedUsers(1, 500),
        userApi.getPendingUsers(),
        userApi.getSuspendedUsers(1, 500).catch(() => ({ data: [] } as any)),
      ])
      return { verified: verifiedRes, pending: pendingRes, suspended: suspendedRes }
    },
    { staleTime: 60 * 1000, refreshInterval: 2 * 60 * 1000 },
  )

  const { data: approvedStatusesData, refetch: refetchApprovedStatuses } = useCachedFetch(
    'special_statuses_approved',
    () => specialStatusAdminApi.listAll({ status: 'approved', per_page: 100 }),
    { staleTime: 2 * 60 * 1000 },
  )

  // Always loaded so the tab can show how many are waiting.
  const { data: pendingStatusesData, loading: loadingPendingStatuses, refetch: refetchPendingStatuses } = useCachedFetch(
    'special_statuses_pending',
    () => specialStatusAdminApi.listPending(pendingStatusType !== 'all' ? { type: pendingStatusType } : {}),
    { staleTime: 60 * 1000, refreshInterval: 2 * 60 * 1000, dependencies: [pendingStatusType] },
  )

  const activeStatusMap = useMemo(() => {
    const statuses = (approvedStatusesData as any)?.data?.statuses || (approvedStatusesData as any)?.statuses || []
    const map: Record<number, string[]> = {}
    statuses.forEach((s: any) => {
      if (s?.status !== 'approved' || s?.is_active === false) return
      const userId = Number(s.user_id)
      if (!userId) return
      if (!map[userId]) map[userId] = []
      if (s.status_type && !map[userId].includes(s.status_type)) map[userId].push(s.status_type)
    })
    return map
  }, [approvedStatusesData])

  const rows = useMemo(() => {
    if (!residentsData) return []
    const pick = (res: any) => res?.data || res?.users || res?.data?.users || []
    const byId = new Map<string, any>()
    // Later lists win: a suspended account is suspended even if it was verified.
    for (const [list, status] of [[pick((residentsData as any).verified), 'verified'], [pick((residentsData as any).pending), 'pending'], [pick((residentsData as any).suspended), 'suspended']] as const) {
      for (const u of list as any[]) {
        const key = String(u.id ?? u.user_id)
        byId.set(key, { ...u, __status: u.is_active === false ? 'suspended' : status })
      }
    }
    let unified = Array.from(byId.values())
    if (adminMunicipalityId) {
      unified = unified.filter((u: any) => Number(u.municipality_id) === Number(adminMunicipalityId))
    } else if (adminMunicipalityName || adminMunicipalitySlug) {
      const wantName = (adminMunicipalityName || '').toLowerCase()
      const wantSlug = (adminMunicipalitySlug || '').toLowerCase()
      unified = unified.filter((u: any) => (wantName && (u.municipality_name || '').toLowerCase() === wantName) || (wantSlug && (u.municipality_slug || '').toLowerCase() === wantSlug))
    }
    return unified.map((u: any) => ({
      id: String(u.id ?? u.user_id),
      name: [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username || u.email || 'Unknown',
      email: u.email || '',
      phone: u.mobile_number || u.phone_number || '',
      barangay: u.barangay_name || '',
      municipality: u.municipality_name || 'Not assigned',
      status: u.__status as ResidentStatus,
      joined: (u.created_at || '').slice(0, 10),
      initials: ((u.first_name?.[0] || 'U') + (u.last_name?.[0] || '')).toUpperCase(),
      profile_picture: u.profile_picture,
      special_statuses: activeStatusMap[Number(u.id ?? u.user_id)] || [],
    }))
  }, [residentsData, adminMunicipalityId, adminMunicipalityName, adminMunicipalitySlug, activeStatusMap])

  // Transfers
  const [transferStatus, setTransferStatus] = useState<'all' | 'pending' | 'approved' | 'rejected' | 'accepted'>('all')
  const [transferQuery, setTransferQuery] = useState('')
  const [transferPage, setTransferPage] = useState(1)
  const transferPerPage = 20
  const { data: transfersData, loading: loadingTransfers, update: updateTransfers } = useCachedFetch(
    CACHE_KEYS.TRANSFERS,
    () => {
      const params: any = { page: transferPage, per_page: transferPerPage, sort: 'created_at', order: 'desc' }
      if (transferStatus !== 'all') params.status = transferStatus
      if (transferQuery) params.q = transferQuery
      return transferAdminApi.list(params)
    },
    { dependencies: [transferStatus, transferQuery, transferPage], staleTime: 60 * 1000, refreshInterval: 2 * 60 * 1000 },
  )
  const transfers = ((transfersData as any)?.data?.transfers || (transfersData as any)?.transfers || []) as any[]
  const pendingStatuses = ((pendingStatusesData as any)?.data?.statuses || (pendingStatusesData as any)?.statuses || []) as any[]
  const transfersNeedingMe = transfers.filter((t) =>
    (t.status === 'pending' && Number(t.from_municipality_id) === Number(adminMunicipalityId))
    || (t.status === 'approved' && Number(t.to_municipality_id) === Number(adminMunicipalityId))).length

  useEffect(() => {
    let cancelled = false
    municipalitiesApi.list().then((res: any) => {
      const data = res?.data || res
      const list = data?.municipalities || data || []
      const map: Record<number, string> = {}
      for (const m of list) if (m?.id) map[Number(m.id)] = m.name || m.slug || String(m.id)
      if (!cancelled) setMunMap(map)
    }).catch(() => undefined)
    return () => { cancelled = true }
  }, [])

  const updateTransferStatus = async (t: any, status: 'approved' | 'rejected' | 'accepted') => {
    const name = t.resident_name || `resident #${t.user_id}`
    const prompts: Record<typeof status, string> = {
      approved: `Release ${name} to ${munMap[Number(t.to_municipality_id)] || 'the new town'}? The new town still has to accept.`,
      rejected: `Deny the transfer of ${name}? They stay registered here.`,
      accepted: `Accept ${name} as a resident here? Their account moves to this town and needs ID review again.`,
    }
    if (!window.confirm(prompts[status])) return
    try {
      setActionLoading(`t-${t.id}`)
      await transferAdminApi.updateStatus(t.id, status)
      updateTransfers((prev: any) => {
        const list = (prev?.data?.transfers || prev?.transfers || [])
        const updated = list.map((x: any) => x.id === t.id ? { ...x, status, updated_at: new Date().toISOString() } : x)
        return prev?.data ? { ...prev, data: { ...prev.data, transfers: updated } } : { ...prev, transfers: updated }
      })
      if (status === 'accepted') invalidateMultiple([CACHE_KEYS.RESIDENTS, CACHE_KEYS.PENDING_VERIFICATIONS])
      showToast(status === 'approved' ? 'Transfer released' : status === 'rejected' ? 'Transfer denied' : 'Resident accepted', 'success')
    } catch (e: any) {
      showToast(handleApiError(e), 'error')
    } finally {
      setActionLoading(null)
    }
  }

  useEffect(() => {
    const openId = new URLSearchParams(location.search).get('open')
    if (!openId) return
    const found = rows.find((r) => String(r.id) === String(openId))
    if (found) openResident(found)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search, rows])

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return rows
      .filter((r) => (filter === 'all' || r.status === filter)
        && (!q || r.name.toLowerCase().includes(q) || r.email.toLowerCase().includes(q) || r.id.includes(q) || r.barangay.toLowerCase().includes(q))
        && (specialStatusFilter === 'all' || (specialStatusFilter === 'none' ? r.special_statuses.length === 0 : r.special_statuses.includes(specialStatusFilter))))
      // Waiting residents first, then by name.
      .sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending') || a.name.localeCompare(b.name))
  }, [rows, filter, searchQuery, specialStatusFilter])

  useEffect(() => { setPage(1) }, [filter, searchQuery, specialStatusFilter])
  const pageCount = Math.max(1, Math.ceil(filtered.length / perPage))
  const visible = filtered.slice((page - 1) * perPage, page * perPage)

  const counts = useMemo(() => ({
    all: rows.length,
    verified: rows.filter((r) => r.status === 'verified').length,
    pending: rows.filter((r) => r.status === 'pending').length,
    suspended: rows.filter((r) => r.status === 'suspended').length,
  }), [rows])

  const openResident = (resident: any) => {
    setSelected(resident)
    setDetailOpen(true)
  }

  const updateRowStatus = (userId: string, status: ResidentStatus) => {
    updateResidents((prev: any) => {
      if (!prev) return prev
      const patch = (list: any[]) => list.map((u: any) => (String(u.id ?? u.user_id) === String(userId)
        ? { ...u, __status: status, admin_verified: status === 'verified', is_active: status !== 'suspended' } : u))
      return {
        ...prev,
        verified: { ...prev.verified, data: patch(prev.verified?.data || prev.verified?.users || []) },
        pending: { ...prev.pending, users: patch(prev.pending?.users || prev.pending?.data?.users || []) },
        suspended: { ...prev.suspended, data: patch(prev.suspended?.data || prev.suspended?.users || []) },
      }
    })
    setSelected((prev: any | null) => (prev && String(prev.id) === String(userId) ? { ...prev, status } : prev))
    invalidateMultiple([CACHE_KEYS.RESIDENTS, CACHE_KEYS.PENDING_VERIFICATIONS, CACHE_KEYS.DASHBOARD])
  }

  const handleSuspendToggle = async (resident: any) => {
    const id = String(resident.id)
    const suspending = resident.status !== 'suspended'
    const reason = window.prompt(suspending
      ? 'Why are you suspending this resident? They will be signed out of every device.'
      : 'Why are you reactivating this resident?')
    if (reason === null) return
    if (reason.trim().length < 5) {
      setError('Please enter a reason of at least 5 characters.')
      return
    }
    try {
      setError(null)
      setActionLoading(id)
      if (suspending) {
        await userApi.suspendUser(Number(id), reason.trim())
        updateRowStatus(id, 'suspended')
      } else {
        const res: any = await userApi.reactivateUser(Number(id), reason.trim())
        updateRowStatus(id, res?.user?.admin_verified ? 'verified' : 'pending')
      }
    } catch (err: any) {
      setError(handleApiError(err))
    } finally {
      setActionLoading(null)
    }
  }

  const tabs: { key: Tab; label: string; count: number }[] = [
    { key: 'residents', label: 'Residents', count: counts.pending },
    { key: 'transfers', label: 'Transfers', count: transfersNeedingMe },
    { key: 'special_status', label: 'Special status', count: pendingStatuses.length },
  ]

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Residents</h1>
        <p className="mt-1 text-sm text-slate-600">
          Verify new residents, handle transfers between towns, and review student, PWD and senior requests
          {adminMunicipalityName ? ` for ${adminMunicipalityName}` : ''}.
        </p>
      </div>

      <div className="inline-flex max-w-full overflow-x-auto rounded-md border border-slate-300 bg-white p-0.5" role="tablist" aria-label="Residents sections">
        {tabs.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={activeTab === t.key} onClick={() => setActiveTab(t.key)}
            className={`inline-flex min-h-[36px] flex-shrink-0 items-center gap-2 rounded px-3 text-sm font-medium transition-colors duration-150 ${
              activeTab === t.key ? 'bg-navy-700 text-white' : 'text-slate-700 hover:bg-slate-50'
            }`}>
            {t.label}
            {t.count > 0 ? (
              <span className={`rounded px-1.5 text-xs tabular-nums ${activeTab === t.key ? 'bg-white/20' : 'bg-amber-100 text-amber-900'}`} aria-label={`${t.count} waiting`}>{t.count}</span>
            ) : null}
          </button>
        ))}
      </div>

      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}

      {activeTab === 'residents' ? (
        <section className="space-y-3">
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Search residents</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input type="search" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Name, email, barangay or ID number" className={`${control} w-full pl-9 pr-3 focus:border-navy-600 focus:outline-none focus:ring-2 focus:ring-navy-600/25`} />
            </label>
            <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1" role="group" aria-label="Account status">
              {([
                ['all', 'All', counts.all],
                ['pending', 'Waiting', counts.pending],
                ['verified', 'Verified', counts.verified],
                ['suspended', 'Suspended', counts.suspended],
              ] as const).map(([value, label, count]) => (
                <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}
                  className={`inline-flex min-h-[40px] flex-shrink-0 items-center gap-1.5 rounded-md border px-3 text-sm font-medium transition-colors duration-150 ${
                    filter === value ? 'border-navy-700 bg-navy-700 text-white' : 'border-slate-300 bg-white text-slate-800 hover:border-slate-400'
                  }`}>
                  {label}
                  <span className={`rounded px-1.5 text-xs tabular-nums ${filter === value ? 'bg-white/20' : 'bg-slate-100 text-slate-600'}`}>{count}</span>
                </button>
              ))}
            </div>
            <select aria-label="Special status" className={`${control} input-field min-h-[40px] lg:w-48`} value={specialStatusFilter}
              onChange={(e) => setSpecialStatusFilter(e.target.value as any)}>
              <option value="all">Any special status</option>
              <option value="student">Students</option>
              <option value="pwd">PWD</option>
              <option value="senior">Senior citizens</option>
              <option value="none">No special status</option>
            </select>
            {adminMunicipalityName ? (
              <span className={`${control} inline-flex items-center gap-2 bg-slate-50 px-3 text-slate-700`} title="Your account is limited to this municipality">
                <Lock className="h-4 w-4 text-slate-500" aria-hidden="true" />
                <span className="truncate">{adminMunicipalityName}</span>
              </span>
            ) : null}
          </div>

          <RefreshBar active={refreshing} />

          {loading ? (
            <SkeletonTable rows={6} columns={4} label="Loading residents" />
          ) : filtered.length === 0 ? (
            <EmptyState icon="users" title={rows.length ? 'No residents match' : 'No residents yet'}
              description={rows.length ? 'Change the search or filters.' : 'Residents who register in your town appear here.'} />
          ) : (
            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <table className="w-full text-sm">
                <thead className="hidden bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-600 md:table-header-group">
                  <tr>
                    <th scope="col" className="px-4 py-2.5">Resident</th>
                    <th scope="col" className="px-4 py-2.5">Contact</th>
                    <th scope="col" className="px-4 py-2.5">Status</th>
                    <th scope="col" className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visible.map((r) => (
                    <tr key={r.id} className="flex flex-col gap-2 px-4 py-3 md:table-row md:px-0 md:py-0 hover:bg-slate-50">
                      <td className="md:px-4 md:py-3">
                        <button type="button" onClick={() => openResident(r)} className="flex min-w-0 items-center gap-3 text-left">
                          {r.profile_picture ? (
                            <img src={mediaUrl(r.profile_picture)} alt="" className="h-10 w-10 flex-shrink-0 rounded-full object-cover" />
                          ) : (
                            <span aria-hidden="true" className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-navy-50 text-sm font-semibold text-navy-800">{r.initials}</span>
                          )}
                          <span className="min-w-0">
                            <span className="block truncate font-medium text-slate-900">{r.name}</span>
                            <span className="block truncate text-xs text-slate-500">
                              {[r.barangay, r.special_statuses.map((s) => SPECIAL_LABEL[s] || s).join(', ')].filter(Boolean).join(' · ') || `Joined ${r.joined}`}
                            </span>
                          </span>
                        </button>
                      </td>
                      <td className="min-w-0 text-slate-700 md:max-w-[16rem] md:px-4 md:py-3">
                        <span className="block truncate">{r.email}</span>
                        {r.phone ? <span className="block truncate text-xs text-slate-500">{r.phone}</span> : null}
                      </td>
                      <td className="md:px-4 md:py-3">
                        <span className={`pill ${STATUS_PILL[r.status].cls}`}>{STATUS_PILL[r.status].label}</span>
                      </td>
                      <td className="md:px-4 md:py-3">
                        <div className="flex gap-2 md:justify-end">
                          {r.status === 'pending' ? (
                            <button type="button" className="btn btn-primary" onClick={() => openResident(r)}>Review ID</button>
                          ) : (
                            <>
                              <button type="button" className="btn btn-secondary" onClick={() => openResident(r)}>Open</button>
                              <button type="button" className={`btn btn-ghost ${r.status === 'suspended' ? '' : 'text-red-700 hover:bg-red-50'}`}
                                disabled={actionLoading === r.id} onClick={() => void handleSuspendToggle(r)}>
                                {actionLoading === r.id ? 'Saving...' : r.status === 'suspended' ? 'Reactivate' : 'Suspend'}
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {pageCount > 1 ? (
                <div className="flex items-center justify-between gap-2 border-t border-slate-200 px-4 py-3 text-sm text-slate-600">
                  <span>{(page - 1) * perPage + 1}–{Math.min(page * perPage, filtered.length)} of {filtered.length}</span>
                  <div className="flex gap-2">
                    <button type="button" className="btn btn-secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</button>
                    <button type="button" className="btn btn-secondary" disabled={page >= pageCount} onClick={() => setPage((p) => p + 1)}>Next</button>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </section>
      ) : null}

      {activeTab === 'transfers' ? (
        <section className="space-y-3">
          <p className="text-sm text-slate-600">
            A move takes two steps: the resident's current town releases them, then the new town accepts them. Accepted residents go through ID review again.
          </p>
          <div className="flex flex-col gap-2 md:flex-row">
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Search transfers</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input type="search" className={`${control} w-full pl-9 pr-3`} value={transferQuery}
                onChange={(e) => { setTransferPage(1); setTransferQuery(e.target.value) }} placeholder="Resident, email or transfer number" />
            </label>
            <select aria-label="Transfer status" className={`${control} input-field min-h-[40px] md:w-56`} value={transferStatus}
              onChange={(e) => { setTransferPage(1); setTransferStatus(e.target.value as any) }}>
              <option value="all">All transfers</option>
              <option value="pending">Waiting for origin town</option>
              <option value="approved">Waiting for new town</option>
              <option value="accepted">Completed</option>
              <option value="rejected">Denied</option>
            </select>
          </div>
          {loadingTransfers ? (
            <SkeletonList rows={3} avatar={false} label="Loading transfers" />
          ) : transfers.length === 0 ? (
            <EmptyState icon="users" title={transferStatus !== 'all' || transferQuery ? 'No transfers match' : 'No transfer requests'}
              description="Residents ask to move from the MunLink site. Requests for your town appear here." />
          ) : (
            <ul className="divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white">
              {transfers.map((t: any) => {
                const status = String(t.status || 'pending').toLowerCase()
                const pill = TRANSFER_PILL[status] || { label: status, cls: 'pill-neutral' }
                const outgoing = Number(t.from_municipality_id) === Number(adminMunicipalityId)
                const incoming = Number(t.to_municipality_id) === Number(adminMunicipalityId)
                const busy = actionLoading === `t-${t.id}`
                return (
                  <li key={t.id} className="flex flex-col gap-3 p-4 md:flex-row md:items-center">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`pill ${pill.cls}`}>{pill.label}</span>
                        <span className="pill pill-neutral">{outgoing ? 'Leaving your town' : incoming ? 'Moving to your town' : 'Other towns'}</span>
                      </div>
                      <p className="mt-1 font-semibold text-slate-900">{t.resident_name || `Resident #${t.user_id}`}</p>
                      <p className="flex flex-wrap items-center gap-1.5 text-sm text-slate-600">
                        <span>{munMap[Number(t.from_municipality_id)] || t.from_municipality_id}</span>
                        <ArrowRight className="h-3.5 w-3.5 text-slate-400" aria-label="to" />
                        <span>{[t.to_barangay_name, munMap[Number(t.to_municipality_id)] || t.to_municipality_id].filter(Boolean).join(', ')}</span>
                        <span className="text-slate-400">·</span>
                        <span>{String(t.created_at || '').slice(0, 10)}</span>
                      </p>
                      {t.notes ? <p className="mt-1 line-clamp-2 text-sm text-slate-600">“{t.notes}”</p> : null}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className="btn btn-ghost" onClick={() => { setSelected(t); setDetailOpen(true) }}>Details</button>
                      {status === 'pending' && outgoing ? (
                        <>
                          <button type="button" className="btn btn-secondary text-red-700" disabled={busy} onClick={() => updateTransferStatus(t, 'rejected')}>Deny</button>
                          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => updateTransferStatus(t, 'approved')}>{busy ? 'Saving...' : 'Release'}</button>
                        </>
                      ) : null}
                      {status === 'approved' && incoming ? (
                        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => updateTransferStatus(t, 'accepted')}>{busy ? 'Saving...' : 'Accept resident'}</button>
                      ) : null}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
          {transfers.length === transferPerPage || transferPage > 1 ? (
            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-secondary" disabled={transferPage <= 1} onClick={() => setTransferPage((p) => p - 1)}>Previous</button>
              <button type="button" className="btn btn-secondary" disabled={transfers.length < transferPerPage} onClick={() => setTransferPage((p) => p + 1)}>Next</button>
            </div>
          ) : null}
        </section>
      ) : null}

      {activeTab === 'special_status' ? (
        <section className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <select aria-label="Request type" className={`${control} input-field min-h-[40px] sm:w-56`} value={pendingStatusType} onChange={(e) => setPendingStatusType(e.target.value as any)}>
              <option value="all">All request types</option>
              <option value="student">Students</option>
              <option value="pwd">PWD</option>
              <option value="senior">Senior citizens</option>
            </select>
            <span className="text-sm text-slate-500">{pendingStatuses.length} waiting, oldest first</span>
          </div>
          {loadingPendingStatuses ? (
            <SkeletonList rows={3} label="Loading requests" />
          ) : pendingStatuses.length === 0 ? (
            <EmptyState icon="document" title="Nothing waiting" description="New student, PWD and senior citizen requests appear here." />
          ) : (
            <ul className="divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white">
              {[...pendingStatuses].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))).map((s: any) => (
                <li key={s.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <span className="pill pill-ocean">{SPECIAL_LABEL[s.status_type] || s.status_type}</span>
                    <p className="mt-1 font-semibold text-slate-900">{[s.user?.first_name, s.user?.last_name].filter(Boolean).join(' ') || s.user?.username || 'Resident'}</p>
                    <p className="text-sm text-slate-600">Sent {String(s.created_at || '').slice(0, 10)}</p>
                  </div>
                  <button type="button" className="btn btn-primary" onClick={() => { setStatusDetail(s); setStatusDetailOpen(true) }}>Review</button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {detailOpen && activeTab === 'residents' && (
        <ResidentDetailModal
          userId={Number(selected?.id)}
          basic={selected}
          onClose={() => setDetailOpen(false)}
          onStatusChange={(id, status) => updateRowStatus(String(id), status)}
        />
      )}
      {detailOpen && activeTab === 'transfers' && (
        <TransferRequestModal open={true} onClose={() => setDetailOpen(false)} transfer={selected} />
      )}
      {statusDetailOpen && (
        <SpecialStatusDetailModal
          status={statusDetail}
          onClose={() => { setStatusDetail(null); setStatusDetailOpen(false) }}
          onActionComplete={async () => {
            await refetchPendingStatuses()
            await refetchApprovedStatuses()
          }}
          setLoading={(v) => setStatusActionLoading(v)}
          loadingId={statusActionLoading}
        />
      )}
    </div>
  )
}

// Detail modal embedded for simplicity
function ResidentDetailModal({ userId, basic, onClose, onStatusChange }: { userId: number; basic: any; onClose: () => void; onStatusChange: (id: number, status: 'verified' | 'pending' | 'suspended') => void }) {
  const currentUser = useAdminStore((s) => s.user)
  const [data, setData] = useState<any>(basic)
  const [loading, setLoading] = useState(true) // Start with loading to show skeleton
  const [error, setError] = useState<string | null>(null)
  const [actionLoading, setActionLoading] = useState<'approve' | 'reject' | null>(null)

  // Watermarked viewer state
  const [viewingDoc, setViewingDoc] = useState<{
    type: 'id_front' | 'id_back',
    reason: string
  } | null>(null)
  const [showReasonModal, setShowReasonModal] = useState<{
    type: 'id_front' | 'id_back'
  } | null>(null)

  // Permission check
  const hasIdViewPermission = currentUser?.permissions?.includes('residents:id_view') ?? false

  // Derive current status from latest data (use basic immediately for buttons)
  const status: 'verified' | 'pending' | 'suspended' = ((): any => {
    const u = data || basic
    if (!u) return 'pending'
    if (u?.is_active === false) return 'suspended'
    if (u?.admin_verified) return 'verified'
    return 'pending'
  })()

  const hasData = !loading && data

  useEffect(() => {
    let mounted = true
    ;(async () => {
      try {
        setLoading(true)
        setError(null)
        const res = await userApi.getUserById(userId)
        const u = (res as any)?.data || res
        if (mounted && u) setData(u)
      } catch (e: any) {
        setError(handleApiError(e))
      } finally {
        if (mounted) setLoading(false)
      }
    })()
    return () => { mounted = false }
  }, [userId])

  const approveFromModal = async () => {
    try {
      setError(null)
      setActionLoading('approve')
      await userApi.verifyUser(Number(userId))
      onStatusChange(userId, 'verified')
      // Reflect locally in modal
      setData((prev: any) => ({ ...(prev || {}), admin_verified: true, is_active: true }))
      // Invalidate caches to reflect verification immediately
      invalidateMultiple([CACHE_KEYS.RESIDENTS, CACHE_KEYS.PENDING_VERIFICATIONS, CACHE_KEYS.DASHBOARD])
    } catch (e: any) {
      setError(handleApiError(e))
    } finally {
      setActionLoading(null)
    }
  }

  const rejectFromModal = async () => {
    const reason = window.prompt('Enter a reason for rejection (optional):', 'Verification rejected by admin') || 'Verification rejected by admin'
    try {
      setError(null)
      setActionLoading('reject')
      await userApi.rejectUser(Number(userId), reason)
      onStatusChange(userId, 'suspended')
      // Reflect locally in modal
      setData((prev: any) => ({ ...(prev || {}), is_active: false, admin_verified: false }))
      // Invalidate caches to reflect rejection immediately
      invalidateMultiple([CACHE_KEYS.RESIDENTS, CACHE_KEYS.PENDING_VERIFICATIONS, CACHE_KEYS.DASHBOARD])
    } catch (e: any) {
      setError(handleApiError(e))
    } finally {
      setActionLoading(null)
    }
  }

  const handleConfirmView = (reason: string, notes: string) => {
    if (!showReasonModal) return

    const fullReason = notes ? `${reason} - ${notes}` : reason
    setViewingDoc({ type: showReasonModal.type, reason: fullReason })
    setShowReasonModal(null)
  }

  return (
    <>
    <Modal
      open={true}
      onOpenChange={(o) => { if (!o) onClose() }}
      busy={actionLoading !== null}
      title={basic?.name || 'Resident'}
      description={status === 'pending' ? 'Check the ID and selfie, then approve or reject.' : undefined}
      footer={(
        <ModalActions>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={actionLoading !== null}>Close</button>
          {hasData && status === 'pending' ? (
            <button type="button" className="btn btn-secondary text-red-700" onClick={rejectFromModal} disabled={actionLoading !== null}>
              {actionLoading === 'reject' ? 'Rejecting...' : 'Reject'}
            </button>
          ) : null}
          {hasData && status === 'pending' ? (
            <button type="button" className="btn btn-success" onClick={approveFromModal} disabled={actionLoading !== null}>
              {actionLoading === 'approve' ? 'Approving...' : 'Approve resident'}
            </button>
          ) : null}
        </ModalActions>
      )}
    >
      <div>
        {loading && !data && (
          <div className="space-y-4">
            <div className="flex items-start gap-4">
              <div className="w-14 h-14 sm:w-16 sm:h-16 bg-neutral-200 rounded-lg animate-pulse" />
              <div className="flex-1 space-y-2">
                <div className="h-5 w-32 bg-neutral-200 rounded animate-pulse" />
                <div className="h-4 w-48 bg-neutral-200 rounded animate-pulse" />
                <div className="h-4 w-24 bg-neutral-200 rounded animate-pulse" />
              </div>
            </div>
            <div className="space-y-3">
              <div className="h-4 w-32 bg-neutral-200 rounded animate-pulse" />
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="h-44 sm:h-48 bg-neutral-200 rounded border animate-pulse" />
                <div className="h-44 sm:h-48 bg-neutral-200 rounded border animate-pulse" />
              </div>
            </div>
          </div>
        )}
        {error && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded p-3 mb-4">{error}</div>}
        {hasData && (
          <>
            <div className="flex items-start gap-4">
              {data?.profile_picture ? (
                <img src={mediaUrl(data.profile_picture)} alt={data?.name || ''} className="w-14 h-14 sm:w-16 sm:h-16 rounded-lg object-cover" />
              ) : (
                <div className="w-14 h-14 sm:w-16 sm:h-16 bg-ocean-gradient rounded-lg flex items-center justify-center text-white font-bold">{(data?.first_name?.[0]||'U')+(data?.last_name?.[0]||'')}</div>
              )}
              <div>
                <h3 className="text-lg font-semibold">{[data?.first_name, data?.last_name].filter(Boolean).join(' ') || 'Unknown'}</h3>
                <p className="text-sm text-neutral-600">@{data?.username || <span className="italic text-neutral-400">no username</span>} • {data?.email || <span className="italic text-neutral-400">no email</span>}</p>
                {data?.municipality_name && (<p className="text-sm text-neutral-600">{data.municipality_name}</p>)}
                <div className="mt-2">
                  <span className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-sm font-medium ${status === 'verified' ? 'bg-forest-100 text-forest-700' : status === 'pending' ? 'bg-yellow-100 text-yellow-700' : 'bg-red-100 text-red-700'}`}>
                    {status === 'verified' ? (
                      <>
                        <Check className="w-4 h-4" aria-hidden="true" />
                        <span>Verified</span>
                      </>
                    ) : status === 'pending' ? (
                      <>
                        <Hourglass className="w-4 h-4" aria-hidden="true" />
                        <span>Pending</span>
                      </>
                    ) : (
                      <span>Suspended</span>
                    )}
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-6">
              <h4 className="text-sm font-semibold mb-3">ID Verification</h4>
              <div className="space-y-4">
                {/* ID Front */}
                <div>
                  <label className="block text-xs text-neutral-600 mb-2">ID Front</label>
                  {viewingDoc?.type === 'id_front' ? (
                    <WatermarkedImageViewer
                      userId={userId}
                      docType="id_front"
                      reason={viewingDoc.reason}
                      municipalityName={data?.municipality_name || 'Unknown'}
                      residentId={userId}
                      onError={(err) => {
                        console.error('Failed to load ID front:', err)
                        setViewingDoc(null)
                      }}
                    />
                  ) : (
                    <>
                      {data?.valid_id_front && hasIdViewPermission && (
                        <button
                          onClick={() => setShowReasonModal({ type: 'id_front' })}
                          className="px-4 py-2 text-sm font-medium text-ocean-600 border border-ocean-600 rounded-lg hover:bg-ocean-50 transition-colors"
                        >
                          View ID Front
                        </button>
                      )}
                      {data?.valid_id_front && !hasIdViewPermission && (
                        <span className="text-sm text-neutral-400">No permission to view ID documents</span>
                      )}
                      {!data?.valid_id_front && (
                        <span className="text-sm text-neutral-500">Not uploaded</span>
                      )}
                    </>
                  )}
                </div>

                {/* ID Back */}
                <div>
                  <label className="block text-xs text-neutral-600 mb-2">ID Back</label>
                  {viewingDoc?.type === 'id_back' ? (
                    <WatermarkedImageViewer
                      userId={userId}
                      docType="id_back"
                      reason={viewingDoc.reason}
                      municipalityName={data?.municipality_name || 'Unknown'}
                      residentId={userId}
                      onError={(err) => {
                        console.error('Failed to load ID back:', err)
                        setViewingDoc(null)
                      }}
                    />
                  ) : (
                    <>
                      {data?.valid_id_back && hasIdViewPermission && (
                        <button
                          onClick={() => setShowReasonModal({ type: 'id_back' })}
                          className="px-4 py-2 text-sm font-medium text-ocean-600 border border-ocean-600 rounded-lg hover:bg-ocean-50 transition-colors"
                        >
                          View ID Back
                        </button>
                      )}
                      {data?.valid_id_back && !hasIdViewPermission && (
                        <span className="text-sm text-neutral-400">No permission to view ID documents</span>
                      )}
                      {!data?.valid_id_back && (
                        <span className="text-sm text-neutral-500">Not uploaded</span>
                      )}
                    </>
                  )}
                </div>

                {!data?.valid_id_front && !data?.valid_id_back && (
                  <p className="text-sm text-neutral-500">No ID documents uploaded.</p>
                )}
              </div>
            </div>
          </>
        )}
      </div>

    </Modal>
      <ViewIDReasonModal
        isOpen={!!showReasonModal}
        docType={showReasonModal?.type || 'id_front'}
        onClose={() => setShowReasonModal(null)}
        onConfirm={handleConfirmView}
      />
    </>
  )
}

function SpecialStatusDetailModal({
  status,
  onClose,
  onActionComplete,
  setLoading,
  loadingId,
}: {
  status: any
  onClose: () => void
  onActionComplete: () => void
  setLoading: (id: string | null) => void
  loadingId: string | null
}) {
  const [detail, setDetail] = useState<any>(status)
  const [error, setError] = useState<string | null>(null)
  const [docBlobUrls, setDocBlobUrls] = useState<Partial<Record<'student_id' | 'cor' | 'pwd_id' | 'senior_id', string>>>({})

  useEffect(() => {
    let mounted = true
    const loadDetail = async () => {
      if (!status?.id) return
      try {
        const res = await specialStatusAdminApi.getDetail(status.id)
        const data = (res as any)?.data || res
        if (mounted) setDetail(data)
      } catch (e: any) {
        if (mounted) setError(handleApiError(e))
      }
    }
    loadDetail()
    return () => { mounted = false }
  }, [status?.id])

  useEffect(() => {
    let cancelled = false
    const source = detail || status || {}
    const statusId = Number(source?.id || 0)
    const docs: Array<{ type: 'student_id' | 'cor' | 'pwd_id' | 'senior_id'; path?: string | null }> = [
      { type: 'student_id', path: source?.student_id_path },
      { type: 'cor', path: source?.cor_path },
      { type: 'pwd_id', path: source?.pwd_id_path },
      { type: 'senior_id', path: source?.senior_id_path },
    ]
    const toFetch = docs.filter((d) => !!d.path)
    if (!statusId || toFetch.length === 0) {
      setDocBlobUrls({})
      return
    }

    const createdUrls: string[] = []
    const fetchDocuments = async () => {
      const nextUrls: Partial<Record<'student_id' | 'cor' | 'pwd_id' | 'senior_id', string>> = {}
      await Promise.all(
        toFetch.map(async (doc) => {
          try {
            const res: any = await specialStatusAdminApi.getDocumentBlob(statusId, doc.type)
            const blob = res?.data
            const contentType = String(res?.headers?.['content-type'] || '')
            if (!(blob instanceof Blob) || contentType.includes('application/json')) {
              return
            }
            const objectUrl = URL.createObjectURL(blob)
            createdUrls.push(objectUrl)
            nextUrls[doc.type] = objectUrl
          } catch {
            // Keep fallback to legacy/media URLs when blob fetch fails.
          }
        })
      )
      if (!cancelled) {
        setDocBlobUrls(nextUrls)
      }
    }

    void fetchDocuments()
    return () => {
      cancelled = true
      createdUrls.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [
    status?.id,
    detail?.id,
    detail?.student_id_path,
    detail?.cor_path,
    detail?.pwd_id_path,
    detail?.senior_id_path,
  ])

  const approve = async () => {
    if (!detail?.id) return
    try {
      setLoading(String(detail.id))
      await specialStatusAdminApi.approve(detail.id)
      await onActionComplete()
      onClose()
      showToast('Status approved', 'success')
    } catch (e: any) {
      setError(handleApiError(e))
    } finally {
      setLoading(null)
    }
  }

  const reject = async () => {
    if (!detail?.id) return
    const reason = window.prompt('Rejection reason:', 'Documents not sufficient') || ''
    if (!reason) return
    try {
      setLoading(String(detail.id))
      await specialStatusAdminApi.reject(detail.id, reason)
      await onActionComplete()
      onClose()
      showToast('Status rejected', 'success')
    } catch (e: any) {
      setError(handleApiError(e))
    } finally {
      setLoading(null)
    }
  }

  const renderDoc = (
    label: string,
    path?: string | null,
    docType?: 'student_id' | 'cor' | 'pwd_id' | 'senior_id'
  ) => {
    if (!path) {
      return <div className="text-sm text-neutral-500">No {label} uploaded</div>
    }
    const blobUrl = docType ? docBlobUrls[docType] : ''
    const fallbackUrl = /^https?:\/\//i.test(String(path || '')) ? mediaUrl(path) : ''
    const url = blobUrl || fallbackUrl
    if (!url) {
      return <div className="text-sm text-neutral-500">Loading {label}...</div>
    }
    const isPdf = String(path).toLowerCase().endsWith('.pdf')
    return (
      <div className="space-y-2">
        <div className="text-sm font-medium">{label}</div>
        {isPdf ? (
          <a href={url} target="_blank" rel="noreferrer" className="text-sm text-ocean-600 hover:underline">
            View PDF
          </a>
        ) : (
          <img src={url} alt={label} className="w-full max-h-64 object-contain border rounded" />
        )}
      </div>
    )
  }

  return (
    <Modal
      open={true}
      onOpenChange={(o) => { if (!o) onClose() }}
      busy={loadingId !== null}
      title={[detail?.user?.first_name, detail?.user?.last_name].filter(Boolean).join(' ') || 'Special status request'}
      description={`${SPECIAL_LABEL[detail?.status_type] || detail?.status_type || ''} request`}
      footer={(
        <ModalActions>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={loadingId !== null}>Close</button>
          {detail?.status === 'pending' ? <button type="button" className="btn btn-secondary text-red-700" onClick={reject} disabled={loadingId !== null}>Reject</button> : null}
          {detail?.status === 'pending' ? <button type="button" className="btn btn-success" onClick={approve} disabled={loadingId !== null}>Approve</button> : null}
        </ModalActions>
      )}
    >
      <div className="space-y-4">
        {error && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded p-3">{error}</div>}
        <div>
          <div className="text-sm text-neutral-500">Resident</div>
          <div className="font-medium">{[detail?.user?.first_name, detail?.user?.last_name].filter(Boolean).join(' ') || detail?.user?.username || 'Resident'}</div>
          <div className="text-sm text-neutral-600 capitalize">{detail?.status_type} • {detail?.status}</div>
        </div>
        {detail?.status_type === 'student' && (
          <div className="space-y-3">
            <div className="text-sm"><span className="font-medium">School:</span> {detail?.school_name || 'N/A'}</div>
            {(detail?.semester_start || detail?.semester_end) && (
              <div className="text-sm">
                <span className="font-medium">Semester:</span>{' '}
                {(detail?.semester_start || 'N/A')} to {(detail?.semester_end || 'N/A')}
              </div>
            )}
            {renderDoc('Student ID', detail?.student_id_path, 'student_id')}
            {renderDoc('Certificate of Registration', detail?.cor_path, 'cor')}
          </div>
        )}
        {detail?.status_type === 'pwd' && (
          <div className="space-y-3">
            {detail?.disability_type && (
              <div className="text-sm"><span className="font-medium">Disability Type:</span> {detail?.disability_type}</div>
            )}
            {renderDoc('PWD ID', detail?.pwd_id_path, 'pwd_id')}
          </div>
        )}
        {detail?.status_type === 'senior' && (
          <div className="space-y-3">
            {renderDoc('Senior Citizen ID', detail?.senior_id_path, 'senior_id')}
          </div>
        )}
      </div>
    </Modal>
  )
}

