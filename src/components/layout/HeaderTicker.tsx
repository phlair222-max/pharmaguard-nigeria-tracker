import { useMemo } from "react";
import { Activity, ShieldAlert, HeartPulse, TrendingUp } from "lucide-react";
import { useBranchProducts, useBranchSales, productSellValue } from "@/lib/store"; // STEP 37d-3b: the chosen branch; STEP 37d-5b: + productSellValue
import { NGN, num, daysUntil } from "@/lib/format";

const REGULATORY = [
  "PCN requires every premise to retain a valid practice license — confirm yours is current.",
  "NAFDAC registration numbers must be verified before stocking new products.",
  "The Poisons Register must be updated at point of dispensing, not after.",
  "Controlled substances require dispenser ID and prescriber reference at every sale.",
  "PCN inspections can be unannounced — an audit-ready register is a calm pharmacist's best friend.",
  "Expired stock must be quarantined and disposed of per NAFDAC guidelines, never resold.",
  "Annual premises renewal lapses are a leading cause of PCN sanctions — mark your calendar.",
];

const HEALTH_FACTS = [
  "Did you know? The human heart beats about 100,000 times a day.",
  "Did you know? Honey never spoils — archaeologists have found 3,000-year-old honey still edible.",
  "Did you know? Your stomach gets an entirely new lining every 3–4 days.",
  "Did you know? A sneeze can travel out of the body at over 150 km/h.",
  "Did you know? The adult human body contains enough iron to make a 3-inch nail.",
  "Did you know? Paracetamol's exact mechanism of action is still not fully understood by science.",
  "Did you know? Aspirin was originally derived from willow bark.",
  "Did you know? The placebo effect can trigger measurable physical changes in the body.",
  "Did you know? Humans shed about 600,000 particles of skin every hour.",
];

const MOTIVATION = [
  "Every dose dispensed correctly is a life trusted to you.",
  "Stock checked today is a stockout avoided tomorrow.",
  "The pharmacies that scale are the ones that track.",
  "Small daily stock checks prevent big monthly losses.",
  "Compliance today saves a crisis tomorrow.",
  "Great pharmacists fill prescriptions. Great pharmacy owners build systems.",
];

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

type TickerItem = { text: string; icon: typeof Activity };

function useTickerItems(): TickerItem[] {
  // STEP 37d-3b: the figures of the branch chosen at the top of the screen
  // ("All branches": the whole pharmacy), like the pages below the ticker
  const products = useBranchProducts();
  const sales = useBranchSales();

  return useMemo(() => {
    const today = new Date().toDateString();
    const salesToday = sales.filter((s) => new Date(s.createdAt).toDateString() === today);
    const stockValue = products.reduce((sum, p) => sum + productSellValue(p), 0); // STEP 37d-5b: at each branch's price
    const lowStock = products.filter((p) => p.quantity <= p.reorderLevel).length;
    // EXPIRY ALERTS (Nov 2026): same rule as the Dashboard — only stock
    // physically on hand (quantity > 0) counts; active and archived alike.
    // Before, zero-quantity items were counted, so the ticker could say
    // "3 products expiring" while the Dashboard correctly said 2.
    const expiringSoon = products.filter((p) => {
      if (!(p.quantity > 0)) return false;
      const d = daysUntil(p.expiry);
      return d >= 0 && d <= 30;
    }).length;
    const controlledCount = products.filter((p) => p.controlled).length;

    const live: TickerItem[] = [
      { text: `${NGN(stockValue)} in stock value currently tracked`, icon: TrendingUp },
      { text: `${num(products.length)} product${products.length === 1 ? "" : "s"} in inventory right now`, icon: Activity },
      { text: `${num(salesToday.length)} sale${salesToday.length === 1 ? "" : "s"} recorded today`, icon: TrendingUp },
    ];
    if (lowStock > 0) live.push({ text: `${num(lowStock)} item${lowStock === 1 ? "" : "s"} flagged for low stock — review today`, icon: ShieldAlert });
    if (expiringSoon > 0) live.push({ text: `${num(expiringSoon)} product${expiringSoon === 1 ? "" : "s"} expiring within 30 days`, icon: ShieldAlert });
    if (controlledCount > 0) live.push({ text: `${num(controlledCount)} controlled drug${controlledCount === 1 ? "" : "s"} under active register`, icon: ShieldAlert });

    const regulatory: TickerItem[] = shuffle(REGULATORY).map((text) => ({ text, icon: ShieldAlert }));
    const facts: TickerItem[] = shuffle(HEALTH_FACTS).map((text) => ({ text, icon: HeartPulse }));
    const motivation: TickerItem[] = shuffle(MOTIVATION).map((text) => ({ text, icon: TrendingUp }));

    const pools = [shuffle(live), regulatory, facts, motivation];
    const merged: TickerItem[] = [];
    let i = 0;
    while (pools.some((p) => p.length > 0)) {
      const pool = pools[i % pools.length];
      if (pool.length) merged.push(pool.shift()!);
      i++;
    }
    return merged;
  }, [products, sales]);
}

