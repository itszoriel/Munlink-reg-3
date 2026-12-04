import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { adminApi, handleApiError, documentsAdminApi, showToast, auditAdminApi } from '../lib/api'
import { useCachedFetch } from '../lib/useCachedFetch'
import { CACHE_KEYS, invalidateMultiple } from '../lib/dataStore'
import { ClipboardList, Hourglass, Cog, CheckCircle, PartyPopper, Smartphone, Package as PackageIcon, Search, ShieldCheck, Ban, Printer, QrCode } from 'lucide-react'
import { EmptyState, Modal, ModalActions, SkeletonList } from '@munlink/ui'
import { useAdminStore } from '../lib/store'

type Status = 'all' | 'pending' | 'barangay_processing' | 'barangay_approved' | 'barangay_rejected' | 'approved' | 'processing' | 'ready' | 'completed' | 'picked_up' | 'rejected'

type SupportingDocumentEntry = {
  path: string
  requirement?: string
}

const normalizeSupportingDocuments = (value: any): SupportingDocumentEntry[] => {
  let list: any = value
  if (!list) return []
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list)
    } catch {
      return []
    }
  }
  if (!Array.isArray(list)) return []
  const normalized: SupportingDocumentEntry[] = []
  for (const entry of list) {
    if (typeof entry === 'string') {
      const path = entry.trim()
      if (path) normalized.push({ path })
      continue
    }
    if (entry && typeof entry === 'object') {
      const path = String(entry.path || entry.url || entry.file || '').trim()
      if (!path) continue
      const requirement = entry.requirement ? String(entry.requirement) : undefined
      normalized.push({ path, requirement })
    }
  }
  return normalized
}

const getPaymentMeta = (request: any) => {
  const feeDue = Number(request.final_fee ?? request.original_fee ?? 0)
  const paymentStatus = String(request.payment_status || '').toLowerCase()
  const manualStatus = String(request.manual_payment_status || '').toLowerCase()
  const officeStatus = String(request.office_payment_status || '').toLowerCase()
  const settledByBackend = Boolean(request.is_payment_settled)
  const isPaid = settledByBackend || paymentStatus === 'paid' || !!request.paid_at || manualStatus === 'approved' || officeStatus === 'verified'
  if (feeDue <= 0) {
    return { label: 'No fee', badgeClass: 'bg-slate-100 text-slate-700', settled: true, required: false }
  }
  if (paymentStatus === 'waived') {
    return {
      label: 'Fee waived',
      badgeClass: 'bg-slate-100 text-slate-700',
      settled: true,
      required: false,
    }
  }
  if (isPaid) {
    return {
      label: 'Paid',
      badgeClass: 'bg-emerald-100 text-emerald-700',
      settled: true,
      required: true,
    }
  }
  if (manualStatus === 'submitted') {
    return {
      label: 'Proof Under Review',
      badgeClass: 'bg-amber-100 text-amber-700',
      settled: false,
      required: true,
    }
  }
  if (officeStatus === 'code_sent') {
    return {
      label: 'Awaiting Office Verification',
      badgeClass: 'bg-amber-100 text-amber-700',
      settled: false,
      required: true,
    }
  }
  return {
    label: 'Unpaid',
    badgeClass: 'bg-rose-100 text-rose-700',
    settled: false,
    required: true,
  }
}

const buildFormalRemarks = (draft: { purpose?: string; civil_status?: string; age?: string; resident?: string; document?: string }) => {
  const resident = String(draft.resident || 'the resident').trim()
  const document = String(draft.document || 'the requested document').trim()
  const purpose = String(draft.purpose || 'official transactions').trim().toLowerCase()
  const civil = String(draft.civil_status || '').trim().toLowerCase()
  const ageNum = Number(draft.age)
  const profileBits: string[] = []
  if (Number.isFinite(ageNum) && ageNum > 0) profileBits.push(`${ageNum} years old`)
  if (civil) profileBits.push(civil)
  const profileClause = profileBits.length > 0 ? `, ${profileBits.join(', ')},` : ''
  return `Upon review of the submitted records, this office certifies that ${resident}${profileClause} has requested a ${document} for ${purpose}. This statement is issued upon the applicant's request for lawful and official use, subject to validation against municipal records.`
}

