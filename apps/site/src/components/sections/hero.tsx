import { Github, Star } from "lucide-react";
import { DitherHills } from "@/components/effects/dither-hills";
import { ImagesBadge } from "@/components/ui/images-badge";
import { REPO_URL } from "@/lib/site";
import { PROVIDER_TILES } from "@/lib/tiles";
import { AppWindow } from "./app-window";
import { DownloadButton } from "./download-button";

export function Hero() {
  return (
    <section id="top" className="relative isolate overflow-hidden pt-32 sm:pt-40">
      {/* Night ridges sit behind the app window, Northwall-style, and fade into the page above. */}
      <div className="absolute inset-x-0 bottom-0 -z-10 h-[78%] [mask-image:linear-gradient(to_bottom,transparent,transparent_12%,black_45%,black_82%,transparent)]">
        <DitherHills />
      </div>
      <div className="dot-grid absolute inset-0 -z-20 [mask-image:radial-gradient(ellipse_at_top,black,transparent_70%)]" />

      <div className="mx-auto max-w-6xl px-4 text-center">
        <a
          href={REPO_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex animate-rise items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] py-1 pl-1 pr-3 text-[13px] text-muted-foreground transition-colors hover:border-white/20 hover:text-foreground"
        >
          <span className="rounded-full bg-highlight px-2 py-0.5 font-mono text-[10.5px] font-semibold uppercase tracking-wider text-[#15112b]">Alpha</span>
          Free and open source, MIT licensed
        </a>

        <h1 className="mx-auto mt-7 max-w-4xl animate-rise font-display text-[44px] font-bold leading-[0.98] tracking-[-0.035em] text-balance [animation-delay:80ms] sm:text-7xl md:text-[88px]">
          Your university life, <span className="marker text-[#15112b]">understood.</span>
        </h1>

        <p className="mx-auto mt-6 max-w-2xl animate-rise text-[17px] leading-relaxed text-muted-foreground text-pretty [animation-delay:160ms] sm:text-lg">
          Hayzen signs in to your university once and brings your courses, grades, timetable, exams and degree audit
          onto your laptop. Then the AI you already use can help you plan around them.
        </p>

        <div className="mt-9 flex animate-rise flex-col items-center justify-center gap-3 [animation-delay:240ms] sm:flex-row">
          <DownloadButton />
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="btn-ghost">
            <Github className="size-4" aria-hidden />
            Star on GitHub
            <Star className="size-3.5 opacity-60" aria-hidden />
          </a>
        </div>

        <div className="mt-8 flex animate-rise justify-center [animation-delay:320ms]">
          <ImagesBadge images={PROVIDER_TILES} maxVisible={3} revealCount={3} label="Works with the AI you already use" size="sm" />
        </div>
      </div>

      <div className="relative mx-auto mt-16 max-w-6xl animate-rise px-4 pb-24 [animation-delay:420ms] sm:mt-20 sm:pb-32">
        <div className="pointer-events-none absolute inset-x-10 top-10 -z-10 h-2/3 rounded-full bg-highlight-deep/25 blur-[90px]" />
        <AppWindow />
      </div>
    </section>
  );
}
