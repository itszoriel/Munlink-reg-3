import { useEffect, useMemo, useState } from 'react'
import { FileText, Plus } from 'lucide-react'
import {
  EmptyState, MediaPicker, Modal, ModalActions, RefreshBar, SkeletonList,
  mediaFromRefs, releaseMedia, type MediaItem,
} from '@munlink/ui'
import { benefitsApi, benefitsAdminApi, handleApiError, showToast, mediaUrl } from '../lib/api'
import { useAdminStore } from '../lib/store'
import { CACHE_KEYS } from '../lib/dataStore'
import { useCachedFetch } from '../lib/useCachedFetch'
import SafeImage from '../components/SafeImage'

type Program = {
  id: number
  name: string
  code: string
  program_type: string
  description: string
  image_path: string | null
  beneficiaries: number
  duration_days: number | null
  completed_at: string | null
  is_active: boolean
  is_accepting_applications?: boolean
  eligibility_criteria: Record<string, unknown> | null
  requirements: string[]
}

type Tab = 'applications' | 'active' | 'finished'

const TYPE_LABEL: Record<string, string> = {
  general: 'General', financial: 'Financial aid', educational: 'Education', health: 'Health', livelihood: 'Livelihood',
}

const APP_STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: 'New', cls: 'pill-warning' },
  under_review: { label: 'Under review', cls: 'pill-ocean' },
  approved: { label: 'Approved', cls: 'pill-success' },
  rejected: { label: 'Not approved', cls: 'pill-error' },
}

function toStringArray(value: unknown): string[] {
  if (!value) return []
  let list = value
  if (typeof list === 'string') {
    try { list = JSON.parse(list) } catch { return [] }
  }
  return Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string' && v.trim().length > 0) : []
}

function mapProgram(p: any): Program {
  return {
    id: p.id,
    name: p.name || p.title || 'Program',
    code: p.code || '',
    program_type: p.program_type || 'general',
    description: p.description || '',
    image_path: p.image_path || p.image || p.image_url || null,
    beneficiaries: Number(p.current_beneficiaries || p.beneficiaries || 0),
    duration_days: p.duration_days ?? null,
    completed_at: p.completed_at || null,
    is_active: p.is_active !== false,
    is_accepting_applications: p.is_accepting_applications,
    eligibility_criteria: p.eligibility_criteria && typeof p.eligibility_criteria === 'object' ? p.eligibility_criteria : null,
    requirements: toStringArray(p.requirements || p.required_documents),
  }
}

function eligibilityText(criteria: Program['eligibility_criteria']): string[] {
  if (!criteria || Object.keys(criteria).length === 0) return ['Open to all residents']
  const lines: string[] = []
  if ('age_min' in criteria) {
    lines.push(criteria.age_max ? `Age ${criteria.age_min} to ${criteria.age_max}` : `Age ${criteria.age_min} and above`)
  }
  if (criteria.location_required === true) lines.push('Registered in this municipality')
  return lines.length ? lines : ['Open to all residents']
}

const formatDate = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : ''