export default function Requests() {
  const navigate = useNavigate()
  const user = useAdminStore((s) => s.user)
  const role = user?.role
  const barangayName = user?.barangay_name
  const [searchParams, setSearchParams] = useSearchParams()
  const [statusFilter, setStatusFilterState] = useState<Status>('all')
  const [error, setError] = useState<string | null>(null)
  const [deliveryFilter, setDeliveryFilter] = useState<'all' | 'digital' | 'pickup'>('all')
  const [searchInput, setSearchInput] = useState('')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [bulkBusy, setBulkBusy] = useState(false)
  // Status groups and payment filter can arrive from the dashboard queue links.
  const urlStatus = searchParams.get('status') || ''
  const paymentFilter = searchParams.get('payment') || ''
  const statusQuery = statusFilter !== 'all' ? statusFilter : (urlStatus || undefined)
  const setStatusFilter = (s: Status) => {
    setStatusFilterState(s)
    if (urlStatus || paymentFilter) setSearchParams({}, { replace: true })
  }

  useEffect(() => {
    const id = window.setTimeout(() => setQuery(searchInput.trim()), 350)
    return () => window.clearTimeout(id)
  }, [searchInput])
  useEffect(() => { setSelected(new Set()) }, [statusQuery, query, deliveryFilter, paymentFilter])

  const fetchRequests = () => adminApi.getRequests({ page: 1, per_page: 100, status: statusQuery, q: query || undefined })

  // Use cached fetch for requests with status filter
  const { data: requestsData, loading } = useCachedFetch(
    CACHE_KEYS.DOCUMENT_REQUESTS,
    fetchRequests,
    { dependencies: [statusQuery, query], staleTime: 60 * 1000, refreshInterval: 60 * 1000 }
  )

  // Process requests data
  const rows = useMemo(() => {
    const list = ((requestsData as any)?.requests || []) as any[]
    return list.map((r: any) => {
      const raw = (r.status || 'pending').toLowerCase()
      const normalized = raw === 'in_progress'
        ? 'processing'
        : raw === 'resolved'
          ? 'ready'
          : raw === 'closed'
            ? 'completed'
            : raw === 'ready_for_pickup'
              ? 'ready'
              : raw
      let extra: any = undefined
      try {
        const rawNotes = r.additional_notes
        if (rawNotes && typeof rawNotes === 'string' && rawNotes.trim().startsWith('{')) {
          extra = JSON.parse(rawNotes)
        }
      } catch {}
      return {
        id: r.request_number || r.id || 'REQ',
        resident: [r.user?.first_name, r.user?.last_name].filter(Boolean).join(' ') || 'Unknown',
        document: r.document_type?.name || 'Document',
        purpose: r.purpose || '',
        details: extra?.text || '',
        civil_status: extra?.civil_status || r.civil_status || '',
        submitted: (r.created_at || '').slice(0, 10),
        status: normalized,
        priority: r.priority || 'normal',
        delivery_method: (r.delivery_method === 'physical' ? 'pickup' : r.delivery_method) || 'digital',
        delivery_address: r.delivery_address || '',
        request_id: r.id,
        document_file: r.document_file,
        authority_level: (r.document_type?.authority_level || 'municipal').toLowerCase(),
        status_raw: raw,
        resident_input: (r as any).resident_input,
        admin_edited_content: (r as any).admin_edited_content,
        additional_notes: r.additional_notes,
        has_claim_token: !!(r as any).qr_code,
        original_fee: r.original_fee,
        final_fee: r.final_fee,
        applied_exemption: r.applied_exemption,
        payment_status: r.payment_status,
        payment_method: r.payment_method,
        manual_payment_status: r.manual_payment_status,
        manual_payment_id_last4: r.manual_payment_id_last4,
        manual_review_notes: r.manual_review_notes,
        manual_payment_proof_path: r.manual_payment_proof_path,
        office_payment_status: r.office_payment_status,
        paid_at: r.paid_at,
        is_payment_settled: Boolean((r as any).is_payment_settled),
        payment_required: Boolean((r as any).payment_required),
        supporting_documents: (r as any).supporting_documents,
      }
    })
  }, [requestsData])

  // Use cached fetch for request stats
  const { data: statsData, refetch: refetchStats } = useCachedFetch(
    'request_stats',
    () => adminApi.getRequestStats(),
    { staleTime: 2 * 60 * 1000 }
  )
  const stats = statsData ? {
    total_requests: (statsData as any).total_requests || 0,
    pending_requests: (statsData as any).pending_requests || 0,
    barangay_processing_requests: (statsData as any).barangay_processing_requests || 0,
    barangay_approved_requests: (statsData as any).barangay_approved_requests || 0,
    barangay_rejected_requests: (statsData as any).barangay_rejected_requests || 0,
    processing_requests: (statsData as any).processing_requests || 0,
    ready_requests: (statsData as any).ready_requests || 0,
    completed_requests: (statsData as any).completed_requests || 0
  } : null

  // Actions
  const [actionLoading, setActionLoading] = useState<string | null>(null)
  const actionKey = (action: string, id?: number | string | null) => (id === undefined || id === null ? null : `${action}:${id}`)
  const isActionLoading = (action: string, id?: number | string | null) => actionLoading === actionKey(action, id)
  const [rejectForId, setRejectForId] = useState<number | null>(null)
  const [rejectReason, setRejectReason] = useState<string>('')
  const [rejectStatus, setRejectStatus] = useState<'rejected' | 'barangay_rejected'>('rejected')
  const [paymentRejectForId, setPaymentRejectForId] = useState<number | null>(null)
  const [paymentRejectNotes, setPaymentRejectNotes] = useState<string>('')
  const [editFor, setEditFor] = useState<null | {
    id: number
    purpose: string
    remarks: string
    civil_status: string
    age?: string
    resident?: string
    document?: string
    requestNumber?: string
  }>(null)
  const [savingEditAction, setSavingEditAction] = useState<'save' | 'save-generate' | null>(null)
  const [reviewFor, setReviewFor] = useState<any | null>(null)
  const [historyFor, setHistoryFor] = useState<number | null>(null)
  const [historyRows, setHistoryRows] = useState<any[]>([])
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [moreForId, setMoreForId] = useState<number | null>(null)
  const [paymentMenuForId, setPaymentMenuForId] = useState<number | null>(null)
  const isBarangayAdmin = role === 'barangay_admin'
  const isMunicipalLike = role === 'municipal_admin' || role === 'superadmin' || role === 'provincial_admin'
  const scopeBanner = isBarangayAdmin ? (
    <div className="mb-4 rounded-lg border border-ocean-200 bg-ocean-50 px-4 py-3 text-sm text-ocean-800">
      Barangay admin view � showing requests for your barangay{barangayName ? `: ${barangayName}` : ''}. Actions are limited to your barangay.
    </div>
  ) : null

  const visibleRows = rows.filter((r) => {
    // If Ready filter is active, and delivery filter is 'all', force pickup-only per requirements
    const effectiveDelivery = deliveryFilter === 'all' && statusFilter === 'ready' ? 'pickup' : deliveryFilter
    if (effectiveDelivery !== 'all' && r.delivery_method !== (effectiveDelivery === 'pickup' ? 'pickup' : 'digital')) return false
    if (paymentFilter === 'submitted' && String(r.manual_payment_status || '').toLowerCase() !== 'submitted') return false
    return true
  })

  // A pickup request can be marked ready in bulk only when the single-row action would allow it.
  const canMarkReady = (r: any) => {
    if (r.status !== 'processing' || r.delivery_method !== 'pickup' || !r.has_claim_token) return false
    const fee = Number(r.final_fee ?? r.original_fee ?? 0)
    return !(fee > 0 && !getPaymentMeta(r).settled)
  }
  const selectable = (r: any) => canMarkReady(r) || r.status === 'ready'
  const selectedRows = visibleRows.filter((r) => selected.has(r.request_id))
  const readyToMark = selectedRows.filter(canMarkReady)
  const toggle = (id: number) => setSelected((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  // Use refetch from the primary hook (now force-fetches, bypassing freshness/enabled guards)
  const { refetch: refetchRequests } = useCachedFetch(
    CACHE_KEYS.DOCUMENT_REQUESTS,
    fetchRequests,
    { dependencies: [statusQuery, query], staleTime: 2 * 60 * 1000 }
  )
  const refresh = async () => {
    try {
      await refetchRequests()
      await refetchStats()
      // Invalidate related caches to ensure dashboard and other views update
      invalidateMultiple([
        CACHE_KEYS.DASHBOARD,
        CACHE_KEYS.DASHBOARD_ACTIVITY,
        CACHE_KEYS.PENDING_VERIFICATIONS,
        'request_stats' // Stats cache key
      ])
    } catch (e: any) {
      setError(handleApiError(e))
    }
  }

  const statusCards = [
    { status: 'all', label: 'All Requests', count: stats?.total_requests ?? 0, icon: 'clipboard', color: 'neutral' },
    { status: 'pending', label: 'Pending Review', count: stats?.pending_requests ?? 0, icon: 'hourglass', color: 'yellow' },
    { status: 'processing', label: 'Processing', count: stats?.processing_requests ?? 0, icon: 'cog', color: 'ocean' },
    { status: 'ready', label: 'Ready for Pickup', count: stats?.ready_requests ?? 0, icon: 'check', color: 'forest' },
  ]

  if (isBarangayAdmin) {
    statusCards.splice(1, 0, {
      status: 'barangay_processing',
      label: 'Barangay Queue',
      count: (stats?.barangay_processing_requests ?? 0) + (stats?.barangay_approved_requests ?? 0),
      icon: 'shield',
      color: 'ocean'
    })
  }



  const handleViewPdf = async (row: any) => {
    try {
      setActionLoading(actionKey('view-pdf', row.request_id))
      const res: any = await documentsAdminApi.downloadPdfBlob(row.request_id)
      if (res?.data) openBlobInNewTab(res.data as Blob)
    } catch (e: any) {
      showToast(handleApiError(e), 'error')
    } finally {
      setActionLoading(null)
    }
  }

  const handleViewPaymentProof = async (row: any) => {
    try {
      setActionLoading(actionKey('view-proof', row.request_id))
      const res: any = await documentsAdminApi.getManualPaymentProofBlob(row.request_id)
      if (res?.data) openBlobInNewTab(res.data as Blob)
    } catch (e: any) {
      showToast(handleApiError(e), 'error')
    } finally {
      setActionLoading(null)
    }
  }

  const handleViewSupportingDocument = async (row: any, index: number) => {
    try {
      setActionLoading(actionKey(`view-support-${index}`, row.request_id))
      const res: any = await documentsAdminApi.downloadSupportingDocumentBlob(row.request_id, index)
      if (res?.data) openBlobInNewTab(res.data as Blob)
    } catch (e: any) {
      showToast(handleApiError(e), 'error')
    } finally {
      setActionLoading(null)
    }
  }

  const handleVerifyOfficePayment = async (row: any) => {
    const entered = window.prompt('Enter the resident office payment code (e.g., ABC123):')
    if (entered === null) return
    const code = entered.trim().toUpperCase()
    if (!code) {
      showToast('Payment code is required', 'error')
      return
    }
    try {
      setActionLoading(actionKey('verify-office-payment', row.request_id))
      await documentsAdminApi.verifyOfficePayment(row.request_id, code)
      await refresh()
      showToast('Office payment verified', 'success')
    } catch (e: any) {
      showToast(handleApiError(e), 'error')
    } finally {
      setActionLoading(null)
    }
  }

  const handleResendOfficeCode = async (row: any) => {
    try {
      setActionLoading(actionKey('resend-office-code', row.request_id))
      await documentsAdminApi.resendOfficePaymentCode(row.request_id)
      await refresh()
      showToast('Office payment code resent', 'success')
    } catch (e: any) {
      showToast(handleApiError(e), 'error')
    } finally {
      setActionLoading(null)
    }
  }

  const handleApproveManualPayment = async (row: any) => {
    try {
      setActionLoading(actionKey('approve-payment', row.request_id))
      await documentsAdminApi.approveManualPayment(row.request_id)
      await refresh()
      showToast('Manual payment approved', 'success')
    } catch (e: any) {
      showToast(handleApiError(e), 'error')
    } finally {
      setActionLoading(null)
    }
  }

  const openRejectPayment = (row: any) => {
    setPaymentRejectForId(row.request_id)
    setPaymentRejectNotes('')
  }

  const submitRejectPayment = async () => {
    if (!paymentRejectForId) return
    try {
      setActionLoading(actionKey('reject-payment', paymentRejectForId))
      await documentsAdminApi.rejectManualPayment(paymentRejectForId, paymentRejectNotes)
      await refresh()
      showToast('Manual payment rejected', 'success')
      setPaymentRejectForId(null)
    } catch (e: any) {
      showToast(handleApiError(e), 'error')
    } finally {
      setActionLoading(null)
    }
  }

  const handleApprove = async (row: any) => {
    try {
      setActionLoading(actionKey('approve', row.request_id))
      await documentsAdminApi.updateStatus(row.request_id, 'approved')
      await refresh()
      showToast('Request approved', 'success')
    } catch (e: any) {
      showToast(handleApiError(e), 'error')
    } finally {
      setActionLoading(null)
    }
  }

  const handleBarangayStart = async (row: any) => {
    try {
      setActionLoading(actionKey('barangay-start', row.request_id))
      await documentsAdminApi.updateStatus(row.request_id, 'barangay_processing')
      await refresh()
      showToast('Barangay review started', 'success')
    } catch (e: any) {
      showToast(handleApiError(e), 'error')
    } finally {
      setActionLoading(null)
    }
  }

  const handleBarangayApprove = async (row: any) => {
    try {
      setActionLoading(actionKey('barangay-approve', row.request_id))
      await documentsAdminApi.updateStatus(row.request_id, 'barangay_approved')
      await refresh()
      showToast('Barangay approved', 'success')
    } catch (e: any) {
      showToast(handleApiError(e), 'error')
    } finally {
      setActionLoading(null)
    }
  }

  const handleStartProcessing = async (row: any) => {
    try {
      setActionLoading(actionKey('start-processing', row.request_id))
      await documentsAdminApi.updateStatus(row.request_id, 'processing')
      await refresh()
      showToast('Started processing', 'success')
    } catch (e: any) {
      showToast(handleApiError(e), 'error')
    } finally {
      setActionLoading(null)
    }
  }

  const handleGenerateClaim = async (row: any) => {
    try {
      setActionLoading(actionKey('generate-claim', row.request_id))
      await documentsAdminApi.claimToken(row.request_id)
      await refresh()
      showToast('Claim token generated', 'success')
    } catch (e: any) {
      showToast(handleApiError(e), 'error')
    } finally {
      setActionLoading(null)
    }
  }

  // (replaced by handleStartProcessing)

  const handleSetReady = async (row: any) => {
    try {
      setActionLoading(actionKey('mark-ready', row.request_id))
      const res = await documentsAdminApi.readyForPickup(row.request_id)
      await refresh()
      const claim = (res as any)?.claim || (res as any)?.data?.claim
      if (claim?.code_masked) {
        showToast(`Ready for pickup. Claim code: ${claim.code_masked}`, 'success')
      } else {
        showToast('Request marked as ready for pickup', 'success')
      }
    } catch (e: any) {
      showToast(handleApiError(e), 'error')
    } finally {
      setActionLoading(null)
    }
  }

  const handlePickedUp = async (row: any) => {
    try {
      setActionLoading(actionKey('mark-picked', row.request_id))
      await documentsAdminApi.updateStatus(row.request_id, 'picked_up', 'Verified and released to resident')
      await refresh()
      showToast('Marked as picked up', 'success')
    } catch (e: any) {
      showToast(handleApiError(e), 'error')
    } finally {
      setActionLoading(null)
    }
  }

  const handleComplete = async (row: any) => {
    try {
      setActionLoading(actionKey('mark-complete', row.request_id))
      await documentsAdminApi.updateStatus(row.request_id, 'completed')
      await refresh()
      showToast('Request completed', 'success')
    } catch (e: any) {
      showToast(handleApiError(e), 'error')
    } finally {
      setActionLoading(null)
    }
  }

  const openReject = (row: any) => {
    const nextStatus = String(row.status || '').startsWith('barangay') ? 'barangay_rejected' : 'rejected'
    setRejectStatus(nextStatus as 'rejected' | 'barangay_rejected')
    setRejectForId(row.request_id)
    setRejectReason('')
  }

  const submitReject = async () => {
    if (!rejectForId) return
    try {
      setActionLoading(actionKey('reject', rejectForId))
      await documentsAdminApi.updateStatus(rejectForId, rejectStatus, undefined, rejectReason || 'Request rejected by admin')
      setRejectForId(null)
      setRejectReason('')
      await refresh()
      showToast('Request rejected', 'success')
    } catch (e: any) {
      showToast(handleApiError(e), 'error')
    } finally {
      setActionLoading(null)
    }
  }

  const handleBulkReady = async () => {
    if (readyToMark.length === 0) return
    setBulkBusy(true)
    let ok = 0
    const failed: string[] = []
    // One request at a time through the same endpoint as the row action, so every
    // precondition, notification and audit entry still applies.
    for (const row of readyToMark) {
      try {
        await documentsAdminApi.readyForPickup(row.request_id)
        ok += 1
      } catch (e: any) {
        failed.push(`${row.id}: ${handleApiError(e)}`)
      }
    }
    setBulkBusy(false)
    setSelected(new Set())
    await refresh()
    if (failed.length === 0) showToast(`${ok} request${ok === 1 ? '' : 's'} marked ready for pickup`, 'success')
    else showToast(`${ok} marked ready. ${failed.length} could not be updated: ${failed.join('; ')}`, 'error')
  }

  const printSlips = () => {
    const rowsToPrint = selectedRows.filter((r) => r.status === 'ready' || canMarkReady(r))
    if (rowsToPrint.length === 0) return
    document.body.classList.add('printing-claim-slips')
    const cleanup = () => { document.body.classList.remove('printing-claim-slips'); window.removeEventListener('afterprint', cleanup) }
    window.addEventListener('afterprint', cleanup)
    window.setTimeout(() => window.print(), 50)
  }

  return (
    <div className="min-h-screen">
      <div className="claim-slips hidden" aria-hidden="true">
        {selectedRows.map((r) => (
          <div key={r.request_id} className="claim-slip">
            <p className="claim-slip-office">{user?.admin_municipality_name || 'Municipal office'}{r.authority_level === 'barangay' ? ' · Barangay hall' : ''}</p>
            <p className="claim-slip-title">Claim slip</p>
            <p className="claim-slip-number">{r.id}</p>
            <table>
              <tbody>
                <tr><th>Resident</th><td>{r.resident}</td></tr>
                <tr><th>Document</th><td>{r.document}</td></tr>
                <tr><th>Purpose</th><td>{r.purpose || '-'}</td></tr>
                <tr><th>Fee</th><td>{Number(r.final_fee ?? r.original_fee ?? 0) > 0 ? `PHP ${Number(r.final_fee ?? r.original_fee).toFixed(2)}` : 'None'}</td></tr>
                <tr><th>Claim at</th><td>{r.delivery_address || 'Issuing office'}</td></tr>
              </tbody>
            </table>
            <p className="claim-slip-note">Resident presents a valid ID and the claim code or QR from their MunLink account. Released by: ____________________ Date: ____________</p>
          </div>
        ))}
      </div>
      <div className="mb-6">
        {scopeBanner}
        <h1 className="text-2xl font-semibold text-slate-900">Document requests</h1>
        <p className="mt-1 text-sm text-slate-600">Search, process and release resident requests.</p>
      </div>

      {(urlStatus || paymentFilter) && statusFilter === 'all' && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-md border border-navy-200 bg-navy-50 px-4 py-2.5 text-sm text-navy-900">
          <span>{paymentFilter === 'submitted' ? 'Showing requests with payment proof to confirm.' : `Showing: ${urlStatus.split(',').map((x) => x.replace(/_/g, ' ')).join(', ')}`}</span>
          <button type="button" className="font-medium underline" onClick={() => setSearchParams({}, { replace: true })}>Show all</button>
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        {statusCards.map((item) => (
          <button key={item.status} aria-pressed={statusFilter === item.status} onClick={() => setStatusFilter(item.status as Status)} className={`text-left p-4 rounded-lg border bg-white transition-colors ${statusFilter === item.status ? 'border-navy-700 ring-1 ring-navy-700' : 'border-slate-200 hover:border-slate-300'}`}>
            <div className="flex items-center justify-between mb-2">
              <span className="text-2xl">
                {(() => {
                  const code = String(item.icon)
                  if (code === 'clipboard') return <ClipboardList className="w-6 h-6" aria-hidden="true" />
                  if (code === 'hourglass') return <Hourglass className="w-6 h-6" aria-hidden="true" />
                  if (code === 'cog') return <Cog className="w-6 h-6" aria-hidden="true" />
                  if (code === 'check') return <CheckCircle className="w-6 h-6" aria-hidden="true" />
                  if (code === 'party') return <PartyPopper className="w-6 h-6" aria-hidden="true" />
                  if (code === 'shield') return <ShieldCheck className="w-6 h-6" aria-hidden="true" />
                  if (code === 'ban') return <Ban className="w-6 h-6" aria-hidden="true" />
                  return <ClipboardList className="w-6 h-6" aria-hidden="true" />
                })()}
              </span>
              <span className="text-2xl font-semibold tabular-nums text-slate-900">{item.count}</span>
            </div>
            <p className="text-sm font-medium text-neutral-700">{item.label}</p>
          </button>
        ))}
      </div>

      <div className="bg-white rounded-lg border border-slate-200 overflow-visible">
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative w-full lg:max-w-sm">
            <label htmlFor="requests-search" className="sr-only">Search requests</label>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" aria-hidden="true" />
            <input
              id="requests-search"
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Resident name, request no. or document"
              className="input-field w-full pl-9"
            />
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <select
              name="deliveryFilter"
              id="requests-delivery-filter"
              aria-label="Filter by delivery method"
              value={deliveryFilter}
              onChange={(e) => setDeliveryFilter(e.target.value as any)}
              className="px-4 py-2 bg-white border border-neutral-200 rounded-lg text-sm font-medium"
            >
              <option value="all">All Delivery Types</option>
              <option value="digital">Digital</option>
              <option value="pickup">Pickup</option>
            </select>
            <button className="btn-secondary" onClick={()=> navigate('/verify-ticket')}>
              <QrCode className="w-4 h-4" aria-hidden="true" /> Scan claim stub
            </button>
          </div>
        </div>

        {selected.size > 0 && (
          <div className="flex flex-col gap-2 border-b border-slate-200 bg-navy-50 px-6 py-3 sm:flex-row sm:items-center sm:justify-between" role="region" aria-label="Bulk actions">
            <span className="text-sm font-medium text-navy-900">{selected.size} selected</span>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-primary" disabled={bulkBusy || readyToMark.length === 0} onClick={handleBulkReady}>
                {bulkBusy ? 'Updating…' : `Mark ${readyToMark.length} ready for pickup`}
              </button>
              <button type="button" className="btn-secondary" onClick={printSlips}>
                <Printer className="h-4 w-4" aria-hidden="true" /> Print claim slips
              </button>
              <button type="button" className="btn-ghost" onClick={() => setSelected(new Set())}>Clear</button>
            </div>
          </div>
        )}

        {error && <div className="px-6 py-3 text-sm text-red-700 bg-red-50 border-b border-red-200">{error}</div>}
        <div className="divide-y divide-neutral-200">
          {loading && (
            <div className="px-6 py-6">
              <div className="h-6 w-40 skeleton rounded mb-4" />
              <div className="space-y-2">{[...Array(5)].map((_, i) => (<div key={i} className="h-16 skeleton rounded" />))}</div>
            </div>
          )}
          {!loading && visibleRows.length === 0 && (
            <div className="px-6 py-6">
              <EmptyState
                icon="document"
                title={statusFilter !== 'all' || deliveryFilter !== 'all' || query || urlStatus || paymentFilter ? "No requests match" : "No document requests"}
                description={query ? `Nothing matches “${query}”. Check the spelling or search by request number.` : statusFilter !== 'all' || deliveryFilter !== 'all' || urlStatus || paymentFilter ? "Try another status or delivery filter." : "Residents haven't submitted any document requests yet."}
                action={statusFilter !== 'all' || deliveryFilter !== 'all' || query || urlStatus || paymentFilter ? (
                  <button className="btn btn-secondary" onClick={() => { setStatusFilter('all'); setDeliveryFilter('all'); setSearchInput(''); setSearchParams({}, { replace: true }) }}>Clear filters</button>
                ) : undefined}
              />
            </div>
          )}
          {!loading && visibleRows.map((request) => {
            const feeDue = Number(request.final_fee ?? request.original_fee ?? 0)
            const paymentMeta = getPaymentMeta(request)
            const paymentSettled = paymentMeta.settled
            const paymentRequired = paymentMeta.required
            const manualNeedsReview = request.payment_method === 'manual_qr'
              && request.manual_payment_status === 'submitted'
              && request.payment_status === 'pending'
            const officeNeedsVerification = request.delivery_method === 'pickup'
              && feeDue > 0
              && !paymentSettled
              && request.office_payment_status !== 'verified'
            return (
              <div key={request.id} id={`req-${request.request_id}`} className={`px-6 py-5 transition-colors group ${selected.has(request.request_id) ? 'bg-navy-50/60' : 'hover:bg-slate-50'}`}>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                  <div className="sm:col-span-1 flex items-center">
                    {selectable(request) ? (
                      <input
                        type="checkbox"
                        className="h-5 w-5 rounded border-slate-400 text-navy-700"
                        checked={selected.has(request.request_id)}
                        onChange={() => toggle(request.request_id)}
                        aria-label={`Select request ${request.id} from ${request.resident}`}
                      />
                    ) : <span className="sr-only">Not selectable</span>}
                  </div>
                  <div className="sm:col-span-11 grid grid-cols-1 sm:grid-cols-12 gap-4 items-center min-w-0">
                    <div className="sm:col-span-3 min-w-0">
                      <p className="font-semibold text-slate-900 truncate">{request.resident}</p>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm text-slate-700">{request.document}</p>
                        {(request.priority === 'urgent' || request.priority === 'high') && (
                          <span className="inline-flex items-center rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-xs font-medium text-red-800">{request.priority === 'urgent' ? 'Urgent' : 'High priority'}</span>
                        )}
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700">
                          {request.delivery_method === 'digital' ? (
                            <>
                              <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Digital</span>
                            </>
                          ) : (
                            <>
                              <PackageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Pickup</span>
                            </>
                          )}
                        </span>
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${paymentMeta.badgeClass}`}>
                          {paymentMeta.label}
                        </span>
                      </div>
                    </div>
                    <div className="sm:col-span-2 min-w-0">
                      <p className="text-sm tabular-nums text-slate-700 truncate">{request.id}</p>
                      <p className="text-xs text-slate-600">Request no.</p>
                    </div>
                    <div className="sm:col-span-2 min-w-0">
                      <p className="text-sm text-neutral-700 truncate">{request.purpose}</p>
                      {(request.civil_status || request.details) && (
                        <p className="text-xs text-neutral-600 truncate">{[request.civil_status, request.details].filter(Boolean).join(' | ')}</p>
                      )}
                      {(request.final_fee !== undefined || request.applied_exemption || request.payment_status) && (
                        <p className="text-xs text-neutral-600 truncate">
                          {request.applied_exemption
                            ? `Exempted: ${String(request.applied_exemption).toUpperCase()}`
                            : `Fee: PHP ${Number(request.final_fee ?? request.original_fee ?? 0).toFixed(2)}`}
                          {` | Payment: ${paymentMeta.label}`}
                          {request.payment_method === 'manual_qr' && request.manual_payment_status ? ` | Manual: ${request.manual_payment_status}` : ''}
                          {request.delivery_method === 'pickup' && request.office_payment_status ? ` | Office: ${request.office_payment_status}` : ''}
                        </p>
                      )}
                    </div>
                    <div className="sm:col-span-1">
                      <p className="text-sm text-neutral-700">{request.submitted}</p>
                      <p className="text-xs text-neutral-600">Submitted</p>
                    </div>
                    <div className="sm:col-span-2 sm:pr-2">
                      <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] sm:text-xs font-medium ${
                        request.status === 'pending'
                          ? 'bg-yellow-100 text-yellow-700'
                          : request.status === 'barangay_processing'
                            ? 'bg-ocean-100 text-ocean-800'
                            : request.status === 'barangay_approved'
                              ? 'bg-emerald-100 text-emerald-700'
                              : request.status === 'barangay_rejected'
                                ? 'bg-rose-100 text-rose-700'
                                : request.status === 'processing'
                                  ? 'bg-ocean-100 text-ocean-700'
                                  : request.status === 'ready'
                                    ? 'bg-forest-100 text-forest-700'
                                    : request.status === 'picked_up'
                                      ? 'bg-emerald-100 text-emerald-700'
                                      : 'bg-slate-100 text-slate-700'
                      }`}>
                        {request.status === 'pending' && <Hourglass className="w-3.5 h-3.5" aria-hidden="true" />}
                        {request.status === 'barangay_processing' && <Hourglass className="w-3.5 h-3.5" aria-hidden="true" />}
                        {request.status === 'barangay_approved' && <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />}
                        {request.status === 'barangay_rejected' && <Ban className="w-3.5 h-3.5" aria-hidden="true" />}
                        {request.status === 'processing' && <Cog className="w-3.5 h-3.5" aria-hidden="true" />}
                        {request.status === 'ready' && <CheckCircle className="w-3.5 h-3.5" aria-hidden="true" />}
                        <span>{request.status === 'picked_up' ? 'Picked Up' : (request.status.charAt(0).toUpperCase() + request.status.slice(1).replace('_', ' '))}</span>
                      </span>
                    </div>
                    <div className="sm:col-span-2 sm:pl-2 flex flex-col items-start sm:items-end gap-2">
                      <div className="relative w-full sm:w-auto flex justify-start sm:justify-end">
                        <div className="flex flex-wrap justify-start sm:justify-end gap-2 w-full sm:w-auto">
                          {(manualNeedsReview || officeNeedsVerification) && (
                            <div className="relative">
                              <button
                                className="w-full sm:w-auto px-3 py-2 bg-emerald-100 hover:bg-emerald-200 text-emerald-800 rounded-lg text-xs sm:text-sm font-medium transition-colors"
                                onClick={() => {
                                  setPaymentMenuForId(paymentMenuForId === request.request_id ? null : request.request_id)
                                  setMoreForId(null)
                                }}
                              >{manualNeedsReview ? 'Verify Payment' : 'Verify Office Payment'}</button>
                              {paymentMenuForId === request.request_id && (
                                <div className="absolute right-0 top-full mt-2 z-10 bg-white border border-neutral-200 rounded-lg shadow-md w-44 py-1">
                                  {manualNeedsReview && (
                                    <>
                                      <button
                                        className="block w-full text-left px-3 py-2 text-xs hover:bg-neutral-50"
                                        onClick={() => { setPaymentMenuForId(null); handleApproveManualPayment(request) }}
                                        disabled={isActionLoading('approve-payment', request.request_id)}
                                      >{isActionLoading('approve-payment', request.request_id) ? 'Approving...' : 'Approve Payment'}</button>
                                      <button
                                        className="block w-full text-left px-3 py-2 text-xs hover:bg-neutral-50"
                                        onClick={() => { setPaymentMenuForId(null); openRejectPayment(request) }}
                                      >Reject Payment</button>
                                    </>
                                  )}
                                  {officeNeedsVerification && (
                                    <>
                                      <button
                                        className="block w-full text-left px-3 py-2 text-xs hover:bg-neutral-50"
                                        onClick={() => { setPaymentMenuForId(null); handleVerifyOfficePayment(request) }}
                                        disabled={isActionLoading('verify-office-payment', request.request_id)}
                                      >{isActionLoading('verify-office-payment', request.request_id) ? 'Verifying...' : 'Verify with Code'}</button>
                                      <button
                                        className="block w-full text-left px-3 py-2 text-xs hover:bg-neutral-50"
                                        onClick={() => { setPaymentMenuForId(null); handleResendOfficeCode(request) }}
                                        disabled={isActionLoading('resend-office-code', request.request_id)}
                                      >{isActionLoading('resend-office-code', request.request_id) ? 'Resending...' : 'Resend Code'}</button>
                                    </>
                                  )}
                                  {manualNeedsReview && request.manual_payment_proof_path && (
                                    <button
                                      className="block w-full text-left px-3 py-2 text-xs hover:bg-neutral-50"
                                      onClick={() => { setPaymentMenuForId(null); handleViewPaymentProof(request) }}
                                      disabled={isActionLoading('view-proof', request.request_id)}
                                    >View Proof</button>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                          <div className="relative">
                            <button
                              className="w-full sm:w-auto px-3 py-2 bg-white border border-neutral-200 hover:bg-neutral-50 text-neutral-800 rounded-lg text-xs sm:text-sm font-medium transition-colors"
                              onClick={() => {
                                setMoreForId(moreForId===request.request_id?null:request.request_id)
                                setPaymentMenuForId(null)
                              }}
                            >More</button>
                            {moreForId===request.request_id && (
                              <div className="absolute right-0 top-full mt-2 z-10 bg-white border border-neutral-200 rounded-lg shadow-md w-44 py-1">
                                <button className="block w-full text-left px-3 py-2 text-xs hover:bg-neutral-50" onClick={()=> { setReviewFor(request); setMoreForId(null) }}>Review Request</button>
                                <button className="block w-full text-left px-3 py-2 text-xs hover:bg-neutral-50" onClick={async ()=> {
                                  try {
                                    setLoadingHistory(true); setHistoryFor(request.request_id); setMoreForId(null)
                                    const res = await auditAdminApi.list({ entity_type: 'document_request', entity_id: request.request_id, per_page: 50 })
                                    const data: any = (res as any)
                                    setHistoryRows(data.logs || data.data?.logs || [])
                                  } finally { setLoadingHistory(false) }
                                }}>History</button>
                                {request.document_file && (
                                  <button className="block w-full text-left px-3 py-2 text-xs hover:bg-neutral-50" onClick={()=> { setMoreForId(null); handleViewPdf(request) }}>View Document</button>
                                )}
                                {request.manual_payment_proof_path && (
                                  <button className="block w-full text-left px-3 py-2 text-xs hover:bg-neutral-50" onClick={()=> { setMoreForId(null); handleViewPaymentProof(request) }}>View Payment Proof</button>
                                )}
                                <button className="block w-full text-left px-3 py-2 text-xs text-rose-700 hover:bg-rose-50" onClick={()=> { setMoreForId(null); openReject(request) }}>Reject</button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                      {!manualNeedsReview && (
                        <div className="w-full flex flex-wrap justify-start sm:justify-end gap-2">
                          {(() => {
                          const hasPdf = !!request.document_file
                          const isPending = request.status === 'pending'
                          const isApproved = request.status === 'approved'
                          const isProcessing = request.status === 'processing'
                          const isReady = request.status === 'ready'
                          const isPickup = request.delivery_method === 'pickup'
                          const pickupPaymentPending = isPickup
                            && Number(request.final_fee ?? request.original_fee ?? 0) > 0
                            && !paymentSettled
                          const hasToken = !!request.has_claim_token
                          const isBarangayProcessing = request.status === 'barangay_processing'
                          const isBarangayApproved = request.status === 'barangay_approved'
                          const isBarangayRejected = request.status === 'barangay_rejected'
                          const isBarangayDoc = (request.authority_level || '') === 'barangay'

                          if (isBarangayRejected) {
                            return <span className="text-xs font-medium text-rose-700">Rejected at barangay</span>
                          }

                          if (isBarangayProcessing) {
                            if (isBarangayAdmin) {
                              return (
                                <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
                                  <button
                                    onClick={() => handleBarangayApprove(request)}
                                    className="w-full sm:w-auto px-3 py-2 bg-emerald-100 hover:bg-emerald-200 text-emerald-700 rounded-lg text-xs sm:text-sm font-medium transition-colors disabled:opacity-60"
                                    disabled={isActionLoading('barangay-approve', request.request_id)}
                                  >{isActionLoading('barangay-approve', request.request_id) ? 'Saving...' : 'Approve at Barangay'}</button>
                                  <button
                                    onClick={() => openReject(request)}
                                    className="w-full sm:w-auto px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-lg text-xs sm:text-sm font-medium transition-colors"
                                  >Reject</button>
                                </div>
                              )
                            }
                            return <span className="text-xs text-neutral-600">Awaiting barangay review</span>
                          }

                          if (isBarangayApproved) {
                            if (isBarangayAdmin) {
                              if (!isBarangayDoc) {
                                return <span className="text-xs text-neutral-600">Waiting for municipal processing</span>
                              }
                              return (
                                <button
                                  onClick={() => handleStartProcessing(request)}
                                  className="w-full sm:w-auto px-3 py-2 bg-ocean-100 hover:bg-ocean-200 text-ocean-700 rounded-lg text-xs sm:text-sm font-medium transition-colors disabled:opacity-60"
                                  disabled={isActionLoading('start-processing', request.request_id)}
                                >{isActionLoading('start-processing', request.request_id) ? 'Starting...' : 'Start Processing'}</button>
                              )
                            }
                            if (isMunicipalLike) {
                              return (
                                <button
                                  onClick={() => handleApprove(request)}
                                  className="w-full sm:w-auto px-3 py-2 bg-emerald-100 hover:bg-emerald-200 text-emerald-700 rounded-lg text-xs sm:text-sm font-medium transition-colors disabled:opacity-60"
                                  disabled={isActionLoading('approve', request.request_id)}
                                >{isActionLoading('approve', request.request_id) ? 'Approving...' : 'Approve (Municipal)'}</button>
                              )
                            }
                          }

                          if (isPending) {
                            if (isBarangayAdmin) {
                              return (
                                <button
                                  onClick={() => handleBarangayStart(request)}
                                  className="w-full sm:w-auto px-3 py-2 bg-ocean-100 hover:bg-ocean-200 text-ocean-700 rounded-lg text-xs sm:text-sm font-medium transition-colors disabled:opacity-60"
                                  disabled={isActionLoading('barangay-start', request.request_id)}
                                >{isActionLoading('barangay-start', request.request_id) ? 'Starting...' : 'Start Barangay Review'}</button>
                              )
                            }
                            return (
                              <button
                                onClick={() => handleApprove(request)}
                                className="w-full sm:w-auto px-3 py-2 bg-yellow-100 hover:bg-yellow-200 text-yellow-700 rounded-lg text-xs sm:text-sm font-medium transition-colors disabled:opacity-60"
                                disabled={isActionLoading('approve', request.request_id)}
                              >{isActionLoading('approve', request.request_id) ? 'Approving...' : 'Approve'}</button>
                            )
                          }

                          if (isApproved) {
                            if (!isPickup && paymentRequired && !paymentSettled) {
                              return <span className="text-xs text-amber-700">Awaiting resident payment before processing</span>
                            }
                            return (
                              <button
                                onClick={() => handleStartProcessing(request)}
                                className="w-full sm:w-auto px-3 py-2 bg-ocean-100 hover:bg-ocean-200 text-ocean-700 rounded-lg text-xs sm:text-sm font-medium transition-colors disabled:opacity-60"
                                disabled={isActionLoading('start-processing', request.request_id)}
                              >{isActionLoading('start-processing', request.request_id) ? 'Starting...' : 'Start Processing'}</button>
                            )
                          }

                          if (isProcessing) {
                            if (isPickup) {
                              if (pickupPaymentPending) {
                                return <span className="text-xs text-amber-700">Verify payment before ready-for-pickup</span>
                              }
                              if (!hasToken) {
                                return (
                                  <button
                                    onClick={() => handleGenerateClaim(request)}
                                    className="w-full sm:w-auto px-3 py-2 bg-forest-100 hover:bg-forest-200 text-forest-700 rounded-lg text-xs sm:text-sm font-medium transition-colors disabled:opacity-60"
                                    disabled={isActionLoading('generate-claim', request.request_id)}
                                  >{isActionLoading('generate-claim', request.request_id) ? 'Generating...' : 'Generate Claim Token'}</button>
                                )
                              }
                              return (
                                <button
                                  onClick={() => handleSetReady(request)}
                                  className="w-full sm:w-auto px-3 py-2 bg-forest-100 hover:bg-forest-200 text-forest-700 rounded-lg text-xs sm:text-sm font-medium transition-colors disabled:opacity-60"
                                  disabled={isActionLoading('mark-ready', request.request_id)}
                                >{isActionLoading('mark-ready', request.request_id) ? 'Updating...' : 'Mark Ready for Pickup'}</button>
                              )
                            }
                            if (paymentRequired && !paymentSettled) {
                              return <span className="text-xs text-amber-700">Payment pending before PDF generation</span>
                            }
                            if (!hasPdf) {
                              return (
                                <button
                                  onClick={() => {
                                    const edited = (request as any).admin_edited_content || {}
                                    const resident = (request as any).resident_input || {}
                                    const legacyNotes = (request as any).additional_notes
                                    let remarks = ''
                                    if (edited && edited.remarks) remarks = edited.remarks
                                    else if (resident && resident.remarks) remarks = resident.remarks
                                    else if (typeof legacyNotes === 'string') remarks = legacyNotes
                                    const ageVal = (edited?.age ?? resident?.age)
                                    setEditFor({
                                      id: request.request_id,
                                      purpose: (edited?.purpose || request.purpose || ''),
                                      remarks: remarks || '',
                                      civil_status: (edited?.civil_status || request.civil_status || ''),
                                      age: (ageVal !== undefined && ageVal !== null) ? String(ageVal) : '',
                                      resident: request.resident,
                                      document: request.document,
                                      requestNumber: request.id,
                                    })
                                  }}
                                  className="w-full sm:w-auto px-3 py-2 bg-neutral-100 hover:bg-neutral-200 text-neutral-800 rounded-lg text-xs sm:text-sm font-medium transition-colors"
                                >Edit / Generate PDF</button>
                              )
                            }
                            return (
                              <button
                                onClick={() => handleComplete(request)}
                                className="w-full sm:w-auto px-3 py-2 bg-forest-100 hover:bg-forest-200 text-forest-700 rounded-lg text-xs sm:text-sm font-medium transition-colors disabled:opacity-60"
                                disabled={isActionLoading('mark-complete', request.request_id)}
                              >{isActionLoading('mark-complete', request.request_id) ? 'Completing...' : 'Mark Completed'}</button>
                            )
                          }

                          if (isReady) {
                            if (isPickup) {
                              if (pickupPaymentPending) {
                                return <span className="text-xs text-amber-700">Verify payment before release</span>
                              }
                              return (
                                <button
                                  onClick={() => handlePickedUp(request)}
                                  className="w-full sm:w-auto px-3 py-2 bg-emerald-100 hover:bg-emerald-200 text-emerald-700 rounded-lg text-xs sm:text-sm font-medium transition-colors disabled:opacity-60"
                                  disabled={isActionLoading('mark-picked', request.request_id)}
                                >{isActionLoading('mark-picked', request.request_id) ? 'Saving...' : 'Mark Picked Up'}</button>
                              )
                            }
                            return (
                              <>
                                <button
                                  onClick={() => handleComplete(request)}
                                  className="w-full sm:w-auto px-3 py-2 bg-forest-100 hover:bg-forest-200 text-forest-700 rounded-lg text-xs sm:text-sm font-medium transition-colors disabled:opacity-60"
                                  disabled={isActionLoading('mark-complete', request.request_id)}
                                >{isActionLoading('mark-complete', request.request_id) ? 'Completing...' : 'Mark Completed'}</button>
                                <button
                                  onClick={() => handleViewPdf(request)}
                                  className="w-full sm:w-auto px-3 py-2 bg-white border border-neutral-200 hover:bg-neutral-50 text-neutral-800 rounded-lg text-xs sm:text-sm font-medium transition-colors disabled:opacity-60"
                                  disabled={isActionLoading('view-pdf', request.request_id)}
                                >{isActionLoading('view-pdf', request.request_id) ? 'Opening...' : 'View Document'}</button>
                              </>
                            )
                          }

                          return null
                          })()}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </div>
      <Modal
        open={rejectForId !== null}
        onOpenChange={(o) => { if (!o) setRejectForId(null) }}
        busy={rejectForId !== null && isActionLoading('reject', rejectForId)}
        size="sm"
        title="Reject request"
        description="The resident sees this reason in their request history."
        footer={
          <ModalActions>
            <button type="button" className="btn btn-secondary" onClick={() => setRejectForId(null)}>Cancel</button>
            <button type="button" className="btn btn-danger" disabled={!rejectReason.trim() || (rejectForId !== null && isActionLoading('reject', rejectForId))} onClick={submitReject}>
              {rejectForId !== null && isActionLoading('reject', rejectForId) ? 'Rejecting...' : 'Reject request'}
            </button>
          </ModalActions>
        }
      >
        <label htmlFor="reject-reason" className="mb-1 block text-sm font-medium text-slate-800">Reason</label>
        <textarea id="reject-reason" className="input-field resize-y" rows={4} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="e.g. Missing required details" />
      </Modal>

      <Modal
        open={paymentRejectForId !== null}
        onOpenChange={(o) => { if (!o) setPaymentRejectForId(null) }}
        busy={paymentRejectForId !== null && isActionLoading('reject-payment', paymentRejectForId)}
        size="sm"
        title="Reject payment proof"
        description="The resident can upload a new receipt after reading your reason."
        footer={
          <ModalActions>
            <button type="button" className="btn btn-secondary" onClick={() => setPaymentRejectForId(null)}>Cancel</button>
            <button type="button" className="btn btn-danger" disabled={!paymentRejectNotes.trim() || (paymentRejectForId !== null && isActionLoading('reject-payment', paymentRejectForId))} onClick={submitRejectPayment}>
              {paymentRejectForId !== null && isActionLoading('reject-payment', paymentRejectForId) ? 'Rejecting...' : 'Reject payment'}
            </button>
          </ModalActions>
        }
      >
        <label htmlFor="payment-reject-reason" className="mb-1 block text-sm font-medium text-slate-800">Reason</label>
        <textarea id="payment-reject-reason" className="input-field resize-y" rows={4} value={paymentRejectNotes} onChange={(e) => setPaymentRejectNotes(e.target.value)} placeholder="e.g. The receipt is unclear or the amount does not match" />
      </Modal>

      <Modal
        open={!!reviewFor}
        onOpenChange={(o) => { if (!o) setReviewFor(null) }}
        size="lg"
        title={reviewFor ? reviewFor.document : 'Request'}
        description={reviewFor ? [reviewFor.resident, reviewFor.id].filter(Boolean).join(' · ') : undefined}
        footer={<ModalActions><button type="button" className="btn btn-secondary" onClick={() => setReviewFor(null)}>Close</button></ModalActions>}
      >
        {reviewFor ? (() => {
          const parse = (value: any) => {
            if (typeof value !== 'string') return value || {}
            try { return JSON.parse(value) } catch { return {} }
          }
          const residentInput: any = parse(reviewFor.resident_input)
          const editedInput: any = parse(reviewFor.admin_edited_content)
          const paymentMeta = getPaymentMeta(reviewFor)
          const docs = normalizeSupportingDocuments(reviewFor.supporting_documents)
          const fee = Number(reviewFor.final_fee ?? reviewFor.original_fee ?? 0)
          const submitted = {
            Purpose: residentInput?.purpose || reviewFor.purpose,
            'Civil status': residentInput?.civil_status || reviewFor.civil_status,
            Age: residentInput?.age,
            Remarks: residentInput?.remarks || (typeof reviewFor.additional_notes === 'string' ? reviewFor.additional_notes : ''),
          }
          const edited = {
            Purpose: editedInput?.purpose,
            'Civil status': editedInput?.civil_status,
            Age: editedInput?.age,
            Remarks: editedInput?.remarks,
          }
          const hasEdits = Object.values(edited).some((v) => v !== undefined && v !== null && String(v).trim() !== '')
          const show = (v: any) => (v === undefined || v === null || String(v).trim() === '' ? <span className="text-slate-400">Not given</span> : String(v))
          const statusLabel = String(reviewFor.status || '').replace(/_/g, ' ')
          return (
            <div className="space-y-6 text-sm">
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
                <div><dt className="text-slate-500">Status</dt><dd className="font-medium capitalize text-slate-900">{statusLabel || '—'}</dd></div>
                <div><dt className="text-slate-500">Submitted</dt><dd className="font-medium text-slate-900">{reviewFor.submitted || '—'}</dd></div>
                <div><dt className="text-slate-500">Release</dt><dd className="font-medium capitalize text-slate-900">{reviewFor.delivery_method === 'digital' ? 'Digital copy' : reviewFor.delivery_method === 'pickup' ? 'Pick up at office' : reviewFor.delivery_method || '—'}</dd></div>
                <div><dt className="text-slate-500">Fee</dt><dd className="font-medium tabular-nums text-slate-900">{fee > 0 ? `₱${fee.toFixed(2)}` : 'Free'}</dd></div>
              </dl>

              <section>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="font-semibold text-slate-900">Payment</h3>
                  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${paymentMeta.badgeClass}`}>{paymentMeta.label}</span>
                </div>
                {fee > 0 ? (
                  <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <div><dt className="text-slate-500">Method</dt><dd className="text-slate-900">{reviewFor.payment_method === 'manual_qr' ? 'QR Ph' : reviewFor.payment_method ? String(reviewFor.payment_method).replace(/_/g, ' ') : 'Pay at office'}</dd></div>
                    <div><dt className="text-slate-500">QR Ph proof</dt><dd className="capitalize text-slate-900">{reviewFor.manual_payment_status ? String(reviewFor.manual_payment_status).replace(/_/g, ' ') : '—'}</dd></div>
                    <div><dt className="text-slate-500">Office payment</dt><dd className="capitalize text-slate-900">{reviewFor.office_payment_status ? String(reviewFor.office_payment_status).replace(/_/g, ' ') : '—'}</dd></div>
                  </dl>
                ) : <p className="text-slate-600">This document has no fee.</p>}
              </section>

              <section>
                <h3 className="mb-2 font-semibold text-slate-900">What the resident entered</h3>
                <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {(['Purpose', 'Civil status', 'Age'] as const).map((k) => (
                    <div key={k}><dt className="text-slate-500">{k}</dt><dd className="break-words text-slate-900">{show(submitted[k])}</dd></div>
                  ))}
                  <div className="sm:col-span-3"><dt className="text-slate-500">Remarks</dt><dd className="whitespace-pre-wrap break-words text-slate-900">{show(submitted.Remarks)}</dd></div>
                </dl>
              </section>

              {hasEdits ? (
                <section>
                  <h3 className="mb-2 font-semibold text-slate-900">What the office changed for the document</h3>
                  <dl className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-3">
                    {(['Purpose', 'Civil status', 'Age'] as const).map((k) => (
                      <div key={k}><dt className="text-slate-500">{k}</dt><dd className="break-words text-slate-900">{show(edited[k])}</dd></div>
                    ))}
                    <div className="sm:col-span-3"><dt className="text-slate-500">Remarks</dt><dd className="whitespace-pre-wrap break-words text-slate-900">{show(edited.Remarks)}</dd></div>
                  </dl>
                </section>
              ) : null}

              <section>
                <h3 className="mb-2 font-semibold text-slate-900">Supporting documents</h3>
                {docs.length === 0 ? (
                  <p className="text-slate-600">None uploaded.</p>
                ) : (
                  <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                    {docs.map((doc, index) => (
                      <li key={`${reviewFor.request_id}-doc-${index}`} className="flex items-center justify-between gap-3 px-3 py-2">
                        <span className="min-w-0 break-words text-slate-800">{index + 1}. {doc.requirement || 'Uploaded file'}</span>
                        <button type="button" className="btn btn-ghost px-2 text-navy-700" onClick={() => handleViewSupportingDocument(reviewFor, index)} disabled={isActionLoading(`view-support-${index}`, reviewFor.request_id)}>
                          {isActionLoading(`view-support-${index}`, reviewFor.request_id) ? 'Opening...' : 'Open'}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          )
        })() : null}
      </Modal>

      <Modal
        open={!!editFor}
        onOpenChange={(o) => { if (!o) setEditFor(null) }}
        busy={savingEditAction !== null}
        size="md"
        title="Edit what prints on the document"
        description={editFor ? [editFor.document, editFor.resident, editFor.requestNumber].filter(Boolean).join(' · ') : undefined}
        footer={editFor ? (
          <ModalActions>
            <button type="button" className="btn btn-secondary" onClick={() => setEditFor(null)} disabled={savingEditAction !== null}>Cancel</button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={savingEditAction !== null}
              onClick={async () => {
                try {
                  setSavingEditAction('save')
                  await documentsAdminApi.updateContent(editFor.id, { purpose: editFor.purpose || undefined, remarks: editFor.remarks || undefined, civil_status: editFor.civil_status || undefined, age: (editFor.age && !Number.isNaN(Number(editFor.age))) ? Number(editFor.age) : undefined })
                  await refresh()
                  setEditFor(null)
                  showToast('Content saved', 'success')
                } catch (e: any) {
                  showToast(handleApiError(e), 'error')
                } finally {
                  setSavingEditAction(null)
                }
              }}
            >{savingEditAction === 'save' ? 'Saving...' : 'Save'}</button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={savingEditAction !== null}
              onClick={async () => {
                try {
                  setSavingEditAction('save-generate')
                  await documentsAdminApi.updateContent(editFor.id, { purpose: editFor.purpose || undefined, remarks: editFor.remarks || undefined, civil_status: editFor.civil_status || undefined, age: (editFor.age && !Number.isNaN(Number(editFor.age))) ? Number(editFor.age) : undefined })
                  await documentsAdminApi.generatePdf(editFor.id)
                  await refresh()
                  const fileRes: any = await documentsAdminApi.downloadPdfBlob(editFor.id)
                  if (fileRes?.data) openBlobInNewTab(fileRes.data as Blob)
                  setEditFor(null)
                  showToast('Saved and generated', 'success')
                } catch (e: any) {
                  showToast(handleApiError(e), 'error')
                } finally {
                  setSavingEditAction(null)
                }
              }}
            >{savingEditAction === 'save-generate' ? 'Working...' : 'Save and generate PDF'}</button>
          </ModalActions>
        ) : undefined}
      >
        {editFor ? (
          <div className="space-y-4">
            <div>
              <label htmlFor="edit-purpose" className="mb-1 block text-sm font-medium text-slate-800">Purpose</label>
              <input id="edit-purpose" className="input-field" value={editFor.purpose} onChange={(e) => setEditFor({ ...editFor, purpose: e.target.value })} />
            </div>
            <div>
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="edit-remarks" className="block text-sm font-medium text-slate-800">Remarks</label>
                <button type="button" className="btn btn-ghost px-2 text-navy-700" onClick={() => setEditFor({ ...editFor, remarks: buildFormalRemarks(editFor) })}>
                  Write formal remarks for me
                </button>
              </div>
              <textarea id="edit-remarks" className="input-field resize-y" rows={5} value={editFor.remarks} onChange={(e) => setEditFor({ ...editFor, remarks: e.target.value })} placeholder="Extra context printed on the document" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="edit-civil" className="mb-1 block text-sm font-medium text-slate-800">Civil status</label>
                <input id="edit-civil" className="input-field" value={editFor.civil_status} onChange={(e) => setEditFor({ ...editFor, civil_status: e.target.value })} placeholder="e.g. single" />
              </div>
              <div>
                <label htmlFor="edit-age" className="mb-1 block text-sm font-medium text-slate-800">Age</label>
                <input id="edit-age" className="input-field" type="number" min={0} value={editFor.age || ''} onChange={(e) => setEditFor({ ...editFor, age: e.target.value })} />
              </div>
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={historyFor !== null}
        onOpenChange={(o) => { if (!o) setHistoryFor(null) }}
        size="sm"
        title="Request history"
        description={historyFor !== null ? String(historyFor) : undefined}
        footer={<ModalActions><button type="button" className="btn btn-secondary" onClick={() => setHistoryFor(null)}>Close</button></ModalActions>}
      >
        {loadingHistory ? (
          <SkeletonList rows={3} avatar={false} label="Loading history" />
        ) : historyRows.length === 0 ? (
          <p className="text-sm text-slate-600">No entries yet.</p>
        ) : (
          <ol className="space-y-3 border-l border-slate-200 pl-4 text-sm">
            {historyRows.map((l, i) => (
              <li key={i}>
                <p className="font-medium capitalize text-slate-900">{String(l.action || '').replace(/_/g, ' ')}</p>
                <p className="text-slate-500">{String(l.created_at || '').replace('T', ' ').slice(0, 16)} · {l.actor_role || 'admin'}</p>
              </li>
            ))}
          </ol>
        )}
      </Modal>
    </div>
  )
}

  const openBlobInNewTab = (blob: Blob) => {
    const objectUrl = URL.createObjectURL(blob)
    window.open(objectUrl, '_blank', 'noopener,noreferrer')
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000)
  }
