import { useEffect, useState } from "react";
import { Github, Menu, X } from "lucide-react";
import { REPO_URL } from "@/lib/site";
import { cn } from "@/lib/utils";

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <svg viewBox="0 0 24 24" className="size-5" aria-hidden>
        <path d="M12 1.5c.7 5.6 3.9 8.8 9.5 10.5-5.6 1.7-8.8 4.9-9.5 10.5C11.3 16.9 8.1 13.7 2.5 12 8.1 10.3 11.3 7.1 12 1.5Z" fill="var(--color-highlight)" />
      </svg>
      <span className="font-display text-[19px] font-bold tracking-[-0.02em]">hayzen</span>
    </span>
  );
}

const LINKS = [
  { href: "#how", label: "How it works" },
  { href: "#features", label: "Features" },
  { href: "#universities", label: "Universities" },
  { href: "#themes", label: "Themes" },
  { href: "#feedback", label: "Feedback" },
  { href: "#faq", label: "FAQ" },
];

export function Nav() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header className="fixed inset-x-0 top-0 z-50 px-4 pt-3 sm:pt-4">
      <nav
        aria-label="Main"
        className={cn(
          "mx-auto flex h-14 max-w-6xl items-center justify-between rounded-full border px-3 pl-5 transition-all duration-300",
          scrolled || open
            ? "border-white/10 bg-[#0d0d10]/80 shadow-[0_10px_40px_-12px_rgba(0,0,0,0.7)] backdrop-blur-xl"
            : "border-transparent bg-transparent",
        )}
      >
        <a href="#top" aria-label="Hayzen home">
          <Logo />
        </a>
        <ul className="hidden items-center gap-1 md:flex">
          {LINKS.map((l) => (
            <li key={l.href}>
              <a href={l.href} className="rounded-full px-3.5 py-2 text-sm text-muted-foreground transition-colors hover:text-foreground">
                {l.label}
              </a>
            </li>
          ))}
        </ul>
        <div className="flex items-center gap-2">
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="hidden h-9 items-center gap-2 rounded-full px-3 text-sm text-muted-foreground transition-colors hover:text-foreground sm:inline-flex">
            <Github className="size-4" aria-hidden />
            GitHub
          </a>
          <a href="#download" className="inline-flex h-9 items-center rounded-full bg-foreground px-4 text-sm font-medium text-background transition-colors hover:bg-white">
            Download
          </a>
          <button
            type="button"
            className="inline-flex size-9 items-center justify-center rounded-full text-muted-foreground hover:text-foreground md:hidden"
            aria-expanded={open}
            aria-label={open ? "Close menu" : "Open menu"}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </div>
      </nav>
      {open && (
        <div className="mx-auto mt-2 max-w-6xl rounded-3xl border border-white/10 bg-[#0d0d10]/95 p-3 backdrop-blur-xl md:hidden">
          {LINKS.map((l) => (
            <a key={l.href} href={l.href} onClick={() => setOpen(false)} className="block rounded-2xl px-4 py-3 text-[15px] text-foreground/90 hover:bg-white/5">
              {l.label}
            </a>
          ))}
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-2xl px-4 py-3 text-[15px] text-foreground/90 hover:bg-white/5">
            <Github className="size-4" aria-hidden /> GitHub
          </a>
        </div>
      )}
    </header>
  );
}
