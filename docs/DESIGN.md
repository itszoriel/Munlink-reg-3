# Design system

MunLink should feel trustworthy, locally grounded, and easy to use on low-power mobile devices. Existing application components and CSS are the implementation source of truth; this document records the durable conventions.

## Principles

- Calm civic look: flat white and light-grey surfaces, 1 px slate borders, small radii (6 to 8 px), and one brand colour. No gradients, frosted glass, glow, hover-lift, scroll-triggered reveals, emoji or display serif.
- Design mobile-first and enhance at `md` and larger breakpoints.
- Use plain government-service language ("Log in", "Request a document") and visible status feedback.
- Reuse application or shared UI components before adding another variant.
- Meet WCAG AA contrast and keyboard requirements.
- Respect `prefers-reduced-motion` (both apps disable all animation and transitions under it).
- Never show placeholder or invented data in the interface; show an empty state instead. The one exception is a document fee the office has not confirmed yet (`fee_confirmed = false`): show it with a "provisional" label and the note that the issuing office confirms the final amount. Illustrations (such as the sample claim stub on the home page) carry a visible "Sample" label.
- Build from the real objects of local government, not generic SaaS sections: the Citizen's Charter (document, fee, working days, what to bring, which hall), the claim stub, the municipal seal. No icon-in-a-tile card grids, no eyebrow labels above headings, no "1-2-3" step banners.
- Resident-facing text is bilingual. Write strings as `t('English', 'Filipino')` pairs (`apps/web/src/lib/i18n.ts`) and keep both versions plain and short.

## Color roles

| Role | Tokens | Typical use |
| --- | --- | --- |
| Navy (brand) | `navy-*` (`#243d6b` = 700) | Primary actions, links, active navigation, focus ring |
| Provincial green | `zambales-green` | The seal/brand mark only, never for actions |
| Emerald | `emerald-*` | Success, verified, approved |
| Amber | `amber-*` | Warnings and pending states |
| Red | `red-*` | Errors, urgent notices, destructive actions |
| Slate/white | `slate-*`, `#f6f7f9` page background | Text, borders, surfaces |

The legacy names `ocean`, `primary`, `sky`, `blue`, `indigo` and `cyan` all resolve to navy in `packages/ui/tailwind.preset.cjs`, and the old `bg-*-gradient` utilities render as flat colours, so older markup follows the brand. Use `navy-*` in new code. Every admin role and municipality shares the same palette; the role or municipality is named in text, not colour-coded.

Do not use color alone to communicate status. Pair it with a label or icon.

## Typography and spacing

- Inter for everything, headings included; `font-serif` maps to the same face.
- Use semibold headings, medium action labels, and normal-weight body text.
- Use `text-slate-900` for primary text and progressively lighter slate values for supporting text while preserving contrast.
- Follow the existing 4 px spacing scale and shared container utilities.
- Keep forms readable with clear labels, hints, validation, and required indicators.

## Responsive patterns

- Primary mobile/desktop split: `md` (`768px`).
- Stack page headers and filters on mobile.
- Use cards for dense tabular data below `md`; retain semantic tables on larger screens.
- Give touch targets a minimum 44 by 44 px active area.
- Use `min-w-0`, `truncate`, and `break-words` intentionally to prevent overflow.
- Present mobile dialogs as bottom sheets or near-full-screen panels when appropriate.

## Components

- Buttons: `.btn-primary` (solid navy), `.btn-secondary` (white, slate border), `.btn-ghost`, `.btn-danger`. Destructive row actions carry a text label, not just an icon.
- Cards: `rounded-lg`, `border-slate-200`, white, at most `shadow-sm`. Interactive cards change border colour on hover; they never move.
- Page headers: title, one line of context and at most two actions. Admin home pages start with the work queue (counts that link to filtered lists, oldest waiting first), not greetings or vanity totals. Never show a control that is not wired to real data.
- Request status for residents uses the steps in `apps/web/src/lib/requestStatus.ts`: pickup is Received, Being processed, Ready for pickup, Claimed; a digital copy is Received, Being processed, Released (downloadable from then on) in both languages; never print raw status values.
- Claim stub: navy header band, QR on the left, request number in tabular figures, "Claim at", "When" and "Bring". Admins print the same information as claim slips.
- Photos are real Zambales places (`public/landmarks/zambales/`) as WebP under about 200 KB. Prefer text on a solid navy panel beside the photo over a scrim on top of it. Load decorative panel photos only at the breakpoint where they are visible.
- Each municipality's seal lives at `public/logos/municipalities/zambales/<slug>/seal.webp`; the provincial seal at `public/logos/provinces/zambales.png` is the brand mark.
- Status: use the existing pill and badge patterns.
- Loading: skeletons from `@munlink/ui` (`SkeletonGrid`, `SkeletonList`, `SkeletonTable`, `SkeletonStats`) shaped like the content, never a page spinner or "Loading..." text. Spinners only inside a button for a short action.
- Refresh: data comes from `useCachedFetch`, which keeps what is on screen and reloads quietly when the tab regains focus; work queues also pass `refreshInterval`. Show `RefreshBar` while a background reload runs.
- Uploads: always `MediaPicker` from `@munlink/ui` (tap or drag, paste, thumbnails, reorder with the first photo as cover, remove, on-device shrinking). One picker with `max={1}` per required document, so files line up with their labels.
- Toolbars: search, filter chips and selects share one height (40 px admin, 44 px resident) and the `rounded-md` radius. Tabs are a single segmented control with counts of what is waiting.
- Empty states: explain what is absent and offer one clear next action when available.
- Modals: use the shared `Modal` and `ModalActions` from `@munlink/ui`: a bottom sheet on phones, a centred dialog from `sm` up, header and action bar pinned, body scrolling. It traps focus, supports Escape, labels the dialog, restores focus on close, and pass `busy` while saving so it cannot be dismissed mid-save. No hand-rolled `fixed inset-0` dialogs.

## Motion

- Colour and opacity changes only, about 120 to 150 ms. No parallax, marquees, floating or pulsing elements.
- Dialogs may fade in; content must never wait on an animation to become visible.

## Accessibility checklist

- Logical heading order and semantic landmarks.
- Visible `:focus-visible` state for every control.
- Keyboard access for all actions.
- Associated labels and useful error messages for inputs.
- Alternative text for meaningful images; empty alternative text for decoration.
- Live regions for asynchronous success or error feedback where needed.
- Tested contrast for text, icons, focus rings, and status badges.

## Where to implement

- Shared primitives: `packages/ui/src/`
- Resident-specific components and CSS: `apps/web/src/`
- Admin-specific components and CSS: `apps/admin/src/`
- Shared Tailwind configuration: `packages/ui/tailwind.preset.cjs`

When a user-visible component pattern changes, update this document only if the rule is reusable across multiple screens.
