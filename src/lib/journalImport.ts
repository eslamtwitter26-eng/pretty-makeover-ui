export interface JournalTrade {
  id: string; sessionId: string; sessionName: string; mode: "replay" | "journal-unverified";
  symbol: string; direction: "buy" | "sell"; entry: number; stop: number; exit: number; r: number;
  openTime: number | null; closeTime: number | null; timeframe: string; marketSession: string;
  setups: string[]; mistakes: string[]; plan: boolean | null; emotion: number | null; quality: number | null;
}
export interface JournalReport {
  trades: JournalTrade[]; selectedCount: number;
  omitted: { open: number; incomplete: number; duplicate: number };
}
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const str = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 1000;
const strings = (v: unknown): string[] => Array.isArray(v) ? v.filter(str).slice(0, 100) : [];
const count = (v: unknown): v is number => finite(v) && Number.isSafeInteger(v) && v >= 0;
const date = (v: unknown): v is number => finite(v) && v > 0 && v <= 8640000000000000;
function obj(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("Invalid journal object");
  return v as Record<string, unknown>;
}
export function parseJournal(input: unknown): JournalReport {
  const p = obj(input);
  if (p.schema !== "egfinance.journal.trades" || p.version !== 1 || p.unit !== "R" || !Array.isArray(p.trades) || !p.trades.length || p.trades.length > 50000) throw new Error("Invalid or empty EG-Finance Journal report");
  const omitted = obj(p.omitted);
  if (!count(p.selectedCount) || !count(omitted.open) || !count(omitted.incomplete) || !count(omitted.duplicate) || p.selectedCount !== p.trades.length + omitted.open + omitted.incomplete + omitted.duplicate) throw new Error("Invalid trade counts");
  const ids = new Set<string>();
  const trades = p.trades.map((raw: unknown): JournalTrade => {
    const t = obj(raw);
    if (!str(t.id) || ids.has(t.id) || !str(t.sessionId) || !str(t.symbol) || (t.direction !== "buy" && t.direction !== "sell") || (t.mode !== "replay" && t.mode !== "journal-unverified") || !finite(t.entry) || !finite(t.stop) || !finite(t.exit) || !finite(t.r)) throw new Error("Invalid or duplicate journal trade");
    const dir = t.direction === "buy" ? 1 : -1;
    if ((t.entry - t.stop) * dir <= 0) throw new Error("Invalid stop");
    const r = dir * (t.exit - t.entry) / Math.abs(t.entry - t.stop);
    if (!finite(r) || Math.abs(r - t.r) > 1e-6 * Math.max(1, Math.abs(r))) throw new Error("Invalid R result");
    ids.add(t.id);
    const validTimes = date(t.openTime) && date(t.closeTime) && t.closeTime >= t.openTime;
    return { id: t.id, sessionId: t.sessionId, sessionName: str(t.sessionName) ? t.sessionName : t.sessionId,
      mode: t.mode, symbol: t.symbol, direction: t.direction, entry: t.entry, stop: t.stop, exit: t.exit, r,
      openTime: validTimes ? t.openTime as number : null, closeTime: validTimes ? t.closeTime as number : null,
      timeframe: str(t.timeframe) ? t.timeframe : "Unknown", marketSession: str(t.marketSession) ? t.marketSession : "Unknown",
      setups: strings(t.setups), mistakes: strings(t.mistakes), plan: typeof t.plan === "boolean" ? t.plan : null,
      emotion: finite(t.emotion) && t.emotion >= 1 && t.emotion <= 5 ? t.emotion : null, quality: finite(t.quality) ? t.quality : null };
  });
  return { trades, selectedCount: p.selectedCount, omitted: { open: omitted.open, incomplete: omitted.incomplete, duplicate: omitted.duplicate } };
}
export function journalStats(trades: JournalTrade[]) {
  let wins = 0, losses = 0, net = 0, gain = 0, loss = 0, peak = 0, dd = 0, streak = 0, maxLossStreak = 0;
  const chronological = trades.every(t => t.closeTime !== null);
  const ordered = chronological ? [...trades].sort((a,b) => a.closeTime! - b.closeTime!) : trades;
  const curve = [0];
  for (const t of ordered) {
    net += t.r;
    if (t.r > .05) { wins++; streak = 0; }
    else if (t.r < -.05) { losses++; streak++; maxLossStreak = Math.max(maxLossStreak, streak); }
    else streak = 0;
    if (t.r > 0) gain += t.r; else loss -= t.r;
    peak = Math.max(peak, net); dd = Math.max(dd, peak - net); curve.push(net);
  }
  const rated = trades.filter(t => t.plan !== null);
  return { n: trades.length, wins, losses, be: trades.length-wins-losses, net,
    winRate: trades.length ? 100*wins/trades.length : 0, expectancy: trades.length ? net/trades.length : 0,
    pf: loss ? gain/loss : gain ? Infinity : null, dd: chronological ? dd : null,
    maxLossStreak: chronological ? maxLossStreak : null, curve: chronological ? curve : null,
    adherence: rated.length ? 100*rated.filter(t=>t.plan).length/rated.length : null };
}
export function journalGroup(trades: JournalTrade[], keys: (t: JournalTrade) => string[]) {
  const groups = new Map<string, JournalTrade[]>();
  for (const t of trades) for (const key of new Set(keys(t))) {
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(t);
  }
  return Array.from(groups, ([name, rows]) => ({name, ...journalStats(rows)})).sort((a,b)=>b.n-a.n);
}
