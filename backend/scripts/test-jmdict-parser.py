import json
import gzip
import subprocess
import sys
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parent
fixture = root / "fixtures" / "jmdict-mini.xml"

with tempfile.TemporaryDirectory() as temp_dir:
    compressed_fixture = Path(temp_dir) / "JMdict_e.gz"
    with fixture.open("rb") as source, gzip.open(compressed_fixture, "wb") as compressed:
        compressed.write(source.read())

    for input_path in (fixture, compressed_fixture):
        output = subprocess.run(
            [sys.executable, str(root / "parse-jmdict.py"), str(input_path)],
            check=True,
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
        messages = [json.loads(line) for line in output.stdout.splitlines() if line]
        meta, *entry_messages, done = messages
        assert meta["sourceDate"] == "2026-10-17"
        assert meta["formatVersion"] == "1.10"
        assert done == {"type": "done", "count": 2}

        school = entry_messages[0]["entry"]
        assert [item["text"] for item in school["spellings"]] == ["学校", "學校"]
        assert [item["text"] for item in school["readings"]] == ["がっこう", "まなびや"]
        assert school["readings"][1]["restrictions"] == ["学校"]
        assert school["senses"][0]["partsOfSpeech"] == ["noun"]
        assert school["senses"][0]["glosses"][0]["text"] == "school & education"
        assert school["senses"][0]["glosses"][1]["type"] == "fig"
        assert school["senses"][0]["crossReferences"][0]["seq"] == "900002"
        assert school["senses"][1]["loanSources"][0]["text"] == "school"

        kana_only = entry_messages[1]["entry"]
        assert kana_only["spellings"] == []
        assert kana_only["readings"][0]["noKanji"] is True

print("JMdict XML and gzip parser fixtures passed (forms, restrictions, senses, glosses, and entity tags).")
