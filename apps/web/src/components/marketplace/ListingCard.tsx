import { Link } from 'react-router-dom'
import SafeImage from '@/components/SafeImage'
import { mediaUrl } from '@/lib/api'
import { useLang } from '@/lib/i18n'
import { type Listing, priceLine, sellerName, timeAgo, typeLabel } from '@/lib/marketplace'

/**
 * One listing in the marketplace grid: square photo, the price (or lending
 * period, or "Free"), the title, and who posted it from which barangay.
 * The whole card opens the listing.
 */
export default function ListingCard({ item, badge }: { item: Listing; badge?: string }) {
  const { t } = useLang()
  const photos = Array.isArray(item.images) ? item.images.filter(Boolean) : []
  const where = item.user?.barangay_name || item.municipality_name || ''

  return (
    <Link
      to={`/marketplace/${item.id}`}
      className="group block min-w-0 overflow-hidden rounded-lg border border-slate-200 bg-white transition-colors duration-150 hover:border-navy-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-navy-600 focus-visible:ring-offset-2"
    >
      <div className="relative aspect-square bg-slate-100">
        <SafeImage src={mediaUrl(photos[0])} alt="" className="h-full w-full" fallbackIcon="image" />
        <span
          className={`absolute left-2 top-2 rounded px-1.5 py-0.5 text-[11px] font-semibold ${
            item.transaction_type === 'sell'
              ? 'bg-white text-slate-900 ring-1 ring-slate-200'
              : item.transaction_type === 'lend'
                ? 'bg-navy-700 text-white'
                : 'bg-emerald-700 text-white'
          }`}
        >
          {typeLabel(item.transaction_type, t)}
        </span>
        {photos.length > 1 ? (
          <span className="absolute bottom-2 right-2 rounded bg-slate-900/75 px-1.5 py-0.5 text-[11px] font-medium text-white tabular-nums">
            1/{photos.length}
          </span>
        ) : null}
        {badge ? (
          <span className="absolute right-2 top-2 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900 ring-1 ring-amber-200">
            {badge}
          </span>
        ) : null}
      </div>
      <div className="space-y-0.5 p-3">
        <p className="truncate text-[15px] font-semibold text-slate-900 tabular-nums">{priceLine(item, t)}</p>
        <h3 className="line-clamp-2 min-h-[2.5rem] text-sm leading-5 text-slate-700 group-hover:text-navy-800">{item.title}</h3>
        <p className="truncate pt-1 text-xs text-slate-500">
          {[sellerName(item.user), where, timeAgo(item.created_at, t)].filter(Boolean).join(' · ')}
        </p>
      </div>
    </Link>
  )
}
