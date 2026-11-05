import { useEffect, useState } from 'react'
import { CheckCircle2, ShieldCheck, Sparkles, UserCheck, Wifi } from 'lucide-react'
import { Logo, LogoMark } from '@/components/layout/Logo'
import { cn } from '@/utils/cn'

const FEATURES = [
  { icon: Sparkles, title: 'Questions from your job description', text: 'The AI plans 8–10 questions per role, the same for every candidate.' },
  { icon: Wifi, title: 'Nothing lost when the internet drops', text: 'Every answer is saved on the server the moment it is spoken.' },
  { icon: ShieldCheck, title: 'Scores you can check', text: 'Each 0–5 score quotes the exact sentence it is based on.' },
  { icon: UserCheck, title: 'A person always decides', text: 'The AI never accepts or rejects anyone on its own.' },
]

const BARS = [0.5, 0.8, 0.35, 0.95, 0.6, 0.75, 0.4, 0.9, 0.55, 0.7, 0.3, 0.85, 0.65, 0.45, 0.9, 0.5, 0.75, 0.35, 0.8, 0.6]

/** A floating status chip around the interview card. */
function Chip({ icon: Icon, children, className, delay }: { icon: typeof CheckCircle2; children: string; className: string; delay: string }) {
  return (
    <div className={cn('absolute flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-white shadow-lg backdrop-blur-md', className)} style={{ animation: `wh-fade-up .6s ${delay} both, wh-float 6s ${delay} ease-in-out infinite` }}>
      <Icon aria-hidden className="size-3.5 text-emerald-300" />
      {children}
    </div>
  )
}

/**
 * Left half of the sign-in and sign-up screens: brand, an animated mock of a
 * live interview (voice, transcript, a score with its proof) and rotating
 * product points. Decorative only — hidden from screen readers except the text.
 */
export function AuthShowcase({ mode }: { mode: 'signin' | 'register' | 'other' }) {
  const [i, setI] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setI((n) => (n + 1) % FEATURES.length), 4000)
    return () => clearInterval(t)
  }, [])
  const f = FEATURES[i]!

  return (
    <aside className="relative hidden overflow-hidden bg-[#0b0d2a] text-white lg:flex lg:w-[52%] lg:flex-col lg:justify-between lg:p-12 xl:p-16">
      {/* Glowing brand-colour orbs drifting behind everything */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute -top-32 -left-24 size-[28rem] rounded-full bg-primary/50 blur-3xl" style={{ animation: 'wh-drift 18s ease-in-out infinite' }} />
        <div className="absolute top-1/3 -right-32 size-[26rem] rounded-full bg-accent/45 blur-3xl" style={{ animation: 'wh-drift 22s ease-in-out -6s infinite' }} />
        <div className="absolute -bottom-40 left-1/4 size-[24rem] rounded-full bg-indigo-400/25 blur-3xl" style={{ animation: 'wh-drift 26s ease-in-out -12s infinite' }} />
        {/* Faint grid */}
        <div className="absolute inset-0 opacity-[0.07] [background-image:linear-gradient(white_1px,transparent_1px),linear-gradient(90deg,white_1px,transparent_1px)] [background-size:44px_44px] [mask-image:radial-gradient(ellipse_at_center,black_30%,transparent_75%)]" />
      </div>

      <Logo tone="inverse" subtitle="AI interviews, human decisions" className="relative" />

      <div className="relative mx-auto w-full max-w-md">
        <h2 className="text-3xl leading-tight font-semibold tracking-tight xl:text-4xl" style={{ animation: 'wh-fade-up .7s both' }}>
          {mode === 'register' ? (
            <>
              Hire faster with interviews that <span className="bg-gradient-to-r from-indigo-300 to-violet-300 bg-clip-text text-transparent">never lose an answer.</span>
            </>
          ) : (
            <>
              Welcome back. Your <span className="bg-gradient-to-r from-indigo-300 to-violet-300 bg-clip-text text-transparent">interviews kept running.</span>
            </>
          )}
        </h2>

        {/* Mock live interview card */}
        <div aria-hidden className="relative mt-10">
          <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-5 shadow-2xl backdrop-blur-xl" style={{ animation: 'wh-fade-up .8s .15s both' }}>
            <div className="flex items-center gap-3">
              <div className="relative">
                <span className="absolute inset-0 rounded-xl bg-primary" style={{ animation: 'wh-ring 2s ease-out infinite' }} />
                <LogoMark animated className="relative size-10" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">AI Interviewer</p>
                <p className="text-xs text-indigo-200">Senior Backend Engineer · Question 3 of 8</p>
              </div>
              <span className="flex items-center gap-1.5 rounded-full bg-emerald-400/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                <span className="size-1.5 rounded-full bg-emerald-400" style={{ animation: 'wh-ring 1.4s ease-out infinite' }} />
                Live
              </span>
            </div>

            <div className="mt-5 flex h-10 items-center gap-[3px]">
              {BARS.map((h, n) => (
                <span key={n} className="w-1.5 flex-1 origin-center rounded-full bg-gradient-to-t from-indigo-400 to-violet-300" style={{ height: `${h * 100}%`, animation: `wave ${0.9 + (n % 5) * 0.15}s ease-in-out ${n * 0.06}s infinite` }} />
              ))}
            </div>

            <p className="mt-4 text-sm leading-relaxed text-indigo-50/90" style={{ animation: 'wh-type 5s steps(48) 0.6s infinite' }}>
              “I’d make the endpoint idempotent with a request key, so a retry never charges twice.”
            </p>

            <div className="mt-5 space-y-2 rounded-xl bg-black/20 p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-indigo-200">API design &amp; reliability</span>
                <span className="font-semibold tabular-nums">4 / 5</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                <div className="h-full origin-left rounded-full bg-gradient-to-r from-primary to-accent" style={{ ['--to' as string]: 0.8, animation: 'wh-fill 5s ease-out 0.6s infinite' }} />
              </div>
              <p className="flex items-center gap-1.5 text-[11px] text-emerald-300">
                <CheckCircle2 className="size-3" />
                Proof quoted word for word
              </p>
            </div>
          </div>

          <Chip icon={CheckCircle2} className="-top-4 -right-4" delay=".9s">
            Answer saved
          </Chip>
          <Chip icon={Wifi} className="-bottom-5 -left-6" delay="1.3s">
            Reconnected · nothing lost
          </Chip>
        </div>
      </div>

      {/* Rotating product points */}
      <div className="relative mx-auto w-full max-w-md">
        <div key={i} className="flex gap-3" style={{ animation: 'wh-fade-up .5s both' }}>
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-white/10">
            <f.icon aria-hidden className="size-4.5 text-indigo-200" />
          </span>
          <div>
            <p className="text-sm font-medium">{f.title}</p>
            <p className="text-sm text-indigo-200/80">{f.text}</p>
          </div>
        </div>
        <div className="mt-5 flex gap-1.5" aria-hidden>
          {FEATURES.map((_, n) => (
            <span key={n} className={cn('h-1 rounded-full transition-all duration-500', n === i ? 'w-6 bg-white' : 'w-2 bg-white/30')} />
          ))}
        </div>
      </div>
    </aside>
  )
}
