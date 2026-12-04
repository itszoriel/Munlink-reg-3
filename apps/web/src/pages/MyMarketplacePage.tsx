import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Check, Clock, Package, Truck, HandHelping, RotateCcw, AlertTriangle } from 'lucide-react'
import { marketplaceApi, mediaUrl, showToast } from '@/lib/api'
import { useAppStore } from '@/lib/store'
import { useCachedFetch } from '@/lib/useCachedFetch'
import { CACHE_KEYS, invalidateMultiple } from '@/lib/dataStore'
import Modal from '@/components/ui/Modal'
import { EmptyState, SkeletonGrid, SkeletonList } from '@munlink/ui'
import SafeImage from '@/components/SafeImage'
import ListingForm from '@/components/marketplace/ListingForm'
import { useLang } from '@/lib/i18n'
import { priceLine } from '@/lib/marketplace'

type MyItem = {
  id: number
  title: string
  status: string
  images?: string[]
  transaction_type: 'donate' | 'lend' | 'sell'
  price?: number
  created_at?: string
}

type MyTx = {
  id: number
  item_id: number
  status: string
  transaction_type: string
  created_at?: string
  as?: 'buyer' | 'seller'
  pickup_at?: string
  pickup_location?: string
  item_title?: string
  item_image?: string
  other_party_name?: string
}

/* ── Transaction step definitions ── */
const SELL_DONATE_STEPS = ['pending', 'awaiting_buyer', 'accepted', 'handed_over', 'received', 'completed'] as const
const LEND_STEPS = ['pending', 'awaiting_buyer', 'accepted', 'handed_over', 'received', 'returned', 'completed'] as const

function getStepsForType(txType: string): readonly string[] {
  return txType === 'lend' ? LEND_STEPS : SELL_DONATE_STEPS
}

const STEP_LABELS: Record<string, string> = {
  pending: 'Pending',
  awaiting_buyer: 'Awaiting Buyer',
  accepted: 'Accepted',
  handed_over: 'Handed Over',
  received: 'Received',
  returned: 'Returned',
  completed: 'Completed',
}

const TERMINAL_STATUSES = new Set(['rejected', 'cancelled', 'disputed'])

function getGuidanceText(tx: MyTx): string {
  const isSeller = tx.as === 'seller'
  switch (tx.status) {
    case 'pending':
      return isSeller ? 'A buyer has requested this item. Accept or reject the request.' : 'Waiting for the seller to review your request.'
    case 'awaiting_buyer':
      return isSeller ? 'Waiting for the buyer to confirm the pickup details you proposed.' : 'The seller proposed pickup details. Please confirm or reject.'
    case 'accepted':
      return isSeller ? 'Both parties agreed. Mark the item as handed over when you give it to the buyer.' : 'Pickup confirmed. Meet the seller at the agreed location.'
    case 'handed_over':
      return isSeller ? 'Waiting for the buyer to confirm they received the item.' : 'The seller marked the item as handed over. Confirm you received it.'
    case 'received':
      if (tx.transaction_type === 'lend')
        return isSeller ? 'The buyer has the item. Waiting for them to return it.' : 'You have the item. Mark it as returned when you give it back.'
      return isSeller ? 'The buyer confirmed receipt. Waiting for them to complete the transaction.' : 'You received the item. Complete the transaction to finish.'
    case 'returned':
      return isSeller ? 'The buyer marked the item as returned. Confirm you received it back.' : 'Waiting for the seller to confirm they received the item back.'
    case 'completed':
      return 'This transaction is complete.'
    case 'rejected':
      return 'This transaction was rejected.'
    case 'cancelled':
      return 'This transaction was cancelled.'
    case 'disputed':
      return 'This transaction has been reported and is under review.'
    default:
      return ''
  }
}

const TX_TYPE_COLORS: Record<string, string> = {
  sell: 'bg-blue-100 text-blue-700',
  donate: 'bg-emerald-100 text-emerald-700',
  lend: 'bg-amber-100 text-amber-700',
}

