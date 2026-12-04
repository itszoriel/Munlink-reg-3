import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Search } from 'lucide-react'

/**
 * Staff help, per role. Each topic is one task staff actually do, the steps
 * in order, the rules that matter, and a link to the page that does it.
 */
type Variant = 'municipal' | 'provincial' | 'barangay'

type Topic = {
  id: string
  question: string
  steps: string[]
  notes?: string[]
  link?: { to: string; label: string }
}

const TOPICS: Record<Variant, Topic[]> = {
  municipal: [
    {
      id: 'day',
      question: 'Where do I start each day?',
      steps: [
        'Open the Dashboard. The work queue lists what is waiting, oldest first: ID reviews, document requests, payments, concerns and program applications.',
        'Click a count to open that list already filtered.',
        'Lists refresh on their own every minute, so you can leave a page open.',
      ],
      link: { to: '/dashboard', label: 'Open the dashboard' },
    },
    {
      id: 'verify',
      question: 'How do I verify a new resident?',
      steps: [
        'Open Residents. Residents waiting for review are listed first.',
        'Press Review ID. Give the reason you are viewing the ID; every view is recorded in the audit log.',
        'Check that the name and photo match the selfie and that the address is in your town, then approve or reject with a reason.',
      ],
      notes: ['Suspended accounts stay under the Suspended filter. Reactivating needs a reason too.'],
      link: { to: '/residents', label: 'Open residents' },
    },
    {
      id: 'transfer',
      question: 'A resident is moving to or from my town. What do I do?',
      steps: [
        'Open Residents > Transfers. Each request shows "Leaving your town" or "Moving to your town".',
        'Leaving: Release the resident or Deny the request.',
        'Moving here: after the old town releases them, press Accept resident. Their account moves to your town and needs ID review again.',
      ],
      link: { to: '/residents', label: 'Open transfers' },
    },
    {
      id: 'special',
      question: 'How do I approve a student, PWD or senior citizen?',
      steps: [
        'Open Residents > Special status. Requests are oldest first.',
        'Open the uploaded ID or school registration and check it is valid for the current term or year.',
        'Approve, or reject with a reason the resident will see. Approved statuses apply fee discounts automatically.',
      ],
      link: { to: '/residents', label: 'Open special status' },
    },
    {
      id: 'requests',
      question: 'How do I process a document request?',
      steps: [
        'Open Requests and filter by the stage you are working on.',
        'Check the requirements and any uploaded files, then move the request forward.',
        'For QR Ph payments, compare the receipt with the treasurer account before you confirm the Payment ID.',
        'Mark several requests ready at once and print the claim slips. At release, scan the resident\'s claim stub QR.',
      ],
      link: { to: '/requests', label: 'Open requests' },
    },
    {
      id: 'fees',
      question: 'How do I confirm our office\'s fees?',
      steps: [
        'Open Fees. Seeded fees are marked provisional until you confirm them.',
        'Correct any amount that differs from your ordinance, then confirm it. Every change is recorded.',
      ],
      link: { to: '/fees', label: 'Open fees' },
    },
    {
      id: 'announce',
      question: 'How do I post an announcement with photos?',
      steps: [
        'Open Announcements and press New announcement.',
        'Add up to 5 photos. The first one is the cover; drag or use the arrows to reorder.',
        'Write the title and message, then Publish, Save as draft, or pick a later Publish on date to schedule it.',
        'Use More options to hide it after a date, pin it to the top, or add a link.',
      ],
      notes: ['Archive keeps an announcement but hides it from residents. Delete removes it for good.'],
      link: { to: '/announcements', label: 'Open announcements' },
    },
    {
      id: 'programs',
      question: 'How do I run an assistance program?',
      steps: [
        'Open Programs and press New program. Add a photo, the description, who can apply, and the documents applicants must upload, in order.',
        'Applications waiting for you appear under Applications, oldest first. Open one with Review.',
        'Each required document shows Uploaded or Missing. Approve is off until every document is in.',
        'Not approve asks for a reason the resident will see. Press Finish on a program to close it.',
      ],
      link: { to: '/programs', label: 'Open programs' },
    },
    {
      id: 'concerns',
      question: 'How do I handle a reported concern?',
      steps: [
        'Open Concerns, open the report and its photos.',
        'Update the status and write a reply the resident can read.',
      ],
      link: { to: '/problems', label: 'Open concerns' },
    },
  ],
  barangay: [
    {
      id: 'day',
      question: 'Where do I start each day?',
      steps: [
        'Open the Dashboard to see what is waiting for your barangay.',
        'Click a count to open that list already filtered.',
      ],
      link: { to: '/barangay/dashboard', label: 'Open the dashboard' },
    },
    {
      id: 'announce',
      question: 'How do I post a barangay announcement?',
      steps: [
        'Open Announcements and press New announcement. It goes only to residents of your barangay.',
        'Add up to 5 photos; the first is the cover.',
        'Publish now, save a draft, or set a Publish on date.',
      ],
      link: { to: '/barangay/announcements', label: 'Open announcements' },
    },
    {
      id: 'programs',
      question: 'How do I review program applications?',
      steps: [
        'Open Programs > Applications. Open each one with Review.',
        'Check every required document, then approve, or not approve with a reason.',
      ],
      link: { to: '/barangay/programs', label: 'Open programs' },
    },
    {
      id: 'reports',
      question: 'Where are the reports?',
      steps: ['Open Reports for barangay summaries and exports.'],
      link: { to: '/barangay/reports', label: 'Open reports' },
    },
  ],
  provincial: [
    {
      id: 'announce',
      question: 'How do I post a province-wide announcement?',
      steps: [
        'Open Announcements and press New announcement.',
        'Under Who sees it, choose All of Zambales, one municipality, or one barangay.',
        'Add photos, write the message, then publish, save a draft or schedule it.',
      ],
      link: { to: '/provincial/announcements', label: 'Open announcements' },
    },
    {
      id: 'reports',
      question: 'How do I see how the towns are doing?',
      steps: [
        'Open Reports for province-wide summaries by municipality.',
        'Export a report when you need to share it.',
      ],
      link: { to: '/provincial/reports', label: 'Open reports' },
    },
  ],
}

