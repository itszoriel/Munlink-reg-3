import React from 'react'

/**
 * Loading placeholders shaped like the content they stand in for, so the page
 * keeps its layout while data arrives. Both apps stop the pulse under
 * prefers-reduced-motion.
 */
const base = 'bg-slate-200 animate-pulse'

export const Skeleton: React.FC<{ className?: string }> = ({ className }) => (
  <div aria-hidden="true" className={`${base} rounded-md ${className || ''}`.trim()} />
)

const widths = { full: 'w-full', '3/4': 'w-3/4', '2/3': 'w-2/3', '1/2': 'w-1/2', '1/3': 'w-1/3', '1/4': 'w-1/4' } as const
type Width = keyof typeof widths

export const SkeletonLine: React.FC<{ width?: Width; className?: string }> = ({ width = 'full', className }) => (
  <Skeleton className={`h-4 ${widths[width]} ${className || ''}`} />
)

export const SkeletonText: React.FC<{ width?: Width; className?: string }> = ({ width = '3/4', className }) => (
  <Skeleton className={`h-3 ${widths[width]} ${className || ''}`} />
)

export const SkeletonHeading: React.FC<{ width?: Width; className?: string }> = ({ width = '1/2', className }) => (
  <Skeleton className={`h-6 ${widths[width]} ${className || ''}`} />
)

export const SkeletonAvatar: React.FC<{ size?: 'sm' | 'md' | 'lg'; className?: string }> = ({ size = 'md', className }) => (
  <Skeleton className={`${size === 'sm' ? 'h-8 w-8' : size === 'lg' ? 'h-14 w-14' : 'h-10 w-10'} rounded-full ${className || ''}`} />
)

/** Status announcement for screen readers while a region loads. */
const Busy: React.FC<{ label?: string; className?: string; children: React.ReactNode }> = ({ label = 'Loading', className, children }) => (
  <div role="status" aria-live="polite" aria-busy="true" className={className}>
    <span className="sr-only">{label}</span>
    {children}
  </div>
)

export type SkeletonCardProps = {
  /** Image area ratio; 'none' hides it. */
  media?: 'square' | 'video' | 'photo' | 'none'
  lines?: number
  footer?: boolean
  className?: string
}

export const SkeletonCard: React.FC<SkeletonCardProps> = ({ media = 'video', lines = 2, footer = false, className }) => (
  <div aria-hidden="true" className={`overflow-hidden rounded-lg border border-slate-200 bg-white ${className || ''}`.trim()}>
    {media !== 'none' ? (
      <div className={`${base} ${media === 'square' ? 'aspect-square' : media === 'photo' ? 'aspect-[4/3]' : 'aspect-video'}`} />
    ) : null}
    <div className="space-y-2.5 p-4">
      <SkeletonLine width="2/3" />
      {Array.from({ length: lines }).map((_, i) => (
        <SkeletonText key={i} width={i === lines - 1 ? '1/2' : 'full'} />
      ))}
      {footer ? (
        <div className="flex gap-2 pt-2">
          <Skeleton className="h-9 w-24" />
          <Skeleton className="h-9 w-20" />
        </div>
      ) : null}
    </div>
  </div>
)

export type SkeletonGridProps = SkeletonCardProps & {
  count?: number
  /** Tailwind grid classes; defaults to 1 / 2 / 3 columns. */
  columns?: string
  label?: string
}

export const SkeletonGrid: React.FC<SkeletonGridProps> = ({ count = 6, columns = 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3', label, className, ...card }) => (
  <Busy label={label} className={`grid gap-4 ${columns} ${className || ''}`.trim()}>
    {Array.from({ length: count }).map((_, i) => <SkeletonCard key={i} {...card} />)}
  </Busy>
)

/** Rows with an avatar and two lines, for people and request lists. */
export const SkeletonList: React.FC<{ rows?: number; avatar?: boolean; label?: string; className?: string }> = ({ rows = 5, avatar = true, label, className }) => (
  <Busy label={label} className={`divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white ${className || ''}`.trim()}>
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} aria-hidden="true" className="flex items-center gap-3 px-4 py-3.5">
        {avatar ? <SkeletonAvatar /> : null}
        <div className="min-w-0 flex-1 space-y-2">
          <SkeletonLine width={i % 2 ? '1/2' : '1/3'} />
          <SkeletonText width={i % 2 ? '2/3' : '1/2'} />
        </div>
        <Skeleton className="hidden h-8 w-20 sm:block" />
      </div>
    ))}
  </Busy>
)

export const SkeletonTable: React.FC<{ rows?: number; columns?: number; label?: string; className?: string }> = ({ rows = 6, columns = 4, label, className }) => (
  <Busy label={label} className={`overflow-hidden rounded-lg border border-slate-200 bg-white ${className || ''}`.trim()}>
    <div aria-hidden="true" className="flex gap-4 border-b border-slate-200 bg-slate-50 px-4 py-3">
      {Array.from({ length: columns }).map((_, i) => <Skeleton key={i} className="h-3 flex-1" />)}
    </div>
    {Array.from({ length: rows }).map((_, r) => (
      <div key={r} aria-hidden="true" className="flex items-center gap-4 border-b border-slate-100 px-4 py-3.5 last:border-b-0">
        {Array.from({ length: columns }).map((_, c) => (
          <Skeleton key={c} className={`h-4 flex-1 ${c === 0 ? 'max-w-[40%]' : ''}`} />
        ))}
      </div>
    ))}
  </Busy>
)

/** A row of count tiles, as on dashboards. */
export const SkeletonStats: React.FC<{ count?: number; label?: string; className?: string }> = ({ count = 4, label, className }) => (
  <Busy label={label} className={`grid grid-cols-2 gap-3 lg:grid-cols-4 ${className || ''}`.trim()}>
    {Array.from({ length: count }).map((_, i) => (
      <div key={i} aria-hidden="true" className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
        <SkeletonText width="1/2" />
        <Skeleton className="h-7 w-16" />
      </div>
    ))}
  </Busy>
)

/** Slim bar shown while fresh data loads in the background over content already on screen. */
export const RefreshBar: React.FC<{ active?: boolean; label?: string }> = ({ active, label = 'Updating' }) => (
  <div aria-live="polite" className="relative h-0.5 overflow-hidden">
    {active ? (
      <>
        <span className="sr-only">{label}</span>
        <div aria-hidden="true" className="absolute inset-0 animate-pulse bg-navy-600/60" />
      </>
    ) : null}
  </div>
)
