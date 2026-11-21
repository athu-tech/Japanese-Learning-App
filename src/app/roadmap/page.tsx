"use client";

import { useState } from "react";
import { EditorialHeading } from "../components/editorial";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5000";
type Category = "vocabulary" | "kanji" | "grammar";
export default function RoadmapPage() {
  const [level, setLevel] = useState<"N5" | "N4" | "N3">("N5");
  const [studyTime, setStudyTime] = useState("1");
  const [targetDate, setTargetDate] = useState("");
  const [roadmap, setRoadmap] = useState<{
    level: string;
    studyTime: string;
    targetDate: string;
    daysAvailable: number;
    weeksAvailable: number;
    focusCategories: ("vocabulary" | "kanji" | "grammar")[];
    priorityQuestionIds: string[];
    assessmentApplied: boolean;
    assessmentScope: string;
    guidance: { week: number; category: Category | null; reason: string; task: string }[];
    vocabularyPerWeek: number;
    kanjiPerWeek: number;
    grammarPerWeek: number;
    weeks: {
      week: number;
      vocabulary: {
        id: number;
        word: string;
        reading: string;
        meaning: string;
      }[];
      kanji: {
        id: number;
        character: string;
        meaning: string;
        onyomi: string;
        kunyomi: string;
      }[];
      grammar: {
        id: number;
        title: string;
        explanation: string;
        example: string;
        meaning: string;
      }[];
    }[];
  } | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selectedWeek, setSelectedWeek] = useState(1);
  const selectedGuidance = roadmap?.guidance.find((item) => item.week === selectedWeek);

  async function generateRoadmap() {
    if (!targetDate || !Number.isFinite(Number(studyTime)) || Number(studyTime) <= 0) {
      setError("Choose a future target date and a study time greater than zero.");
      return;
    }
    setLoading(true);
    setError("");

    try {
      const assessmentResult = (() => { try { return JSON.parse(localStorage.getItem("assessmentResult") ?? "null"); } catch { return null; } })();
      const response = await fetch(`${API_URL}/api/roadmap`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          level,
          studyTime,
          targetDate,
          assessmentResult,
        }),
      });

      if (!response.ok) {
        throw new Error("Failed to generate roadmap");
      }

      const data = await response.json();
      setRoadmap(data);
      setSelectedWeek(1);
    } catch {
      setError("Couldn't generate the roadmap.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="page-shell roadmap-shell">
      <EditorialHeading eyebrow="Plan your study" title="Your Japanese Roadmap" description="A manageable weekly plan, adjusted using your latest N5 assessment where it applies." />

      <div className="roadmap-form surface-panel">
        <div>
          <label className="block font-medium">Target JLPT level</label>

          <select
            value={level}
            onChange={(event) => { setLevel(event.target.value as "N5" | "N4" | "N3"); setRoadmap(null); }}
            className="mt-2 w-full max-w-sm rounded-lg border px-3 py-2"
          >
            <option value="N5">N5</option>
            <option value="N4">N4</option>
            <option value="N3">N3</option>
          </select>
        </div>

        <div>
          <label className="block font-medium">
            Study time per day (hours)
          </label>

          <input
            type="number"
            min="0.5"
            step="0.5"
            value={studyTime}
            onChange={(event) => { setStudyTime(event.target.value); setRoadmap(null); }}
            className="mt-2 block w-full max-w-sm rounded-lg border px-3 py-2"
          />
        </div>

        <div>
          <label className="block font-medium">Target date</label>

          <input
            type="date"
            value={targetDate}
            onChange={(event) => { setTargetDate(event.target.value); setRoadmap(null); }}
            className="mt-2 block w-full max-w-sm rounded-lg border px-3 py-2"
          />
        </div>

        <button
          type="button"
          onClick={generateRoadmap}
          disabled={loading}
          className="button-primary disabled:opacity-60"
        >
          {loading ? "Generating..." : "Generate Roadmap"}
        </button>

        {error && <p role="alert" className="alert-error">{error}</p>}

      {roadmap && (
          <div className="mt-6 rounded-xl border p-5">
            <p>Level: {roadmap.level}</p>
            <p>Study time: {roadmap.studyTime} hours/day</p>
            <p>Target date: {roadmap.targetDate}</p>
            <p>Days available: {roadmap.daysAvailable}</p>
            <p>Weeks available: {roadmap.weeksAvailable}</p>

            {roadmap.assessmentApplied ? (
              <p className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-950">
                <strong>Personalized from your latest N5 check.</strong>{" "}
                {roadmap.focusCategories.length
                  ? `Priority order: ${roadmap.focusCategories.join(" → ")}. Stronger areas stay in the plan for balanced practice.`
                  : "No weak categories were found, so the plan keeps a balanced practice mix."}
              </p>
            ) : (
              <p className="mt-4 rounded-lg bg-gray-50 p-4 text-sm text-gray-700">
                {roadmap.assessmentScope.includes("not applied") && level !== "N5"
                  ? `${roadmap.assessmentScope} This plan stays balanced until you have a level-specific assessment.`
                  : "No valid N5 assessment is saved yet. This plan uses a balanced study order; take the N5 assessment to personalize future plans."}
              </p>
            )}

            <div className="mt-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-xl font-bold">Weekly Roadmap</h2>
                <div className="flex gap-2 overflow-x-auto" role="tablist" aria-label="Roadmap week">
                  {roadmap.weeks.map((week) => <button key={week.week} role="tab" aria-selected={selectedWeek === week.week} onClick={() => setSelectedWeek(week.week)} className={`rounded-full border px-3 py-1.5 text-sm ${selectedWeek === week.week ? "border-red-700 bg-red-700 text-white" : "hover:bg-gray-50"}`}>Week {week.week}</button>)}
                </div>
              </div>

              {roadmap.weeks.filter((week) => week.week === selectedWeek).map((week) => (
                <div key={week.week} className="rounded-xl border p-5">
                  <h3 className="font-semibold">Week {week.week} · {week.vocabulary.length + week.kanji.length + week.grammar.length} items</h3>
                  {selectedGuidance && <div className="week-guidance mt-3 text-sm"><p className="font-semibold text-red-900">{selectedGuidance.category ? `This week’s focus: ${selectedGuidance.category}` : "This week’s approach: balanced practice"}</p><p className="text-gray-700">{selectedGuidance.reason}</p><p className="mt-2 leading-6">{selectedGuidance.task}</p></div>}

                  <div className="mt-3 space-y-3">
                    {([...new Set([...(selectedGuidance?.category ? [selectedGuidance.category] : []), "vocabulary", "kanji", "grammar"]) ] as Category[]).map((category) => {
                      const items = category === "vocabulary" ? week.vocabulary : category === "kanji" ? week.kanji : week.grammar;
                      const label = category[0].toUpperCase() + category.slice(1);
                      return <details key={category} open={selectedGuidance?.category === category || undefined} className="roadmap-list-section">
                        <summary><span>{label}</span><small>{items.length} items{selectedGuidance?.category === category ? " · weekly focus" : ""}</small></summary>
                        {items.length ? <ul className="mt-2 space-y-1 pl-5">{items.map((item) => {
                          const title = category === "vocabulary" ? (item as (typeof week.vocabulary)[number]).word : category === "kanji" ? (item as (typeof week.kanji)[number]).character : (item as (typeof week.grammar)[number]).title;
                          const missed = roadmap.priorityQuestionIds.includes(`${category}-${item.id}`);
                          return <li key={item.id} className={missed ? "text-red-900" : "text-gray-700"}>{title}{missed && <strong className="ml-2 text-xs text-red-700">Revisit from assessment</strong>}</li>;
                        })}</ul> : <p className="mt-2 text-sm text-gray-500">No {category} items for this level yet.</p>}
                      </details>;
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      {level === "N5" && <section className="mt-8 space-y-4"><div><p className="eyebrow">Learn beyond the app</p><h2 className="text-2xl font-bold">N5 resources</h2><p className="text-sm text-gray-600">Start with one focused source that supports this week&apos;s plan. IRODORI and JLPT materials are free; GENKI is a paid textbook.</p></div><div className="roadmap-resources">
        <Resource category="grammar" focusCategory={selectedGuidance?.category ?? null} title="IRODORI: Starter" kind="Free coursebook · lessons and audio" href="https://www.irodori.jpf.go.jp/en/starter/pdf.html" detail="A practical beginner course for everyday Japanese. Start with Lesson 1, “Good morning!”, then follow its lesson PDFs and audio." />
        <Resource category="grammar" focusCategory={selectedGuidance?.category ?? null} title="GENKI I · Third Edition" kind="Paid textbook and workbook" href="https://genki3.japantimes.co.jp/en/" detail="A structured beginner textbook covering grammar, vocabulary, and kanji. Start at Lesson 1 and complete its matching workbook practice." />
        <Resource category="kanji" focusCategory={selectedGuidance?.category ?? null} title="IRODORI Kanji Words" kind="Free Japan Foundation word list" href="https://www.irodori.jpf.go.jp/en/resources.html" detail="Open Other Resources → Kanji Words. Use the list alongside this week’s kanji to connect characters with vocabulary." />
        <Resource category="vocabulary" focusCategory={selectedGuidance?.category ?? null} title="Official JLPT N5 sample questions" kind="Free exam-format practice" href="https://www.jlpt.jp/e/samples/forlearners.html" detail="Try the N5 examples after your weekly study to see the question formats. The JLPT notes these are format samples, not a complete practice test." />
      </div></section>}
      {level !== "N5" && <p className="mt-8 rounded-lg bg-gray-50 p-4 text-sm text-gray-600">N4 and N3 content and tailored resources will appear as those levels are added.</p>}
    </main>
  );
}

function Resource({category,focusCategory,title,kind,href,detail}:{category:Category;focusCategory:Category|null;title:string;kind:string;href:string;detail:string}) {
  const recommended = focusCategory === category;
  return <article className={`roadmap-resource ${recommended ? "is-recommended" : ""}`}><p className="text-xs font-semibold uppercase tracking-wide text-red-700">{kind}</p><h3 className="mt-2 font-bold">{title}</h3><p className="mt-2 text-sm text-gray-600">{detail}</p>{recommended&&<p className="mt-2 text-xs font-semibold text-red-800">Recommended for this week&apos;s {category} focus</p>}<a className="mt-3 inline-block font-semibold text-red-700 underline" href={href} target="_blank" rel="noreferrer">Open resource ↗</a></article>;
}
