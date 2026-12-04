import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CheckCircle2, FileText, XCircle } from 'lucide-react'
import { EmptyState, MediaPicker, Modal, ModalActions, SkeletonGrid, SkeletonList, releaseMedia, type MediaItem } from '@munlink/ui'
import TownPicker from '@/components/TownPicker'
import GatedAction from '@/components/GatedAction'
import SafeImage from '@/components/SafeImage'
import { useAppStore } from '@/lib/store'
import { authApi, benefitsApi, mediaUrl } from '@/lib/api'
import { useCachedFetch } from '@/lib/useCachedFetch'
import { CACHE_KEYS, invalidateMultiple } from '@/lib/dataStore'
import { useLang } from '@/lib/i18n'
import { usePickerLabels } from '@/lib/pickerLabels'

type Program = {
  id: number
  name: string
  description?: string
  summary?: string
  program_type?: string
  municipality_id?: number
  image_path?: string
  image_url?: string
  eligibility_criteria?: unknown
  requirements?: unknown
  required_documents?: unknown
}

type T = (en: string, fil: string) => string

function toStringArray(value: unknown): string[] {
  let list = value
  if (typeof list === 'string') {
    const raw = list.trim()
    if (!raw) return []
    try { list = JSON.parse(raw) } catch { return [raw] }
  }
  return Array.isArray(list) ? list.map((item) => String(item ?? '').trim()).filter(Boolean) : []
}

const requiredDocs = (p: any): string[] => toStringArray(p?.requirements ?? p?.required_documents)

function parseCriteria(value: unknown): Record<string, any> | null {
  let c = value
  if (typeof c === 'string') {
    try { c = JSON.parse(c) } catch { return null }
  }
  return c && typeof c === 'object' && !Array.isArray(c) && Object.keys(c).length ? (c as Record<string, any>) : null
}

function whoCanApply(p: Program, t: T): string {
  const c = parseCriteria(p.eligibility_criteria)
  if (!c) return t('Any verified resident', 'Sinumang beripikadong residente')
  const parts: string[] = []
  const min = c.age_min ?? (typeof c.age === 'number' ? c.age : null)
  if (min != null) parts.push(c.age_max ? t(`Age ${min} to ${c.age_max}`, `Edad ${min} hanggang ${c.age_max}`) : t(`Age ${min} and up`, `Edad ${min} pataas`))
  if (c.location_required === true) parts.push(t('Registered in this town', 'Nakarehistro sa bayang ito'))
  return parts.join(' · ') || t('Any verified resident', 'Sinumang beripikadong residente')
}

function typeLabel(type: string | undefined, t: T): string {
  switch (type) {
    case 'financial': return t('Financial aid', 'Tulong pinansyal')
    case 'educational': return t('Education', 'Edukasyon')
    case 'health': return t('Health', 'Kalusugan')
    case 'livelihood': return t('Livelihood', 'Kabuhayan')
    default: return t('Program', 'Programa')
  }
}

function statusInfo(status: string, t: T): { label: string; cls: string } {
  switch (status) {
    case 'pending': return { label: t('Received', 'Natanggap'), cls: 'pill-neutral' }
    case 'under_review': return { label: t('Being reviewed', 'Sinusuri'), cls: 'pill-ocean' }
    case 'approved': return { label: t('Approved', 'Aprubado'), cls: 'pill-success' }
    case 'rejected': return { label: t('Not approved', 'Hindi naaprubahan'), cls: 'pill-error' }
    default: return { label: status, cls: 'pill-neutral' }
  }
}

function ageOf(dob?: string | null): number | null {
  if (!dob) return null
  const birth = new Date(dob)
  if (Number.isNaN(birth.getTime())) return null
  const today = new Date()
  let age = today.getFullYear() - birth.getFullYear()
  const m = today.getMonth() - birth.getMonth()
  if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) age--
  return age
}