/* ── Step Progress Indicator ── */
function StepIndicator({ steps, currentStatus }: { steps: readonly string[]; currentStatus: string }) {
  const isTerminal = TERMINAL_STATUSES.has(currentStatus)
  const rawIndex = steps.indexOf(currentStatus)
  // If status isn't in steps array (unknown status), default to -1 so all steps show as pending
  const currentIndex = rawIndex >= 0 ? rawIndex : -1

  return (
    <div className="flex items-center gap-0.5 w-full overflow-x-auto py-2">
      {steps.map((step, i) => {
        const isCompleted = !isTerminal && currentIndex >= 0 && currentIndex > i
        const isCurrent = !isTerminal && currentIndex >= 0 && currentIndex === i
        const label = STEP_LABELS[step] || step.replace(/_/g, ' ')

        return (
          <div key={step} className="flex items-center flex-shrink-0">
            <div className="flex flex-col items-center">
              <div
                className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold border-2 transition-colors ${
                  isCompleted
                    ? 'bg-emerald-500 border-emerald-500 text-white'
                    : isCurrent
                      ? 'bg-ocean-600 border-ocean-600 text-white'
                      : 'bg-gray-100 border-gray-200 text-gray-400'
                }`}
              >
                {isCompleted ? <Check className="w-3.5 h-3.5" /> : i + 1}
              </div>
              <span className={`text-[10px] mt-1 text-center leading-tight max-w-[60px] ${
                isCurrent ? 'font-semibold text-ocean-700' : isCompleted ? 'text-emerald-600' : 'text-gray-400'
              }`}>
                {label}
              </span>
            </div>
            {i < steps.length - 1 && (
              <div className={`w-6 sm:w-10 h-0.5 mx-0.5 mt-[-14px] ${
                isCompleted ? 'bg-emerald-400' : 'bg-gray-200'
              }`} />
            )}
          </div>
        )
      })}
    </div>
  )
}

export default function MyMarketplacePage() {
  const { t } = useLang()
  const isAuthenticated = useAppStore((s) => s.isAuthenticated)
  const isAuthBootstrapped = useAppStore((s) => s.isAuthBootstrapped)
  const [tab, setTab] = useState<'items' | 'transactions'>('items')
  const [searchParams] = useSearchParams()
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [acceptingId, setAcceptingId] = useState<number | null>(null)
  const [editItem, setEditItem] = useState<MyItem | null>(null)
  const [posting, setPosting] = useState(false)
  const [acceptingTx, setAcceptingTx] = useState<MyTx | null>(null)
  const [acceptPickupAt, setAcceptPickupAt] = useState<string>('')
  const [acceptPickupLocation, setAcceptPickupLocation] = useState<string>('')
  const [auditOpen, setAuditOpen] = useState<{ id: number, logs: any[] } | null>(null)

  const minPickupLocal = useMemo(() => {
    const d = new Date(Date.now() + 5 * 60 * 1000)
    const pad = (n: number) => String(n).padStart(2, '0')
    const yyyy = d.getFullYear()
    const mm = pad(d.getMonth() + 1)
    const dd = pad(d.getDate())
    const hh = pad(d.getHours())
    const mi = pad(d.getMinutes())
    return `${yyyy}-${mm}-${dd}T${hh}:${mi}`
  }, [])

  // Use cached fetch for my items
  const { data: myItemsData, loading: itemsLoading, update: updateItems, refetch: refetchItems } = useCachedFetch(
    CACHE_KEYS.MY_ITEMS,
    () => marketplaceApi.getMyItems(),
    { enabled: isAuthBootstrapped && isAuthenticated, staleTime: 2 * 60 * 1000 }
  )
  const items = ((myItemsData as any)?.data?.items || []) as MyItem[]

  // Use cached fetch for my transactions
  const { data: myTxData, loading: txLoading, update: updateTxs } = useCachedFetch(
    CACHE_KEYS.MY_TRANSACTIONS,
    () => marketplaceApi.getMyTransactions(),
    { enabled: isAuthBootstrapped && isAuthenticated, staleTime: 2 * 60 * 1000 }
  )

  // Process transactions data
  const txs = useMemo(() => {
    const asBuyer = ((myTxData as any)?.data?.as_buyer || []).map((t: any) => ({ ...t, as: 'buyer' }))
    const asSeller = ((myTxData as any)?.data?.as_seller || []).map((t: any) => ({ ...t, as: 'seller' }))
    return [...(asBuyer as any[]), ...(asSeller as any[])] as MyTx[]
  }, [myTxData])

  const loading = tab === 'items' ? itemsLoading : txLoading

  // Initialize tab from query param (?tab=transactions)
  useEffect(() => {
    const t = (searchParams.get('tab') || '').toLowerCase()
    if (t === 'transactions') setTab('transactions')
    if (t === 'items') setTab('items')
  }, [searchParams])

  // Helper to update transaction status in cache
  const updateTxStatus = (txId: number, newStatus: string, extraFields?: Record<string, any>) => {
    updateTxs((prev: any) => {
      const data = prev?.data || prev || {}
      const updateList = (list: any[]) => list.map((x: any) =>
        x.id === txId ? { ...x, status: newStatus, ...extraFields } : x
      )
      return {
        ...prev,
        data: {
          ...data,
          as_buyer: updateList(data.as_buyer || []),
          as_seller: updateList(data.as_seller || []),
        }
      }
    })
  }

  const openRequestsByItem = useMemo(() => {
    const counts: Record<number, number> = {}
    for (const tx of txs) {
      if (tx.as === 'seller' && (tx.status === 'pending' || tx.status === 'awaiting_buyer')) {
        counts[tx.item_id] = (counts[tx.item_id] || 0) + 1
      }
    }
    return counts
  }, [txs])

  const statusText = (status: string) => {
    switch (status) {
      case 'available': return t('Listed', 'Nakalista')
      case 'reserved': return t('Promised to a resident', 'Nakalaan na')
      case 'completed': return t('Done', 'Tapos na')
      default: return status
    }
  }

  return (
    <div className="container-responsive py-8 sm:py-10">
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-fluid-3xl font-semibold text-slate-900">{t('My listings', 'Aking mga listing')}</h1>
          <p className="mt-1 text-sm text-slate-600">{t('Your posts, and the requests you sent or received.', 'Ang iyong mga post, at ang mga hiling na ipinadala o natanggap mo.')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="inline-flex rounded-md border border-slate-300 bg-white p-0.5" role="tablist" aria-label={t('Sections', 'Mga seksyon')}>
            {([['items', t('Listings', 'Mga listing')], ['transactions', t('Requests', 'Mga hiling')]] as const).map(([value, label]) => (
              <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => setTab(value)}
                className={`min-h-[40px] rounded px-4 text-sm font-medium transition-colors duration-150 ${tab === value ? 'bg-navy-700 text-white' : 'text-slate-700 hover:bg-slate-50'}`}>
                {label}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-primary" onClick={() => setPosting(true)}>{t('Post an item', 'Mag-post ng item')}</button>
        </div>
      </div>

      {loading && (tab === 'items' ? items.length === 0 : txs.length === 0) ? (
        tab === 'items'
          ? <SkeletonGrid count={4} media="square" lines={1} footer columns="grid-cols-2 sm:grid-cols-3 lg:grid-cols-4" />
          : <SkeletonList rows={4} />
      ) : tab === 'items' ? (
        items.length === 0 ? (
          <EmptyState
            icon="cart"
            title={t('You have not posted anything yet', 'Wala ka pang naipo-post')}
            description={t('Sell, lend or give away things to neighbours in your town.', 'Magbenta, magpahiram o mamigay sa mga kapitbahay sa iyong bayan.')}
            action={<button type="button" className="btn btn-primary" onClick={() => setPosting(true)}>{t('Post an item', 'Mag-post ng item')}</button>}
          />
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
            {items.map((it) => {
              const requests = openRequestsByItem[it.id] || 0
              return (
                <div key={it.id} className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white">
                  <Link to={`/marketplace/${it.id}`} className="relative block aspect-square bg-slate-100">
                    <SafeImage src={mediaUrl(it.images?.[0])} alt="" className="h-full w-full" fallbackIcon="image" />
                    <span className={`absolute left-2 top-2 rounded px-1.5 py-0.5 text-[11px] font-semibold ${it.status === 'available' ? 'bg-white text-slate-800 ring-1 ring-slate-200' : 'bg-amber-100 text-amber-900 ring-1 ring-amber-200'}`}>
                      {statusText(it.status)}
                    </span>
                  </Link>
                  <div className="flex flex-1 flex-col p-3">
                    <p className="truncate text-[15px] font-semibold text-slate-900 tabular-nums">{priceLine(it as any, t)}</p>
                    <p className="line-clamp-2 text-sm text-slate-700">{it.title}</p>
                    {requests > 0 ? (
                      <button type="button" onClick={() => setTab('transactions')} className="mt-1 self-start text-xs font-medium text-navy-700 hover:underline">
                        {t(`${requests} ${requests === 1 ? 'request' : 'requests'} waiting`, `${requests} hiling na naghihintay`)}
                      </button>
                    ) : null}
                    <div className="mt-auto grid grid-cols-2 gap-2 pt-3">
                      <button type="button" className="btn btn-secondary px-2" onClick={() => setEditItem(it)} disabled={it.status !== 'available'}>
                        {t('Edit', 'I-edit')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost px-2 text-red-700 hover:bg-red-50 hover:text-red-800"
                        disabled={deletingId === it.id}
                        onClick={async () => {
                          if (!window.confirm(t('Remove this listing? Anyone who asked for it will be told.', 'Alisin ang listing na ito? Sasabihan ang mga humiling.'))) return
                          setDeletingId(it.id)
                          try {
                            await marketplaceApi.deleteItem(it.id)
                            updateItems((prev: any) => {
                              const next = (prev?.data?.items || []).filter((p: any) => p.id !== it.id)
                              return { ...prev, data: { ...prev?.data, items: next } }
                            })
                            invalidateMultiple([CACHE_KEYS.MARKETPLACE_ITEMS, CACHE_KEYS.MY_TRANSACTIONS])
                          } catch (e: any) {
                            showToast(e?.response?.data?.error || t('Could not remove the listing.', 'Hindi naalis ang listing.'), 'error')
                          } finally {
                            setDeletingId(null)
                          }
                        }}
                      >
                        {deletingId === it.id ? t('Removing...', 'Inaalis...') : t('Remove', 'Alisin')}
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )
      ) : (
        /* ── Transactions Tab ── */
        <div className="space-y-5">
          {txs.map((t, index) => {
            const steps = getStepsForType(t.transaction_type)
            const isTerminal = TERMINAL_STATUSES.has(t.status)
            const guidance = getGuidanceText(t)
            const typeBadge = TX_TYPE_COLORS[t.transaction_type] || 'bg-gray-100 text-gray-700'

            return (
              <motion.div
                key={`${t.id}-${t.as || 'role'}`}
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, delay: index * 0.04 }}
                className="bg-white rounded-lg border border-gray-100 shadow-sm hover:shadow-md hover:border-ocean-200 transition-all duration-300 overflow-hidden"
              >
                {/* Card header with item info */}
                <div className="flex gap-4 p-5">
                  {/* Item thumbnail */}
                  <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-lg overflow-hidden bg-gray-100 flex-shrink-0">
                    {t.item_image ? (
                      <SafeImage
                        src={mediaUrl(t.item_image)}
                        alt={t.item_title || 'Item'}
                        className="w-full h-full object-cover"
                        fallbackIcon="image"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <Package className="w-8 h-8 text-gray-300" />
                      </div>
                    )}
                  </div>

                  {/* Item details */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="font-bold text-gray-900 truncate text-base">
                          {t.item_title?.trim() || `Item #${t.item_id}`}
                        </h3>
                        <div className="flex flex-wrap items-center gap-2 mt-1">
                          <span className={`px-2.5 py-0.5 text-xs font-semibold rounded-full capitalize ${typeBadge}`}>
                            {t.transaction_type}
                          </span>
                          <span className="text-xs text-gray-500">
                            {t.as === 'seller' ? 'You are the seller' : 'You are the buyer'}
                          </span>
                        </div>
                      </div>
                      {isTerminal && (
                        <span className={`flex-shrink-0 px-3 py-1 text-xs font-bold rounded-full ${
                          t.status === 'completed' ? 'bg-green-100 text-green-700'
                            : t.status === 'disputed' ? 'bg-red-100 text-red-700'
                            : 'bg-gray-100 text-gray-600'
                        }`}>
                          {t.status.replace(/_/g, ' ')}
                        </span>
                      )}
                    </div>

                    {/* Other party + date */}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500 mt-2">
                      {t.other_party_name?.trim() && (
                        <span>With: <span className="font-medium text-gray-700">{t.other_party_name}</span></span>
                      )}
                      <span>{t.created_at ? new Date(t.created_at).toLocaleDateString() : ''}</span>
                    </div>
                  </div>
                </div>

                {/* Step progress indicator (only for non-terminal) */}
                {!isTerminal && (
                  <div className="px-5 pb-2">
                    <StepIndicator steps={steps} currentStatus={t.status} />
                  </div>
                )}

                {/* Pickup details + guidance */}
                {(guidance || t.pickup_at || t.pickup_location) && (
                  <div className="px-5 pb-4">
                    {/* Pickup info row */}
                    {(t.pickup_at || t.pickup_location) && !isTerminal && (
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-600 mb-2">
                        {t.pickup_at && (
                          <span className="flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5 text-gray-400" />
                            Pickup: {new Date(t.pickup_at).toLocaleString()}
                          </span>
                        )}
                        {t.pickup_location && (
                          <span className="flex items-center gap-1.5">
                            <Truck className="w-3.5 h-3.5 text-gray-400" />
                            {t.pickup_location}
                          </span>
                        )}
                      </div>
                    )}
                    {/* Guidance text */}
                    {guidance && (
                      <p className="text-sm text-gray-500 italic">{guidance}</p>
                    )}
                  </div>
                )}

                {/* Action buttons */}
                {!isTerminal && t.status !== 'completed' && (
                  <div className="border-t border-gray-100 px-5 py-4 flex flex-wrap items-center gap-3">
                    {/* Seller: pending -> accept/reject */}
                    {t.as === 'seller' && t.status === 'pending' && (
                      <>
                        <button
                          className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors shadow-sm disabled:opacity-50"
                          disabled={acceptingId === t.id}
                          onClick={() => {
                            setAcceptingId(t.id)
                            setAcceptingTx(t)
                            setAcceptPickupAt(minPickupLocal)
                            setAcceptPickupLocation('')
                          }}
                        >
                          <span className="flex items-center gap-2">
                            <HandHelping className="w-4 h-4" />
                            {acceptingId === t.id ? 'Setting Up...' : 'Set Pickup Details'}
                          </span>
                        </button>
                        <button
                          className="px-5 py-2.5 text-sm font-semibold rounded-lg border-2 border-rose-300 text-rose-700 bg-rose-50 hover:bg-rose-100 transition-colors"
                          onClick={async () => {
                            try {
                              await marketplaceApi.rejectTransaction(t.id)
                              updateTxStatus(t.id, 'rejected')
                              showToast('Transaction rejected. Others can now request this item.', 'success')
                              invalidateMultiple([CACHE_KEYS.MARKETPLACE_ITEMS])
                            } catch (e: any) {
                              const msg = e?.response?.data?.error || 'Failed to reject transaction'
                              showToast(msg, 'error')
                            }
                          }}
                        >
                          Reject Request
                        </button>
                      </>
                    )}

                    {/* Buyer: awaiting_buyer -> confirm/reject */}
                    {t.as === 'buyer' && t.status === 'awaiting_buyer' && (
                      <>
                        <button
                          className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors shadow-sm"
                          onClick={async () => {
                            try {
                              await marketplaceApi.confirmTransaction(t.id)
                              updateTxStatus(t.id, 'accepted')
                              showToast('Pickup confirmed. Transaction accepted!', 'success')
                            } catch (e: any) {
                              const msg = e?.response?.data?.error || 'Failed to confirm'
                              showToast(msg, 'error')
                            }
                          }}
                        >
                          <span className="flex items-center gap-2">
                            <Check className="w-4 h-4" />
                            Confirm Pickup Details
                          </span>
                        </button>
                        <button
                          className="px-5 py-2.5 text-sm font-semibold rounded-lg border-2 border-rose-300 text-rose-700 bg-rose-50 hover:bg-rose-100 transition-colors"
                          onClick={async () => {
                            try {
                              await marketplaceApi.buyerRejectProposal(t.id)
                              updateTxStatus(t.id, 'rejected')
                              showToast('Proposal rejected. The item is available again.', 'success')
                            } catch (e: any) {
                              const msg = e?.response?.data?.error || 'Failed to reject'
                              showToast(msg, 'error')
                            }
                          }}
                        >
                          Reject Proposal
                        </button>
                      </>
                    )}

                    {/* Seller: accepted -> mark handed over */}
                    {t.as === 'seller' && t.status === 'accepted' && (
                      <button
                        className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-ocean-600 text-white hover:bg-ocean-700 transition-colors shadow-sm"
                        onClick={async () => {
                          try {
                            await marketplaceApi.handoverSeller(t.id)
                            updateTxStatus(t.id, 'handed_over')
                            showToast('Marked as handed over', 'success')
                          } catch (e: any) {
                            const msg = e?.response?.data?.error || 'Failed'
                            showToast(msg, 'error')
                          }
                        }}
                      >
                        <span className="flex items-center gap-2">
                          <Package className="w-4 h-4" />
                          Mark as Handed Over
                        </span>
                      </button>
                    )}

                    {/* Buyer: handed_over -> confirm received */}
                    {t.as === 'buyer' && t.status === 'handed_over' && (
                      <button
                        className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-ocean-600 text-white hover:bg-ocean-700 transition-colors shadow-sm"
                        onClick={async () => {
                          try {
                            await marketplaceApi.handoverBuyer(t.id)
                            updateTxStatus(t.id, 'received')
                            showToast('Received confirmed', 'success')
                          } catch (e: any) {
                            const msg = e?.response?.data?.error || 'Failed'
                            showToast(msg, 'error')
                          }
                        }}
                      >
                        <span className="flex items-center gap-2">
                          <Check className="w-4 h-4" />
                          Confirm Item Received
                        </span>
                      </button>
                    )}

                    {/* Buyer: received + sell/donate -> complete */}
                    {t.as === 'buyer' && t.status === 'received' && t.transaction_type !== 'lend' && (
                      <button
                        className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors shadow-sm"
                        onClick={async () => {
                          try {
                            await marketplaceApi.complete(t.id)
                            updateTxStatus(t.id, 'completed')
                            showToast('Transaction completed!', 'success')
                            invalidateMultiple([CACHE_KEYS.MARKETPLACE_ITEMS])
                          } catch (e: any) {
                            const msg = e?.response?.data?.error || 'Failed'
                            showToast(msg, 'error')
                          }
                        }}
                      >
                        <span className="flex items-center gap-2">
                          <Check className="w-4 h-4" />
                          Complete Transaction
                        </span>
                      </button>
                    )}

                    {/* Buyer: received + lend -> mark returned */}
                    {t.as === 'buyer' && t.status === 'received' && t.transaction_type === 'lend' && (
                      <button
                        className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-amber-500 text-white hover:bg-amber-600 transition-colors shadow-sm"
                        onClick={async () => {
                          try {
                            await marketplaceApi.returnBuyer(t.id)
                            updateTxStatus(t.id, 'returned')
                            showToast('Marked as returned', 'success')
                          } catch (e: any) {
                            const msg = e?.response?.data?.error || 'Failed'
                            showToast(msg, 'error')
                          }
                        }}
                      >
                        <span className="flex items-center gap-2">
                          <RotateCcw className="w-4 h-4" />
                          Mark Item Returned
                        </span>
                      </button>
                    )}

                    {/* Seller: returned + lend -> confirm received back */}
                    {t.as === 'seller' && t.status === 'returned' && t.transaction_type === 'lend' && (
                      <button
                        className="px-5 py-2.5 text-sm font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors shadow-sm"
                        onClick={async () => {
                          try {
                            await marketplaceApi.returnSeller(t.id)
                            updateTxStatus(t.id, 'completed')
                            showToast('Return confirmed. Transaction complete!', 'success')
                            invalidateMultiple([CACHE_KEYS.MARKETPLACE_ITEMS])
                          } catch (e: any) {
                            const msg = e?.response?.data?.error || 'Failed'
                            showToast(msg, 'error')
                          }
                        }}
                      >
                        <span className="flex items-center gap-2">
                          <Check className="w-4 h-4" />
                          Confirm Item Received Back
                        </span>
                      </button>
                    )}

                    {/* Shared: History button */}
                    <button
                      className="px-4 py-2.5 text-sm font-medium rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 transition-colors"
                      onClick={async () => {
                        try {
                          const res = await marketplaceApi.getAudit(t.id)
                          const logs = (res.data?.audit || []) as any[]
                          setAuditOpen({ id: t.id, logs })
                        } catch {}
                      }}
                    >
                      History
                    </button>

                    {/* Shared: Report/Dispute */}
                    <button
                      className="px-4 py-2.5 text-sm font-medium rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 transition-colors"
                      onClick={async () => {
                        const reason = window.prompt('Describe the issue (required)') || ''
                        if (!reason.trim()) return
                        try {
                          await marketplaceApi.dispute(t.id, reason.trim())
                          updateTxStatus(t.id, 'disputed')
                          showToast('Reported to admin', 'success')
                        } catch (e: any) {
                          const msg = e?.response?.data?.error || 'Failed to report'
                          showToast(msg, 'error')
                        }
                      }}
                    >
                      <span className="flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Report Issue
                      </span>
                    </button>
                  </div>
                )}

                {/* Completed/terminal: just history button */}
                {(isTerminal || t.status === 'completed') && (
                  <div className="border-t border-gray-100 px-5 py-3 flex items-center gap-3">
                    <button
                      className="px-4 py-2 text-sm font-medium rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 transition-colors"
                      onClick={async () => {
                        try {
                          const res = await marketplaceApi.getAudit(t.id)
                          const logs = (res.data?.audit || []) as any[]
                          setAuditOpen({ id: t.id, logs })
                        } catch {}
                      }}
                    >
                      View History
                    </button>
                  </div>
                )}
              </motion.div>
            )
          })}
          {txs.length === 0 && (
            <EmptyState
              icon="cart"
              title="No transactions yet"
              description="Your buy, sell, and lend transactions will appear here."
              compact
            />
          )}
        </div>
      )}
      <ListingForm
        open={posting || !!editItem}
        listing={editItem as any}
        onClose={() => { setPosting(false); setEditItem(null) }}
        onSaved={() => {
          setPosting(false)
          setEditItem(null)
          void refetchItems()
          invalidateMultiple([CACHE_KEYS.MARKETPLACE_ITEMS, CACHE_KEYS.HOME_MARKETPLACE])
        }}
      />


      {/* Accept transaction modal */}
      <_AcceptModal
        tx={acceptingTx}
        value={acceptPickupAt || minPickupLocal}
        locationValue={acceptPickupLocation}
        min={minPickupLocal}
        onChange={setAcceptPickupAt}
        onChangeLocation={setAcceptPickupLocation}
        onCancel={() => { setAcceptingTx(null); setAcceptingId(null) }}
        onConfirm={async () => {
          if (!acceptingTx) return
          if (!acceptPickupLocation.trim()) {
            showToast('Please enter a pickup location', 'error')
            return
          }
          try {
            const isoUtc = new Date(acceptPickupAt || minPickupLocal).toISOString()
            await marketplaceApi.proposeTransaction(acceptingTx.id, { pickup_at: isoUtc, pickup_location: acceptPickupLocation })
            updateTxStatus(acceptingTx.id, 'awaiting_buyer', { pickup_at: isoUtc, pickup_location: acceptPickupLocation })
            showToast('Pickup details proposed. Awaiting buyer confirmation.', 'success')
            setAcceptingTx(null)
            setAcceptingId(null)
          } catch (e: any) {
            const msg = e?.response?.data?.error || 'Failed to accept transaction'
            showToast(msg, 'error')
          }
        }}
      />
      {auditOpen && (
        <Modal
          isOpen={!!auditOpen}
          onClose={() => setAuditOpen(null)}
          title={`Transaction History`}
          footer={<button className="btn-secondary" onClick={() => setAuditOpen(null)}>Close</button>}
        >
          <div className="space-y-2 max-h-[60vh] overflow-auto">
            {(auditOpen.logs || []).map((l, i) => (
              <div key={i} className="text-sm flex items-start gap-2">
                <span className="text-gray-500 min-w-[11ch]">{(l.created_at || '').replace('T',' ').slice(0,19)}</span>
                <span className="font-medium capitalize">{l.action.replace(/_/g,' ')}</span>
                <span className="text-gray-600">{l.from_status} → {l.to_status}</span>
                {l.notes && <span className="text-gray-700">- {l.notes}</span>}
              </div>
            ))}
            {auditOpen.logs?.length ? null : <div className="text-sm text-gray-600">No history yet.</div>}
          </div>
        </Modal>
      )}
    </div>
  )
}

