#!/usr/bin/env python3
"""Compile the exhibit's translation sheets, and report how complete they are.

The design is working-docs `docs/design-2026-11-28-exhibit-i18n.md` (§3); this is
its step M3. English is the single source (user, 2026-11-30): it stays where it is
authored (`strings.js` for the interface, Chanda's files for content), and every
other language, German included, is a translation of it, kept in hand-editable
sheets:

    content/i18n/languages.json        the registry: the only list of languages
    content/i18n/<lang>/<domain>.md    one sheet per language and domain

## The sheet format

One unit per `##` heading; the heading is the unit's stable id:

    ## ui:attract.tap
    <!-- register=all status=existing src=1a2b3c4d -->
    <!-- query: a question to the reviewer (optional, any number) -->
    > Tap to get started

    Tippen Sie, um loszulegen

`status` is `missing`, `draft`, `reviewed`, or `existing` (shipped before the
sheets; counts as reviewed). The `>` lines are the English the translation was
made from, for the reader only. Everything after them up to the next heading is
the translation; an empty one means "not translated".

## `src`, and what "stale" means

`src` is the first 8 hex digits of SHA-256 over the NORMALISED English the
translation was made from: typographic quotes and apostrophes folded to straight
ones, runs of whitespace to one space, ends trimmed (user, 2026-11-30). A unit is
STALE when its `src` no longer matches the current English, i.e. the English
changed after the translation was written. Stale units are still shown and are
reported (§6 #5, ruled 2026-11-30); the normalisation is there so that a change
nobody needs to translate again (roadmap 39's typographic apostrophes) stales
nothing.

## What this step covers, and what it does not yet

Only the `ui` domain reaches the runtime here: it compiles to
`app/static/exhibit/data/i18n/ui.js`, which `exhibit/i18n.js` imports and hands to
`strings.js` before the first paint. The content sheets (dyk-*, annotations-*, sections, misc)
are parsed and validated and counted, but their staleness can only be judged
against the source the other prep tools read, so they are merged (and checked)
by those tools in steps M4 and M5.

## Visibility

A `reviewed` or `existing` unit compiles under its language (`"de"`); a `draft`
under a tagged key (`"de~draft"`), which `strings.js` reads only when the page
runs with `?i18nDrafts=1`. One build serves both; visitors never see a draft.

A language whose registry `status` is `published` must be COMPLETE: a missing or
draft unit in a published language fails the compile (§6 #4/#5, user,
2026-11-30: a partly translated language is a bug).

Usage:
    .venv/bin/python tools/prep_exhibit_i18n.py            # compile
    .venv/bin/python tools/prep_exhibit_i18n.py --report   # the completeness table
    .venv/bin/python tools/prep_exhibit_i18n.py --check    # compiled files up to date?
"""

import argparse
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
I18N_DIR = ROOT / "content" / "i18n"
REGISTRY_PATH = I18N_DIR / "languages.json"
STRINGS_JS = ROOT / "app" / "static" / "exhibit" / "strings.js"
OUT_DIR = ROOT / "app" / "static" / "exhibit" / "data" / "i18n"

STATUSES = ("missing", "draft", "reviewed", "existing")
SHOWN = ("reviewed", "existing")
DRAFT_SUFFIX = "~draft"  # strings.js DRAFT_SUFFIX

_QUOTES = str.maketrans({
    "‘": "'", "’": "'", "‚": "'", "‛": "'", "′": "'",
    "“": '"', "”": '"', "„": '"', "‟": '"', "″": '"',
})
_WS = re.compile(r"\s+")
_PLACEHOLDER = re.compile(r"\{[A-Za-z][A-Za-z0-9_]*\}")
_META = re.compile(r"^<!--\s*(.*?)\s*-->$")


def normalise(text):
    """The text the `src` hash is taken over: quote style and spacing do not count."""
    return _WS.sub(" ", text.translate(_QUOTES)).strip()


def src_hash(text):
    return hashlib.sha256(normalise(text).encode("utf-8")).hexdigest()[:8]


# --- reading ----------------------------------------------------------------


class SheetError(Exception):
    pass


