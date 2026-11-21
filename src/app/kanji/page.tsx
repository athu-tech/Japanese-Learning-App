"use client";

import { useCallback, useEffect, useState } from "react";
import { EditorialHeading } from "../components/editorial";

type KanjiEntry = { id: number; character: string; meaning: string; onyomi: string | null; kunyomi: string | null; example: string | null; example_meaning: string | null };
type Rating = "Again" | "Hard" | "Good" | "Very good";
const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5000";
const LIMIT_KEY = "dailyStudyLimits";
function readLimit() { try { const value = JSON.parse(localStorage.getItem(LIMIT_KEY) ?? "{}"); return Number.isInteger(value.kanji) ? value.kanji : 5; } catch { return 5; } }

export default function KanjiPage() {
  const [level, setLevel] = useState<"N5" | "N4" | "N3">("N5");
  const [queue, setQueue] = useState<(KanjiEntry & { studyType: "due" | "new" })[]>([]);
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<{dailyNewKanjiLimit:number;newKanjiStudiedToday:number;newKanjiRemaining:number}|null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError("");
    setQueue([]); setProgress(null); setIndex(0); setRevealed(false);
    try {
      const response = await fetch(`${API_URL}/api/kanji/study?level=${level}&limit=${readLimit()}`, { signal });
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (signal?.aborted) return;
      setQueue([...data.dueCards.map((card: KanjiEntry) => ({...card, studyType:"due" as const})), ...data.newCards.map((card: KanjiEntry) => ({...card, studyType:"new" as const}))]);
      setProgress(data.dailyProgress); setIndex(0); setRevealed(false);
    } catch (loadError) { if (loadError instanceof Error && loadError.name === "AbortError") return; setError("Couldn’t load kanji. Check that the backend is running and the kanji review migration has been applied."); }
    finally { if (!signal?.aborted) setLoading(false); }
  }, [level]);
  useEffect(() => { const controller=new AbortController(); const timeout=window.setTimeout(()=>void load(controller.signal),0); return ()=>{window.clearTimeout(timeout);controller.abort();}; }, [load]);
  async function rate(rating: Rating) {
    const card = queue[index]; if (!card || saving) return;
    setSaving(true); setError("");
    try {
      const response = await fetch(`${API_URL}/api/kanji/reviews`, {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({kanjiId:card.id,rating,dailyNewKanjiLimit:readLimit()})});
      if (!response.ok) { const result=await response.json().catch(()=>null); throw new Error(result?.error ?? "Couldn’t save this review."); }
      const result=await response.json(); setProgress(result.dailyProgress); setIndex(index+1); setRevealed(false);
    } catch (err) { setError(err instanceof Error ? err.message : "Couldn’t save this review."); }
    finally { setSaving(false); }
  }

  if (loading) return <main className="page-shell"><p className="loading-state">Loading kanji...</p></main>;
  const card=queue[index];
  return <main className="page-shell study-shell">
    <EditorialHeading eyebrow="Daily practice · spaced repetition" title="Kanji" description="Due reviews come first. Rate each character to schedule its next review." />
    <label className="flex items-center gap-3 font-medium">JLPT Level<select value={level} onChange={e=>setLevel(e.target.value as "N5"|"N4"|"N3")} className="rounded-lg border bg-background px-3 py-2"><option>N5</option><option>N4</option><option>N3</option></select></label>
    {progress && <p className="rounded-xl bg-gray-50 p-4 text-sm">New kanji today: {progress.newKanjiStudiedToday} / {progress.dailyNewKanjiLimit} · {progress.newKanjiRemaining} remaining. Due reviews do not use this allowance.</p>}
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {!card ? <section className="surface-panel space-y-3 text-center"><h2 className="text-2xl font-bold">{queue.length ? "You’re all caught up for today!" : `No ${level} kanji content yet.`}</h2><p className="text-gray-500">{queue.length ? "There are no due reviews or new characters left within today’s allowance." : "Choose another level or add kanji content to get started."}</p></section> : <>
      <div className="flex justify-between text-sm text-gray-500"><span>Card {index+1} of {queue.length}</span><span>{card.studyType === "due" ? "Due review" : "New kanji"}</span></div>
      <div className="study-progress" role="progressbar" aria-label="Study session progress" aria-valuenow={index+1} aria-valuemin={0} aria-valuemax={queue.length}><div style={{width:`${((index+1)/queue.length)*100}%`}}/></div>
      <section className="surface-panel space-y-6"><div className="study-prompt"><h2 lang="ja">{card.character}</h2></div>
        {!revealed ? <button className="w-full rounded-lg bg-red-700 px-4 py-3 font-semibold text-white hover:bg-red-800" onClick={()=>setRevealed(true)}>Reveal answer</button> : <div className="study-answer space-y-5"><div className="rounded-lg bg-gray-100 p-5"><p className="text-xl font-semibold">{card.meaning}</p><p className="mt-3 text-sm"><span className="text-gray-500">On’yomi: </span>{card.onyomi || "—"}</p><p className="mt-1 text-sm"><span className="text-gray-500">Kun’yomi: </span>{card.kunyomi || "—"}</p>{card.example && <div className="mt-4 border-t pt-4"><p className="text-xl" lang="ja">{card.example}</p>{card.example_meaning && <p className="mt-1 text-sm text-gray-600">{card.example_meaning}</p>}</div>}</div><p className="text-center text-sm text-gray-500">How well did you remember this kanji?</p><div className="rating-grid grid grid-cols-2 gap-3 sm:grid-cols-4">{(["Again","Hard","Good","Very good"] as const).map(r=><button key={r} disabled={saving} onClick={()=>void rate(r)} className={`rating-${r === "Very good" ? "easy" : r.toLowerCase()} rounded-lg border px-4 py-3 font-medium disabled:opacity-50`}>{saving?"Saving...":r}</button>)}</div></div>}
      </section>
    </>}
  </main>;
}