function TickerStream({ items }: { items: TickerItem[] }) {
  return (
    <div className="flex w-max items-center whitespace-nowrap">
      {items.map((item, idx) => {
        const Icon = item.icon;
        return (
          <span key={idx} className="flex items-center gap-2 pr-8">
            <Icon className="h-3 w-3 shrink-0 text-primary/60" strokeWidth={2} />
            <span className="text-[12px] font-normal text-muted-foreground/90">{item.text}</span>
            <span className="ml-6 h-[3px] w-[3px] shrink-0 rounded-full bg-border" />
          </span>
        );
      })}
    </div>
  );
}

export default function HeaderTicker() {
  const items = useTickerItems();
  if (!items.length) return null;

  return (
    <div
      className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden rounded-full border border-border/40 bg-muted/20 px-1.5 py-1"
      style={{ maxHeight: "32px" }}
    >
      {/* Live pill — hidden on very small screens to give ticker max space.
          STEP 37d-3b (mobile check): this used "xs:", a screen size the app's
          Tailwind setup does not have, so it did nothing — on a computer the
          bare dot below ALSO showed beside this pill (two pulsing dots). */}
      <div className="hidden shrink-0 items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 sm:flex">
        <span className="relative flex h-1.5 w-1.5">
          <span
            className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-60"
            style={{ animationDuration: "2.2s" }}
          />
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-success" />
        </span>
        <span className="text-[9px] font-semibold uppercase tracking-wider text-success">Live</span>
      </div>

      {/* On small screens (phones) show just the dot, not the word "Live" */}
      <div className="flex shrink-0 items-center pl-0.5 sm:hidden">
        <span className="relative flex h-1.5 w-1.5">
          <span
            className="absolute inline-flex h-full w-full animate-ping rounded-full bg-success opacity-60"
            style={{ animationDuration: "2.2s" }}
          />
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-success" />
        </span>
      </div>

      {/* Scroll track — strictly clipped, never expands vertically */}
      <div className="relative min-w-0 flex-1 overflow-hidden" style={{ height: "20px" }}>
        <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-3 bg-gradient-to-r from-muted/40 to-transparent" />
        <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-6 bg-gradient-to-l from-muted/40 to-transparent" />
        <div
          className="ticker-scroll-track absolute inset-y-0 left-0 flex items-center"
          style={{ width: "max-content" }}
        >
          <TickerStream items={items} />
          <TickerStream items={items} />
        </div>
      </div>

      <style>{`
        @keyframes ticker-move {
          from { transform: translateX(0); }
          to   { transform: translateX(-50%); }
        }

        /* Desktop — comfortable reading speed */
        .ticker-scroll-track {
          animation: ticker-move 160s linear infinite;
          will-change: transform;
        }

        .ticker-scroll-track:hover {
          animation-play-state: paused;
        }

        /* Tablet (641px – 1024px) */
        @media (max-width: 1024px) and (min-width: 641px) {
          .ticker-scroll-track { animation-duration: 180s; }
        }

        /* Mobile (≤640px) — much slower because screen is narrow
           so each word flies past faster at the same pixel speed */
        @media (max-width: 640px) {
          .ticker-scroll-track { animation-duration: 260s; }
        }
      `}</style>
    </div>
  );
}
