import { useEffect, useState } from 'react'
import { Modal, ModalActions, MediaPicker, mediaFromRefs, releaseMedia, type MediaItem } from '@munlink/ui'
import { marketplaceApi, mediaUrl } from '@/lib/api'
import { useLang } from '@/lib/i18n'
import { usePickerLabels } from '@/lib/pickerLabels'
import { CATEGORIES, CONDITIONS, categoryLabel, conditionLabel, type Listing, type ListingType } from '@/lib/marketplace'

type Props = {
  open: boolean
  onClose: () => void
  /** Called after a successful save with the saved listing id. */
  onSaved: (id: number) => void
  /** Present when editing an existing listing. */
  listing?: Listing | null
}

type FormState = {
  transaction_type: ListingType
  title: string
  category: string
  categoryOther: string
  condition: string
  price: string
  lend_duration_days: string
  security_deposit: string
  description: string
  pickup_location: string
}

const EMPTY: FormState = {
  transaction_type: 'sell',
  title: '',
  category: '',
  categoryOther: '',
  condition: 'good',
  price: '',
  lend_duration_days: '7',
  security_deposit: '',
  description: '',
  pickup_location: '',
}

function fromListing(listing: Listing): FormState {
  const standard = (CATEGORIES as readonly string[]).includes(listing.category)
  return {
    transaction_type: listing.transaction_type,
    title: listing.title || '',
    category: standard ? listing.category : 'Other',
    categoryOther: standard ? '' : listing.category || '',
    condition: listing.condition || 'good',
    price: listing.price != null ? String(listing.price) : '',
    lend_duration_days: listing.lend_duration_days != null ? String(listing.lend_duration_days) : '7',
    security_deposit: listing.security_deposit != null ? String(listing.security_deposit) : '',
    description: listing.description || '',
    pickup_location: listing.pickup_location || '',
  }
}

