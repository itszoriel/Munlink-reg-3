import { Check } from 'lucide-react'
import { useAppStore } from '@/lib/store'
import { hasUploadedIdDocuments } from '@/lib/verification'
import { useLang } from '@/lib/i18n'

/**
 * Where the visitor is in the four account steps.
 *
 * A step only counts as done when the visitor is signed in and every earlier
 * step is done too, so a profile left in the browser from an earlier session
 * can never show ticks to someone who is logged out.
 */
export function useVerificationState() {
  const isAuthenticated = useAppStore((s) => s.isAuthenticated)
  const user = useAppStore((s) => s.user)
  const emailVerified = useAppStore((s) => s.emailVerified)
  const adminVerified = useAppStore((s) => s.adminVerified)

  const signedIn = isAuthenticated && !!user
  const email = signedIn && emailVerified
  // Verified residents stay unlocked even after ID files pass retention.
  const id = email && (hasUploadedIdDocuments(user) || adminVerified)
  const approved = id && adminVerified
  return { signedIn, email, id, approved }
}

export default function VerificationSteps() {
  const { t } = useLang()
  const { signedIn, email, id, approved } = useVerificationState()
  const steps = [
    { label: t('Create an account or log in', 'Gumawa ng account o mag-log in'), done: signedIn },
    { label: t('Verify your email', 'I-verify ang iyong email'), done: email },
    { label: t('Upload a valid ID', 'Mag-upload ng valid ID'), done: id },
    { label: t('Municipal office approves', 'Aprubahan ng munisipyo'), done: approved },
  ]
  const current = steps.findIndex((s) => !s.done)

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
      <p className="mb-3 text-sm font-medium text-slate-800">{t('Your account steps', 'Mga hakbang ng iyong account')}</p>
      <ol className="space-y-2.5">
        {steps.map((step, index) => {
          const isCurrent = index === current
          return (
            <li key={step.label} className="flex items-center gap-3 text-sm">
              <span
                aria-hidden="true"
                className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                  step.done ? 'bg-emerald-700 text-white' : isCurrent ? 'bg-navy-700 text-white' : 'border border-slate-300 bg-white text-slate-500'
                }`}
              >
                {step.done ? <Check className="h-3.5 w-3.5" /> : index + 1}
              </span>
              <span className={step.done ? 'text-slate-700' : isCurrent ? 'font-medium text-slate-900' : 'text-slate-500'}>
                {step.label}
                <span className="sr-only">
                  {step.done ? ` (${t('done', 'tapos na')})` : isCurrent ? ` (${t('next step', 'susunod na hakbang')})` : ''}
                </span>
              </span>
              {isCurrent ? (
                <span className="ml-auto rounded bg-navy-50 px-2 py-0.5 text-xs font-medium text-navy-800">{t('Next', 'Susunod')}</span>
              ) : null}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