export default function ProgramsPage() {
  const { t } = useLang()
  const pickerLabels = usePickerLabels()
  const selectedMunicipality = useAppStore((s) => s.selectedMunicipality)
  const selectedProvince = useAppStore((s) => s.selectedProvince)
  const user = useAppStore((s) => s.user)
  const isAuthenticated = useAppStore((s) => s.isAuthenticated)
  const [searchParams] = useSearchParams()
  const [tab, setTab] = useState<'programs' | 'applications'>('programs')
  const [typeFilter, setTypeFilter] = useState('all')
  const [viewing, setViewing] = useState<Program | null>(null)
  const [applyingTo, setApplyingTo] = useState<Program | null>(null)
  const [completing, setCompleting] = useState<any | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const userMunicipalityId = (user as any)?.municipality_id
  const userMunicipalityName = (user as any)?.municipality_name
  const effectiveMunicipalityId = isAuthenticated && userMunicipalityId ? userMunicipalityId : selectedMunicipality?.id
  const guestLocationComplete = !isAuthenticated && !!selectedProvince?.id && !!selectedMunicipality?.id
  const shouldFetch = isAuthenticated || guestLocationComplete

  useEffect(() => {
    if (isAuthenticated && (searchParams.get('tab') || '').toLowerCase() === 'applications') setTab('applications')
    if (!isAuthenticated) setTab('programs')
  }, [searchParams, isAuthenticated])

  const { data: programsData, loading: programsLoading } = useCachedFetch(
    CACHE_KEYS.BENEFITS_PROGRAMS,
    () => {
      const params: Record<string, unknown> = {}
      if (!isAuthenticated && effectiveMunicipalityId) params.municipality_id = effectiveMunicipalityId
      if (typeFilter !== 'all') params.type = typeFilter
      return benefitsApi.getPrograms(params)
    },
    { dependencies: [effectiveMunicipalityId, typeFilter, isAuthenticated], staleTime: 2 * 60 * 1000, enabled: shouldFetch },
  )
  const programs = (shouldFetch ? ((programsData as any)?.data?.programs || []) : []) as Program[]

  const { data: applicationsData, loading: applicationsLoading, refetch: refetchApplications } = useCachedFetch(
    CACHE_KEYS.MY_APPLICATIONS,
    () => benefitsApi.getMyApplications(),
    { enabled: isAuthenticated, staleTime: 60 * 1000, refreshInterval: 2 * 60 * 1000 },
  )
  const applications = ((applicationsData as any)?.data?.applications || []) as any[]
  const appliedIds = useMemo(() => new Set(applications.map((a) => Number(a.program_id ?? a.program?.id)).filter(Boolean)), [applications])
  const needsAction = applications.filter((a) => a.status !== 'approved' && requiredDocs(a.program).length > toStringArray(a.supporting_documents).length).length

  const types = [
    ['all', t('All', 'Lahat')], ['financial', t('Financial aid', 'Tulong pinansyal')], ['educational', t('Education', 'Edukasyon')],
    ['health', t('Health', 'Kalusugan')], ['livelihood', t('Livelihood', 'Kabuhayan')],
  ] as const

  const applyButton = (p: Program, className: string) => appliedIds.has(Number(p.id)) ? (
    <button type="button" className={`btn btn-secondary ${className}`} onClick={() => setTab('applications')}>{t('Applied: see status', 'Nag-apply na: tingnan')}</button>
  ) : (
    <GatedAction required="fullyVerified" onAllowed={() => { setViewing(null); setApplyingTo(p) }} featureDescription={t(`Apply for ${p.name}`, `Mag-apply sa ${p.name}`)}>
      <button type="button" className={`btn btn-primary ${className}`}>{t('Apply', 'Mag-apply')}</button>
    </GatedAction>
  )

  return (
    <div className="container-responsive py-8 sm:py-10">
      <div className="mb-5">
        <h1 className="text-fluid-3xl font-semibold text-slate-900">{t('Programs and benefits', 'Mga programa at benepisyo')}</h1>
        <p className="mt-1 text-sm text-slate-600">
          {isAuthenticated && userMunicipalityName
            ? t(`Assistance you can apply for in ${userMunicipalityName}.`, `Mga tulong na maaari mong applyan sa ${userMunicipalityName}.`)
            : t('Assistance programs run by your municipality. Anyone can read them; applying needs a verified account.', 'Mga programang tulong ng iyong bayan. Lahat ay puwedeng bumasa; kailangan ng beripikadong account para mag-apply.')}
        </p>
      </div>

      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex max-w-full overflow-x-auto rounded-md border border-slate-300 bg-white p-0.5" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'programs'} onClick={() => setTab('programs')}
            className={`min-h-[40px] flex-shrink-0 rounded px-4 text-sm font-medium ${tab === 'programs' ? 'bg-navy-700 text-white' : 'text-slate-700 hover:bg-slate-50'}`}>
            {t('Open programs', 'Bukas na programa')}
          </button>
          <GatedAction required="fullyVerified" onAllowed={() => setTab('applications')} featureDescription={t('See your applications', 'Tingnan ang iyong mga application')}>
            <button type="button" role="tab" aria-selected={tab === 'applications'}
              className={`inline-flex min-h-[40px] flex-shrink-0 items-center gap-2 rounded px-4 text-sm font-medium ${tab === 'applications' ? 'bg-navy-700 text-white' : 'text-slate-700 hover:bg-slate-50'}`}>
              {t('My applications', 'Aking mga application')}
              {needsAction > 0 ? <span className={`rounded px-1.5 text-xs ${tab === 'applications' ? 'bg-white/20' : 'bg-amber-100 text-amber-900'}`}>{needsAction}</span> : null}
            </button>
          </GatedAction>
        </div>
        {tab === 'programs' && shouldFetch ? (
          <select aria-label={t('Program type', 'Uri ng programa')} className="input-field min-h-[40px] py-2 text-sm sm:w-56" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            {types.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        ) : null}
      </div>

      {!shouldFetch && tab === 'programs' ? (
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <TownPicker description={t('Each municipality runs its own programs. Pick one to see what is open.', 'Bawat bayan ay may sariling programa. Pumili para makita ang bukas.')} />
        </div>
      ) : null}

      {notice ? <p role="status" className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">{notice}</p> : null}

      {shouldFetch && tab === 'programs' ? (
        programsLoading ? (
          <SkeletonGrid count={6} media="photo" lines={2} footer label={t('Loading programs', 'Nilo-load ang mga programa')} />
        ) : programs.length === 0 ? (
          <EmptyState icon="gift" title={t('No open programs right now', 'Walang bukas na programa ngayon')}
            description={t('New programs are also posted under Announcements.', 'Ipinapaskil din ang mga bagong programa sa Mga Anunsyo.')} />
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {programs.map((p) => {
              const img = p.image_path || p.image_url
              const docs = requiredDocs(p)
              return (
                <article key={p.id} className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white">
                  <button type="button" onClick={() => setViewing(p)} className="block aspect-[4/3] bg-slate-100" aria-label={t(`Details of ${p.name}`, `Detalye ng ${p.name}`)}>
                    {img ? <SafeImage src={mediaUrl(img)} alt="" className="h-full w-full [&>img]:object-contain" /> : (
                      <span className="flex h-full items-center justify-center text-slate-400"><FileText className="h-8 w-8" aria-hidden="true" /></span>
                    )}
                  </button>
                  <div className="flex flex-1 flex-col p-4">
                    <span className="pill pill-neutral self-start">{typeLabel(p.program_type, t)}</span>
                    <h2 className="mt-2 line-clamp-2 break-words font-semibold text-slate-900">{p.name}</h2>
                    <p className="mt-1 line-clamp-3 text-sm text-slate-600">{p.description || p.summary}</p>
                    <dl className="mt-3 space-y-1 text-xs text-slate-600">
                      <div><dt className="inline font-medium text-slate-700">{t('Who can apply', 'Sino ang puwede')}: </dt><dd className="inline">{whoCanApply(p, t)}</dd></div>
                      <div><dt className="inline font-medium text-slate-700">{t('Documents', 'Mga dokumento')}: </dt><dd className="inline">{docs.length ? docs.length : t('None', 'Wala')}</dd></div>
                    </dl>
                    <div className="mt-auto grid grid-cols-2 gap-2 pt-4">
                      <button type="button" className="btn btn-secondary" onClick={() => setViewing(p)}>{t('Details', 'Detalye')}</button>
                      {applyButton(p, '')}
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        )
      ) : null}

      {tab === 'applications' ? (
        applicationsLoading ? (
          <SkeletonList rows={3} avatar={false} label={t('Loading applications', 'Nilo-load ang mga application')} />
        ) : applications.length === 0 ? (
          <EmptyState icon="clipboard" title={t('No applications yet', 'Wala pang application')}
            description={t('Programs you apply for appear here with their status.', 'Lalabas dito ang mga programang inapplyan mo at ang kalagayan nito.')}
            action={<button type="button" className="btn btn-primary" onClick={() => setTab('programs')}>{t('See open programs', 'Tingnan ang bukas na programa')}</button>} />
        ) : (
          <ul className="divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white">
            {applications.map((a) => {
              const docs = requiredDocs(a.program)
              const uploaded = toStringArray(a.supporting_documents)
              const missing = Math.max(0, docs.length - uploaded.length)
              const status = statusInfo(a.status, t)
              return (
                <li key={a.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <span className={`pill ${status.cls}`}>{status.label}</span>
                    <p className="mt-1 font-semibold text-slate-900">{a.program?.name || t('Application', 'Application')}</p>
                    <p className="text-sm text-slate-600">{[a.application_number, String(a.created_at || '').slice(0, 10)].filter(Boolean).join(' · ')}</p>
                    {a.status === 'rejected' && a.rejection_reason ? (
                      <p className="mt-1 text-sm text-red-800">{t('Reason', 'Dahilan')}: {a.rejection_reason}</p>
                    ) : null}
                    {missing > 0 && a.status !== 'approved' ? (
                      <p className="mt-1 text-sm text-amber-900">{t(`${missing} document${missing > 1 ? 's' : ''} still missing.`, `${missing} dokumento pa ang kulang.`)}</p>
                    ) : null}
                  </div>
                  {missing > 0 && a.status !== 'approved' ? (
                    <button type="button" className="btn btn-primary" onClick={() => { setNotice(null); setCompleting(a) }}>
                      {t('Upload missing documents', 'I-upload ang kulang')}
                    </button>
                  ) : null}
                </li>
              )
            })}
          </ul>
        )
      ) : null}

      <Modal open={!!viewing} onOpenChange={(o) => { if (!o) setViewing(null) }} title={viewing?.name} description={viewing ? typeLabel(viewing.program_type, t) : undefined}
        footer={viewing ? <ModalActions><button type="button" className="btn btn-secondary" onClick={() => setViewing(null)}>{t('Close', 'Isara')}</button>{applyButton(viewing, '')}</ModalActions> : undefined}>
        {viewing ? (
          <div className="space-y-4 text-sm">
            {viewing.image_path || viewing.image_url ? (
              <SafeImage src={mediaUrl(viewing.image_path || viewing.image_url)} alt="" className="max-h-[28rem] w-full rounded-lg border border-slate-200 bg-slate-50 [&>img]:object-contain" />
            ) : null}
            <p className="whitespace-pre-wrap break-words text-slate-700">{viewing.description || viewing.summary}</p>
            <div>
              <h3 className="font-semibold text-slate-900">{t('Who can apply', 'Sino ang puwedeng mag-apply')}</h3>
              <p className="text-slate-700">{whoCanApply(viewing, t)}</p>
            </div>
            <div>
              <h3 className="font-semibold text-slate-900">{t('Documents to upload', 'Mga dokumentong ia-upload')}</h3>
              {requiredDocs(viewing).length ? (
                <ol className="list-decimal pl-5 text-slate-700">{requiredDocs(viewing).map((d) => <li key={d}>{d}</li>)}</ol>
              ) : <p className="text-slate-700">{t('None', 'Wala')}</p>}
            </div>
          </div>
        ) : null}
      </Modal>

      <ApplyDialog
        program={applyingTo}
        user={user}
        labels={pickerLabels}
        onClose={() => setApplyingTo(null)}
        onDone={async (message) => {
          setApplyingTo(null)
          setNotice(message)
          setTab('applications')
          await refetchApplications()
          invalidateMultiple([CACHE_KEYS.BENEFITS_PROGRAMS])
        }}
      />

      <CompleteDocsDialog
        application={completing}
        labels={pickerLabels}
        onClose={() => setCompleting(null)}
        onDone={async (message) => {
          setCompleting(null)
          setNotice(message)
          await refetchApplications()
        }}
      />
    </div>
  )
}

/** One upload slot per required document, in the order the office listed them. */
function DocumentSlots({ docs, files, setFiles, labels, disabled, offset = 0 }: {
  docs: string[]
  files: MediaItem[][]
  setFiles: (next: MediaItem[][]) => void
  labels: ReturnType<typeof usePickerLabels>
  disabled?: boolean
  offset?: number
}) {
  const { t } = useLang()
  return (
    <ol className="space-y-4">
      {docs.map((doc, i) => (
        <li key={`${doc}-${i}`}>
          <MediaPicker
            items={files[i] || []}
            onChange={(items) => { const next = files.slice(); next[i] = items; setFiles(next) }}
            max={1}
            accept="image/jpeg,image/png,image/webp,application/pdf"
            label={`${offset + i + 1}. ${doc}`}
            hint={t('Photo or PDF, up to 10 MB.', 'Larawan o PDF, hanggang 10 MB.')}
            labels={{ ...labels, addOne: t('Add file', 'Magdagdag ng file') }}
            disabled={disabled}
          />
        </li>
      ))}
    </ol>
  )
}

function ApplyDialog({ program, user, labels, onClose, onDone }: {
  program: Program | null
  user: any
  labels: ReturnType<typeof usePickerLabels>
  onClose: () => void
  onDone: (message: string) => void | Promise<void>
}) {
  const { t } = useLang()
  const [profile, setProfile] = useState<any>(null)
  const [files, setFiles] = useState<MediaItem[][]>([])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [createdId, setCreatedId] = useState<number | null>(null)
  const docs = requiredDocs(program)

  useEffect(() => {
    if (!program) return
    setFiles(docs.map(() => []))
    setNote('')
    setError(null)
    setCreatedId(null)
    authApi.getProfile().then((res: any) => setProfile(res?.data || res)).catch(() => setProfile(user))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [program?.id])

  if (!program) return <Modal open={false} onOpenChange={() => undefined} />

  const person = profile || user || {}
  const c = parseCriteria(program.eligibility_criteria)
  const checks: { ok: boolean; text: string }[] = []
  const min = c ? (c.age_min ?? (typeof c.age === 'number' ? c.age : null)) : null
  if (min != null) {
    const age = ageOf(person.date_of_birth)
    const ok = age != null && age >= min && (!c?.age_max || age <= c.age_max)
    checks.push({
      ok,
      text: age == null
        ? t('Your birth date is missing from your profile.', 'Walang petsa ng kapanganakan sa iyong profile.')
        : t(`You are ${age}; this program is for ages ${min}${c?.age_max ? ` to ${c.age_max}` : ' and up'}.`, `Ikaw ay ${age}; para sa edad ${min}${c?.age_max ? ` hanggang ${c.age_max}` : ' pataas'} ang programang ito.`),
    })
  }
  if (c?.location_required === true) {
    const ok = !!person.municipality_id && (!program.municipality_id || Number(person.municipality_id) === Number(program.municipality_id))
    checks.push({ ok, text: ok ? t('You are registered in this town.', 'Nakarehistro ka sa bayang ito.') : t('You are not registered in this town.', 'Hindi ka nakarehistro sa bayang ito.') })
  }
  const eligible = checks.every((x) => x.ok)
  const allFiles = files.every((slot) => slot.length === 1)
  const canSubmit = eligible && allFiles && !busy

  const close = () => {
    if (busy) return
    files.forEach(releaseMedia)
    onClose()
  }

  const submit = async () => {
    if (!canSubmit) return
    setBusy(true)
    setError(null)
    let appId = createdId
    try {
      if (!appId) {
        const res = await benefitsApi.createApplication({ program_id: program.id, application_data: { notes: note.trim() || undefined, eligibility_verified: true } })
        appId = Number(res?.data?.application?.id)
        if (!appId) throw new Error(t('The application was not created.', 'Hindi nagawa ang application.'))
        setCreatedId(appId)
      }
      if (docs.length) {
        const form = new FormData()
        files.forEach((slot) => { if (slot[0]?.kind === 'new') form.append('file', slot[0].file) })
        await benefitsApi.uploadDocs(appId, form)
      }
      files.forEach(releaseMedia)
      await onDone(t('Application sent. The office will review it; you will get an email when it is decided.', 'Naipadala ang application. Susuriin ito ng opisina; makakatanggap ka ng email kapag may desisyon na.'))
    } catch (e: any) {
      if (e?.response?.status === 409) {
        await onDone(t('You already applied for this program.', 'Nag-apply ka na sa programang ito.'))
        return
      }
      const msg = e?.response?.data?.error || e?.message || t('Could not send the application.', 'Hindi naipadala ang application.')
      setError(appId
        ? t(`Your application was saved but the files did not upload: ${msg} Press Send again to retry the upload.`, `Na-save ang application pero hindi na-upload ang mga file: ${msg} Pindutin muli ang Ipadala.`)
        : msg)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onOpenChange={(o) => { if (!o) close() }} busy={busy} size="lg"
      title={t(`Apply: ${program.name}`, `Mag-apply: ${program.name}`)}
      description={t('Check that you qualify, add the documents, and send.', 'Tiyaking kwalipikado ka, idagdag ang mga dokumento, at ipadala.')}
      footer={
        <ModalActions>
          <button type="button" className="btn btn-secondary" onClick={close} disabled={busy}>{t('Cancel', 'Kanselahin')}</button>
          <button type="button" className="btn btn-primary" onClick={submit} disabled={!canSubmit}>{busy ? t('Sending...', 'Ipinapadala...') : t('Send application', 'Ipadala ang application')}</button>
        </ModalActions>
      }>
      <div className="space-y-6 text-sm">
        <section>
          <h3 className="mb-2 font-semibold text-slate-900">{t('1. Do you qualify?', '1. Kwalipikado ka ba?')}</h3>
          {checks.length === 0 ? (
            <p className="flex items-center gap-2 text-emerald-800"><CheckCircle2 className="h-4 w-4" aria-hidden="true" />{t('Open to every verified resident.', 'Bukas sa lahat ng beripikadong residente.')}</p>
          ) : (
            <ul className="space-y-1.5">
              {checks.map((check) => (
                <li key={check.text} className={`flex items-start gap-2 ${check.ok ? 'text-emerald-800' : 'text-red-800'}`}>
                  {check.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" /> : <XCircle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />}
                  {check.text}
                </li>
              ))}
            </ul>
          )}
          {!eligible ? <p className="mt-2 text-slate-600">{t('You cannot apply for this program. Ask the municipal hall if you think this is wrong.', 'Hindi ka puwedeng mag-apply. Magtanong sa munisipyo kung sa tingin mo ay mali ito.')}</p> : null}
        </section>

        {eligible ? (
          <>
            <section>
              <h3 className="mb-2 font-semibold text-slate-900">{t('2. Documents', '2. Mga dokumento')}</h3>
              {docs.length ? (
                <DocumentSlots docs={docs} files={files} setFiles={setFiles} labels={labels} disabled={busy} />
              ) : <p className="text-slate-600">{t('No documents needed.', 'Walang kailangang dokumento.')}</p>}
            </section>
            <section>
              <label htmlFor="apply-note" className="mb-1 block font-semibold text-slate-900">{t('3. Note to the office (optional)', '3. Mensahe sa opisina (opsyonal)')}</label>
              <textarea id="apply-note" rows={3} className="input-field resize-y" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
            </section>
          </>
        ) : null}

        {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800">{error}</p> : null}
      </div>
    </Modal>
  )
}

function CompleteDocsDialog({ application, labels, onClose, onDone }: {
  application: any | null
  labels: ReturnType<typeof usePickerLabels>
  onClose: () => void
  onDone: (message: string) => void | Promise<void>
}) {
  const { t } = useLang()
  const docs = requiredDocs(application?.program)
  const uploadedCount = toStringArray(application?.supporting_documents).length
  const missing = docs.slice(uploadedCount)
  const [files, setFiles] = useState<MediaItem[][]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!application) return
    setFiles(missing.map(() => []))
    setError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [application?.id])

  if (!application) return <Modal open={false} onOpenChange={() => undefined} />

  const close = () => { if (!busy) { files.forEach(releaseMedia); onClose() } }
  const ready = files.length > 0 && files.every((slot) => slot.length === 1)

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      const form = new FormData()
      files.forEach((slot) => { if (slot[0]?.kind === 'new') form.append('file', slot[0].file) })
      await benefitsApi.uploadDocs(Number(application.id), form)
      if (String(application.status).toLowerCase() === 'rejected') await benefitsApi.resubmitApplication(Number(application.id))
      files.forEach(releaseMedia)
      await onDone(String(application.status).toLowerCase() === 'rejected'
        ? t('Documents uploaded and your application was sent again for review.', 'Na-upload ang mga dokumento at muling ipinadala ang application.')
        : t('Documents uploaded.', 'Na-upload ang mga dokumento.'))
    } catch (e: any) {
      setError(e?.response?.data?.error || e?.message || t('Upload failed.', 'Hindi na-upload.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onOpenChange={(o) => { if (!o) close() }} busy={busy}
      title={t('Upload missing documents', 'I-upload ang kulang na dokumento')}
      description={[application.program?.name, application.application_number].filter(Boolean).join(' · ')}
      footer={
        <ModalActions>
          <button type="button" className="btn btn-secondary" onClick={close} disabled={busy}>{t('Cancel', 'Kanselahin')}</button>
          <button type="button" className="btn btn-primary" onClick={submit} disabled={busy || !ready}>{busy ? t('Uploading...', 'Ina-upload...') : t('Upload', 'I-upload')}</button>
        </ModalActions>
      }>
      <div className="space-y-4 text-sm">
        <DocumentSlots docs={missing} files={files} setFiles={setFiles} labels={labels} disabled={busy} offset={uploadedCount} />
        {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800">{error}</p> : null}
      </div>
    </Modal>
  )
}
