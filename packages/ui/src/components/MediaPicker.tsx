import React, { useId, useRef, useState } from 'react'
import { downscaleImage } from '../utils/imageResize'

/**
 * One upload control for every photo and file field (marketplace posts,
 * announcements, programs, receipts, applications).
 *
 * Works like posting on a social app: tap or drag to add, see thumbnails at
 * once, remove with one tap, reorder (the first photo is the cover), paste from
 * the clipboard. Photos are shrunk on the device before upload.
 *
 * The parent owns the list. Existing (already uploaded) files and new files
 * live in the same ordered list, so an edit form can remove or reorder both.
 */
export type MediaItem =
  | { id: string; kind: 'existing'; ref: string; url: string; name?: string }
  | { id: string; kind: 'new'; file: File; url: string }

export type MediaPickerLabels = {
  add: string
  addOne: string
  drop: string
  replace: string
  remove: string
  cover: string
  moveEarlier: string
  moveLater: string
  preparing: string
  reorderHint: string
  tooLarge: (name: string, mb: number) => string
  wrongType: (name: string) => string
  limit: (max: number) => string
  count: (n: number, max: number) => string
}

const DEFAULT_LABELS: MediaPickerLabels = {
  add: 'Add photos',
  addOne: 'Add a photo',
  drop: 'Tap to choose, or drag files here',
  replace: 'Replace',
  remove: 'Remove',
  cover: 'Cover',
  moveEarlier: 'Move earlier',
  moveLater: 'Move later',
  preparing: 'Preparing...',
  reorderHint: 'The first photo is the cover. Drag or use the arrows to reorder.',
  tooLarge: (name, mb) => `${name} is larger than ${mb} MB.`,
  wrongType: (name) => `${name} is not a supported file type.`,
  limit: (max) => `You can add up to ${max}.`,
  count: (n, max) => `${n} of ${max}`,
}

let sequence = 0
const nextId = () => `media-${Date.now().toString(36)}-${(sequence++).toString(36)}`

/** Build picker items from stored references (paths or URLs). */
export function mediaFromRefs(
  refs: ReadonlyArray<string | null | undefined> | null | undefined,
  toUrl: (ref: string) => string,
): MediaItem[] {
  return (refs || [])
    .filter((ref): ref is string => typeof ref === 'string' && ref.trim().length > 0)
    .map((ref) => ({ id: nextId(), kind: 'existing' as const, ref, url: toUrl(ref) }))
}

/** New files in their current order. */
export function newMediaFiles(items: MediaItem[]): File[] {
  return items.flatMap((item) => (item.kind === 'new' ? [item.file] : []))
}

/** Free the preview URLs of new files (call after a successful save or when discarding). */
export function releaseMedia(items: MediaItem[]) {
  for (const item of items) if (item.kind === 'new') URL.revokeObjectURL(item.url)
}

/**
 * Upload the new files (one call, in order) and return the full ordered list
 * of stored references, existing and new, as the user arranged them.
 */
export async function resolveMediaRefs(
  items: MediaItem[],
  upload: (files: File[]) => Promise<string[]>,
): Promise<string[]> {
  const files = newMediaFiles(items)
  const uploaded = files.length ? await upload(files) : []
  let next = 0
  const refs: string[] = []
  for (const item of items) {
    if (item.kind === 'existing') refs.push(item.ref)
    else if (uploaded[next] !== undefined) refs.push(uploaded[next++])
  }
  return refs
}

function matchesAccept(file: File, accept: string): boolean {
  if (!accept || accept === '*') return true
  const name = file.name.toLowerCase()
  const type = (file.type || '').toLowerCase()
  return accept.split(',').map((a) => a.trim().toLowerCase()).some((rule) => {
    if (!rule) return false
    if (rule.startsWith('.')) return name.endsWith(rule)
    if (rule.endsWith('/*')) return type.startsWith(rule.slice(0, -1))
    return type === rule
  })
}

const isImageItem = (item: MediaItem) =>
  item.kind === 'new'
    ? item.file.type.startsWith('image/')
    : !/\.pdf($|\?)/i.test(item.ref) && !/\.docx?($|\?)/i.test(item.ref)

const itemName = (item: MediaItem) =>
  item.kind === 'new' ? item.file.name : item.name || decodeURIComponent(item.ref.split('/').pop() || 'file')

const Icon = {
  add: (
    <svg aria-hidden="true" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15.75l5.16-5.16a2.25 2.25 0 013.18 0l5.16 5.16m-1.5-1.5l1.41-1.41a2.25 2.25 0 013.18 0l2.91 2.91M3.75 21h16.5A1.5 1.5 0 0021.75 19.5V4.5A1.5 1.5 0 0020.25 3H3.75A1.5 1.5 0 002.25 4.5v15A1.5 1.5 0 003.75 21zM15 8.25h.008v.008H15V8.25z" />
    </svg>
  ),
  plus: (
    <svg aria-hidden="true" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" d="M12 5v14M5 12h14" />
    </svg>
  ),
  close: (
    <svg aria-hidden="true" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.25}>
      <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
    </svg>
  ),
  left: (
    <svg aria-hidden="true" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.25}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 18l-6-6 6-6" />
    </svg>
  ),
  right: (
    <svg aria-hidden="true" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.25}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 6l6 6-6 6" />
    </svg>
  ),
  file: (
    <svg aria-hidden="true" className="h-8 w-8 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.63a3.38 3.38 0 00-3.38-3.37h-1.5A1.13 1.13 0 0113.5 7.13v-1.5a3.38 3.38 0 00-3.38-3.38H8.25m2.25 0H5.63c-.62 0-1.13.5-1.13 1.13v17.25c0 .62.5 1.12 1.13 1.12h12.75c.62 0 1.12-.5 1.12-1.12V11.25a9 9 0 00-9-9z" />
    </svg>
  ),
}

