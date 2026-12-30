#!/usr/bin/env python3
"""Checks the words of the Teams apps (iOS, macOS, Windows, Android): every key the code uses
with L("…") or L(count: …, "…") is in every language, no language has a key the others lack or
the code no longer uses, and every translation keeps the places (%@, %1$@) of the English text.

The keys are the English text. A count key stands for `key|one`, `key|few` and `key|other`.
Android keeps its words as resources (`R.string.…`, `R.plurals.…` in `res/values-<lang>/`), with
the quantities each language needs and the places `%1$s` and `%1$d`."""

import importlib.util
import os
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


def check_android():
    # Android's words are checked by the script every Android app shares. OPENBASE_SCRIPTS names
    # the platform's scripts/ folder; in the OpenBase.one repository it is found without it.
    scripts = Path(os.environ.get("OPENBASE_SCRIPTS") or HERE / "../../../scripts")
    spec = importlib.util.spec_from_file_location("android_words", scripts / "android/check-words.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.check(HERE / "../android/app/src/main")


def main():
    problems = [p for app, (sources, words) in APPS.items() for p in check(app, sources, words)] + check_android()
    for p in problems:
        print(p, file=sys.stderr)
    if problems:
        sys.exit(1)
    print("The words of the Teams apps are complete in " + ", ".join(LANGUAGES) + ".")


if __name__ == "__main__":
    main()
