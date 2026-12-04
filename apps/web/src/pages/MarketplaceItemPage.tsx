import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, MapPin, ShieldCheck } from 'lucide-react'
import { Skeleton, SkeletonLine, SkeletonText } from '@munlink/ui'
import ImageGallery from '@/components/ImageGallery'
import GatedAction from '@/components/GatedAction'
import { marketplaceApi, mediaUrl } from '@/lib/api'
import { useAppStore } from '@/lib/store'
import { formatPeso, useLang } from '@/lib/i18n'
import { CACHE_KEYS, invalidateMultiple } from '@/lib/dataStore'
import { useCachedFetch } from '@/lib/useCachedFetch'
import {
  categoryLabel, conditionLabel, priceLine, requestLabel, sellerName, timeAgo, typeLabel, type Listing,
} from '@/lib/marketplace'

export default function MarketplaceItemPage() {
  const { id } = useParams()
  const { t } = useLang()
  const user = useAppStore((s) => s.user)
  const isAuthenticated = useAppStore((s) => s.isAuthenticated)
  const [item, setItem] = useState<Listing | null>(null)
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    marketplaceApi.getItem(Number(id))
      .then((res) => { if (!cancelled) setItem(((res as any)?.data || res) as Listing) })
      .catch(() => { if (!cancelled) setItem(null) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [id])

  const { data: myTxData } = useCachedFetch(CACHE_KEYS.MY_TRANSACTIONS, () => marketplaceApi.getMyTransactions(), {
    enabled: isAuthenticated,
    staleTime: 30 * 1000,
  })
  const myRequest = useMemo(() => {
    const list = ((myTxData as any)?.data?.as_buyer || []) as any[]
    return list.find((tx) => Number(tx.item_id) === Number(id) && ['pending', 'awaiting_buyer', 'accepted', 'handed_over', 'received'].includes(tx.status))
  }, [myTxData, id])

  const currentUserId = Number((user as any)?.id) || 0
  const userMunicipalityId = Number((user as any)?.municipality_id) || 0
  const isOwner = !!item && currentUserId === Number(item.user_id)
  const otherTown = !!item && !!userMunicipalityId && Number(item.municipality_id) !== userMunicipalityId
  const available = item?.status === 'available'

  const ask = async () => {
    if (!item) return
    setSending(true)
    setError(null)
    try {
      await marketplaceApi.createTransaction({ item_id: item.id, notes: message.trim() || undefined })
      setSent(true)
      setMessage('')
      invalidateMultiple([CACHE_KEYS.MY_TRANSACTIONS, CACHE_KEYS.MARKETPLACE_ITEMS])
    } catch (e: any) {
      setError(e?.response?.data?.error || t('Could not send your request.', 'Hindi naipadala ang iyong hiling.'))
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="container-responsive py-6 sm:py-8">
      <Link to="/marketplace" className="mb-4 inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-navy-700 hover:underline">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        {t('Back to marketplace', 'Bumalik sa palengke')}
      </Link>

      {loading ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]" role="status" aria-busy="true">
          <span className="sr-only">{t('Loading listing', 'Nilo-load ang listing')}</span>
          <Skeleton className="aspect-square w-full lg:aspect-[4/3]" />
          <div className="space-y-3">
            <Skeleton className="h-7 w-32" />
            <SkeletonLine width="3/4" />
            <SkeletonText width="1/2" />
            <Skeleton className="mt-4 h-24 w-full" />
            <Skeleton className="h-11 w-full" />
          </div>
        </div>
      ) : !item ? (
        <div className="rounded-lg border border-slate-200 bg-white p-6 text-center">
          <p className="font-medium text-slate-900">{t('This listing is no longer available.', 'Wala na ang listing na ito.')}</p>
          <Link to="/marketplace" className="btn btn-secondary mt-4">{t('See other listings', 'Tingnan ang ibang listing')}</Link>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-8">
          <ImageGallery images={item.images || []} alt={item.title} aspect="aspect-square lg:aspect-[4/3]" />

          <div className="min-w-0 space-y-5">
            <div>
              <span className={`inline-block rounded px-2 py-0.5 text-xs font-semibold ${
                item.transaction_type === 'sell' ? 'bg-slate-100 text-slate-800' : item.transaction_type === 'lend' ? 'bg-navy-50 text-navy-800' : 'bg-emerald-50 text-emerald-800'
              }`}>
                {typeLabel(item.transaction_type, t)}
              </span>
              <p className="mt-2 text-2xl font-semibold text-slate-900 tabular-nums">{priceLine(item, t)}</p>
              <h1 className="mt-1 break-words text-lg text-slate-800">{item.title}</h1>
              <p className="mt-1 text-sm text-slate-500">
                {[conditionLabel(item.condition, t), categoryLabel(item.category, t), timeAgo(item.created_at, t)].filter(Boolean).join(' · ')}
              </p>
            </div>

            {item.transaction_type === 'lend' ? (
              <dl className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-white p-4 text-sm">
                <div>
                  <dt className="text-slate-500">{t('Lending period', 'Tagal ng hiram')}</dt>
                  <dd className="font-medium text-slate-900">{item.lend_duration_days ? t(`${item.lend_duration_days} days`, `${item.lend_duration_days} araw`) : '—'}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t('Deposit', 'Deposito')}</dt>
                  <dd className="font-medium text-slate-900 tabular-nums">{item.security_deposit ? formatPeso(Number(item.security_deposit)) : t('None', 'Wala')}</dd>
                </div>
              </dl>
            ) : null}

            {item.description ? (
              <div>
                <h2 className="text-sm font-semibold text-slate-900">{t('Description', 'Paglalarawan')}</h2>
                <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-slate-700">{item.description}</p>
              </div>
            ) : null}

            {item.pickup_location ? (
              <p className="flex items-start gap-2 text-sm text-slate-700">
                <MapPin className="mt-0.5 h-4 w-4 flex-shrink-0 text-slate-500" aria-hidden="true" />
                <span><span className="font-medium">{t('Meet-up spot', 'Lugar ng kitaan')}:</span> {item.pickup_location}</span>
              </p>
            ) : null}

            {item.user ? (
              <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white p-3">
                {item.user.profile_picture ? (
                  <img src={mediaUrl(item.user.profile_picture)} alt="" className="h-11 w-11 rounded-full object-cover" />
                ) : (
                  <span aria-hidden="true" className="flex h-11 w-11 items-center justify-center rounded-full bg-navy-50 font-semibold text-navy-800">
                    {(sellerName(item.user) || '?').charAt(0).toUpperCase()}
                  </span>
                )}
                <div className="min-w-0">
                  <p className="truncate font-medium text-slate-900">{sellerName(item.user)}</p>
                  <p className="truncate text-xs text-slate-500">
                    {[item.user.barangay_name, item.municipality_name, t('Verified resident', 'Beripikadong residente')].filter(Boolean).join(' · ')}
                  </p>
                </div>
              </div>
            ) : null}

            <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
              {isOwner ? (
                <>
                  <p className="text-sm text-slate-700">{t('This is your listing.', 'Ito ang iyong listing.')}</p>
                  <Link to="/my-marketplace" className="btn btn-primary w-full">{t('Manage in My listings', 'Pamahalaan sa Aking mga listing')}</Link>
                </>
              ) : !available ? (
                <p className="text-sm text-slate-700">{t('This item is promised to another resident.', 'Nakalaan na ang item na ito sa ibang residente.')}</p>
              ) : sent || myRequest ? (
                <>
                  <p role="status" className="text-sm text-emerald-800">
                    {t('Request sent. The owner will reply with a time and place to meet.', 'Naipadala ang hiling. Sasagot ang may-ari kung kailan at saan magkikita.')}
                  </p>
                  <Link to="/my-marketplace" className="btn btn-secondary w-full">{t('See my requests', 'Tingnan ang aking mga hiling')}</Link>
                </>
              ) : otherTown ? (
                <p className="text-sm text-slate-700">{t('You can ask for items only in your own town.', 'Sa sariling bayan ka lang puwedeng humingi ng item.')}</p>
              ) : (
                <>
                  <label htmlFor="ask-message" className="input-label">{t('Message to the owner (optional)', 'Mensahe sa may-ari (opsyonal)')}</label>
                  <textarea id="ask-message" rows={2} maxLength={500} className="input-field resize-y" value={message} onChange={(e) => setMessage(e.target.value)}
                    placeholder={t('e.g. Is it still available this weekend?', 'hal. Available pa ba ngayong weekend?')} />
                  <GatedAction required="fullyVerified" onAllowed={ask} featureDescription={requestLabel(item.transaction_type, t)}>
                    <button type="button" className="btn btn-primary w-full" disabled={sending}>
                      {sending ? t('Sending...', 'Ipinapadala...') : requestLabel(item.transaction_type, t)}
                    </button>
                  </GatedAction>
                  {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
                </>
              )}
            </div>

            <p className="flex items-start gap-2 text-xs text-slate-500">
              <ShieldCheck className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
              {t('Meet in a public place, check the item before paying, and never send money in advance.', 'Magkita sa pampublikong lugar, suriin ang item bago magbayad, at huwag magpadala ng pera nang mas maaga.')}
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