def read_sheet(path):
    """Parse one sheet into (header, units). Raises SheetError with file:line."""
    header = {}
    units = []
    unit = None
    phase = None  # "meta" | "source" | "text"
    lines = path.read_text(encoding="utf-8").split("\n")

    def finish():
        if unit is None:
            return
        unit["text"] = "\n".join(unit.pop("_text")).strip()
        unit["source"] = "\n".join(unit.pop("_source"))
        if not unit["text"] and unit["status"] != "missing":
            # An empty translation is "not translated", whatever the status says.
            unit["status"] = "missing"
        units.append(unit)

    for n, raw in enumerate(lines, 1):
        line = raw.rstrip()
        if line.startswith("## "):
            finish()
            unit = {"id": line[3:].strip(), "line": n, "register": None, "status": None,
                    "src": None, "queries": [], "_source": [], "_text": []}
            phase = "meta"
            continue
        if unit is None:
            m = _META.match(line)
            if m and m.group(1).startswith("i18n-sheet"):
                header = dict(kv.split("=", 1) for kv in m.group(1).split()[1:])
            continue
        if phase == "meta":
            m = _META.match(line)
            if m:
                body = m.group(1)
                if body.startswith("query:"):
                    unit["queries"].append(body[len("query:"):].strip())
                else:
                    for kv in body.split():
                        k, _, v = kv.partition("=")
                        if k in ("register", "status", "src"):
                            unit[k] = v
                continue
            if line.startswith(">") or line == "":
                phase = "source" if line.startswith(">") else "meta"
                if phase == "meta":
                    continue
            else:
                raise SheetError(f"{path}:{n}: expected the unit's comment or its `>` source")
        if phase == "source":
            if line.startswith(">"):
                unit["_source"].append(line[1:].lstrip(" ") if line != ">" else "")
                continue
            phase = "text"
        unit["_text"].append(raw)
    finish()

    seen = set()
    for u in units:
        where = f"{path}:{u['line']}"
        if u["id"] in seen:
            raise SheetError(f"{where}: duplicate unit id {u['id']!r}")
        seen.add(u["id"])
        if u["status"] not in STATUSES:
            raise SheetError(f"{where}: status {u['status']!r} is not one of {', '.join(STATUSES)}")
        if not u["src"] or not re.fullmatch(r"[0-9a-f]{8}", u["src"]):
            raise SheetError(f"{where}: missing or malformed src= hash")
    return header, units


def read_registry():
    reg = json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
    if reg.get("source") not in reg.get("languages", {}):
        raise SheetError(f"{REGISTRY_PATH}: the source language must be in `languages`")
    return reg


def read_language(lang):
    """Every sheet of one language: {domain: (path, units)}."""
    out = {}
    for path in sorted((I18N_DIR / lang).glob("*.md")):
        if path.name == "README.md":
            continue
        header, units = read_sheet(path)
        if header.get("lang") != lang:
            raise SheetError(f"{path}: header says lang={header.get('lang')!r}, directory says {lang!r}")
        domain = header.get("domain") or path.stem
        out[domain] = (path, units)
    return out


def ui_source():
    """The interface English, read from strings.js itself (it has zero imports)."""
    script = (
        "const m = await import(process.argv[1]);"
        "process.stdout.write(JSON.stringify(m.catalogueSource()));"
    )
    res = subprocess.run(
        # --no-warnings: the repository's package.json declares no "type", so node
        # notes that it re-parsed strings.js as a module — true, and harmless here.
        ["node", "--no-warnings", "--input-type=module", "-e", script, STRINGS_JS.as_uri()],
        capture_output=True, text=True, check=False,
    )
    if res.returncode != 0:
        raise SheetError(f"could not read {STRINGS_JS} through node:\n{res.stderr.strip()}")
    return json.loads(res.stdout)


# --- checking ---------------------------------------------------------------


def placeholder_issues(english, translation):
    want, got = set(_PLACEHOLDER.findall(english)), set(_PLACEHOLDER.findall(translation))
    issues = []
    if want - got:
        issues.append("drops " + ", ".join(sorted(want - got)))
    if got - want:
        issues.append("adds " + ", ".join(sorted(got - want)))
    if translation.count("**") % 2:
        issues.append("unbalanced **")
    return issues


def check_ui(lang, units, english):
    """Classify the ui sheet against the current English. Returns a dict of lists."""
    by_id = {u["id"]: u for u in units}
    out = {"shown": [], "draft": [], "missing": [], "stale": [], "orphaned": [], "issues": []}
    for key, text in english.items():
        u = by_id.get("ui:" + key)
        if u is None or u["status"] == "missing":
            out["missing"].append(key)
            continue
        out["shown" if u["status"] in SHOWN else "draft"].append(key)
        if u["src"] != src_hash(text):
            out["stale"].append(key)
        for issue in placeholder_issues(text, u["text"]):
            out["issues"].append((u, issue))
    for u in units:
        if u["id"].startswith("ui:") and u["id"][3:] not in english:
            out["orphaned"].append(u["id"][3:])
        elif not u["id"].startswith("ui:"):
            out["issues"].append((u, "not a ui: id in the ui sheet"))
    return out