export default function Programs() {
  const adminMunicipalityId = useAdminStore((s) => (s.user as any)?.admin_municipality_id || (s.user as any)?.municipality_id)
  const [tab, setTab] = useState<Tab>('active')
  const [programFilter, setProgramFilter] = useState<number | 'all'>('all')
  const [missingOnly, setMissingOnly] = useState(false)
  const [editing, setEditing] = useState<Program | null>(null)
  const [creating, setCreating] = useState(false)
  const [viewing, setViewing] = useState<Program | null>(null)
  const [reviewing, setReviewing] = useState<any | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  const programsQuery = useCachedFetch(
    CACHE_KEYS.PROGRAMS,
    async () => {
      let list: any[] = []
      try {
        list = ((await benefitsAdminApi.listPrograms()) as any)?.programs || []
      } catch {
        list = ((await benefitsApi.getPrograms(adminMunicipalityId)) as any)?.programs || []
      }
      return list.map(mapProgram)
    },
    { staleTime: 60 * 1000 },
  )
  const appsQuery = useCachedFetch(
    CACHE_KEYS.APPLICATIONS,
    async () => (((await benefitsAdminApi.listApplications()) as any)?.applications || []) as any[],
    { staleTime: 30 * 1000, refreshInterval: 60 * 1000 },
  )
  const programs = (programsQuery.data || []) as Program[]
  const applications = (appsQuery.data || []) as any[]

  const missingCount = (app: any) => Math.max(0, toStringArray(app?.program?.required_documents || app?.program?.requirements).length - toStringArray(app?.supporting_documents).length)
  const waiting = useMemo(() => applications.filter((a) => a.status === 'pending' || a.status === 'under_review'), [applications])
  const appsByProgram = useMemo(() => {
    const counts: Record<number, { total: number; waiting: number }> = {}
    for (const a of applications) {
      const id = Number(a.program_id || a.program?.id)
      if (!id) continue
      counts[id] = counts[id] || { total: 0, waiting: 0 }
      counts[id].total += 1
      if (a.status === 'pending' || a.status === 'under_review') counts[id].waiting += 1
    }
    return counts
  }, [applications])

  const active = programs.filter((p) => p.is_active)
  const finished = programs.filter((p) => !p.is_active)

  // Start on the applications queue when residents are waiting.
  const [tabChosen, setTabChosen] = useState(false)
  useEffect(() => {
    if (!tabChosen && waiting.length > 0) setTab('applications')
  }, [waiting.length, tabChosen])
  const chooseTab = (next: Tab) => { setTabChosen(true); setTab(next) }

  const shownApplications = useMemo(() => {
    let list = applications
    if (programFilter !== 'all') list = list.filter((a) => Number(a.program_id || a.program?.id) === programFilter)
    if (missingOnly) list = list.filter((a) => missingCount(a) > 0)
    const rank = (s: string) => (s === 'pending' ? 0 : s === 'under_review' ? 1 : 2)
    return [...list].sort((a, b) => rank(a.status) - rank(b.status) || String(a.created_at).localeCompare(String(b.created_at)))
  }, [applications, programFilter, missingOnly])

  const finishProgram = async (program: Program) => {
    if (!window.confirm(`Mark "${program.name}" as finished? It stops taking applications and moves to Finished.`)) return
    setBusyId(program.id)
    try {
      await benefitsAdminApi.completeProgram(program.id)
      await programsQuery.refetch()
      showToast('Program marked as finished', 'success')
    } catch (e) {
      setError(handleApiError(e))
    } finally {
      setBusyId(null)
    }
  }

  const loading = tab === 'applications' ? appsQuery.loading : programsQuery.loading
  const refreshing = programsQuery.refreshing || appsQuery.refreshing

  const tabs: { value: Tab; label: string; count: number }[] = [
    { value: 'applications', label: 'Applications', count: waiting.length },
    { value: 'active', label: 'Active programs', count: active.length },
    { value: 'finished', label: 'Finished', count: finished.length },
  ]

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Programs and benefits</h1>
          <p className="mt-1 text-sm text-slate-600">Assistance programs residents can apply for, and the applications waiting for you.</p>
        </div>
        <button type="button" className="btn btn-primary w-full sm:w-auto" onClick={() => setCreating(true)}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          New program
        </button>
      </div>

      <div className="inline-flex max-w-full overflow-x-auto rounded-md border border-slate-300 bg-white p-0.5" role="tablist" aria-label="Programs sections">
        {tabs.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={tab === t.value}
            onClick={() => chooseTab(t.value)}
            className={`inline-flex min-h-[36px] flex-shrink-0 items-center gap-2 rounded px-3 text-sm font-medium transition-colors duration-150 ${
              tab === t.value ? 'bg-navy-700 text-white' : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            {t.label}
            <span className={`rounded px-1.5 text-xs tabular-nums ${tab === t.value ? 'bg-white/20' : 'bg-slate-100 text-slate-600'}`}>{t.count}</span>
          </button>
        ))}
      </div>

      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
      <RefreshBar active={refreshing} />

      {loading ? (
        <SkeletonList rows={4} label="Loading" />
      ) : tab === 'applications' ? (
        <div className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <label className="sm:w-72">
              <span className="sr-only">Program</span>
              <select className="input-field" value={programFilter} onChange={(e) => setProgramFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))}>
                <option value="all">All programs</option>
                {programs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <label className="inline-flex min-h-[40px] items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" className="h-4 w-4 rounded border-slate-300" checked={missingOnly} onChange={(e) => setMissingOnly(e.target.checked)} />
              Missing documents only
            </label>
            <span className="text-sm text-slate-500 sm:ml-auto">{shownApplications.length} of {applications.length}</span>
          </div>
          {shownApplications.length === 0 ? (
            <EmptyState icon="clipboard" title={applications.length ? 'No applications match' : 'No applications yet'}
              description={applications.length ? 'Change the filters to see more.' : 'Applications residents send appear here, oldest first.'} />
          ) : (
            <ul className="divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white">
              {shownApplications.map((app) => {
                const missing = missingCount(app)
                const required = toStringArray(app?.program?.required_documents || app?.program?.requirements).length
                const status = APP_STATUS[app.status] || { label: app.status, cls: 'pill-neutral' }
                return (
                  <li key={app.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`pill ${status.cls}`}>{status.label}</span>
                        {required > 0 ? (
                          <span className={`pill ${missing > 0 ? 'pill-error' : 'pill-neutral'}`}>
                            {missing > 0 ? `${missing} document${missing > 1 ? 's' : ''} missing` : 'Documents complete'}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 font-semibold text-slate-900">{[app.user?.first_name, app.user?.last_name].filter(Boolean).join(' ') || 'Resident'}</p>
                      <p className="truncate text-sm text-slate-600">
                        {[app.program?.name, app.application_number, formatDate(app.created_at)].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <button type="button" className={app.status === 'pending' || app.status === 'under_review' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setReviewing(app)}>
                      {app.status === 'pending' || app.status === 'under_review' ? 'Review' : 'View'}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      ) : (
        (() => {
          const list = tab === 'active' ? active : finished
          if (list.length === 0) {
            return tab === 'active' ? (
              <EmptyState icon="gift" title="No active programs" description="Create a program so residents can apply online."
                action={<button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>New program</button>} />
            ) : (
              <EmptyState icon="archive" title="No finished programs" description="Programs you mark as finished are kept here." />
            )
          }
          return (
            <ul className="divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white">
              {list.map((program) => {
                const counts = appsByProgram[program.id] || { total: 0, waiting: 0 }
                return (
                  <li key={program.id} className="flex gap-3 p-3 sm:gap-4 sm:p-4">
                    <button type="button" onClick={() => setViewing(program)} aria-label={`View ${program.name}`}
                      className="h-20 w-24 flex-shrink-0 overflow-hidden rounded-md border border-slate-200 bg-slate-100 sm:h-24 sm:w-32">
                      {program.image_path ? (
                        <SafeImage src={mediaUrl(program.image_path)} alt="" className="h-full w-full object-cover" fallbackIcon="image" />
                      ) : (
                        <span className="flex h-full w-full items-center justify-center text-slate-400"><FileText className="h-6 w-6" aria-hidden="true" /></span>
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="pill pill-neutral">{TYPE_LABEL[program.program_type] || program.program_type}</span>
                        {program.is_active ? null : <span className="pill pill-neutral">Finished {formatDate(program.completed_at)}</span>}
                      </div>
                      <h3 className="mt-1 line-clamp-2 break-words font-semibold text-slate-900">{program.name}</h3>
                      <p className="mt-0.5 line-clamp-2 text-sm text-slate-600">{program.description}</p>
                      <p className="mt-1 text-xs text-slate-500">
                        {[
                          `${program.beneficiaries} beneficiar${program.beneficiaries === 1 ? 'y' : 'ies'}`,
                          `${counts.total} application${counts.total === 1 ? '' : 's'}`,
                          program.duration_days ? `${program.duration_days}-day window` : null,
                        ].filter(Boolean).join(' · ')}
                      </p>
                      {counts.waiting > 0 ? (
                        <button type="button" className="mt-1 text-xs font-medium text-navy-700 hover:underline"
                          onClick={() => { setProgramFilter(program.id); chooseTab('applications') }}>
                          {counts.waiting} waiting for review
                        </button>
                      ) : null}
                    </div>
                    <div className="flex flex-shrink-0 flex-col gap-2 sm:flex-row sm:items-start">
                      {program.is_active ? (
                        <>
                          <button type="button" className="btn btn-secondary px-3" onClick={() => setEditing(program)}>Edit</button>
                          <button type="button" className="btn btn-ghost px-3" disabled={busyId === program.id} onClick={() => finishProgram(program)}>
                            {busyId === program.id ? 'Saving...' : 'Finish'}
                          </button>
                        </>
                      ) : (
                        <button type="button" className="btn btn-secondary px-3" onClick={() => setViewing(program)}>View</button>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )
        })()
      )}

      <ProgramEditor
        open={creating || !!editing}
        program={editing}
        municipalityId={adminMunicipalityId}
        onClose={() => { setCreating(false); setEditing(null) }}
        onSaved={async () => {
          setCreating(false)
          setEditing(null)
          await programsQuery.refetch()
        }}
      />

      <Modal open={!!viewing} onOpenChange={(o) => { if (!o) setViewing(null) }} title={viewing?.name} description={viewing ? TYPE_LABEL[viewing.program_type] || viewing.program_type : undefined}
        footer={viewing?.is_active ? (
          <ModalActions>
            <button type="button" className="btn btn-secondary" onClick={() => setViewing(null)}>Close</button>
            <button type="button" className="btn btn-primary" onClick={() => { setEditing(viewing); setViewing(null) }}>Edit</button>
          </ModalActions>
        ) : undefined}>
        {viewing ? (
          <div className="space-y-4 text-sm">
            {viewing.image_path ? <SafeImage src={mediaUrl(viewing.image_path)} alt="" className="max-h-72 w-full rounded-lg border border-slate-200 bg-slate-50 object-contain" /> : null}
            <p className="whitespace-pre-wrap text-slate-700">{viewing.description}</p>
            <dl className="grid gap-3 sm:grid-cols-2">
              <div><dt className="text-slate-500">Who can apply</dt><dd className="text-slate-900">{eligibilityText(viewing.eligibility_criteria).join('; ')}</dd></div>
              <div><dt className="text-slate-500">Application window</dt><dd className="text-slate-900">{viewing.duration_days ? `${viewing.duration_days} days` : 'Until marked finished'}</dd></div>
              <div className="sm:col-span-2">
                <dt className="text-slate-500">Documents to upload</dt>
                <dd className="text-slate-900">{viewing.requirements.length ? viewing.requirements.join(', ') : 'None'}</dd>
              </div>
            </dl>
          </div>
        ) : null}
      </Modal>

      <ApplicationReview
        application={reviewing}
        onClose={() => setReviewing(null)}
        onChanged={async () => {
          setReviewing(null)
          await Promise.all([appsQuery.refetch(), programsQuery.refetch()])
        }}
      />
    </div>
  )
}

function ApplicationReview({ application, onClose, onChanged }: { application: any | null; onClose: () => void; onChanged: () => void | Promise<void> }) {
  const [busy, setBusy] = useState<'review' | 'approve' | 'reject' | null>(null)
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setRejecting(false)
    setReason('')
    setError(null)
  }, [application?.id])

  if (!application) return <Modal open={false} onOpenChange={() => undefined} />

  const required = toStringArray(application?.program?.required_documents || application?.program?.requirements)
  const uploaded = toStringArray(application?.supporting_documents)
  const missing = Math.max(0, required.length - uploaded.length)
  let answers: [string, string][] = []
  try {
    const raw = typeof application.application_data === 'string' ? JSON.parse(application.application_data) : application.application_data
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      answers = Object.entries(raw).map(([k, v]) => [k.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()), v == null ? '—' : String(v)])
    }
  } catch { answers = [] }
  const open = application.status === 'pending' || application.status === 'under_review'

  const setStatus = async (status: 'under_review' | 'approved' | 'rejected', kind: 'review' | 'approve' | 'reject') => {
    setBusy(kind)
    setError(null)
    try {
      await benefitsAdminApi.updateApplicationStatus(application.id, status === 'rejected' ? { status, rejection_reason: reason.trim() } : { status })
      showToast(status === 'approved' ? 'Application approved' : status === 'rejected' ? 'Application not approved' : 'Marked under review', 'success')
      await onChanged()
    } catch (e) {
      setError(handleApiError(e))
    } finally {
      setBusy(null)
    }
  }

  const openDocument = async (index: number) => {
    try {
      const res: any = await benefitsAdminApi.downloadApplicationDocumentBlob(application.id, index)
      const blob = res?.data
      if (!(blob instanceof Blob) || String(res?.headers?.['content-type'] || '').includes('application/json')) throw new Error('Unable to open document')
      const url = URL.createObjectURL(blob)
      window.open(url, '_blank', 'noopener,noreferrer')
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (e) {
      setError(handleApiError(e))
    }
  }

  const name = [application.user?.first_name, application.user?.last_name].filter(Boolean).join(' ') || 'Resident'
  const status = APP_STATUS[application.status] || { label: application.status, cls: 'pill-neutral' }

  return (
    <Modal
      open
      onOpenChange={(o) => { if (!o) onClose() }}
      busy={busy !== null}
      title={name}
      description={[application.program?.name, application.application_number, formatDate(application.created_at)].filter(Boolean).join(' · ')}
      footer={open ? (
        rejecting ? (
          <ModalActions>
            <button type="button" className="btn btn-secondary" onClick={() => setRejecting(false)} disabled={busy !== null}>Back</button>
            <button type="button" className="btn btn-danger" disabled={busy !== null || !reason.trim()} onClick={() => setStatus('rejected', 'reject')}>
              {busy === 'reject' ? 'Saving...' : 'Confirm: not approved'}
            </button>
          </ModalActions>
        ) : (
          <ModalActions
            start={application.status === 'pending' ? (
              <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => setStatus('under_review', 'review')}>
                {busy === 'review' ? 'Saving...' : 'Mark under review'}
              </button>
            ) : null}
          >
            <button type="button" className="btn btn-secondary text-red-700" disabled={busy !== null} onClick={() => { setRejecting(true); setReason(missing > 0 ? 'Missing required documents' : '') }}>
              Not approve
            </button>
            <button type="button" className="btn btn-success" disabled={busy !== null || missing > 0} title={missing > 0 ? 'Some required documents are missing' : undefined}
              onClick={() => setStatus('approved', 'approve')}>
              {busy === 'approve' ? 'Saving...' : 'Approve'}
            </button>
          </ModalActions>
        )
      ) : undefined}
    >
      <div className="space-y-4 text-sm">
        <span className={`pill ${status.cls}`}>{status.label}</span>

        <section>
          <h3 className="mb-2 font-semibold text-slate-900">Documents</h3>
          {required.length === 0 && uploaded.length === 0 ? (
            <p className="text-slate-600">This program asks for no documents.</p>
          ) : (
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {(required.length ? required : uploaded.map((_, i) => `File ${i + 1}`)).map((label, index) => (
                <li key={`${label}-${index}`} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <span className="min-w-0">
                    <span className={`mr-2 font-medium ${uploaded[index] ? 'text-emerald-700' : 'text-red-700'}`}>{uploaded[index] ? 'Uploaded' : 'Missing'}</span>
                    <span className="text-slate-800">{label}</span>
                  </span>
                  {uploaded[index] ? <button type="button" className="btn btn-ghost px-2 text-navy-700" onClick={() => openDocument(index)}>Open</button> : null}
                </li>
              ))}
              {uploaded.slice(required.length).map((_, extra) => (
                <li key={`extra-${extra}`} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <span className="text-slate-800">Extra file {extra + 1}</span>
                  <button type="button" className="btn btn-ghost px-2 text-navy-700" onClick={() => openDocument(required.length + extra)}>Open</button>
                </li>
              ))}
            </ul>
          )}
          {open && missing > 0 ? <p className="mt-2 text-red-700">Approve is off until the resident uploads every required document.</p> : null}
        </section>

        {answers.length ? (
          <section>
            <h3 className="mb-2 font-semibold text-slate-900">Answers</h3>
            <dl className="grid gap-2 sm:grid-cols-2">
              {answers.map(([k, v]) => (
                <div key={k}><dt className="text-slate-500">{k}</dt><dd className="break-words text-slate-900">{v}</dd></div>
              ))}
            </dl>
          </section>
        ) : null}

        {application.rejection_reason ? (
          <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800">Reason: {application.rejection_reason}</p>
        ) : null}

        {rejecting ? (
          <div>
            <label htmlFor="reject-reason" className="mb-1 block font-medium text-slate-800">Reason the resident will see</label>
            <textarea id="reject-reason" rows={3} className="input-field resize-y" value={reason} onChange={(e) => setReason(e.target.value)} data-autofocus />
          </div>
        ) : null}

        {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800">{error}</p> : null}
      </div>
    </Modal>
  )
}

function ProgramEditor({ open, program, municipalityId, onClose, onSaved }: {
  open: boolean
  program: Program | null
  municipalityId?: number
  onClose: () => void
  onSaved: () => void | Promise<void>
}) {
  const editing = !!program
  const [form, setForm] = useState({ name: '', code: '', program_type: 'general', description: '', duration_days: '' as number | '' })
  const [photo, setPhoto] = useState<MediaItem[]>([])
  const [requirements, setRequirements] = useState<string[]>([])
  const [newRequirement, setNewRequirement] = useState('')
  const [ageOn, setAgeOn] = useState(false)
  const [ageMin, setAgeMin] = useState<number | ''>('')
  const [ageMax, setAgeMax] = useState<number | ''>('')
  const [localOnly, setLocalOnly] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setForm({
      name: program?.name || '',
      code: program?.code || '',
      program_type: program?.program_type || 'general',
      description: program?.description || '',
      duration_days: program?.duration_days ?? '',
    })
    setPhoto(mediaFromRefs(program?.image_path ? [program.image_path] : [], mediaUrl))
    setRequirements(program?.requirements || [])
    setNewRequirement('')
    const c: any = program?.eligibility_criteria || {}
    setAgeOn('age_min' in c)
    setAgeMin(c.age_min ?? '')
    setAgeMax(c.age_max ?? '')
    setLocalOnly(c.location_required === true)
    setError(null)
  }, [open, program])

  const addRequirement = () => {
    const value = newRequirement.trim()
    if (!value) return
    setRequirements((list) => (list.includes(value) ? list : [...list, value]))
    setNewRequirement('')
  }

  const hasImage = photo.length > 0
  const canSave = form.name.trim() && form.code.trim() && form.description.trim() && (editing || hasImage) && (!ageOn || ageMin !== '')

  const close = () => {
    if (saving) return
    releaseMedia(photo)
    onClose()
  }

  const save = async () => {
    if (!canSave) return
    setSaving(true)
    setError(null)
    const criteria: Record<string, unknown> = {}
    if (ageOn && ageMin !== '') {
      criteria.age_min = Number(ageMin)
      if (ageMax !== '') criteria.age_max = Number(ageMax)
    }
    if (localOnly) criteria.location_required = true
    const newFile = photo[0]?.kind === 'new' ? photo[0].file : null
    try {
      const fields: Record<string, unknown> = {
        description: form.description.trim(),
        eligibility_criteria: Object.keys(criteria).length ? criteria : null,
        required_documents: requirements,
      }
      if (form.duration_days !== '') fields.duration_days = form.duration_days
      if (!editing) {
        Object.assign(fields, { name: form.name.trim(), code: form.code.trim(), program_type: form.program_type })
        if (municipalityId) fields.municipality_id = municipalityId
      }
      // The API reads multipart only when a file is attached; otherwise JSON.
      let body: FormData | Record<string, unknown> = fields
      if (newFile) {
        const fd = new FormData()
        for (const [key, value] of Object.entries(fields)) {
          fd.append(key, typeof value === 'object' ? JSON.stringify(value) : String(value))
        }
        fd.append('file', newFile)
        body = fd
      }
      if (editing && program) await benefitsAdminApi.updateProgram(program.id, body as any)
      else await benefitsAdminApi.createProgram(body as any)
      releaseMedia(photo)
      await onSaved()
    } catch (e) {
      setError(handleApiError(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={(o) => { if (!o) close() }}
      busy={saving}
      size="lg"
      title={editing ? 'Edit program' : 'New program'}
      description="What it offers, who can apply, and what they must upload."
      footer={
        <ModalActions>
          <button type="button" className="btn btn-secondary" onClick={close} disabled={saving}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving || !canSave}>{saving ? 'Saving...' : editing ? 'Save changes' : 'Create program'}</button>
        </ModalActions>
      }
    >
      <div className="space-y-5">
        <MediaPicker items={photo} onChange={setPhoto} max={1} label={editing ? 'Program photo' : 'Program photo (required)'}
          hint="A poster or photo residents recognise. JPG, PNG or WebP." disabled={saving} />

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="program-name" className="mb-1 block text-sm font-medium text-slate-800">Name</label>
            <input id="program-name" className="input-field" value={form.name} disabled={editing} maxLength={200}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. Educational assistance, 2nd semester" />
          </div>
          <div>
            <label htmlFor="program-code" className="mb-1 block text-sm font-medium text-slate-800">Code</label>
            <input id="program-code" className="input-field" value={form.code} disabled={editing} maxLength={50}
              onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase().replace(/\s+/g, '_') }))} placeholder="EDU_ASSIST_2026" />
          </div>
          <div>
            <label htmlFor="program-type" className="mb-1 block text-sm font-medium text-slate-800">Type</label>
            <select id="program-type" className="input-field" value={form.program_type} disabled={editing} onChange={(e) => setForm((f) => ({ ...f, program_type: e.target.value }))}>
              {Object.entries(TYPE_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
          {editing ? <p className="text-xs text-slate-500 sm:col-span-2">Name, code and type are fixed once residents can apply.</p> : null}
        </div>

        <div>
          <label htmlFor="program-desc" className="mb-1 block text-sm font-medium text-slate-800">Description</label>
          <textarea id="program-desc" rows={5} className="input-field resize-y" value={form.description}
            onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} placeholder="What residents receive, how much, and when." />
        </div>

        <div className="sm:w-1/2">
          <label htmlFor="program-duration" className="mb-1 block text-sm font-medium text-slate-800">Application window (days)</label>
          <input id="program-duration" type="number" min={1} className="input-field" value={form.duration_days}
            onChange={(e) => setForm((f) => ({ ...f, duration_days: e.target.value === '' ? '' : Number(e.target.value) }))} />
          <p className="mt-1 text-xs text-slate-500">Leave empty to keep it open until you mark it finished.</p>
        </div>

        <fieldset className="space-y-3 rounded-lg border border-slate-200 p-4">
          <legend className="px-1 text-sm font-medium text-slate-800">Who can apply</legend>
          <label className="flex min-h-[40px] items-center gap-2 text-sm text-slate-800">
            <input type="checkbox" className="h-4 w-4 rounded border-slate-300" checked={ageOn} onChange={(e) => setAgeOn(e.target.checked)} />
            Age limit
          </label>
          {ageOn ? (
            <div className="grid grid-cols-2 gap-3 pl-6">
              <div>
                <label htmlFor="age-min" className="mb-1 block text-xs text-slate-600">From age</label>
                <input id="age-min" type="number" min={1} max={120} className="input-field" value={ageMin} onChange={(e) => setAgeMin(e.target.value === '' ? '' : Number(e.target.value))} />
              </div>
              <div>
                <label htmlFor="age-max" className="mb-1 block text-xs text-slate-600">To age (optional)</label>
                <input id="age-max" type="number" min={1} max={120} className="input-field" value={ageMax} onChange={(e) => setAgeMax(e.target.value === '' ? '' : Number(e.target.value))} />
              </div>
            </div>
          ) : null}
          <label className="flex min-h-[40px] items-center gap-2 text-sm text-slate-800">
            <input type="checkbox" className="h-4 w-4 rounded border-slate-300" checked={localOnly} onChange={(e) => setLocalOnly(e.target.checked)} />
            Only residents registered in this municipality
          </label>
          {!ageOn && !localOnly ? <p className="text-xs text-slate-500">No limits: every verified resident can apply.</p> : null}
        </fieldset>

        <div>
          <label htmlFor="program-req" className="mb-1 block text-sm font-medium text-slate-800">Documents residents must upload</label>
          <div className="flex gap-2">
            <input id="program-req" className="input-field" value={newRequirement} onChange={(e) => setNewRequirement(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addRequirement() } }} placeholder="e.g. Certificate of enrolment" />
            <button type="button" className="btn btn-secondary" onClick={addRequirement}>Add</button>
          </div>
          {requirements.length ? (
            <ul className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200">
              {requirements.map((item, index) => (
                <li key={item} className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm">
                  <span className="min-w-0 break-words text-slate-800">{index + 1}. {item}</span>
                  <button type="button" className="btn btn-ghost px-2 text-red-700" onClick={() => setRequirements((list) => list.filter((x) => x !== item))}>Remove</button>
                </li>
              ))}
            </ul>
          ) : <p className="mt-1 text-xs text-slate-500">None yet. Residents upload one file per document, in this order.</p>}
        </div>

        {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
      </div>
    </Modal>
  )
}
