/**
 * Announcements for every admin role (municipal, barangay, provincial).
 *
 * One list and one editor. The role decides which scopes the editor offers:
 * barangay admins post to their barangay, municipal admins to their town,
 * provincial admins anywhere in Zambales. The API enforces the same rules.
 */
import { useEffect, useMemo, useState } from 'react'
import { Pin, Plus } from 'lucide-react'
import {
  EmptyState, MediaPicker, Modal, ModalActions, RefreshBar, SkeletonList,
  mediaFromRefs, releaseMedia, resolveMediaRefs, type MediaItem,
} from '@munlink/ui'
import { announcementApi, handleApiError, mediaUrl } from '../lib/api'
import { useCachedFetch } from '../lib/useCachedFetch'
import { CACHE_KEYS } from '../lib/dataStore'
import SafeImage from './SafeImage'
import { useAdminStore } from '../lib/store'
import { MUNICIPALITIES, getBarangaysByMunicipalityId } from '../lib/locations'

type Scope = 'PROVINCE' | 'MUNICIPALITY' | 'BARANGAY'
type Status = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED'

export interface Announcement {
  id: number
  title: string
  content: string
  priority: 'high' | 'medium' | 'low'
  is_active: boolean
  created_at: string
  updated_at: string
  municipality_name?: string
  municipality_id?: number
  barangay_id?: number
  barangay_name?: string
  scope?: Scope
  status?: Status
  pinned?: boolean
  pinned_until?: string
  publish_at?: string
  expire_at?: string
  creator_name?: string
  external_url?: string
  images?: string[]
}

type Filter = 'all' | 'live' | 'scheduled' | 'draft' | 'archived'

const toInput = (value?: string) => (value ? value.slice(0, 16) : '')

function liveState(a: Announcement): Exclude<Filter, 'all'> {
  const status = (a.status || (a.is_active ? 'PUBLISHED' : 'DRAFT')).toUpperCase()
  if (status === 'ARCHIVED') return 'archived'
  if (status === 'DRAFT') return 'draft'
  const now = Date.now()
  if (a.expire_at && new Date(a.expire_at).getTime() <= now) return 'archived'
  if (a.publish_at && new Date(a.publish_at).getTime() > now) return 'scheduled'
  return 'live'
}

const STATE_PILL: Record<Exclude<Filter, 'all'>, { label: string; cls: string }> = {
  live: { label: 'Published', cls: 'pill-success' },
  scheduled: { label: 'Scheduled', cls: 'pill-ocean' },
  draft: { label: 'Draft', cls: 'pill-warning' },
  archived: { label: 'Archived', cls: 'pill-neutral' },
}

const PRIORITY_LABEL: Record<string, string> = { high: 'Urgent', medium: 'Normal', low: 'Low' }

function isPinned(a: Announcement) {
  if (!a.pinned) return false
  return a.pinned_until ? new Date(a.pinned_until).getTime() > Date.now() : true
}

function scopeLabel(a: Announcement) {
  const scope = (a.scope || 'MUNICIPALITY').toUpperCase()
  if (scope === 'PROVINCE') return 'All of Zambales'
  if (scope === 'BARANGAY') return [a.barangay_name || 'Barangay', a.municipality_name].filter(Boolean).join(', ')
  return a.municipality_name || 'Municipality'
}

