import type { ReactNode } from "react";
import { Plus } from "lucide-react";
import { SECURITY_URL } from "@/lib/site";

const QA: { q: string; a: ReactNode }[] = [
  {
    q: "Is it really free?",
    a: "Yes. Hayzen is 100% free, MIT-licensed open source, and runs local-first on your computer with no paid tier. If you use a cloud AI, that provider's normal pricing applies. Use a subscription you already have, or run Ollama for free and fully offline.",
  },
  {
    q: "Does my university have to approve it?",
    a: "No. One click opens your university's normal sign-in page on your own laptop and syncs what you can already see as a student—Brightspace courses, grades, and files, Banner SIS timetables, exams, and CGPA, plus uAchieve degree audits. Companion Lab and Tutorial shells are merged into their parent course automatically.",
  },
  {
    q: "Where does my data go?",
    a: "Into a local SQLite database on your laptop. The only data that leaves it is what you send to the AI provider you pick when you ask a question. Choose Ollama and nothing leaves your computer at all.",
  },
  {
    q: "Does Hayzen see my password?",
    a: (
      <>
        No. You type it into your university's own page inside an isolated browser session. Hayzen checks whether a
        live session cookie exists without ever exposing raw cookies to the UI or AI, and stores API keys encrypted in
        your operating system's keychain. The details are in{" "}
        <a href={SECURITY_URL} className="text-foreground underline decoration-white/25 underline-offset-4">
          SECURITY.md
        </a>
        .
      </>
    ),
  },
  {
    q: "Can I read slides and make flashcards inside Hayzen?",
    a: "Yes. Open the resizable Side View alongside your chat to read PDF, PPTX, DOCX, and Markdown course materials, search across them with local BM25 full-text search, save semantic highlights, review FSRS spaced-repetition flashcards, or drag any file straight into chat as an AI context chip.",
  },
  {
    q: "Does it work on iPad or my phone?",
    a: "Hayzen runs on your laptop and includes a zero-App-Store iPad companion over local Wi-Fi. Scan the pairing QR code from Settings, open it in Safari, and tap Share → Add to Home Screen for live Apple Pencil ink and Follow-Me page sync—no Mac or Apple Developer account required. A phone app comes later.",
  },
  {
    q: "Can the AI change my grades or submit things?",
    a: "No. The AI can read your semester and suggest changes. A suggestion only takes effect after you approve it in your Inbox, and you can undo it.",
  },
  {
    q: "My university isn't supported. What now?",
    a: "Request it with the form above, or add it yourself. Schools on Brightspace or Banner are mostly a config file.",
  },
];

export function Faq() {
  return (
    <section id="faq" className="mx-auto max-w-3xl scroll-mt-24 px-4 py-24 sm:py-32">
      <p className="eyebrow text-center">FAQ</p>
      <h2 className="mt-3 text-center font-display text-4xl font-bold tracking-[-0.03em] sm:text-5xl">Questions students ask</h2>
      <div className="mt-12 divide-y divide-white/[0.07] border-y border-white/[0.07]">
        {QA.map(({ q, a }) => (
          <details key={q} className="group py-1">
            <summary className="flex cursor-pointer list-none items-center gap-4 py-4 text-[17px] font-medium [&::-webkit-details-marker]:hidden">
              {q}
              <Plus className="ml-auto size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-45" aria-hidden />
            </summary>
            <div className="pb-5 pr-8 text-[15.5px] leading-relaxed text-muted-foreground">{a}</div>
          </details>
        ))}
      </div>
    </section>
  );
}
