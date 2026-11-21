#!/usr/bin/env python3
"""Stream legacy JMdict XML to normalized NDJSON records using stdlib only."""

import gzip
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path


def local_name(tag):
    return tag.rsplit("}", 1)[-1]


def text_of(parent, name):
    for child in parent:
        if local_name(child.tag) == name:
            return (child.text or "").strip()
    return ""


def texts_of(parent, name):
    return [(child.text or "").strip() for child in parent if local_name(child.tag) == name]


def children_of(parent, name):
    return [child for child in parent if local_name(child.tag) == name]


def parse_entry(entry):
    spellings = []
    for node in children_of(entry, "k_ele"):
        value = text_of(node, "keb")
        if value:
            spellings.append({"text": value, "information": texts_of(node, "ke_inf"), "priorities": texts_of(node, "ke_pri")})

    readings = []
    for node in children_of(entry, "r_ele"):
        value = text_of(node, "reb")
        if value:
            readings.append({
                "text": value,
                "noKanji": any(local_name(child.tag) == "re_nokanji" for child in node),
                "restrictions": texts_of(node, "re_restr"),
                "information": texts_of(node, "re_inf"),
                "priorities": texts_of(node, "re_pri"),
                "pitchAccents": [
                    {"text": (item.text or "").strip(), **item.attrib}
                    for item in children_of(node, "re_pa")
                ],
            })

    senses = []
    for node in children_of(entry, "sense"):
        glosses = []
        for ordinal, gloss in enumerate(children_of(node, "gloss"), 1):
            value = "".join(gloss.itertext()).strip()
            if value:
                glosses.append({
                    "ordinal": ordinal,
                    "language": gloss.attrib.get("{http://www.w3.org/XML/1998/namespace}lang", gloss.attrib.get("g_lang", "eng")),
                    "text": value,
                    "gender": gloss.attrib.get("g_gend"),
                    "type": gloss.attrib.get("g_type"),
                })
        senses.append({
            "spellingRestrictions": texts_of(node, "stagk"),
            "readingRestrictions": texts_of(node, "stagr"),
            "partsOfSpeech": texts_of(node, "pos"),
            "fields": texts_of(node, "field"),
            "miscellaneous": texts_of(node, "misc"),
            "information": texts_of(node, "s_inf"),
            "dialects": texts_of(node, "dial"),
            "loanSources": [
                {"text": (source.text or "").strip(), **source.attrib}
                for source in children_of(node, "lsource")
            ],
            "crossReferences": [
                {"text": "".join(item.itertext()).strip(), **item.attrib}
                for item in children_of(node, "xref")
            ],
            "antonyms": [
                {"text": "".join(item.itertext()).strip(), **item.attrib}
                for item in children_of(node, "ant")
            ],
            "glosses": glosses,
        })

    return {
        "externalId": text_of(entry, "ent_seq"),
        "entryInformation": [
            {"text": (item.text or "").strip(), **item.attrib}
            for item in children_of(entry, "info")
        ],
        "loanSources": [
            {"text": (item.text or "").strip(), **item.attrib}
            for item in children_of(entry, "lsource")
        ],
        "inflections": [
            {"text": (item.text or "").strip(), **item.attrib}
            for item in children_of(entry, "infl")
        ],
        "spellings": spellings,
        "readings": readings,
        "senses": senses,
    }


def open_xml(path):
    return gzip.open(path, "rb") if path.lower().endswith(".gz") else open(path, "rb")


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    if len(sys.argv) != 2:
        raise SystemExit("Usage: parse-jmdict.py <JMdict XML or .gz file>")
    path = str(Path(sys.argv[1]))
    with open_xml(path) as header_file:
        header = header_file.read(300000).decode("utf-8", errors="replace")
    match = re.search(r"(?:generated|created|updated)[^\d]{0,30}(\d{4}[-/]\d{2}[-/]\d{2})", header, re.IGNORECASE)
    count = 0
    with open_xml(path) as xml_file:
        context = ET.iterparse(xml_file, events=("start", "end"))
        _, root = next(context)
        print(json.dumps({
            "type": "meta",
            "sourceDate": root.attrib.get("created") or (match.group(1) if match else None),
            "formatVersion": root.attrib.get("version"),
        }), flush=True)
        for event, element in context:
            if event == "end" and local_name(element.tag) == "entry":
                record = parse_entry(element)
                if record["externalId"] and record["readings"] and record["senses"]:
                    print(json.dumps({"type": "entry", "entry": record}, ensure_ascii=False, separators=(",", ":")), flush=False)
                    count += 1
                root.clear()
    print(json.dumps({"type": "done", "count": count}), flush=True)


if __name__ == "__main__":
    main()
