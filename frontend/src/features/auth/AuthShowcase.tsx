import { ShieldCheck, Sparkles } from 'lucide-react'
import { SpeakingWave } from '@/components/feedback/SpeakingWave'
import { LogoMark, Wordmark } from '@/components/layout/Logo'

/**
 * Left half of the sign-in and sign-up screens: brand, one calm animated card
 * of a live interview (voice + transcript) and a single rotating product point.
 * Decorative only — hidden from screen readers except the text.
 */
export function AuthShowcase({ mode }: { mode: 'signin' | 'register' | 'other' }) {
  return (
    <aside className="relative hidden overflow-hidden bg-gradient-brand text-white lg:flex lg:w-[52%] lg:flex-col lg:px-12 lg:py-10 xl:px-16 xl:py-12">
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute -top-32 right-[-10%] size-[34rem] rounded-full bg-[radial-gradient(circle,rgb(0_0_0/0.22),transparent_65%)]" />
        <div className="absolute bottom-[-20%] left-[-15%] size-[36rem] rounded-full bg-[radial-gradient(circle,rgb(0_0_0/0.28),transparent_65%)]" />
        <svg className="absolute inset-0 size-full" viewBox="0 0 800 900" preserveAspectRatio="none" fill="none">
          <path d="M-40 880 C 220 760, 420 820, 840 640" stroke="rgb(0 0 0 / 0.28)" strokeWidth="1.5" />
          <path d="M-40 920 C 260 800, 480 860, 840 700" stroke="rgb(120 120 120 / 0.16)" strokeWidth="1" />
          <path d="M520 -40 C 640 120, 700 260, 840 320" stroke="rgb(0 0 0 / 0.18)" strokeWidth="1.2" />
        </svg>
        <svg className="absolute top-0 right-0 h-full w-24" viewBox="0 0 100 900" preserveAspectRatio="none">
          <path d="M100 0 L60 0 C 20 220, 20 680, 60 900 L100 900 Z" fill="var(--color-canvas)" />
        </svg>
      </div>

      <div className="relative flex items-center justify-between gap-4 pr-16">
        <div className="flex items-center">
          <LogoMark className="size-11 sm:size-12" />
          <div className="ml-2.5 leading-tight">
            <Wordmark tone="inverse" className="block text-lg" />
            <span className="text-[11px] text-white/70">for companies</span>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-white/85 backdrop-blur">
          <ShieldCheck aria-hidden className="size-3.5 text-soft-blue" />
          Built for hiring teams
        </span>
      </div>

      <div className="relative my-auto w-full max-w-xl pr-16">
        <span className="inline-flex items-center gap-2 rounded-full border border-accent-blue/40 bg-accent-blue/10 px-3.5 py-1.5 text-sm font-medium text-soft-blue" style={{ animation: 'wh-fade-up .6s both' }}>
          <Sparkles aria-hidden className="size-4" />
          AI-Powered Interview Platform
        </span>
        <h2 className="mt-6 text-[2.6rem] leading-[1.08] font-extrabold tracking-tight xl:text-[3rem]" style={{ animation: 'wh-fade-up .7s .05s both' }}>
          {mode === 'register' ? (
            <>
              Interview every candidate.
              <br />
              <span className="text-gradient-highlight">Hire with confidence.</span>
            </>
          ) : (
            <>
              Interview. Evaluate.
              <br />
              <span className="text-gradient-highlight">Hire confidently.</span>
            </>
          )}
        </h2>
        <p className="mt-5 max-w-md text-[17px] leading-relaxed text-white/75" style={{ animation: 'wh-fade-up .7s .1s both' }}>
          Structured AI interviews and evidence-based evaluations. Your team makes the final decision.
        </p>

        <div aria-hidden className="mt-10 max-w-md rounded-xl border border-white/12 bg-white/[0.06] p-5 shadow-[0_20px_50px_rgb(5_12_28/0.35)] backdrop-blur-xl" style={{ animation: 'wh-fade-up .8s .2s both' }}>
          <div className="flex items-center gap-3">
            <span className="flex size-11 items-center justify-center rounded-lg bg-gradient-primary shadow-[0_6px_16px_rgb(0_0_0/0.4)]">
              <LogoMark className="size-7" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold">HIRENZO Interviewer</p>
              <p className="text-xs text-white/65">Real-time interview simulation</p>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-live-soft px-2.5 py-1 text-xs font-semibold text-live-ink">
              <span className="size-1.5 rounded-full bg-live" />
              Live
            </span>
          </div>

          <div className="mt-6 h-12">
            <SpeakingWave />
          </div>

          <p className="mt-4 text-[15px] leading-relaxed text-white/85 italic">“Tell me about a time you handled a challenging situation at work.”</p>
        </div>
      </div>

    </aside>
  )
}

export function AuthBrandBar({ mode }: { mode: 'signin' | 'register' | 'other' }) {
  return (
    <div className="relative overflow-hidden bg-gradient-brand px-5 pt-6 pb-8 text-white lg:hidden">
      <div aria-hidden className="pointer-events-none absolute -top-16 -right-10 size-56 rounded-full bg-[radial-gradient(circle,rgb(0_0_0/0.28),transparent_65%)]" />
      <div className="relative flex items-center">
        <LogoMark className="size-11" />
        <span className="sr-only">HIRENZO by Hire Target</span>
      </div>
      <p className="relative mt-5 text-2xl leading-tight font-extrabold tracking-tight">
        {mode === 'register' ? (
          <>Interview every candidate. <span className="text-gradient-highlight">Hire confidently.</span></>
        ) : (
          <>Interview. Evaluate. <span className="text-gradient-highlight">Hire confidently.</span></>
        )}
      </p>
      <p className="relative mt-1.5 text-sm text-white/70">Structured AI interviews and evidence-based evaluations.</p>
    </div>
  )
}
