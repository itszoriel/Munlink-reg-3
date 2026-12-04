import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { EmptyState, SkeletonGrid } from '@munlink/ui'
import TownPicker from '@/components/TownPicker'
import GatedAction from '@/components/GatedAction'
import ListingCard from '@/components/marketplace/ListingCard'
import ListingForm from '@/components/marketplace/ListingForm'
import { marketplaceApi } from '@/lib/api'
import { useAppStore } from '@/lib/store'
import { useLang } from '@/lib/i18n'
import { useCachedFetch } from '@/lib/useCachedFetch'
import { CACHE_KEYS, invalidateMultiple } from '@/lib/dataStore'
import { CATEGORIES, OTHER_CATEGORY_FILTER, categoryLabel, type Listing, type ListingType } from '@/lib/marketplace'

type TypeFilter = 'all' | ListingType

export default function MarketplacePage() {
  const { t } = useLang()
  const navigate = useNavigate()
  const selectedMunicipality = useAppStore((s) => s.selectedMunicipality)
  const selectedProvince = useAppStore((s) => s.selectedProvince)
  const user = useAppStore((s) => s.user)
  const isAuthenticated = useAppStore((s) => s.isAuthenticated)
  const userMunicipalityId = Number((user as any)?.municipality_id) || 0
  const [category, setCategory] = useState<string>('all')
  const [type, setType] = useState<TypeFilter>('all')
  const [posting, setPosting] = useState(false)

  // Logged-in residents default to their own town and may browse others;
  // guests pick a town first.
  const effectiveMunicipalityId = isAuthenticated && userMunicipalityId
    ? (selectedMunicipality?.id || userMunicipalityId)
    : selectedMunicipality?.id
  const guestLocationComplete = !isAuthenticated && !!selectedProvince?.id && !!selectedMunicipality?.id
  const shouldFetch = isAuthenticated || guestLocationComplete
  const viewingOtherTown = !!userMunicipalityId && !!selectedMunicipality?.id && userMunicipalityId !== selectedMunicipality.id

  const { data, loading, refreshing, refetch } = useCachedFetch(
    CACHE_KEYS.MARKETPLACE_ITEMS,
    () => {
      const params: Record<string, unknown> = { status: 'available', page: 1, per_page: 48 }
      if (effectiveMunicipalityId) params.municipality_id = effectiveMunicipalityId
      if (category !== 'all') params.category = category === 'Other' ? OTHER_CATEGORY_FILTER : category
      if (type !== 'all') params.transaction_type = type
      return marketplaceApi.getItems(params)
    },
    { dependencies: [effectiveMunicipalityId, category, type], staleTime: 60 * 1000, enabled: shouldFetch, refreshInterval: 2 * 60 * 1000 },
  )

  const { data: myTxData } = useCachedFetch(CACHE_KEYS.MY_TRANSACTIONS, () => marketplaceApi.getMyTransactions(), {
    enabled: isAuthenticated,
    staleTime: 60 * 1000,
  })

  const items = ((data as any)?.data?.items || []) as Listing[]
  const requested = useMemo(() => {
    const ids = new Set<number>()
    for (const tx of ((myTxData as any)?.data?.as_buyer || []) as any[]) {
      if (['pending', 'awaiting_buyer', 'accepted'].includes(tx.status)) ids.add(Number(tx.item_id))
    }
    return ids
  }, [myTxData])

  const filtered = category !== 'all' || type !== 'all'
  const typeChips: { value: TypeFilter; label: string }[] = [
    { value: 'all', label: t('All', 'Lahat') },
    { value: 'sell', label: t('For sale', 'Ibinebenta') },
    { value: 'lend', label: t('To lend', 'Pinahihiram') },
    { value: 'donate', label: t('Free', 'Libre') },
  ]

  const startPosting = () => {
    if (!userMunicipalityId) {
      window.alert(t('Set your municipality in your profile before posting.', 'Itakda ang iyong bayan sa profile bago mag-post.'))
      return
    }
    setPosting(true)
  }

  const postButton = (className: string) => (
    <GatedAction required="fullyVerified" onAllowed={startPosting} featureDescription={t('Post an item on the marketplace', 'Mag-post ng item sa palengke')}>
      <button type="button" className={className} disabled={viewingOtherTown}
        title={viewingOtherTown ? t('You can post only in your own town', 'Sa sariling bayan ka lang puwedeng mag-post') : undefined}>
        <Plus className="h-4 w-4" aria-hidden="true" />
        {t('Post an item', 'Mag-post ng item')}
      </button>
    </GatedAction>
  )

  return (
    <div className="container-responsive py-8 sm:py-10">
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-fluid-3xl font-semibold text-slate-900">{t('Marketplace', 'Palengke')}</h1>
          <p className="mt-1 text-sm text-slate-600">
            {t('Sell, lend or give away things to verified residents of your town.', 'Magbenta, magpahiram o mamigay sa mga beripikadong residente ng iyong bayan.')}
          </p>
        </div>
        <div className="flex gap-2">
          {isAuthenticated ? (
            <Link to="/my-marketplace" className="btn btn-secondary flex-1 sm:flex-none">{t('My listings', 'Aking mga listing')}</Link>
          ) : null}
          {postButton('btn btn-primary flex-1 sm:flex-none')}
        </div>
      </div>

      {viewingOtherTown ? (
        <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {t(
            `You are browsing ${selectedMunicipality?.name}. You can ask for items only in your own town.`,
            `Tinitingnan mo ang ${selectedMunicipality?.name}. Sa sariling bayan ka lang puwedeng humingi ng item.`,
          )}
        </p>
      ) : null}

      {!isAuthenticated && !guestLocationComplete ? (
        <div className="mb-6 rounded-lg border border-slate-200 bg-white p-5">
          <TownPicker
            heading={t('Choose your town', 'Piliin ang iyong bayan')}
            description={t('Items are listed per municipality. Pick one to see what neighbours are offering.', 'Nakalista ang mga item kada bayan. Pumili para makita ang alok ng mga kapitbahay.')}
          />
        </div>
      ) : null}

      <div className="sticky top-16 z-10 -mx-4 mb-4 flex flex-col gap-2 border-b border-slate-200 bg-[#f6f7f9]/95 px-4 py-3 sm:static sm:mx-0 sm:flex-row sm:items-center sm:justify-between sm:border-0 sm:bg-transparent sm:p-0">
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5" role="group" aria-label={t('Listing type', 'Uri ng listing')}>
          {typeChips.map((chip) => (
            <button
              key={chip.value}
              type="button"
              aria-pressed={type === chip.value}
              onClick={() => setType(chip.value)}
              className={`min-h-[40px] flex-shrink-0 rounded-full border px-4 text-sm font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-navy-600 ${
                type === chip.value ? 'border-navy-700 bg-navy-700 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 sm:w-56">
          <span className="sr-only">{t('Category', 'Kategorya')}</span>
          <select className="input-field min-h-[40px] py-2 text-sm" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="all">{t('All categories', 'Lahat ng kategorya')}</option>
            {CATEGORIES.map((c) => <option key={c} value={c}>{categoryLabel(c, t)}</option>)}
          </select>
        </label>
      </div>

      {shouldFetch ? (
        loading ? (
          <SkeletonGrid count={8} media="square" lines={1} columns="grid-cols-2 sm:grid-cols-3 lg:grid-cols-4" label={t('Loading listings', 'Nilo-load ang mga listing')} />
        ) : items.length === 0 ? (
          <EmptyState
            icon="cart"
            title={filtered ? t('Nothing matches these filters', 'Walang tugma sa mga filter') : t('No listings in this town yet', 'Wala pang listing sa bayang ito')}
            description={filtered
              ? t('Try another type or category.', 'Subukan ang ibang uri o kategorya.')
              : t('Verified residents can sell, lend or give away things here. Be the first.', 'Puwedeng magbenta, magpahiram o mamigay dito ang mga beripikadong residente. Ikaw na ang mauna.')}
            action={filtered
              ? <button type="button" className="btn btn-secondary" onClick={() => { setCategory('all'); setType('all') }}>{t('Clear filters', 'Alisin ang filter')}</button>
              : undefined}
          />
        ) : (
          <div aria-busy={refreshing} className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
            {items.map((item) => (
              <ListingCard key={item.id} item={item} badge={requested.has(item.id) ? t('Requested', 'Hiniling') : undefined} />
            ))}
          </div>
        )
      ) : null}

      <ListingForm
        open={posting}
        onClose={() => setPosting(false)}
        onSaved={(id) => {
          setPosting(false)
          invalidateMultiple([CACHE_KEYS.MY_ITEMS, CACHE_KEYS.HOME_MARKETPLACE])
          void refetch()
          navigate(`/marketplace/${id}`)
        }}
      />
    </div>
  )
}
