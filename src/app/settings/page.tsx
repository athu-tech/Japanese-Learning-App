"use client";

import { useEffect, useState } from "react";
import { EditorialHeading, PaperPanel } from "../components/editorial";

const KEY = "dailyStudyLimits";
const defaults = { vocabulary: 10, kanji: 5 };
type Limits = typeof defaults;

function normalize(value: unknown): Limits {
  const saved = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    vocabulary: Number.isInteger(saved.vocabulary) ? Math.max(0, Math.min(50, saved.vocabulary as number)) : defaults.vocabulary,
    kanji: Number.isInteger(saved.kanji) ? Math.max(0, Math.min(50, saved.kanji as number)) : defaults.kanji,
  };
}

export default function SettingsPage() {
  const [limits, setLimits] = useState<Limits>(defaults);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      try { setLimits(normalize(JSON.parse(localStorage.getItem(KEY) ?? "{}"))); }
      catch { setLimits(defaults); }
    }, 0);
    return () => window.clearTimeout(timeout);
  }, []);

  function updateLimit(key: keyof Limits, raw: string) {
    if (raw === "") { setLimits((current) => ({ ...current, [key]: 0 })); return; }
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 50) {
      setError("Choose a whole number from 0 to 50.");
      return;
    }
    setError("");
    setLimits((current) => ({ ...current, [key]: parsed }));
  }

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(limits));
      setError(""); setSaved(true); window.setTimeout(() => setSaved(false), 2500);
    } catch { setError("Couldn’t save settings in this browser. Check that browser storage is available."); }
  }

  return (
    <main className="page-shell settings-shell">
      <EditorialHeading eyebrow="Personalize your study" title="Settings" description="Set a daily pace that feels sustainable." />
      <PaperPanel className="settings-panel">
        <div className="section-heading"><div><p className="eyebrow">Learning</p><h2>New items per day</h2><p className="section-note">Due reviews stay available even after you reach these limits.</p></div></div>
        <div className="settings-fields">
          <label className="settings-field" htmlFor="vocabulary-limit"><span><strong>Vocabulary</strong><small>New words introduced each day</small></span><span className="settings-input-wrap"><input id="vocabulary-limit" type="number" min="0" max="50" step="1" value={limits.vocabulary} onChange={(event) => updateLimit("vocabulary", event.target.value)} /><span>words</span></span></label>
          <label className="settings-field" htmlFor="kanji-limit"><span><strong>Kanji</strong><small>New characters introduced each day</small></span><span className="settings-input-wrap"><input id="kanji-limit" type="number" min="0" max="50" step="1" value={limits.kanji} onChange={(event) => updateLimit("kanji", event.target.value)} /><span>characters</span></span></label>
        </div>
        <div className="settings-actions"><button onClick={save} className="button-primary">Save limits</button>{saved && <p role="status">Your daily limits are saved.</p>}{error && <p role="alert" className="settings-error">{error}</p>}</div>
      </PaperPanel>
      <p className="settings-footnote">Defaults: 10 new words and 5 new kanji daily. Settings are stored in this browser for the single-user MVP.</p>
    </main>
  );
}
