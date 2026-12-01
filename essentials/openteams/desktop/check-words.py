#!/usr/bin/env python3
"""Checks the words of the OpenTeams apps (iOS, macOS, Windows, Android): every key the code uses
with L("…") or L(count: …, "…") is in every language, no language has a key the others lack or
the code no longer uses, and every translation keeps the places (%@, %1$@) of the English text.

The keys are the English text. A count key stands for `key|one`, `key|few` and `key|other`.
Android keeps its words as resources (`R.string.…`, `R.plurals.…` in `res/values-<lang>/`), with
the quantities each language needs and the places `%1$s` and `%1$d`."""

import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
LANGUAGES = ["en", "de", "pl", "nb"]
FORMS = ["one", "few", "other"]

LITERAL = r'"((?:[^"\\\n]|\\.)*)"'
PLAIN = re.compile(r"\bL\(" + LITERAL)
COUNTED = re.compile(r"\bL\(count:[^,]+,\s*" + LITERAL)
PLACE = re.compile(r"%(?:\d\$)?@")


def unescape(text):
    return re.sub(r"\\(.)", lambda m: {"n": "\n", "t": "\t"}.get(m.group(1), m.group(1)), text)


def used(sources):
    keys = set()
    for path in sources:
        code = path.read_text(encoding="utf-8")
        keys.update(unescape(k) for k in PLAIN.findall(code) if "\\(" not in k)
        for key in COUNTED.findall(code):
            keys.update(f"{unescape(key)}|{form}" for form in FORMS)
    return keys


def strings_file(path):
    entries = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        m = re.match(r"^" + LITERAL + r"\s*=\s*" + LITERAL + r";\s*$", line)
        if m:
            entries[unescape(m.group(1))] = unescape(m.group(2))
    return entries


def resx_file(path):
    return {d.get("name"): (d.findtext("value") or "") for d in ET.parse(path).getroot().iter("data")}


APPS = {
    "iOS": (
        lambda: [*HERE.glob("../ios/OpenTeams/*.swift"), *HERE.glob("../ios/Share/*.swift"), *HERE.glob("../ios/Shared/*.swift")],
        lambda lang: strings_file(HERE / f"../ios/Shared/{lang}.lproj/Localizable.strings"),
    ),
    "macOS": (
        lambda: list(HERE.glob("macos/Sources/OpenTeams/*.swift")),
        lambda lang: strings_file(HERE / f"macos/Resources/{lang}.lproj/Localizable.strings"),
    ),
    "Windows": (
        lambda: list(HERE.glob("windows/*.cs")),
        lambda lang: resx_file(HERE / ("windows/Strings.resx" if lang == "en" else f"windows/Strings.{lang}.resx")),
    ),
}


def places(text):
    return sorted(PLACE.findall(text))


def check(app, sources, words):
    problems = []
    keys = used(sources())
    tables = {lang: words(lang) for lang in LANGUAGES}
    for key in sorted(keys - set(tables["en"])):
        problems.append(f"{app}: the code uses “{key}”, which English lacks")
    for key in sorted(set(tables["en"]) - keys):
        problems.append(f"{app}: “{key}” is no longer used")
    for lang, table in tables.items():
        for key in sorted(set(tables["en"]) - set(table)):
            problems.append(f"{app} [{lang}]: “{key}” is missing")
        for key in sorted(set(table) - set(tables["en"])):
            problems.append(f"{app} [{lang}]: “{key}” is not in English")
        for key, text in table.items():
            want = places(tables["en"].get(key, key.split("|")[0]))
            if places(text) != want and not (key.endswith("|one") and places(text) == []):
                problems.append(f"{app} [{lang}]: “{key}” has the places {places(text)} instead of {want}")
    return problems


ANDROID = HERE / "../android/app/src/main"
ANDROID_PLACE = re.compile(r"%\d\$[sd]")
QUANTITIES = {"en": ["one", "other"], "de": ["one", "other"], "nb": ["one", "other"], "pl": ["one", "few", "many", "other"]}


def android_words(lang):
    strings, plurals = {}, {}
    for file in sorted((ANDROID / ("res/values" if lang == "en" else f"res/values-{lang}")).glob("*.xml")):
        root = ET.parse(file).getroot()
        strings |= {e.get("name"): e.text or "" for e in root.iter("string")}
        plurals |= {e.get("name"): {i.get("quantity"): i.text or "" for i in e.iter("item")} for e in root.iter("plurals")}
    return strings, plurals


def check_android():
    code = "\n".join(p.read_text(encoding="utf-8") for p in ANDROID.glob("java/one/**/*.kt"))
    used = {("string", k) for k in re.findall(r"\bR\.string\.(\w+)", code)} | {("plurals", k) for k in re.findall(r"\bR\.plurals\.(\w+)", code)}
    tables = {lang: android_words(lang) for lang in LANGUAGES}
    en_strings, en_plurals = tables["en"]
    english = {("string", k) for k in en_strings} | {("plurals", k) for k in en_plurals}
    problems = [f"Android: the code uses “{k}”, which English lacks" for _, k in sorted(used - english)]
    problems += [f"Android: “{k}” is no longer used" for _, k in sorted(english - used)]
    for lang, (strings, plurals) in tables.items():
        for key in sorted(set(en_strings) ^ set(strings)):
            problems.append(f"Android [{lang}]: “{key}” is {'missing' if key in en_strings else 'not in English'}")
        for key in sorted(set(en_plurals) ^ set(plurals)):
            problems.append(f"Android [{lang}]: “{key}” is {'missing' if key in en_plurals else 'not in English'}")
        for key, text in strings.items():
            want = sorted(ANDROID_PLACE.findall(en_strings.get(key, "")))
            if sorted(ANDROID_PLACE.findall(text)) != want:
                problems.append(f"Android [{lang}]: “{key}” has the places {sorted(ANDROID_PLACE.findall(text))} instead of {want}")
        if strings.get("language") != lang:
            problems.append(f"Android [{lang}]: “language” must be “{lang}”, the language its words are in")
        for key, items in plurals.items():
            if sorted(items) != sorted(QUANTITIES[lang]):
                problems.append(f"Android [{lang}]: “{key}” has the quantities {sorted(items)} instead of {sorted(QUANTITIES[lang])}")
            want = sorted(ANDROID_PLACE.findall(en_plurals.get(key, {}).get("other", "")))
            for quantity, text in items.items():
                if sorted(ANDROID_PLACE.findall(text)) != want:
                    problems.append(f"Android [{lang}]: “{key}|{quantity}” has the places {sorted(ANDROID_PLACE.findall(text))} instead of {want}")
    return problems


def main():
    problems = [p for app, (sources, words) in APPS.items() for p in check(app, sources, words)] + check_android()
    for p in problems:
        print(p, file=sys.stderr)
    if problems:
        sys.exit(1)
    print("The words of the OpenTeams apps are complete in " + ", ".join(LANGUAGES) + ".")


if __name__ == "__main__":
    main()
