import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Search } from 'lucide-react'
import { useLang } from '@/lib/i18n'

/**
 * Resident help: task-based answers written in plain language, searchable,
 * in English and Filipino. Each topic is one question a resident actually
 * asks, the steps in order, and a link to the page that does it.
 */
type Topic = {
  id: string
  question: [string, string]
  steps: [string, string][]
  notes?: [string, string][]
  link?: { to: string; label: [string, string] }
}

const TOPICS: Topic[] = [
  {
    id: 'verify',
    question: ['How do I get a verified account?', 'Paano magkaroon ng beripikadong account?'],
    steps: [
      ['Register with your email, then open the link in the email we send you.', 'Mag-register gamit ang email, at buksan ang link na ipapadala namin.'],
      ['Choose your municipality and barangay. They must be where you actually live.', 'Piliin ang iyong bayan at barangay. Dapat ito ang tunay mong tinitirhan.'],
      ['Take a photo of the front and back of one valid ID, and a selfie holding it.', 'Kunan ng larawan ang harap at likod ng isang valid ID, at selfie na hawak ito.'],
      ['Wait for the municipal office to check your ID. You get an email when it is done.', 'Hintayin na suriin ng munisipyo ang iyong ID. Makakatanggap ka ng email kapag tapos na.'],
    ],
    notes: [
      ['Only staff of your own municipality can see your ID, and every view is recorded.', 'Ang staff lang ng iyong bayan ang makakakita ng ID mo, at nakatala ang bawat pagtingin.'],
      ['You can read announcements and the list of services without an account.', 'Puwede mong basahin ang mga anunsyo at listahan ng serbisyo kahit walang account.'],
    ],
    link: { to: '/register', label: ['Create an account', 'Gumawa ng account'] },
  },
  {
    id: 'documents',
    question: ['How do I request a document, like a barangay clearance?', 'Paano humiling ng dokumento, gaya ng barangay clearance?'],
    steps: [
      ['Open Documents and pick the document and the office that issues it.', 'Buksan ang Documents at piliin ang dokumento at ang opisinang naglalabas nito.'],
      ['Read what to bring and the fee. A fee marked provisional is confirmed by the office.', 'Basahin ang dadalhin at ang bayad. Kinukumpirma ng opisina ang bayad na may markang provisional.'],
      ['Choose pickup at the office or a digital copy, fill in the purpose, and send.', 'Piliin kung kukunin sa opisina o digital na kopya, ilagay ang layunin, at ipadala.'],
      ['Follow its progress. Pickup: Received, Being processed, Ready for pickup, Claimed. Digital copy: Received, Being processed, Released, and you can download it from then on.', 'Sundan ang takbo nito. Kukunin: Natanggap, Pinoproseso, Handa nang kunin, Nakuha na. Digital: Natanggap, Pinoproseso, Nailabas na, at puwede mo na itong i-download.'],
      ['For pickup, show the claim stub QR code at the office.', 'Kung kukunin, ipakita ang QR code ng claim stub sa opisina.'],
    ],
    link: { to: '/documents', label: ['Request a document', 'Humiling ng dokumento'] },
  },
  {
    id: 'pay',
    question: ['How do I pay a fee?', 'Paano magbayad?'],
    steps: [
      ['Pay at the municipal treasurer when you claim the document, or', 'Magbayad sa municipal treasurer pagkuha ng dokumento, o'],
      ['for digital copies, scan the QR Ph code on your request with GCash, Maya or any bank app.', 'para sa digital na kopya, i-scan ang QR Ph code sa iyong hiling gamit ang GCash, Maya o bank app.'],
      ['Upload a screenshot of the payment receipt on the same page.', 'I-upload ang screenshot ng resibo sa parehong pahina.'],
      ['Enter the Payment ID we email you. The treasurer then confirms the payment.', 'Ilagay ang Payment ID na ipapadala namin sa email. Kukumpirmahin ito ng treasurer.'],
    ],
    notes: [['MunLink never asks for your card number or bank password.', 'Hindi kailanman hihingin ng MunLink ang numero ng card o password ng bangko mo.']],
  },
  {
    id: 'programs',
    question: ['How do I apply for assistance, like educational aid?', 'Paano mag-apply ng tulong, gaya ng educational assistance?'],
    steps: [
      ['Open Programs. Each program says who can apply and which documents to upload.', 'Buksan ang Programs. Nakasulat sa bawat programa kung sino ang puwede at anong dokumento ang ia-upload.'],
      ['Press Apply. MunLink checks your age and town for you.', 'Pindutin ang Apply. Susuriin ng MunLink ang iyong edad at bayan.'],
      ['Add one photo or PDF for each listed document, then send.', 'Magdagdag ng isang larawan o PDF para sa bawat dokumentong nakalista, saka ipadala.'],
      ['Check My applications for the result. If a document is missing, upload it there.', 'Tingnan ang My applications para sa resulta. Kung may kulang na dokumento, doon ito i-upload.'],
    ],
    link: { to: '/programs', label: ['See open programs', 'Tingnan ang mga programa'] },
  },
  {
    id: 'market-post',
    question: ['How do I sell, lend or give away something?', 'Paano magbenta, magpahiram o mamigay?'],
    steps: [
      ['Open Marketplace and press Post an item.', 'Buksan ang Marketplace at pindutin ang Post an item.'],
      ['Add up to 5 photos. The first one is the cover; drag or use the arrows to reorder.', 'Magdagdag ng hanggang 5 larawan. Ang una ang pabalat; i-drag o gamitin ang mga arrow para ayusin.'],
      ['Choose Sell (set a price), Lend (set how many days) or Give away.', 'Piliin ang Ibenta (lagyan ng presyo), Ipahiram (ilang araw) o Ipamigay.'],
      ['When neighbours ask for it, open My listings > Requests, pick one, and propose a time and public place to meet.', 'Kapag may humiling, buksan ang My listings > Requests, pumili ng isa, at magmungkahi ng oras at pampublikong lugar na kitaan.'],
    ],
    notes: [
      ['Only residents of your own town can ask for your items. Buyers see your first name and barangay, never your email or phone.', 'Mga residente lang ng iyong bayan ang puwedeng humingi. Unang pangalan at barangay mo lang ang makikita, hindi ang email o telepono.'],
    ],
    link: { to: '/marketplace', label: ['Open the marketplace', 'Buksan ang marketplace'] },
  },
  {
    id: 'market-ask',
    question: ['How do I buy or borrow an item?', 'Paano bumili o humiram ng item?'],
    steps: [
      ['Open the listing and press Ask to buy, Ask to borrow, or Ask for this item. Add a short message if you like.', 'Buksan ang listing at pindutin ang Ask to buy, Ask to borrow, o Ask for this item. Puwedeng magdagdag ng maikling mensahe.'],
      ['Wait for the owner to propose a time and place, then confirm it in My listings > Requests.', 'Hintayin ang mungkahing oras at lugar ng may-ari, saka kumpirmahin sa My listings > Requests.'],
      ['Meet, check the item, then both of you mark it handed over and received.', 'Magkita, suriin ang item, at pareho ninyong markahan na naibigay at natanggap.'],
      ['For borrowed items, mark it returned by the due date; the owner confirms they got it back.', 'Sa hiniram na item, markahang naisauli bago ang takdang araw; kukumpirmahin ng may-ari.'],
    ],
    notes: [['Several people can ask for the same item. The first one to confirm the owner\'s proposal gets it; the others are told.', 'Puwedeng humiling ang ilang tao sa iisang item. Ang unang kumumpirma sa mungkahi ng may-ari ang makakakuha; sasabihan ang iba.']],
  },
  {
    id: 'concern',
    question: ['How do I report a problem in my area?', 'Paano mag-ulat ng problema sa aming lugar?'],
    steps: [
      ['Open Concerns and press Report a concern.', 'Buksan ang Concerns at pindutin ang Report a concern.'],
      ['Add photos, pick a category, and say exactly where it is.', 'Magdagdag ng larawan, pumili ng kategorya, at sabihin kung saan mismo.'],
      ['Follow the status on the same page; the office may reply there.', 'Sundan ang kalagayan sa parehong pahina; maaaring sumagot doon ang opisina.'],
    ],
    link: { to: '/problems', label: ['Report a concern', 'Mag-ulat'] },
  },
  {
    id: 'special',
    question: ['How do I register as a student, PWD or senior citizen?', 'Paano magparehistro bilang estudyante, PWD o senior citizen?'],
    steps: [
      ['Open Profile and find Special status.', 'Buksan ang Profile at hanapin ang Special status.'],
      ['Upload the ID asked for (school ID and registration form, PWD ID, or senior citizen ID).', 'I-upload ang hinihinging ID (school ID at registration form, PWD ID, o senior citizen ID).'],
      ['Once approved, discounts and exemptions apply to your document fees automatically.', 'Kapag naaprubahan, kusang ilalapat ang diskwento sa bayad ng dokumento.'],
    ],
    link: { to: '/profile', label: ['Open my profile', 'Buksan ang aking profile'] },
  },
  {
    id: 'transfer',
    question: ['I moved to another town in Zambales. What do I do?', 'Lumipat ako sa ibang bayan sa Zambales. Ano ang gagawin ko?'],
    steps: [
      ['Open Profile and request a transfer to your new municipality and barangay.', 'Buksan ang Profile at humiling ng transfer sa bago mong bayan at barangay.'],
      ['Your current town releases you, then the new town accepts you.', 'Ilalabas ka ng kasalukuyang bayan, saka tatanggapin ng bagong bayan.'],
      ['The new town checks your ID again before you can use its services.', 'Susuriin muli ng bagong bayan ang iyong ID bago mo magamit ang serbisyo nito.'],
    ],
    link: { to: '/profile', label: ['Request a transfer', 'Humiling ng transfer'] },
  },
]

