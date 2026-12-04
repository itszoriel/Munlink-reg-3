import React, { useCallback, useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'

/**
 * The one dialog for both apps.
 *
 * Phones: a bottom sheet that fills the width, up to 92% of the screen height,
 * with the action bar pinned above the home indicator. Tablets and desktop: a
 * centred dialog. The body scrolls; the header and footer stay put.
 * Focus is trapped, Escape closes, focus returns to the opener on close.
 */
export type ModalProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title?: React.ReactNode
  /** One line under the title. */
  description?: React.ReactNode
  children?: React.ReactNode
  /** Action bar, pinned to the bottom. Put the primary action last. */
  footer?: React.ReactNode
  className?: string
  /** sm (28rem), md (42rem, default), lg (56rem), xl (72rem), full (whole screen) */
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'full'
  /** Prevent closing by Escape or the backdrop, e.g. while saving. */
  busy?: boolean
}

const sizeClasses = {
  sm: 'sm:max-w-md',
  md: 'sm:max-w-2xl',
  lg: 'sm:max-w-4xl',
  xl: 'sm:max-w-6xl',
  full: '',
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]):not([tabindex="-1"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export const Modal: React.FC<ModalProps> = ({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
  size = 'md',
  busy = false,
}) => {
  const panelRef = useRef<HTMLDivElement>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  const pointerDownOnBackdrop = useRef(false)
  const onOpenChangeRef = useRef(onOpenChange)
  const busyRef = useRef(busy)
  const titleId = useId()
  const descriptionId = useId()

  useEffect(() => { onOpenChangeRef.current = onOpenChange }, [onOpenChange])
  useEffect(() => { busyRef.current = busy }, [busy])

  const requestClose = useCallback(() => {
    if (!busyRef.current) onOpenChangeRef.current(false)
  }, [])

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      requestClose()
      return
    }
    if (e.key !== 'Tab' || !panelRef.current) return
    const nodes = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) => n.offsetParent !== null)
    if (!nodes.length) return
    const first = nodes[0]
    const last = nodes[nodes.length - 1]
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
  }, [requestClose])

  useEffect(() => {
    if (!open) return
    openerRef.current = document.activeElement as HTMLElement
    const timer = window.setTimeout(() => {
      const panel = panelRef.current
      if (!panel) return
      // On touch screens focus the dialog itself so the keyboard does not pop up
      // over the sheet; elsewhere focus the first field.
      const touch = window.matchMedia?.('(hover: none)').matches
      const target = panel.querySelector<HTMLElement>('[data-autofocus]')
        || (touch ? null : panel.querySelector<HTMLElement>('[data-modal-body] input:not([disabled]):not([type="hidden"]):not([tabindex="-1"]), [data-modal-body] textarea, [data-modal-body] select'))
        || panel
      target.focus({ preventScroll: true })
    }, 0)
    window.addEventListener('keydown', handleKeyDown)
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = previousOverflow
      openerRef.current?.focus?.({ preventScroll: true })
    }
  }, [open, handleKeyDown])

  if (!open) return null

  const full = size === 'full'
  const content = (
    <div
      className={`fixed inset-0 z-[1000] flex justify-center ${full ? 'items-stretch' : 'items-end sm:items-center sm:p-6'}`}
      onMouseDown={(e) => { pointerDownOnBackdrop.current = e.target === e.currentTarget }}
      onClick={(e) => {
        if (e.target === e.currentTarget && pointerDownOnBackdrop.current) requestClose()
      }}
    >
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-slate-900/50 animate-fade-in" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title !== undefined ? titleId : undefined}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={`relative flex w-full flex-col bg-white text-slate-900 shadow-lg animate-fade-in focus:outline-none ${
          full
            ? 'h-full'
            : `max-h-[92dvh] rounded-t-xl border-t border-slate-200 sm:max-h-[88vh] sm:rounded-lg sm:border ${sizeClasses[size]}`
        } ${className || ''}`.trim()}
      >
        {!full ? <div aria-hidden="true" className="mx-auto mt-2 h-1 w-10 flex-shrink-0 rounded-full bg-slate-300 sm:hidden" /> : null}
        {title !== undefined ? (
          <div className="flex flex-shrink-0 items-start justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-6 sm:py-4">
            <div className="min-w-0">
              <h2 id={titleId} className="text-lg font-semibold leading-snug text-slate-900">{title}</h2>
              {description ? <p id={descriptionId} className="mt-0.5 text-sm text-slate-600">{description}</p> : null}
            </div>
            <button
              type="button"
              onClick={requestClose}
              disabled={busy}
              className="-mr-2 -mt-1 flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-md text-slate-500 transition-colors duration-150 hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-navy-600 disabled:opacity-50"
              aria-label="Close"
            >
              <svg aria-hidden="true" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        ) : null}
        <div data-modal-body className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">{children}</div>
        {footer !== undefined && footer !== null ? (
          <div className="flex-shrink-0 border-t border-slate-200 bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-4">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  )

  if (typeof document === 'undefined') return content
  return createPortal(content, document.body)
}

/**
 * Standard action bar. Put the primary action last.
 * Phones: the primary action fills the first row; the others share the row below.
 * Desktop: extra actions (e.g. Delete) on the left, the rest right-aligned.
 */
export const ModalActions: React.FC<{ children?: React.ReactNode; start?: React.ReactNode }> = ({ children, start }) => (
  <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
    {start ? <div className="flex gap-2 [&>*]:w-full sm:[&>*]:w-auto">{start}</div> : <span className="hidden sm:block" />}
    <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end [&>*]:w-full sm:[&>*]:w-auto [&>*:last-child]:order-first [&>*:last-child]:col-span-2 sm:[&>*:last-child]:order-none [&>*:first-child:nth-last-child(2)]:col-span-2">
      {children}
    </div>
  </div>
)
