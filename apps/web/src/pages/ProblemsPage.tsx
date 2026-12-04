import { StatusBadge, Card, EmptyState } from '@munlink/ui'
import TownPicker from '@/components/TownPicker'
import { useMemo, useState } from 'react'
import GatedAction from '@/components/GatedAction'
import { useAppStore } from '@/lib/store'
import { useCachedFetch } from '@/lib/useCachedFetch'
import { CACHE_KEYS, invalidateMultiple } from '@/lib/dataStore'
import { issuesApi, mediaUrl, showToast } from '@/lib/api'
import Modal from '@/components/ui/Modal'
import { MediaPicker, ModalActions, releaseMedia, type MediaItem } from '@munlink/ui'
import { usePickerLabels } from '@/lib/pickerLabels'

type Problem = {
  id: string | number
  title: string
  description: string
  municipality?: string
  category?: string
  status: 'submitted' | 'under_review' | 'in_progress' | 'resolved' | 'closed' | 'rejected'
  created_at?: string
}

const statusLabel: Record<Problem['status'], string> = {
  submitted: 'Submitted',
  under_review: 'Under Review',
  in_progress: 'In Progress',
  resolved: 'Resolved',
  closed: 'Closed',
  rejected: 'Rejected',
}

export default function ProblemsPage() {
  const selectedMunicipality = useAppStore((s) => s.selectedMunicipality)
  const selectedBarangay = useAppStore((s) => s.selectedBarangay)
  const selectedProvince = useAppStore((s) => s.selectedProvince)
  const user = useAppStore((s) => s.user)
  const isAuthenticated = useAppStore((s) => s.isAuthenticated)
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [categoryFilter, setCategoryFilter] = useState<string>('all')
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [form, setForm] = useState<any>({ category_id: '', title: '', description: '', specific_location: '', latitude: '', longitude: '' })
  const [createdId, setCreatedId] = useState<number | null>(null)
  const [photos, setPhotos] = useState<MediaItem[]>([])
  const pickerLabels = usePickerLabels()
  const [tab, setTab] = useState<'all' | 'mine'>('all')
  const [page, setPage] = useState(1)
  const [openId, setOpenId] = useState<string | number | null>(null)
  
  // Municipality scoping
  const userMunicipalityId = (user as any)?.municipality_id
  const effectiveMunicipalityId = isAuthenticated && userMunicipalityId 
    ? (selectedMunicipality?.id || userMunicipalityId)  // Allow browsing, default to user's
    : selectedMunicipality?.id
  const guestLocationComplete = !isAuthenticated && !!selectedProvince?.id && !!selectedMunicipality?.id
  const shouldFetchIssues = (tab === 'mine' && isAuthenticated) || isAuthenticated || guestLocationComplete
  const isMismatch = !!userMunicipalityId && !!selectedMunicipality?.id && userMunicipalityId !== selectedMunicipality.id

  // Use cached fetch hooks with filter-specific keys
  const baseCacheKey = tab === 'mine' ? CACHE_KEYS.MY_ISSUES : CACHE_KEYS.ISSUES
  
  const { data: categoriesData, loading: categoriesLoading } = useCachedFetch(
    CACHE_KEYS.ISSUE_CATEGORIES,
    () => issuesApi.getCategories(),
    { staleTime: 30 * 60 * 1000 } // Categories rarely change
  )
  
  const { data: problemsData, loading: problemsLoading } = useCachedFetch(
    baseCacheKey,
    () => {
        if (tab === 'mine') {
        return issuesApi.getMine()
        } else {
          const params: any = { page }
          if (effectiveMunicipalityId) params.municipality_id = effectiveMunicipalityId
          if (statusFilter !== 'all') params.status = statusFilter
          if (categoryFilter !== 'all') params.category = categoryFilter
        return issuesApi.getAll(params)
      }
    },
    { 
      dependencies: [tab, page, effectiveMunicipalityId, statusFilter, categoryFilter],
      staleTime: 5 * 60 * 1000,
      enabled: shouldFetchIssues  // Only fetch when location context is ready
    }
  )

  const categories = ((categoriesData as any)?.data?.categories || [])
  const problemsRaw = tab === 'mine' 
    ? ((problemsData as any)?.data?.issues || [])
    : ((problemsData as any)?.data?.issues || [])
  const problems = problemsRaw as Problem[]
  const pages = tab === 'mine' ? 1 : ((problemsData as any)?.data?.pagination?.pages || 1)
  const loading = (problemsLoading || categoriesLoading) && problems.length === 0

  const filtered = useMemo(() => {
    if (statusFilter === 'all') return problems
    return problems.filter(p => p.status === statusFilter)
  }, [problems, statusFilter])

  return (
    <div className="container-responsive py-12">
      <div className="mb-3">
        <h1 className="text-fluid-3xl font-semibold">Community Concerns in Municipality</h1>
      </div>

      {isMismatch && (
        <div className="mb-4 p-3 rounded-lg border border-yellow-300 bg-yellow-50 text-sm text-yellow-900">
          <strong>Viewing {selectedMunicipality?.name}</strong>. You can only submit, edit, or update issues in your registered municipality.
        </div>
      )}

      {/* Barangay Filter Notice */}
      {selectedBarangay && (
        <div className="mb-4 p-3 rounded-lg border border-green-200 bg-green-50 text-sm text-green-900">
          <strong>Filtering by Barangay:</strong> {selectedBarangay.name}. Note: Barangay-level filtering for concerns is currently in development. Showing all concerns in {selectedMunicipality?.name}.
        </div>
      )}

      {/* Guest Location Required Message */}
      {!isAuthenticated && !guestLocationComplete && (
        <div className="mb-6 rounded-lg border border-slate-200 bg-white p-5">
          <TownPicker
            heading="Choose your town"
            description="Reported problems are handled by each municipality. Pick one to see its reports."
          />
        </div>
      )}

      <Card className="mb-6">
        <div className="flex flex-col gap-3">
          <p className="text-sm sm:text-base">Browse reported concerns in the municipality. Viewing is open to everyone. To file a new report, create an account and get verified.</p>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 flex-1">
                <label className="text-sm text-gray-600 whitespace-nowrap">Status</label>
                <select className="input-field flex-1" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                  <option value="all">All</option>
                  <option value="submitted">Submitted</option>
                  <option value="under_review">Under Review</option>
                  <option value="in_progress">In Progress</option>
                  <option value="resolved">Resolved</option>
                  <option value="closed">Closed</option>
                  <option value="rejected">Rejected</option>
                </select>
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 flex-1">
                <label className="text-sm text-gray-600 whitespace-nowrap">Category</label>
                <select className="input-field flex-1" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                  <option value="all">All</option>
                  {categories.map((c: any) => (<option key={c.id} value={c.id}>{c.name}</option>))}
                </select>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 pt-2 border-t">
              <div className="flex flex-wrap items-center gap-2">
                <button className={`btn text-sm ${tab==='all'?'btn-primary':'btn-secondary'}`} onClick={() => setTab('all')}>All Concerns</button>
                <GatedAction
                  required="fullyVerified"
                  onAllowed={() => setTab('mine')}
                  featureDescription="View your submitted concern reports"
                >
                  <button className={`btn text-sm ${tab==='mine'?'btn-primary':'btn-secondary'}`}>My Reports</button>
                </GatedAction>
              </div>
              {/* Desktop: Regular button */}
              <GatedAction
                required="fullyVerified"
                onAllowed={() => {
                  if (isMismatch) { alert('Reporting is limited to your registered municipality'); return }
                  setOpen(true)
                }}
                featureDescription="Report a concern in your municipality"
              >
                <button className="btn btn-primary w-full sm:ml-auto sm:w-auto" disabled={isMismatch} title={isMismatch ? 'Reporting is limited to your municipality' : undefined}>Report a Concern</button>
              </GatedAction>
            </div>
          </div>
        </div>
      </Card>

      {/* Only show skeleton on first load */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="skeleton-card h-40" />
          ))}
        </div>
      ) : (
        <>
          {filtered.length === 0 ? (
            <EmptyState title="No concerns found" description="Adjust filters or check back later." />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filtered.map((p: any) => (
                <Card key={p.id} className="flex flex-col">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 sm:gap-3">
                    <h3 className="text-base sm:text-lg font-semibold flex-1">{p.title}</h3>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <StatusBadge status={statusLabel[(p.status as Problem['status'])]} />
                      <button className="btn-ghost text-blue-700 text-xs sm:text-sm whitespace-nowrap" onClick={() => setOpenId(openId===p.id?null:p.id)} aria-expanded={openId===p.id}>{openId===p.id? 'Hide':'View'}</button>
                    </div>
                  </div>
                  <p className={`text-sm text-gray-700 mt-1 mb-2 ${openId===p.id ? '' : 'line-clamp-2'}`}>{p.description}</p>
                  {openId===p.id && (
                    <div className="mt-2 space-y-2">
                      <div className="text-xs text-gray-500 break-words">{p.municipality || 'Zambales'}{p.category ? ` • ${p.category?.name || p.category}` : ''}</div>
                      {!!(p.attachments && p.attachments.length) && (
                        <div className="mt-2 flex gap-2 overflow-x-auto pb-2">
                          {p.attachments.slice(0,5).map((path: string, idx: number) => (
                            <img key={idx} src={mediaUrl(path)} alt="attachment" className="h-16 w-16 flex-shrink-0 object-cover rounded border" />
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </Card>
              ))}
            </div>
          )}
          {tab==='all' && pages > 1 && (
            <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
              <button className="btn btn-secondary text-sm w-full sm:w-auto" disabled={page<=1} onClick={() => setPage(p => Math.max(1, p-1))}>Prev</button>
              <div className="text-sm">Page {page} / {pages}</div>
              <button className="btn btn-secondary text-sm w-full sm:w-auto" disabled={page>=pages} onClick={() => setPage(p => Math.min(pages, p+1))}>Next</button>
            </div>
          )}
        </>
      )}
      <Modal
        isOpen={open}
        onClose={() => { if (creating) return; releaseMedia(photos); setPhotos([]); setOpen(false); setForm({ category_id: '', title: '', description: '', specific_location: '', latitude: '', longitude: '' }); setCreatedId(null) }}
        title="Report a concern"
        footer={
          <ModalActions>
            <button type="button" className="btn btn-secondary" disabled={creating} onClick={() => { releaseMedia(photos); setPhotos([]); setOpen(false) }}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={creating || !form.category_id || !form.title || !form.description || !form.specific_location?.trim()} onClick={async () => {
              if (isMismatch) return
              setCreating(true)
              try {
                let id = createdId
                if (!id) {
                  const payload: any = { category_id: Number(form.category_id), title: form.title, description: form.description, specific_location: form.specific_location }
                  if (form.latitude) payload.latitude = parseFloat(form.latitude)
                  if (form.longitude) payload.longitude = parseFloat(form.longitude)
                  const res = await issuesApi.create(payload)
                  id = res?.data?.issue?.id || null
                  setCreatedId(id)
                }
                if (id) {
                  for (const photo of photos) {
                    if (photo.kind !== 'new') continue
                    const formData = new FormData()
                    formData.set('file', photo.file)
                    await issuesApi.upload(id, formData)
                  }
                }
                invalidateMultiple([CACHE_KEYS.ISSUES, CACHE_KEYS.MY_ISSUES])
                releaseMedia(photos)
                setPhotos([])
                setCreatedId(null)
                setForm({ category_id: '', title: '', description: '', specific_location: '', latitude: '', longitude: '' })
                setOpen(false)
                showToast('Concern reported. The municipal office will review it.', 'success')
              } catch (e: any) {
                showToast(e?.response?.data?.error || 'Could not send the report. Press Send again to retry.', 'error')
              } finally {
                setCreating(false)
              }
            }}>{creating ? 'Sending...' : 'Send report'}</button>
          </ModalActions>
        }
      >
        <div className="space-y-4">
          <MediaPicker items={photos} onChange={setPhotos} max={5} label="Photos (optional)"
            hint="Show the problem clearly. Up to 5 photos." labels={pickerLabels} disabled={creating} />
          <div>
            <label htmlFor="issue-category" className="mb-1 block text-sm font-medium text-slate-800">Category</label>
            <select id="issue-category" className="input-field" value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
              <option value="">Choose a category</option>
              {categories.map((c: any) => (<option key={c.id} value={c.id}>{c.name}</option>))}
            </select>
          </div>
          <div>
            <label htmlFor="issue-title" className="mb-1 block text-sm font-medium text-slate-800">What is the problem?</label>
            <input id="issue-title" className="input-field" maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Broken streetlight" />
          </div>
          <div>
            <label htmlFor="issue-desc" className="mb-1 block text-sm font-medium text-slate-800">Details</label>
            <textarea id="issue-desc" className="input-field resize-y" rows={4} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>
          <div>
            <label htmlFor="issue-location" className="mb-1 block text-sm font-medium text-slate-800">Where exactly?</label>
            <input id="issue-location" className="input-field" placeholder="e.g. Sitio A, Barangay B, near the chapel" value={form.specific_location} onChange={(e) => setForm({ ...form, specific_location: e.target.value })} />
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer text-slate-600">Add map coordinates (optional)</summary>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input className="input-field" inputMode="decimal" aria-label="Latitude" placeholder="Latitude" value={form.latitude} onChange={(e) => setForm({ ...form, latitude: e.target.value })} />
                <input className="input-field" inputMode="decimal" aria-label="Longitude" placeholder="Longitude" value={form.longitude} onChange={(e) => setForm({ ...form, longitude: e.target.value })} />
              </div>
            </details>
          </div>
        </div>
      </Modal>

    </div>
  )
}