export default function AnnouncementManager({
  title = 'Announcements',
  description = 'Post notices residents see on the MunLink site, newest first.',
  onAnnouncementUpdated,
}: {
  title?: string
  description?: string
  onAnnouncementUpdated?: (announcementId: number) => void
}) {
  const user = useAdminStore((s) => s.user)
  const role = (user?.role || '').toLowerCase()
  const staffMunicipalityId = user?.admin_municipality_id as number | undefined
  const staffBarangayId = ((user as any)?.admin_barangay_id ?? undefined) as number | undefined
  const allowedScopes: Scope[] = useMemo(() => {
    if (role === 'barangay_admin') return ['BARANGAY']
    if (role === 'municipal_admin') return ['MUNICIPALITY']
    return ['PROVINCE', 'MUNICIPALITY', 'BARANGAY']
  }, [role])

  const [filter, setFilter] = useState<Filter>('all')
  const [editing, setEditing] = useState<Announcement | null>(null)
  const [creating, setCreating] = useState(false)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  const { data, loading, refreshing, error: loadError, refetch } = useCachedFetch(
    CACHE_KEYS.ANNOUNCEMENTS,
    async () => {
      try {
        const response = await announcementApi.getAnnouncements()
        return ((response as any).announcements || []) as Announcement[]
      } catch (err: any) {
        if (err?.response?.status === 422) return [] as Announcement[]
        throw err
      }
    },
    { staleTime: 60 * 1000, refreshInterval: 2 * 60 * 1000 },
  )
  const announcements = (data || []) as Announcement[]

  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: announcements.length, live: 0, scheduled: 0, draft: 0, archived: 0 }
    for (const a of announcements) c[liveState(a)] += 1
    return c
  }, [announcements])

  const visible = useMemo(() => {
    const list = filter === 'all' ? announcements : announcements.filter((a) => liveState(a) === filter)
    return [...list].sort((a, b) => Number(isPinned(b)) - Number(isPinned(a)))
  }, [announcements, filter])

  const toggleArchive = async (a: Announcement) => {
    setBusyId(a.id)
    setError(null)
    try {
      await announcementApi.updateAnnouncement(a.id, { status: liveState(a) === 'archived' ? 'PUBLISHED' : 'ARCHIVED' } as any)
      await refetch()
      onAnnouncementUpdated?.(a.id)
    } catch (err) {
      setError(handleApiError(err))
    } finally {
      setBusyId(null)
    }
  }

  const filters: { value: Filter; label: string }[] = [
    { value: 'all', label: 'All' },
    { value: 'live', label: 'Published' },
    { value: 'scheduled', label: 'Scheduled' },
    { value: 'draft', label: 'Drafts' },
    { value: 'archived', label: 'Archived' },
  ]

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-slate-900">{title}</h1>
          <p className="mt-1 text-sm text-slate-600">{description}</p>
        </div>
        <button type="button" className="btn btn-primary w-full sm:w-auto" onClick={() => setCreating(true)}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          New announcement
        </button>
      </div>

      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5" role="group" aria-label="Filter announcements">
        {filters.map((f) => (
          <button
            key={f.value}
            type="button"
            aria-pressed={filter === f.value}
            onClick={() => setFilter(f.value)}
            className={`inline-flex min-h-[36px] flex-shrink-0 items-center gap-1.5 rounded-md border px-3 text-sm font-medium transition-colors duration-150 ${
              filter === f.value ? 'border-navy-700 bg-navy-700 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400'
            }`}
          >
            {f.label}
            <span className={`rounded px-1.5 text-xs tabular-nums ${filter === f.value ? 'bg-white/20' : 'bg-slate-100 text-slate-600'}`}>{counts[f.value]}</span>
          </button>
        ))}
      </div>

      {error || loadError ? (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error || loadError}</p>
      ) : null}

      <RefreshBar active={refreshing} />

      {loading ? (
        <SkeletonList rows={4} label="Loading announcements" />
      ) : visible.length === 0 ? (
        <EmptyState
          icon="announcement"
          title={filter === 'all' ? 'No announcements yet' : 'Nothing here'}
          description={filter === 'all' ? 'Post the first notice for residents.' : 'No announcements match this filter.'}
          action={filter === 'all'
            ? <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>New announcement</button>
            : <button type="button" className="btn btn-secondary" onClick={() => setFilter('all')}>Show all</button>}
        />
      ) : (
        <ul className="divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white">
          {visible.map((a) => {
            const state = liveState(a)
            const cover = (a.images || []).find((img) => typeof img === 'string' && img.trim())
            return (
              <li key={a.id} className="flex gap-3 p-3 sm:gap-4 sm:p-4">
                <button
                  type="button"
                  onClick={() => setEditing(a)}
                  className="relative h-20 w-24 flex-shrink-0 overflow-hidden rounded-md border border-slate-200 bg-slate-100 sm:h-24 sm:w-32"
                  aria-label={`Edit ${a.title}`}
                >
                  {cover ? (
                    <SafeImage src={mediaUrl(cover)} alt="" className="h-full w-full object-cover" fallbackIcon="image" />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center px-2 text-center text-[11px] font-medium text-slate-500">Text only</span>
                  )}
                  {(a.images?.length || 0) > 1 ? (
                    <span className="absolute bottom-1 right-1 rounded bg-slate-900/75 px-1 text-[10px] font-medium text-white tabular-nums">{a.images!.length}</span>
                  ) : null}
                </button>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`pill ${STATE_PILL[state].cls}`}>{STATE_PILL[state].label}</span>
                    {a.priority === 'high' ? <span className="pill pill-error">Urgent</span> : null}
                    {isPinned(a) ? (
                      <span className="pill pill-neutral"><Pin className="mr-1 h-3 w-3" aria-hidden="true" />Pinned</span>
                    ) : null}
                  </div>
                  <h3 className="mt-1 line-clamp-2 break-words font-semibold text-slate-900">{a.title}</h3>
                  <p className="mt-0.5 line-clamp-2 text-sm text-slate-600">{a.content}</p>
                  <p className="mt-1 truncate text-xs text-slate-500">
                    {[scopeLabel(a), a.creator_name, new Date(a.publish_at || a.created_at).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <div className="flex flex-shrink-0 flex-col gap-2 sm:flex-row sm:items-start">
                  <button type="button" className="btn btn-secondary px-3" onClick={() => setEditing(a)}>Edit</button>
                  <button type="button" className="btn btn-ghost px-3" disabled={busyId === a.id} onClick={() => toggleArchive(a)}>
                    {busyId === a.id ? 'Saving...' : state === 'archived' ? 'Restore' : 'Archive'}
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <AnnouncementEditor
        open={creating || !!editing}
        announcement={editing}
        allowedScopes={allowedScopes}
        staffMunicipalityId={staffMunicipalityId}
        staffBarangayId={staffBarangayId}
        onClose={() => { setCreating(false); setEditing(null) }}
        onSaved={async (id) => {
          setCreating(false)
          setEditing(null)
          await refetch()
          onAnnouncementUpdated?.(id)
        }}
      />
    </div>
  )
}

type EditorProps = {
  open: boolean
  announcement: Announcement | null
  allowedScopes: Scope[]
  staffMunicipalityId?: number
  staffBarangayId?: number
  onClose: () => void
  onSaved: (id: number) => void | Promise<void>
}

function AnnouncementEditor({ open, announcement, allowedScopes, staffMunicipalityId, staffBarangayId, onClose, onSaved }: EditorProps) {
  const editing = !!announcement
  const initial = () => ({
    title: announcement?.title || '',
    content: announcement?.content || '',
    priority: (announcement?.priority || 'medium') as Announcement['priority'],
    external_url: announcement?.external_url || '',
    scope: ((announcement?.scope as Scope) || allowedScopes[0] || 'MUNICIPALITY') as Scope,
    municipality_id: announcement?.municipality_id || staffMunicipalityId || undefined,
    barangay_id: announcement?.barangay_id || staffBarangayId || undefined,
    status: ((announcement?.status as Status) || 'PUBLISHED') as Status,
    publish_at: toInput(announcement?.publish_at),
    expire_at: toInput(announcement?.expire_at),
    pinned: !!announcement?.pinned,
    pinned_until: toInput(announcement?.pinned_until),
  })
  const [form, setForm] = useState(initial)
  const [photos, setPhotos] = useState<MediaItem[]>([])
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    setForm(initial())
    setPhotos(mediaFromRefs(announcement?.images, mediaUrl))
    setError(null)
    setMoreOpen(!!(announcement?.expire_at || announcement?.pinned || announcement?.external_url))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, announcement])

  const set = <K extends keyof ReturnType<typeof initial>>(key: K, value: ReturnType<typeof initial>[K]) =>
    setForm((f) => ({ ...f, [key]: value }))

  const municipalityLocked = allowedScopes.length === 1 && allowedScopes[0] !== 'PROVINCE'
  const municipalityId = form.scope === 'PROVINCE' ? undefined : form.municipality_id
  const barangays = municipalityId ? getBarangaysByMunicipalityId(municipalityId) : []
  const canSave = form.title.trim() && form.content.trim()
    && (form.scope === 'PROVINCE' || !!municipalityId)
    && (form.scope !== 'BARANGAY' || !!form.barangay_id)

  const close = () => {
    if (saving || deleting) return
    releaseMedia(photos)
    onClose()
  }

  const save = async (statusOverride?: Status) => {
    if (!canSave) return
    setSaving(true)
    setError(null)
    const payload: Record<string, unknown> = {
      title: form.title.trim(),
      content: form.content.trim(),
      priority: form.priority,
      external_url: form.external_url.trim() || undefined,
      scope: form.scope,
      municipality_id: form.scope === 'PROVINCE' ? undefined : municipalityId,
      barangay_id: form.scope === 'BARANGAY' ? form.barangay_id : undefined,
      status: statusOverride || form.status,
      pinned: form.pinned,
    }
    if (form.publish_at) payload.publish_at = form.publish_at
    if (form.expire_at) payload.expire_at = form.expire_at
    if (form.pinned && form.pinned_until) payload.pinned_until = form.pinned_until
    try {
      let id = announcement?.id
      if (!id) {
        const res = await announcementApi.createAnnouncement(payload as any)
        id = ((res as any).announcement || (res as any).data?.announcement)?.id
        if (!id) throw new Error('The server did not return the new announcement.')
      }
      const upload = async (files: File[]) => ((await announcementApi.uploadImages(id!, files)) as any)?.paths || []
      // Existing photos the admin removed must go first, or the 5-photo limit
      // can block the new ones.
      if (editing) {
        const kept = photos.flatMap((p) => (p.kind === 'existing' ? [p.ref] : []))
        await announcementApi.updateAnnouncement(id, { ...payload, images: kept } as any)
      }
      const order = await resolveMediaRefs(photos, upload)
      if (editing || order.length) await announcementApi.updateAnnouncement(id, { images: order } as any)
      releaseMedia(photos)
      await onSaved(id)
    } catch (err) {
      setError(handleApiError(err))
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!announcement) return
    if (!window.confirm('Delete this announcement? Residents will no longer see it. This cannot be undone.')) return
    setDeleting(true)
    try {
      await announcementApi.deleteAnnouncement(announcement.id)
      await onSaved(announcement.id)
    } catch (err) {
      setError(handleApiError(err))
    } finally {
      setDeleting(false)
    }
  }

  const busy = saving || deleting

  return (
    <Modal
      open={open}
      onOpenChange={(o) => { if (!o) close() }}
      busy={busy}
      size="lg"
      title={editing ? 'Edit announcement' : 'New announcement'}
      description="Photos, message, who sees it, and when."
      footer={
        <ModalActions
          start={editing ? (
            <button type="button" className="btn btn-ghost text-red-700 hover:bg-red-50" onClick={remove} disabled={busy}>
              {deleting ? 'Deleting...' : 'Delete'}
            </button>
          ) : null}
        >
          <button type="button" className="btn btn-secondary" onClick={close} disabled={busy}>Cancel</button>
          {!editing ? (
            <button type="button" className="btn btn-secondary" onClick={() => save('DRAFT')} disabled={busy || !canSave}>Save as draft</button>
          ) : null}
          <button type="button" className="btn btn-primary" onClick={() => save(editing ? undefined : 'PUBLISHED')} disabled={busy || !canSave}>
            {saving ? 'Saving...' : editing ? 'Save changes' : form.publish_at && new Date(form.publish_at) > new Date() ? 'Schedule' : 'Publish'}
          </button>
        </ModalActions>
      }
    >
      <div className="space-y-5">
        <MediaPicker
          items={photos}
          onChange={setPhotos}
          max={5}
          label="Photos (optional)"
          hint="Up to 5. The first photo is the cover residents see in the list. Posters stay readable: they are shown whole on the announcement page."
          disabled={busy}
        />

        <div>
          <label htmlFor="ann-title" className="mb-1 block text-sm font-medium text-slate-800">Title</label>
          <input id="ann-title" className="input-field" maxLength={200} value={form.title} onChange={(e) => set('title', e.target.value)}
            placeholder="e.g. Free medical mission at the municipal hall" />
        </div>

        <div>
          <label htmlFor="ann-content" className="mb-1 block text-sm font-medium text-slate-800">Message</label>
          <textarea id="ann-content" rows={6} className="input-field resize-y" value={form.content} onChange={(e) => set('content', e.target.value)}
            placeholder="What, when, where, who can join, what to bring." />
        </div>

        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="sr-only">Audience</legend>
          <div>
            <label htmlFor="ann-scope" className="mb-1 block text-sm font-medium text-slate-800">Who sees it</label>
            <select id="ann-scope" className="input-field" value={form.scope} disabled={allowedScopes.length === 1}
              onChange={(e) => {
                const scope = e.target.value as Scope
                setForm((f) => ({ ...f, scope, barangay_id: scope === 'BARANGAY' ? f.barangay_id : undefined }))
              }}>
              {allowedScopes.includes('PROVINCE') ? <option value="PROVINCE">All of Zambales</option> : null}
              {allowedScopes.includes('MUNICIPALITY') ? <option value="MUNICIPALITY">One municipality</option> : null}
              {allowedScopes.includes('BARANGAY') ? <option value="BARANGAY">One barangay</option> : null}
            </select>
          </div>
          {form.scope !== 'PROVINCE' ? (
            <div>
              <label htmlFor="ann-muni" className="mb-1 block text-sm font-medium text-slate-800">Municipality</label>
              <select id="ann-muni" className="input-field" value={municipalityId || ''} disabled={municipalityLocked}
                onChange={(e) => setForm((f) => ({ ...f, municipality_id: Number(e.target.value) || undefined, barangay_id: undefined }))}>
                <option value="">Choose a municipality</option>
                {MUNICIPALITIES.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            </div>
          ) : null}
          {form.scope === 'BARANGAY' ? (
            <div className="sm:col-span-2">
              <label htmlFor="ann-brgy" className="mb-1 block text-sm font-medium text-slate-800">Barangay</label>
              <select id="ann-brgy" className="input-field" value={form.barangay_id || ''} disabled={allowedScopes.length === 1 && !!staffBarangayId}
                onChange={(e) => set('barangay_id', Number(e.target.value) || undefined)}>
                <option value="">Choose a barangay</option>
                {barangays.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
          ) : null}
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="ann-priority" className="mb-1 block text-sm font-medium text-slate-800">Priority</label>
            <select id="ann-priority" className="input-field" value={form.priority} onChange={(e) => set('priority', e.target.value as any)}>
              {(['high', 'medium', 'low'] as const).map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="ann-publish" className="mb-1 block text-sm font-medium text-slate-800">Publish on</label>
            <input id="ann-publish" type="datetime-local" className="input-field" value={form.publish_at} onChange={(e) => set('publish_at', e.target.value)} />
            <p className="mt-1 text-xs text-slate-500">Leave empty to publish now.</p>
          </div>
          {editing ? (
            <div>
              <label htmlFor="ann-status" className="mb-1 block text-sm font-medium text-slate-800">Status</label>
              <select id="ann-status" className="input-field" value={form.status} onChange={(e) => set('status', e.target.value as Status)}>
                <option value="PUBLISHED">Published</option>
                <option value="DRAFT">Draft (hidden)</option>
                <option value="ARCHIVED">Archived (hidden)</option>
              </select>
            </div>
          ) : null}
        </div>

        <div className="rounded-lg border border-slate-200">
          <button type="button" className="flex min-h-[44px] w-full items-center justify-between px-4 text-sm font-medium text-slate-800" aria-expanded={moreOpen}
            onClick={() => setMoreOpen((v) => !v)}>
            More options
            <span aria-hidden="true" className="text-slate-500">{moreOpen ? '−' : '+'}</span>
          </button>
          {moreOpen ? (
            <div className="grid gap-4 border-t border-slate-200 p-4 sm:grid-cols-2">
              <div>
                <label htmlFor="ann-expire" className="mb-1 block text-sm font-medium text-slate-800">Hide after</label>
                <input id="ann-expire" type="datetime-local" className="input-field" value={form.expire_at} onChange={(e) => set('expire_at', e.target.value)} />
              </div>
              <div>
                <label htmlFor="ann-link" className="mb-1 block text-sm font-medium text-slate-800">More details link</label>
                <input id="ann-link" type="url" inputMode="url" className="input-field" value={form.external_url} onChange={(e) => set('external_url', e.target.value)}
                  placeholder="https://" />
              </div>
              <label className="flex min-h-[44px] items-center gap-2 text-sm text-slate-800">
                <input type="checkbox" className="h-4 w-4 rounded border-slate-300" checked={form.pinned} onChange={(e) => set('pinned', e.target.checked)} />
                Pin to the top
              </label>
              {form.pinned ? (
                <div>
                  <label htmlFor="ann-pinned-until" className="mb-1 block text-sm font-medium text-slate-800">Pinned until (optional)</label>
                  <input id="ann-pinned-until" type="datetime-local" className="input-field" value={form.pinned_until} onChange={(e) => set('pinned_until', e.target.value)} />
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
      </div>
    </Modal>
  )
}