# --- compiling --------------------------------------------------------------


def compile_all():
    """Validate everything; return ({filename: text}, problems, report rows)."""
    reg = read_registry()
    source = reg["source"]
    english = ui_source()
    ui = {}
    problems = []  # fatal
    rows = []
    for lang, info in sorted(reg["languages"].items()):
        if lang == source:
            continue
        sheets = read_language(lang)
        published = info.get("status") == "published"
        for domain, (path, units) in sheets.items():
            if domain == "ui":
                c = check_ui(lang, units, english)
                rows.append((lang, domain, len(english), len(c["shown"]), len(c["draft"]),
                             len(c["stale"]), len(c["missing"]), len(c["orphaned"])))
                for key in c["shown"] + c["draft"]:
                    u = next(x for x in units if x["id"] == "ui:" + key)
                    tag = lang if u["status"] in SHOWN else lang + DRAFT_SUFFIX
                    ui.setdefault(key, {})[tag] = u["text"]
                for u, issue in c["issues"]:
                    msg = f"{path}:{u['line']}: {u['id']}: {issue}"
                    if u["status"] in SHOWN:
                        problems.append(msg)
                    else:
                        print(f"warning: {msg}", file=sys.stderr)
                if published and (c["missing"] or c["draft"]):
                    problems.append(
                        f"{lang} is published but its ui is incomplete: "
                        f"{len(c['missing'])} missing, {len(c['draft'])} draft"
                    )
            else:
                shown = sum(u["status"] in SHOWN for u in units)
                draft = sum(u["status"] == "draft" for u in units)
                missing = sum(u["status"] == "missing" for u in units)
                rows.append((lang, domain, len(units), shown, draft, None, missing, None))
                for u in units:
                    for issue in placeholder_issues(u["source"], u["text"]):
                        msg = f"{path}:{u['line']}: {u['id']}: {issue}"
                        if u["status"] in SHOWN:
                            problems.append(msg)
                        else:
                            print(f"warning: {msg}", file=sys.stderr)
        if "ui" not in sheets and published:
            problems.append(f"{lang} is published but has no ui sheet")

    def module(obj, source, sort=True):
        # An ES module, not JSON: exhibit/i18n.js imports it STATICALLY, so the
        # translations are in before main.js paints anything — no fetch, no race
        # with the first paint, no waiting (a top-level await broke the test
        # hook's synchronous contract, 2026-11-30).
        return (
            f"// GENERATED by tools/prep_exhibit_i18n.py from {source}.\n"
            "// Edit the source and re-run the tool; never edit this file.\n"
            "export default "
            + json.dumps(obj, ensure_ascii=False, indent=1, sort_keys=sort)
            + ";\n"
        )

    files = {
        # Unsorted: the registry's order is the order the study panel (and later
        # the picker) lists languages in, source first.
        "languages.js": module(reg, "content/i18n/languages.json", sort=False),
        "ui.js": module({"strings": ui}, "content/i18n/*/ui.md"),
    }
    return files, problems, rows


def print_report(rows):
    head = ("lang", "domain", "units", "reviewed", "draft", "stale", "missing", "orphaned")
    print(f"{head[0]:<5} {head[1]:<26}" + "".join(f"{h:>9}" for h in head[2:]))
    for r in rows:
        cells = ["—" if v is None else str(v) for v in r[2:]]
        print(f"{r[0]:<5} {r[1]:<26}" + "".join(f"{c:>9}" for c in cells))
    print("(— = judged against the source when M4/M5 merge that domain; "
          "reviewed counts `existing` too)")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--report", action="store_true", help="print the completeness table")
    ap.add_argument("--check", action="store_true",
                    help="exit 1 if the compiled files differ from what the sheets give")
    args = ap.parse_args(argv)
    try:
        files, problems, rows = compile_all()
    except SheetError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2
    if args.report:
        print_report(rows)
    for p in problems:
        print(f"error: {p}", file=sys.stderr)
    if problems:
        return 1
    if args.check:
        stale = [n for n, text in files.items()
                 if not (OUT_DIR / n).exists() or (OUT_DIR / n).read_text(encoding="utf-8") != text]
        if stale:
            print("out of date: " + ", ".join(stale) + " (run tools/prep_exhibit_i18n.py)", file=sys.stderr)
            return 1
        return 0
    if not args.report:
        OUT_DIR.mkdir(parents=True, exist_ok=True)
        for name, text in files.items():
            (OUT_DIR / name).write_text(text, encoding="utf-8")
            print(f"wrote {(OUT_DIR / name).relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
