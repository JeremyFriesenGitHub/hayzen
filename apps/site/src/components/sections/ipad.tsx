import ipad from "@/assets/shots/ipad.webp";
import phone from "@/assets/shots/phone.webp";

const HIGHLIGHTS = [
  {
    k: "Write on lectures",
    v: "Apple Pencil ink on synced PDFs, plus lined, grid, dotted, or blank notebooks organized by class.",
  },
  {
    k: "Follow mode",
    v: "Turn on Follow on desktop to stay synced to the exact slide your iPad is on, or open desktop slides on iPad in one tap.",
  },
  {
    k: "Works offline",
    v: "Pin PDFs and notebooks, review FSRS flashcards with your laptop shut, and sync drafts back automatically when it's on again.",
  },
  {
    k: "Encrypted pairing",
    v: "Scan a 5-minute pairing QR code and add Hayzen to your Home Screen. Scoped study access only, never keys or university cookies.",
  },
] as const;

export function Ipad() {
  return (
    <section id="ipad" className="paper-band section-pad border-t-[1.5px] border-border">
      <div className="wrap">
        <div className="grid gap-12 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-5">
            <p className="eyebrow">iPad &amp; phone companion</p>
            <h2 className="poster mt-3 text-[clamp(2.25rem,1.4rem+3.2vw,4.1rem)]">
              On your laptop, and in your backpack.
            </h2>
            <p className="mt-5 text-[16px] leading-relaxed text-muted-foreground">
              Pair an iPad or phone directly to your desktop with the free Tailscale app, at home or
              off campus. No Hayzen account, no sync subscription, and full offline study support.
            </p>

            <dl className="mt-9 divide-y border-y border-border">
              {HIGHLIGHTS.map((item) => (
                <div key={item.k} className="py-4">
                  <dt className="font-display text-[17px] font-bold tracking-[-0.02em] text-foreground">
                    {item.k}
                  </dt>
                  <dd className="mt-1 text-[14.5px] leading-relaxed text-muted-foreground">
                    {item.v}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="relative lg:col-span-7">
            <img
              src={ipad}
              width={1366}
              height={1024}
              alt="Hayzen iPad companion showing a lecture PDF beside handwritten Apple Pencil notes."
              className="shot w-[92%]"
            />
            <img
              src={phone}
              width={430}
              height={932}
              alt="Hayzen phone companion showing Today agenda and flashcard reviews."
              className="shot absolute -bottom-6 right-0 w-[28%] min-w-[116px] max-w-[200px] border-border-strong shadow-2xl"
            />
          </div>
        </div>
      </div>
    </section>
  );
}