/** Post a new listing or edit one: photos first, then what, how, and how much. */
export default function ListingForm({ open, onClose, onSaved, listing }: Props) {
  const { t } = useLang()
  const pickerLabels = usePickerLabels()
  const editing = !!listing
  const [form, setForm] = useState<FormState>(EMPTY)
  const [photos, setPhotos] = useState<MediaItem[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [touched, setTouched] = useState(false)

  useEffect(() => {
    if (!open) return
    setForm(listing ? fromListing(listing) : EMPTY)
    setPhotos(listing ? mediaFromRefs(listing.images, mediaUrl) : [])
    setError(null)
    setTouched(false)
  }, [open, listing])

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }))
  const category = form.category === 'Other' ? form.categoryOther.trim() : form.category

  const problems: Partial<Record<keyof FormState | 'photos', string>> = {}
  if (!photos.length) problems.photos = t('Add at least one photo.', 'Maglagay ng kahit isang larawan.')
  if (!form.title.trim()) problems.title = t('Give your listing a title.', 'Lagyan ng pamagat.')
  if (!category) problems.category = t('Choose a category.', 'Pumili ng kategorya.')
  if (!form.description.trim()) problems.description = t('Describe the item.', 'Ilarawan ang item.')
  if (form.transaction_type === 'sell' && !(Number(form.price) > 0)) problems.price = t('Enter a price above zero.', 'Maglagay ng presyong higit sa zero.')
  if (form.transaction_type === 'lend') {
    const days = Number(form.lend_duration_days)
    if (!Number.isInteger(days) || days < 1 || days > 365) problems.lend_duration_days = t('Between 1 and 365 days.', 'Mula 1 hanggang 365 araw.')
  }
  const invalid = Object.keys(problems).length > 0
  const show = (key: keyof typeof problems) => (touched ? problems[key] : undefined)

  const close = () => {
    if (saving) return
    releaseMedia(photos)
    onClose()
  }

  const save = async () => {
    setTouched(true)
    if (invalid) return
    setSaving(true)
    setError(null)
    const payload: Record<string, unknown> = {
      title: form.title.trim(),
      description: form.description.trim(),
      category,
      condition: form.condition,
      pickup_location: form.pickup_location.trim(),
    }
    if (!editing) payload.transaction_type = form.transaction_type
    if (form.transaction_type === 'sell') payload.price = Number(form.price)
    if (form.transaction_type === 'lend') {
      payload.lend_duration_days = Number(form.lend_duration_days)
      payload.security_deposit = form.security_deposit ? Number(form.security_deposit) : null
    }
    try {
      let id = listing?.id
      if (editing && id) {
        // 1. keep only the existing photos still in the list, 2. upload new ones,
        // 3. save the final order (the first photo is the cover).
        const kept = photos.flatMap((p) => (p.kind === 'existing' ? [p.ref] : []))
        await marketplaceApi.updateItem(id, { ...payload, images: kept })
        const uploaded: string[] = []
        for (const p of photos) {
          if (p.kind !== 'new') continue
          const res = await marketplaceApi.uploadItemImage(id, p.file)
          uploaded.push(res.data?.path)
        }
        let next = 0
        const order = photos.map((p) => (p.kind === 'existing' ? p.ref : uploaded[next++])).filter(Boolean)
        if (uploaded.length) await marketplaceApi.updateItem(id, { images: order })
      } else {
        const res = await marketplaceApi.createItem(payload)
        id = res.data?.item?.id
        if (!id) throw new Error('missing id')
        for (const p of photos) {
          if (p.kind === 'new') await marketplaceApi.uploadItemImage(id, p.file)
        }
      }
      releaseMedia(photos)
      setPhotos([])
      onSaved(id!)
    } catch (e: any) {
      setError(e?.response?.data?.error || t('Could not save the listing. Please try again.', 'Hindi na-save ang listing. Subukan muli.'))
    } finally {
      setSaving(false)
    }
  }

  const typeOptions: { value: ListingType; title: string; hint: string }[] = [
    { value: 'sell', title: t('Sell', 'Ibenta'), hint: t('Set a price', 'Maglagay ng presyo') },
    { value: 'lend', title: t('Lend', 'Ipahiram'), hint: t('They give it back', 'Ibabalik sa iyo') },
    { value: 'donate', title: t('Give away', 'Ipamigay'), hint: t('Free to a neighbour', 'Libre sa kapitbahay') },
  ]

  const fieldError = (key: keyof typeof problems) =>
    show(key) ? <p className="input-error" id={`listing-${key}-error`}>{show(key)}</p> : null

  return (
    <Modal
      open={open}
      onOpenChange={(o) => { if (!o) close() }}
      busy={saving}
      title={editing ? t('Edit listing', 'I-edit ang listing') : t('Post an item', 'Mag-post ng item')}
      description={t('Only verified residents of your town can see and ask for it.', 'Mga beripikadong residente lang ng iyong bayan ang makakakita at makakahingi nito.')}
      footer={
        <ModalActions>
          <button type="button" className="btn btn-secondary" onClick={close} disabled={saving}>{t('Cancel', 'Kanselahin')}</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
            {saving ? t('Saving...', 'Sine-save...') : editing ? t('Save changes', 'I-save') : t('Post', 'I-post')}
          </button>
        </ModalActions>
      }
    >
      <div className="space-y-5">
        <MediaPicker
          items={photos}
          onChange={setPhotos}
          max={5}
          label={t('Photos', 'Mga larawan')}
          hint={t('Up to 5. Good light and a plain background help.', 'Hanggang 5. Makakatulong ang maliwanag na lugar at simpleng background.')}
          error={show('photos')}
          labels={pickerLabels}
          disabled={saving}
        />

        <fieldset>
          <legend className="input-label mb-1.5">{t('What do you want to do?', 'Ano ang gusto mong gawin?')}</legend>
          <div className="grid grid-cols-3 gap-2" role="radiogroup">
            {typeOptions.map((opt) => {
              const active = form.transaction_type === opt.value
              return (
                <label
                  key={opt.value}
                  className={`flex min-h-[64px] cursor-pointer flex-col justify-center rounded-lg border px-3 py-2 transition-colors duration-150 ${
                    active ? 'border-navy-700 bg-navy-50 ring-1 ring-navy-700' : 'border-slate-300 bg-white hover:border-slate-400'
                  } ${editing ? 'cursor-not-allowed opacity-70' : ''}`}
                >
                  <input
                    type="radio"
                    name="listing-type"
                    className="sr-only"
                    value={opt.value}
                    checked={active}
                    disabled={editing}
                    onChange={() => set('transaction_type', opt.value)}
                  />
                  <span className={`text-sm font-semibold ${active ? 'text-navy-800' : 'text-slate-900'}`}>{opt.title}</span>
                  <span className="text-xs text-slate-600">{opt.hint}</span>
                </label>
              )
            })}
          </div>
          {editing ? <p className="input-hint">{t('The listing type cannot change after posting.', 'Hindi na mapapalitan ang uri pagkatapos i-post.')}</p> : null}
        </fieldset>

        <div className="input-group">
          <label htmlFor="listing-title" className="input-label">{t('Title', 'Pamagat')}</label>
          <input id="listing-title" className={show('title') ? 'input-field-error' : 'input-field'} maxLength={200} value={form.title}
            onChange={(e) => set('title', e.target.value)} placeholder={t('e.g. Electric fan, 16 inch', 'hal. Electric fan, 16 pulgada')} aria-invalid={!!show('title')} aria-describedby={show('title') ? 'listing-title-error' : undefined} />
          {fieldError('title')}
        </div>

        {form.transaction_type === 'sell' ? (
          <div className="input-group">
            <label htmlFor="listing-price" className="input-label">{t('Price', 'Presyo')}</label>
            <div className="relative">
              <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500">₱</span>
              <input id="listing-price" type="number" inputMode="decimal" min="1" step="1" className={`${show('price') ? 'input-field-error' : 'input-field'} pl-8`}
                value={form.price} onChange={(e) => set('price', e.target.value)} aria-invalid={!!show('price')} />
            </div>
            {fieldError('price')}
          </div>
        ) : null}

        {form.transaction_type === 'lend' ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="input-group">
              <label htmlFor="listing-days" className="input-label">{t('Lend for how many days?', 'Ilang araw ipahihiram?')}</label>
              <input id="listing-days" type="number" inputMode="numeric" min="1" max="365" className={show('lend_duration_days') ? 'input-field-error' : 'input-field'}
                value={form.lend_duration_days} onChange={(e) => set('lend_duration_days', e.target.value)} aria-invalid={!!show('lend_duration_days')} />
              {fieldError('lend_duration_days')}
            </div>
            <div className="input-group">
              <label htmlFor="listing-deposit" className="input-label">{t('Deposit (optional)', 'Deposito (opsyonal)')}</label>
              <div className="relative">
                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500">₱</span>
                <input id="listing-deposit" type="number" inputMode="decimal" min="0" step="1" className="input-field pl-8"
                  value={form.security_deposit} onChange={(e) => set('security_deposit', e.target.value)} />
              </div>
              <p className="input-hint">{t('Returned when the item comes back in good shape.', 'Ibabalik kapag naisauli nang maayos ang item.')}</p>
            </div>
          </div>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="input-group">
            <label htmlFor="listing-category" className="input-label">{t('Category', 'Kategorya')}</label>
            <select id="listing-category" className={show('category') && form.category !== 'Other' ? 'input-field-error' : 'input-field'} value={form.category}
              onChange={(e) => set('category', e.target.value)}>
              <option value="">{t('Choose one', 'Pumili')}</option>
              {CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(c, t)}</option>)}
            </select>
            {form.category === 'Other' ? (
              <input aria-label={t('Category name', 'Pangalan ng kategorya')} className="input-field mt-2" maxLength={50} value={form.categoryOther}
                onChange={(e) => set('categoryOther', e.target.value)} placeholder={t('Type the category', 'I-type ang kategorya')} />
            ) : null}
            {fieldError('category')}
          </div>
          <div className="input-group">
            <label htmlFor="listing-condition" className="input-label">{t('Condition', 'Kondisyon')}</label>
            <select id="listing-condition" className="input-field" value={form.condition} onChange={(e) => set('condition', e.target.value)}>
              {CONDITIONS.map((c) => <option key={c} value={c}>{conditionLabel(c, t)}</option>)}
            </select>
          </div>
        </div>

        <div className="input-group">
          <label htmlFor="listing-description" className="input-label">{t('Description', 'Paglalarawan')}</label>
          <textarea id="listing-description" rows={4} maxLength={2000} className={`${show('description') ? 'input-field-error' : 'input-field'} resize-y`}
            value={form.description} onChange={(e) => set('description', e.target.value)}
            placeholder={t('Size, age, any defects, and what is included.', 'Laki, edad, anumang sira, at kung ano ang kasama.')} aria-invalid={!!show('description')} />
          {fieldError('description')}
        </div>

        <div className="input-group">
          <label htmlFor="listing-pickup" className="input-label">{t('Meet-up spot (optional)', 'Lugar ng kitaan (opsyonal)')}</label>
          <input id="listing-pickup" className="input-field" maxLength={200} value={form.pickup_location} onChange={(e) => set('pickup_location', e.target.value)}
            placeholder={t('e.g. Barangay hall, Poblacion', 'hal. Barangay hall, Poblacion')} />
          <p className="input-hint">{t('Meet in a public place. You agree on the exact time after someone asks.', 'Magkita sa pampublikong lugar. Pag-uusapan ang oras kapag may humiling na.')}</p>
        </div>

        {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
      </div>
    </Modal>
  )
}