const RULES: Record<Variant, string[]> = {
  municipal: [
    'You can act only on residents and requests in your own municipality.',
    'Viewing an ID or selfie needs a reason and is recorded.',
    'Never ask a resident for their password or for card or bank details.',
  ],
  barangay: [
    'You can act only on residents of your own barangay.',
    'Municipal staff handle ID verification and transfers.',
  ],
  provincial: [
    'Provincial staff publish to the whole province and read reports; municipal staff process residents and requests.',
  ],
}

const TITLES: Record<Variant, string> = {
  municipal: 'Staff guide: municipal office',
  barangay: 'Staff guide: barangay office',
  provincial: 'Staff guide: provincial office',
}

export default function AdminGuideContent({ variant }: { variant: Variant }) {
  const [query, setQuery] = useState('')
  const topics = TOPICS[variant]
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return topics
    return topics.filter((topic) => [topic.question, ...topic.steps, ...(topic.notes || [])].some((x) => x.toLowerCase().includes(q)))
  }, [query, topics])

  return (
    <div className="space-y-6">
      <header className="max-w-3xl">
        <h1 className="text-2xl font-semibold text-slate-900">{TITLES[variant]}</h1>
        <p className="mt-1 text-sm text-slate-600">Short answers to the tasks you do most. Pick a question or search.</p>
        <label className="relative mt-4 block max-w-xl">
          <span className="sr-only">Search the guide</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input type="search" className="input-field pl-9" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. transfer, payment, schedule" />
        </label>
      </header>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0 space-y-4">
          {visible.length === 0 ? (
            <p className="rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-700">No topic matches that search.</p>
          ) : visible.map((topic) => (
            <section key={topic.id} id={topic.id} className="rounded-lg border border-slate-200 bg-white p-5">
              <h2 className="font-semibold text-slate-900">{topic.question}</h2>
              <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-slate-700 marker:font-semibold marker:text-navy-700">
                {topic.steps.map((step) => <li key={step} className="pl-1 leading-relaxed">{step}</li>)}
              </ol>
              {topic.notes?.length ? (
                <div className="mt-3 border-l-2 border-navy-200 pl-3 text-sm text-slate-600">
                  {topic.notes.map((note) => <p key={note}>{note}</p>)}
                </div>
              ) : null}
              {topic.link ? <Link to={topic.link.to} className="btn btn-secondary mt-4">{topic.link.label}</Link> : null}
            </section>
          ))}
        </div>
        <aside className="h-fit rounded-lg border border-slate-200 bg-white p-5 text-sm">
          <h2 className="font-semibold text-slate-900">Rules that always apply</h2>
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-slate-700">
            {RULES[variant].map((rule) => <li key={rule}>{rule}</li>)}
          </ul>
        </aside>
      </div>
    </div>
  )
}
