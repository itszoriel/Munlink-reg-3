import { formatPeso } from './i18n'

export type ListingType = 'sell' | 'lend' | 'donate'

export type Listing = {
  id: number
  user_id: number
  title: string
  description?: string
  category: string
  condition?: string
  transaction_type: ListingType
  price?: number | null
  lend_duration_days?: number | null
  security_deposit?: number | null
  pickup_location?: string | null
  images?: string[] | null
  status?: string
  municipality_id?: number
  municipality_name?: string | null
  created_at?: string | null
  user?: {
    id: number
    username?: string
    first_name?: string
    last_name?: string
    profile_picture?: string | null
    barangay_name?: string | null
    member_since?: string | null
  }
}

type T = (en: string, fil: string) => string

export const CATEGORIES = ['Electronics', 'Furniture', 'Clothing', 'Home & Garden', 'Vehicles', 'Services', 'Other'] as const
export const OTHER_CATEGORY_FILTER = '__other__'
export const CONDITIONS = ['new', 'like_new', 'good', 'fair', 'poor'] as const

export function categoryLabel(category: string, t: T): string {
  const map: Record<string, [string, string]> = {
    Electronics: ['Electronics', 'Elektroniks'],
    Furniture: ['Furniture', 'Muwebles'],
    Clothing: ['Clothing', 'Damit'],
    'Home & Garden': ['Home & garden', 'Bahay at hardin'],
    Vehicles: ['Vehicles', 'Sasakyan'],
    Services: ['Services', 'Serbisyo'],
    Other: ['Other', 'Iba pa'],
  }
  const pair = map[category]
  return pair ? t(pair[0], pair[1]) : category
}

export function conditionLabel(condition: string | undefined, t: T): string {
  switch (condition) {
    case 'new': return t('New', 'Bago')
    case 'like_new': return t('Like new', 'Parang bago')
    case 'good': return t('Good', 'Maayos')
    case 'fair': return t('Fair', 'Katamtaman')
    case 'poor': return t('Well used', 'Gamit na gamit')
    default: return condition || ''
  }
}

export function typeLabel(type: ListingType, t: T): string {
  if (type === 'sell') return t('For sale', 'Ibinebenta')
  if (type === 'lend') return t('To lend', 'Pinahihiram')
  return t('Free', 'Libre')
}

/** The headline under a listing photo: a price, a lending period, or "Free". */
export function priceLine(item: Pick<Listing, 'transaction_type' | 'price' | 'lend_duration_days'>, t: T): string {
  if (item.transaction_type === 'sell') return item.price ? formatPeso(Number(item.price)) : t('Price on request', 'Itanong ang presyo')
  if (item.transaction_type === 'lend') {
    const days = item.lend_duration_days
    return days ? t(`Borrow for ${days} ${days === 1 ? 'day' : 'days'}`, `Hiram nang ${days} araw`) : t('To borrow', 'Puwedeng hiramin')
  }
  return t('Free', 'Libre')
}

export function requestLabel(type: ListingType, t: T): string {
  if (type === 'sell') return t('Ask to buy', 'Magtanong para bilhin')
  if (type === 'lend') return t('Ask to borrow', 'Magtanong para hiramin')
  return t('Ask for this item', 'Hingin ang item na ito')
}

export function sellerName(user: Listing['user']): string {
  if (!user) return ''
  const first = (user.first_name || '').trim()
  const lastInitial = (user.last_name || '').trim().charAt(0)
  return first ? `${first}${lastInitial ? ` ${lastInitial}.` : ''}` : user.username || ''
}

export function timeAgo(iso: string | null | undefined, t: T): string {
  if (!iso) return ''
  const then = new Date(iso.endsWith('Z') || iso.includes('+') ? iso : `${iso}Z`).getTime()
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60000))
  if (minutes < 1) return t('just now', 'ngayon lang')
  if (minutes < 60) return t(`${minutes} min ago`, `${minutes} min na ang nakalipas`)
  const hours = Math.round(minutes / 60)
  if (hours < 24) return t(`${hours} h ago`, `${hours} oras na ang nakalipas`)
  const days = Math.round(hours / 24)
  if (days < 30) return t(`${days} d ago`, `${days} araw na ang nakalipas`)
  return new Date(then).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })
}