// Accept modal
function _AcceptModal({ tx, value, locationValue, min, onChange, onChangeLocation, onCancel, onConfirm }: { tx: MyTx | null, value: string, locationValue: string, min: string, onChange: (v: string) => void, onChangeLocation: (v: string) => void, onCancel: () => void, onConfirm: () => void }) {
  if (!tx) return null
  return (
    <Modal
      isOpen={!!tx}
      onClose={onCancel}
      title="Schedule Pickup"
      footer={(
        <div className="flex items-center justify-end gap-2">
          <button className="btn-secondary" onClick={onCancel}>Cancel</button>
          <button
            className="btn-primary disabled:opacity-50 disabled:cursor-not-allowed"
            disabled={!locationValue.trim()}
            onClick={onConfirm}
          >
            Confirm Pickup Details
          </button>
        </div>
      )}
    >
      <div className="space-y-4">
        <p className="text-sm text-gray-600">
          Set the pickup date, time, and location. The buyer will need to confirm these details before the transaction proceeds.
        </p>
        <div>
          <label className="block text-sm font-medium mb-1">Pickup date & time</label>
          <input
            type="datetime-local"
            value={value}
            min={min}
            onChange={(e) => onChange(e.target.value)}
            className="w-full border rounded-lg px-3 py-2.5"
            required
          />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Pickup location <span className="text-rose-500">*</span></label>
          <input
            type="text"
            value={locationValue}
            placeholder="e.g., Municipal Hall lobby, Brgy. Hall entrance"
            onChange={(e) => onChangeLocation(e.target.value)}
            className="w-full border rounded-lg px-3 py-2.5"
            required
          />
          <p className="text-xs text-gray-400 mt-1">Be specific so both parties can find the location easily.</p>
        </div>
      </div>
    </Modal>
  )
}