export type MediaPickerProps = {
  items: MediaItem[]
  onChange: (items: MediaItem[]) => void
  /** Maximum number of files (default 5). 1 shows a single large preview. */
  max?: number
  accept?: string
  maxSizeMb?: number
  label?: React.ReactNode
  hint?: React.ReactNode
  error?: string | null
  disabled?: boolean
  /** Shrink photos on the device before upload (default true). */
  shrinkImages?: boolean
  labels?: Partial<MediaPickerLabels>
  className?: string
  id?: string
}

export const MediaPicker: React.FC<MediaPickerProps> = ({
  items,
  onChange,
  max = 5,
  accept = 'image/jpeg,image/png,image/webp',
  maxSizeMb = 10,
  label,
  hint,
  error,
  disabled,
  shrinkImages = true,
  labels: labelOverrides,
  className,
  id,
}) => {
  const L = { ...DEFAULT_LABELS, ...labelOverrides }
  const autoId = useId()
  const baseId = id || `media-${autoId}`
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragOver, setDragOver] = useState(false)
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const single = max === 1
  const full = items.length >= max

  const addFiles = async (incoming: File[], replace = false) => {
    if (disabled || !incoming.length) return
    const problems: string[] = []
    const valid = incoming.filter((file) => {
      if (!matchesAccept(file, accept)) { problems.push(L.wrongType(file.name)); return false }
      if (file.size > maxSizeMb * 1024 * 1024) { problems.push(L.tooLarge(file.name, maxSizeMb)); return false }
      return true
    })
    const base = replace ? [] : items
    const room = Math.max(0, max - base.length)
    if (valid.length > room) problems.push(L.limit(max))
    const accepted = valid.slice(0, room)
    setNotice(problems.length ? problems.join(' ') : null)
    if (!accepted.length) return

    setPreparing(true)
    try {
      const prepared = await Promise.all(accepted.map((file) => (shrinkImages ? downscaleImage(file) : Promise.resolve(file))))
      const added: MediaItem[] = prepared.map((file) => ({ id: nextId(), kind: 'new', file, url: URL.createObjectURL(file) }))
      if (replace) releaseMedia(items)
      onChange([...base, ...added])
    } finally {
      setPreparing(false)
    }
  }

  const removeAt = (index: number) => {
    const item = items[index]
    if (item?.kind === 'new') URL.revokeObjectURL(item.url)
    onChange(items.filter((_, i) => i !== index))
    setNotice(null)
  }

  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return
    const next = items.slice()
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved)
    onChange(next)
  }

  const openPicker = () => { if (!disabled) inputRef.current?.click() }

  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types || []).includes('Files')

  const dropHandlers = {
    onDragOver: (e: React.DragEvent) => {
      if (!hasFiles(e) || disabled) return
      e.preventDefault()
      setDragOver(true)
    },
    onDragLeave: () => setDragOver(false),
    onDrop: (e: React.DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      setDragOver(false)
      void addFiles(Array.from(e.dataTransfer.files || []), single && items.length > 0)
    },
    onPaste: (e: React.ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files || [])
      if (files.length) {
        e.preventDefault()
        void addFiles(files, single && items.length > 0)
      }
    },
  }

  const zoneClass = `flex w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed px-4 text-center transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-navy-600 focus-visible:ring-offset-2 ${
    dragOver ? 'border-navy-600 bg-navy-50' : 'border-slate-300 bg-slate-50 hover:border-navy-400 hover:bg-white'
  } ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`

  const describedBy = [hint ? `${baseId}-hint` : '', `${baseId}-status`].filter(Boolean).join(' ')

  return (
    <div className={className} {...dropHandlers}>
      {label ? (
        <div id={`${baseId}-label`} className="mb-1.5 text-sm font-medium text-slate-800">{label}</div>
      ) : null}
      <input
        ref={inputRef}
        id={`${baseId}-input`}
        type="file"
        className="sr-only"
        tabIndex={-1}
        accept={accept}
        multiple={!single}
        disabled={disabled}
        aria-hidden="true"
        onChange={(e) => {
          const files = Array.from(e.target.files || [])
          e.target.value = ''
          void addFiles(files, single && items.length > 0)
        }}
      />

      {items.length === 0 ? (
        <button
          type="button"
          onClick={openPicker}
          disabled={disabled}
          aria-labelledby={label ? `${baseId}-label` : undefined}
          aria-describedby={describedBy}
          className={`${zoneClass} ${single ? 'min-h-[9rem]' : 'min-h-[8rem]'} py-6`}
        >
          <span className="text-slate-500">{Icon.add}</span>
          <span className="text-sm font-medium text-navy-700">{preparing ? L.preparing : single ? L.addOne : L.add}</span>
          <span className="text-xs text-slate-500">{L.drop}</span>
        </button>
      ) : single ? (
        <div className="space-y-2">
          <div className="relative overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
            {isImageItem(items[0]) ? (
              <img src={items[0].url} alt="" className="mx-auto max-h-72 w-full object-contain" />
            ) : (
              <div className="flex items-center gap-3 p-4">
                {Icon.file}
                <span className="min-w-0 truncate text-sm text-slate-700">{itemName(items[0])}</span>
              </div>
            )}
            {preparing ? (
              <div className="absolute inset-0 flex items-center justify-center bg-white/70 text-sm text-slate-700">{L.preparing}</div>
            ) : null}
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn btn-secondary" onClick={openPicker} disabled={disabled}>{L.replace}</button>
            <button type="button" className="btn btn-ghost text-red-700" onClick={() => removeAt(0)} disabled={disabled}>{L.remove}</button>
          </div>
        </div>
      ) : (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4" aria-labelledby={label ? `${baseId}-label` : undefined}>
          {items.map((item, index) => (
            <li
              key={item.id}
              className={`group relative aspect-square overflow-hidden rounded-lg border bg-slate-100 ${dragIndex === index ? 'border-navy-600 opacity-60' : 'border-slate-200'}`}
              draggable={!disabled}
              onDragStart={(e) => { setDragIndex(index); e.dataTransfer.effectAllowed = 'move' }}
              onDragEnd={() => setDragIndex(null)}
              onDragOver={(e) => { if (dragIndex !== null) e.preventDefault() }}
              onDrop={(e) => {
                if (dragIndex === null) return
                e.preventDefault()
                e.stopPropagation()
                move(dragIndex, index)
                setDragIndex(null)
              }}
            >
              {isImageItem(item) ? (
                <img src={item.url} alt="" className="h-full w-full object-cover" draggable={false} />
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-1 p-2">
                  {Icon.file}
                  <span className="w-full truncate text-center text-xs text-slate-600">{itemName(item)}</span>
                </div>
              )}
              {index === 0 ? (
                <span className="absolute left-1.5 top-1.5 rounded bg-navy-700 px-1.5 py-0.5 text-[11px] font-medium text-white">{L.cover}</span>
              ) : null}
              <button
                type="button"
                onClick={() => removeAt(index)}
                disabled={disabled}
                aria-label={`${L.remove} ${index + 1}`}
                className="absolute right-0 top-0 flex h-11 w-11 items-start justify-end p-1.5 focus:outline-none"
              >
                <span className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-200 bg-white/95 text-slate-700 shadow-sm group-focus-within:ring-0 hover:text-red-700 focus-visible:ring-2 focus-visible:ring-navy-600">
                  {Icon.close}
                </span>
              </button>
              {items.length > 1 ? (
                <div className="absolute inset-x-0 bottom-0 flex justify-between p-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100">
                  <button
                    type="button"
                    onClick={() => move(index, index - 1)}
                    disabled={disabled || index === 0}
                    aria-label={`${L.moveEarlier} ${index + 1}`}
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white/95 text-slate-700 disabled:invisible focus:outline-none focus-visible:ring-2 focus-visible:ring-navy-600"
                  >
                    {Icon.left}
                  </button>
                  <button
                    type="button"
                    onClick={() => move(index, index + 1)}
                    disabled={disabled || index === items.length - 1}
                    aria-label={`${L.moveLater} ${index + 1}`}
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-white/95 text-slate-700 disabled:invisible focus:outline-none focus-visible:ring-2 focus-visible:ring-navy-600"
                  >
                    {Icon.right}
                  </button>
                </div>
              ) : null}
            </li>
          ))}
          {!full ? (
            <li className="aspect-square">
              <button
                type="button"
                onClick={openPicker}
                disabled={disabled || preparing}
                aria-describedby={describedBy}
                className={`${zoneClass} h-full`}
              >
                <span className="text-slate-500">{Icon.plus}</span>
                <span className="text-xs font-medium text-navy-700">{preparing ? L.preparing : L.add}</span>
              </button>
            </li>
          ) : null}
        </ul>
      )}

      {hint ? <p id={`${baseId}-hint`} className="mt-1.5 text-xs text-slate-500">{hint}</p> : null}
      <div id={`${baseId}-status`} aria-live="polite" className="mt-1 space-y-0.5 text-xs">
        {!single && items.length > 0 ? (
          <p className="text-slate-500">
            {L.count(items.length, max)}
            {items.length > 1 ? ` · ${L.reorderHint}` : ''}
          </p>
        ) : null}
        {notice ? <p className="text-amber-800">{notice}</p> : null}
        {error ? <p role="alert" className="text-red-700">{error}</p> : null}
      </div>
    </div>
  )
}