const FAQ: { q: [string, string]; a: [string, string] }[] = [
  {
    q: ['Why can I not see Olongapo?', 'Bakit wala ang Olongapo?'],
    a: ['MunLink serves the 13 municipalities of the Province of Zambales. Olongapo is an independent city with its own services.', 'Naglilingkod ang MunLink sa 13 bayan ng Lalawigan ng Zambales. Ang Olongapo ay lungsod na may sariling serbisyo.'],
  },
  {
    q: ['A page shows old information. How do I refresh it?', 'Luma ang nakikita sa pahina. Paano ito i-refresh?'],
    a: ['Pages update on their own when you come back to the tab and every few minutes while open. You can also pull down or reload the page.', 'Kusang nag-a-update ang mga pahina pagbalik mo sa tab at bawat ilang minuto habang bukas. Puwede ring i-reload ang pahina.'],
  },
  {
    q: ['Who can see my personal details?', 'Sino ang nakakakita ng aking personal na impormasyon?'],
    a: ['Staff of your own municipality and barangay, only for their work, and every ID view is logged. Other residents see only your first name and barangay on marketplace listings.', 'Ang staff ng iyong bayan at barangay, para lang sa kanilang trabaho, at nakatala ang bawat pagtingin sa ID. Unang pangalan at barangay mo lang ang nakikita ng ibang residente sa marketplace.'],
  },
  {
    q: ['I forgot my password.', 'Nakalimutan ko ang password ko.'],
    a: ['Use Forgot password on the log-in page. We email you a link that works for a short time.', 'Gamitin ang Forgot password sa log-in page. Magpapadala kami ng link na may bisa nang sandali.'],
  },
]

