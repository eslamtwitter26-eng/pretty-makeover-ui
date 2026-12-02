import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { parseJournal, journalStats, journalGroup, type JournalReport, type JournalTrade } from "@/lib/journalImport";
const fmt = (v: number | null) => v === null ? "—" : v === Infinity ? "∞" : v.toFixed(2);
const key = (t: JournalTrade) => JSON.stringify([t.sessionId, t.mode]);
const sections: [string, (t: JournalTrade) => string[]][] = [
  ["Symbol", t=>[t.symbol]], ["Direction", t=>[t.direction]], ["Recorded session", t=>[t.marketSession]],
  ["Timeframe", t=>[t.timeframe]], ["Setup", t=>t.setups], ["Recorded mistakes", t=>t.mistakes],
  ["Emotion (self-reported 1–5)", t=>t.emotion===null?[]:[String(t.emotion)]],
  ["Plan adherence", t=>t.plan===null?[]:[t.plan?"Followed plan":"Did not follow plan"]]
];
export function JournalImport({onBack}: {onBack: () => void}) {
  const [report, setReport] = useState<JournalReport|null>(null);
  const [group, setGroup] = useState("");
  const [error, setError] = useState("");
  const [waiting, setWaiting] = useState(false);
  const request = useRef<string|null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>|null>(null);
  const accept = useCallback((value: unknown) => {
    try { const r = parseJournal(value); setReport(r); setGroup(key(r.trades[0])); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Invalid report"); }
  }, []);
  useEffect(() => {
    function receive(e: MessageEvent) {
      if (e.source !== window.parent || window.parent === window || !request.current ||
          e.data?.type !== "EG_JOURNAL_RESPONSE_V1" || e.data?.requestId !== request.current) return;
      request.current = null;
      if (timer.current) clearTimeout(timer.current);
      setWaiting(false);
      if (!e.data.payload) { setError("Open Pro Analyser from the Journal export button, or import a JSON file."); return; }
      accept(e.data.payload);
    }
    window.addEventListener("message", receive);
    return () => { window.removeEventListener("message", receive); request.current = null; if (timer.current) clearTimeout(timer.current); };
  }, [accept]);
  function ask() {
    if (window.parent === window) {setError("Open from the Scanner Journal, or select a JSON file."); return;}
    if (request.current) return;
    setError(""); setWaiting(true);
    request.current = crypto.randomUUID();
    // The parent may be a local file (opaque origin). Only a nonce is sent, never trade data.
    window.parent.postMessage({type:"EG_JOURNAL_REQUEST_V1", requestId:request.current}, "*");
    timer.current = setTimeout(()=>{request.current=null;setWaiting(false);setError("No response from Scanner. Use JSON import instead.");}, 5000);
  }
  const groups = useMemo(()=>report?Array.from(new Map(report.trades.map(t=>[key(t), t.sessionName+" — "+(t.mode==="replay"?"Replay":"Journal / unverified")]))):[],[report]);
  const trades = useMemo(()=>report?.trades.filter(t=>key(t)===group)||[],[report,group]);
  const stats = useMemo(()=>journalStats(trades),[trades]);
  const summaries = useMemo(()=>sections.map(([label,fn])=>({label,rows:journalGroup(trades,fn).slice(0,100)})),[trades]);
  return <main className="min-h-screen bg-background text-foreground" dir="ltr">
    <section className="mx-auto max-w-5xl space-y-4 px-6 py-12">
      <button type="button" onClick={onBack} className="rounded-lg border px-4 py-2 text-sm">← MetaTrader / Demo</button>
      <div className="rounded-xl border border-primary/30 bg-card p-5 space-y-3">
        <h1 className="text-xl font-bold">EG-Finance Journal · R Analysis</h1>
        <p className="text-sm text-muted-foreground">Import a Journal snapshot separately from MetaTrader. R measures price return relative to stop distance before unknown fees. No currency, balance, lots or monetary drawdown is inferred.</p>
        <div className="flex flex-wrap gap-3">
          <label className="cursor-pointer rounded-lg border px-4 py-2">Import Journal JSON
            <input type="file" disabled={waiting} accept=".json,application/json" className="sr-only" onChange={async e=>{
              const file=e.target.files?.[0]; e.target.value=""; if(!file)return;
              try { if(file.size>25*1024*1024)throw new Error("File exceeds 25 MB");accept(JSON.parse(await file.text())); }
              catch(err){setError(err instanceof Error?err.message:"Invalid file");}
            }}/>
          </label>
          <button type="button" disabled={waiting} onClick={ask} className="rounded-lg border border-primary px-4 py-2 disabled:opacity-50">{waiting?"Importing…":"Import from Scanner"}</button>
          {report&&<button type="button" disabled={waiting} className="rounded-lg border px-4 py-2" onClick={()=>{setReport(null);setError("");}}>Clear Journal</button>}
        </div>
        {error&&<p role="alert" className="text-sm text-red-400">{error}</p>}
      </div>
      {report&&<>
        <div className="rounded-xl border p-4 space-y-2">
          <p>Imported: {report.trades.length} / {report.selectedCount} selected records · excluded: {report.omitted.open} open, {report.omitted.incomplete} incomplete, {report.omitted.duplicate} duplicate</p>
          <label>Analyse one session and mode: <select className="rounded border bg-background p-2" value={group} onChange={e=>setGroup(e.target.value)}>{groups.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
          <p className="text-xs text-muted-foreground">Repeated imports replace the snapshot. Journal records are not verified broker executions. Recording timestamps are not guaranteed execution times.</p>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {Object.entries({"Trades":stats.n,"Wins":stats.wins,"Losses":stats.losses,"Break-even":stats.be,"Win rate":fmt(stats.winRate)+"%","Total R":fmt(stats.net),"Expectancy (R)":fmt(stats.expectancy),"Profit factor (R)":fmt(stats.pf),"Closed-trade drawdown (R)":fmt(stats.dd),"Longest loss streak":stats.maxLossStreak??"—","Plan adherence":stats.adherence===null?"—":fmt(stats.adherence)+"%"}).map(([label,value])=>
            <div className="rounded-xl border bg-card p-3" key={label}><p className="text-xs text-muted-foreground">{label}</p><strong className="text-xl">{value}</strong></div>
          )}
        </div>
        <div className="rounded-xl border p-4">
          <h2 className="font-bold">Cumulative R (closed trades)</h2>
          {stats.curve?(()=>{
            const curve=stats.curve;
            const lo=curve.reduce((a,b)=>Math.min(a,b),0),hi=curve.reduce((a,b)=>Math.max(a,b),0);
            const step=Math.max(1,Math.ceil(curve.length/1000));
            const points=curve.map((v,i)=>i%step===0||i===curve.length-1?String(10+580*i/Math.max(1,curve.length-1))+","+String(145-130*(v-lo)/(hi-lo||1)):"").filter(Boolean).join(" ");
            return <svg className="w-full" viewBox="0 0 600 160" role="img" aria-label="Cumulative R curve"><line x1="10" x2="590" y1={145-130*(0-lo)/(hi-lo||1)} y2={145-130*(0-lo)/(hi-lo||1)} stroke="currentColor" opacity=".3"/><polyline points={points} fill="none" stroke="#60a5fa" strokeWidth="2"/></svg>;
          })():<p>Unavailable: missing or invalid chronology.</p>}
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {summaries.map(({label,rows})=><div className="overflow-auto rounded-xl border p-4" key={label}><h2 className="font-bold">{label}</h2><table className="w-full text-sm"><thead><tr><th className="text-left">Group</th><th>Trades</th><th>Win %</th><th>Total R</th></tr></thead><tbody>{rows.map(g=><tr key={g.name}><td>{g.name}</td><td className="text-center">{g.n}</td><td className="text-center">{fmt(g.winRate)}</td><td className="text-center">{fmt(g.net)}</td></tr>)}</tbody></table></div>)}
        </div>
        <p className="text-xs text-muted-foreground">Multi-tag groups may overlap. Tables show up to 100 groups. Break-even counts use ±0.05 R; profit factor uses all positive and negative R. Psychology categories are recorded self-reports. Cash-based metrics, AI coach, simulation and original weekly report remain in MetaTrader mode.</p>
      </>}
    </section>
  </main>;
}
