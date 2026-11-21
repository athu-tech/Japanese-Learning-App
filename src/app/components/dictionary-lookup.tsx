"use client";

import { useEffect, useState } from "react";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5000";

type Gloss = { language: string; text: string; gender: string | null; type: string | null };
type DictionaryEntry = {
  id: number;
  externalId: string;
  spellings: { text: string; information: string[]; priorities: string[] }[];
  readings: { text: string; noKanji: boolean; restrictions: string[]; information: string[]; priorities: string[] }[];
  senses: { ordinal: number; partsOfSpeech: string[]; fields: string[]; miscellaneous: string[]; glosses: Gloss[] }[];
};
type SearchResponse = {
  items: DictionaryEntry[];
  source: { attribution: string; sourceUrl: string; licence: string; licenceUrl: string } | null;
  hasMore: boolean;
};

export default function DictionaryLookup() {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const value = query.trim();
    if (!value) return;

    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const response = await fetch(`${API_URL}/api/dictionary/search?q=${encodeURIComponent(value)}&limit=8`, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data?.error || "Dictionary search failed.");
        setResult(data as SearchResponse);
      } catch (searchError) {
        if (searchError instanceof Error && searchError.name === "AbortError") return;
        setResult(null);
        setError(searchError instanceof Error ? searchError.message : "Dictionary search failed.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [query]);

  return (
    <section className="dictionary-panel surface-panel" aria-labelledby="dictionary-heading">
      <div className="dictionary-heading">
        <div>
          <p className="eyebrow">Reference dictionary</p>
          <h2 id="dictionary-heading">Look up a word</h2>
          <p className="section-note">Search Japanese spellings, readings, or the beginning of an English definition.</p>
        </div>
        <label className="dictionary-search-label">
          <span className="sr-only">Search JMdict</span>
          <span aria-hidden="true">⌕</span>
          <input
            type="search"
            value={query}
            onChange={(event) => {
              const value = event.target.value;
              setQuery(value);
              if (!value.trim()) {
                setResult(null);
                setError("");
                setLoading(false);
              }
            }}
            maxLength={100}
            placeholder="Search vocabulary…"
            autoComplete="off"
          />
          {query && <button type="button" onClick={() => setQuery("")} aria-label="Clear dictionary search">×</button>}
        </label>
      </div>

      {loading && <p className="dictionary-message" role="status">Searching JMdict…</p>}
      {error && <p className="dictionary-message dictionary-error" role="alert">{error}</p>}
      {!loading && result && query.trim() && result.items.length === 0 && <p className="dictionary-message">No matching entries. Try another spelling or reading.</p>}

      {result && result.items.length > 0 && (
        <div className="dictionary-results" aria-live="polite">
          {result.items.map((entry) => {
            const mainForm = entry.spellings[0]?.text ?? entry.readings[0]?.text ?? "";
            return (
              <article className="dictionary-result" key={entry.externalId}>
                <div className="dictionary-entry-title">
                  <h3 lang="ja">{mainForm}</h3>
                  <span>JMdict #{entry.externalId}</span>
                </div>
                {entry.readings.length > 0 && <p className="dictionary-reading" lang="ja">{entry.readings.map((reading) => reading.text).join(" · ")}</p>}
                {entry.spellings.length > 1 && <p className="dictionary-alternates">Also written: {entry.spellings.slice(1).map((spelling) => spelling.text).join(" · ")}</p>}
                <ol className="dictionary-senses">
                  {entry.senses.map((sense) => (
                    <li key={sense.ordinal}>
                      {sense.partsOfSpeech.length > 0 && <span className="dictionary-pos">{sense.partsOfSpeech.join(", ")}</span>}
                      <span>{sense.glosses.filter((gloss) => gloss.language === "eng").map((gloss) => gloss.text).join("; ") || sense.glosses.map((gloss) => `${gloss.language}: ${gloss.text}`).join("; ")}</span>
                    </li>
                  ))}
                </ol>
              </article>
            );
          })}
          {result.hasMore && <p className="dictionary-message">Showing the first 8 matches. Add more characters to narrow the search.</p>}
        </div>
      )}

      <p className="dictionary-attribution">
        {result?.source?.attribution ?? "Dictionary data: JMdict (Japanese-Multilingual Dictionary), compiled by EDRDG."}{" "}
        <a href="https://www.edrdg.org/jmdict/j_jmdict.html" target="_blank" rel="noreferrer">Source</a>
        <span aria-hidden="true"> · </span>
        <a href="https://www.edrdg.org/edrdg/licence.html" target="_blank" rel="noreferrer">CC BY-SA 4.0 licence</a>
      </p>
    </section>
  );
}