export default function ResidentHowToUsePage() {
  const { t, lang } = useLang()
  const [query, setQuery] = useState('')
  const pick = (pair: [string, string]) => (lang === 'fil' ? pair[1] : pair[0])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return TOPICS
    return TOPICS.filter((topic) => [topic.question, ...topic.steps, ...(topic.notes || [])]
      .some((pair) => pair[0].toLowerCase().includes(q) || pair[1].toLowerCase().includes(q)))
  }, [query])

  return (
    <div className="container-responsive py-8 sm:py-10">
      <header className="max-w-3xl">
        <h1 className="text-fluid-3xl font-semibold text-slate-900">{t('How to use MunLink', 'Paano gamitin ang MunLink')}</h1>
        <p className="mt-2 text-slate-600">
          {t('Short answers to the things residents do most. Pick a question or search.', 'Maikling sagot sa mga madalas gawin ng residente. Pumili ng tanong o maghanap.')}
        </p>
        <label className="relative mt-5 block max-w-xl">
          <span className="sr-only">{t('Search help', 'Maghanap sa tulong')}</span>
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input type="search" className="input-field pl-10" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder={t('e.g. clearance, pay, borrow, ID', 'hal. clearance, bayad, hiram, ID')} />
        </label>
      </header>

      <div className="mt-8 grid gap-8 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <nav aria-label={t('Questions', 'Mga tanong')} className="hidden lg:block">
          <ol className="sticky top-24 space-y-1 border-l border-slate-200 text-sm">
            {visible.map((topic) => (
              <li key={topic.id}>
                <a href={`#${topic.id}`} className="-ml-px block border-l-2 border-transparent py-1.5 pl-3 text-slate-600 hover:border-navy-600 hover:text-navy-800">
                  {pick(topic.question)}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="min-w-0 space-y-4">
          {visible.length === 0 ? (
            <p className="rounded-lg border border-slate-200 bg-white p-5 text-slate-700">
              {t('No answer matches that search. Try a shorter word, or ask at your municipal hall.', 'Walang sagot na tugma. Subukan ang mas maikling salita, o magtanong sa munisipyo.')}
            </p>
          ) : visible.map((topic) => (
            <section key={topic.id} id={topic.id} className="scroll-mt-24 rounded-lg border border-slate-200 bg-white p-5 sm:p-6">
              <h2 className="text-lg font-semibold text-slate-900">{pick(topic.question)}</h2>
              <ol className="mt-3 list-decimal space-y-2 pl-5 text-slate-700 marker:font-semibold marker:text-navy-700">
                {topic.steps.map((step) => <li key={step[0]} className="pl-1 leading-relaxed">{pick(step)}</li>)}
              </ol>
              {topic.notes?.length ? (
                <div className="mt-4 space-y-1 border-l-2 border-navy-200 pl-3 text-sm text-slate-600">
                  {topic.notes.map((note) => <p key={note[0]}>{pick(note)}</p>)}
                </div>
              ) : null}
              {topic.link ? (
                <Link to={topic.link.to} className="btn btn-secondary mt-4">{pick(topic.link.label)}</Link>
              ) : null}
            </section>
          ))}

          <section aria-labelledby="faq-heading" className="pt-4">
            <h2 id="faq-heading" className="text-lg font-semibold text-slate-900">{t('Other questions', 'Iba pang tanong')}</h2>
            <div className="mt-3 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
              {FAQ.map((item) => (
                <details key={item.q[0]} className="group px-5 py-4">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-medium text-slate-900">
                    {pick(item.q)}
                    <span aria-hidden="true" className="text-slate-400 group-open:hidden">+</span>
                    <span aria-hidden="true" className="hidden text-slate-400 group-open:inline">−</span>
                  </summary>
                  <p className="mt-2 text-slate-700">{pick(item.a)}</p>
                </details>
              ))}
            </div>
            <p className="mt-4 text-sm text-slate-600">
              {t('Still stuck? Visit or call your municipal hall; the staff can see your requests.', 'May problema pa rin? Pumunta o tumawag sa munisipyo; nakikita ng staff ang iyong mga hiling.')}
            </p>
          </section>
        </div>
      </div>
    </div>
  )
}
