#!/usr/bin/env python3
"""Build bill-status.csv, one row per measure saying what became of it, and
residue.csv, the cases that table cannot settle.

Sources, both under wsl-api/:
  data/GetLegislationSinceHistorical/csv/<biennium>.csv
      the 2026-07-15 pull, every version of every measure, 1991-92 to 2025-26
  snapshots/<biennium>/{legislation,prefiles,status}.json
      the daily snapshot, read for a biennium that has no pull (2027-28 now)

corrections.csv, beside this script, replaces the outcome fields of a row whose
source record is wrong, and links the Legislature's document that shows it. A
row it changes has source "corrected". The build stops when a correction
matches no row, or when the source record comes to agree with it.

Governor's appointments (type GA) are left out: they are not legislation.

The row for a measure is read from its active version, or its highest version
when none is active, as tools/transform_bills.py does for the condensed JSON.

  python3 wsl-api/bill-status/build.py            write both files
  python3 wsl-api/bill-status/build.py --check    write nothing; exit 1 when a
      committed row for a closed biennium differs from a rebuild, or when a
      snapshot now contradicts the pull. Rows of the open biennium that trail
      the daily snapshot are counted and do not fail the check.
  python3 wsl-api/bill-status/build.py --check --open    fail on those too

Standard library only. The same inputs give the same bytes.
"""
import csv
import io
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
WSL = HERE.parent
PULL = WSL / "data" / "GetLegislationSinceHistorical" / "csv"
SNAP = WSL / "snapshots"

COLS = ["biennium", "chamber", "number", "bill", "legType", "outcome",
        "vetoed", "partialVeto", "chapterLaw", "effectiveDate",
        "finalVersion", "finalStatus", "finalDate",
        "sponsorId", "sponsor", "req", "approp", "companion", "source"]
RES_COLS = ["biennium", "chamber", "number", "legType", "reason", "detail"]

CHAPTER = re.compile(r"^C\s+\d+\s+L\s+\d+", re.I)
EFFECTIVE = re.compile(r"Effective date\s+([0-9/]+)", re.I)

# Snapshot field -> pull field. The two carry the same service record.
FIELDS = {
    "BillId": "BillId", "BillNumber": "BillNumber", "Active": "Active",
    "OriginalAgency": "OriginalAgency", "Appropriations": "Appropriations",
    "SubstituteVersion": "SubstituteVersion", "EngrossedVersion": "EngrossedVersion",
    "Sponsor": "Sponsor", "PrimeSponsorID": "PrimeSponsorID",
    "cs.Status": "CurrentStatus.Status", "cs.HistoryLine": "CurrentStatus.HistoryLine",
    "cs.ActionDate": "CurrentStatus.ActionDate", "cs.Veto": "CurrentStatus.Veto",
    "cs.PartialVeto": "CurrentStatus.PartialVeto",
    "c.BillId": "Companions.Companion.BillId",
}
REQUEST = {"RequestedByGovernor": "G", "RequestedByDepartment": "D",
           "RequestedByBudgetCommittee": "B", "RequestedByOther": "O"}
REQUEST_WORDS = {"Governor": "G", "Department": "D", "BudgetCommittee": "B", "Other": "O"}

# Number ranges of the joint measures and floor resolutions. Every such measure
# of the 18 pulled biennia falls inside its range. Used only to name a measure
# that a snapshot's status.json lists and its bill records do not.
RANGES = [(4000, 4199, "JM", "H"), (4200, 4399, "JR", "H"), (4400, 4599, "CR", "H"),
          (4600, 4999, "R", "H"), (8000, 8199, "JM", "S"), (8200, 8399, "JR", "S"),
          (8400, 8599, "CR", "S"), (8600, 8999, "R", "S")]


def iso(s):
    """'12/7/2026' -> '2026-12-07'; an ISO date passes through."""
    m = re.fullmatch(r"(\d+)/(\d+)/(\d{4})", s or "")
    return f"{m[3]}-{int(m[1]):02d}-{int(m[2]):02d}" if m else (s or "")


def read_pull(path):
    rows = []
    with open(path, encoding="utf-8", newline="") as fh:
        for r in csv.DictReader(fh):
            r["type"] = r["ShortLegislationType.ShortLegislationType"]
            r["req"] = "".join(c for f, c in REQUEST.items() if r.get(f) == "1")
            if r["type"] != "GA":
                rows.append(r)
    return rows


def unmerge(rec):
    """The fetcher joins records that share a BillId, each differing field as
    'a|b'. Take the chaptered status, the line that goes with it, the latest
    date and the active flag. Other fields keep their first value."""
    out = {}
    for k, v in rec.items():
        parts = str(v if v is not None else "").split("|")
        if len(parts) == 1:
            out[k] = parts[0]
        elif k == "Active":
            out[k] = max(parts)
        elif k == "cs.Status":
            out[k] = next((p for p in parts if CHAPTER.match(p)), parts[0])
        elif k == "cs.HistoryLine":
            out[k] = next((p for p in parts if EFFECTIVE.search(p)), parts[-1])
        elif k == "cs.ActionDate":
            out[k] = max(parts, key=iso)
        else:
            out[k] = parts[0]
    return out


def read_snapshot(folder):
    """Bill records of a snapshot in the pull's field names. An introduced
    bill's record replaces its prefiled one. The fetcher keeps bills only."""
    merged = {}
    for name in ("prefiles", "legislation"):
        for rec in json.loads((folder / f"{name}.json").read_text(encoding="utf-8")):
            merged[rec["BillId"]] = rec
    rows = []
    for raw in merged.values():
        rec = unmerge(raw)
        r = {pull: rec.get(snap, "") for snap, pull in FIELDS.items()}
        r["CurrentStatus.ActionDate"] = iso(r["CurrentStatus.ActionDate"])
        r["type"] = "B"
        r["req"] = "".join(c for w, c in REQUEST_WORDS.items()
                           if w in re.split(r"\W+", rec.get("RequestedBy") or ""))
        r["merged"] = "|" in str(raw.get("cs.Status", ""))
        rows.append(r)
    return rows


def version(r):
    return int(r["SubstituteVersion"] or 0), int(r["EngrossedVersion"] or 0)


def outcome(r, is_open):
    status = r["CurrentStatus.Status"].strip()
    override = status.lower() == "veto override"
    if CHAPTER.match(status) or override:
        return "law"
    if r["CurrentStatus.Veto"] == "1" or status.lower() == "gov vetoed":
        return "vetoed"
    if r["CurrentStatus.PartialVeto"] == "1":
        return "law"          # the part not vetoed became law
    if re.match(r"[HS] Filed Sec/St", status):
        return "filed"
    if r["type"] == "R" and re.match(r"[HS] Adopted", status):
        return "adopted"
    if is_open:
        return "pending"
    if not status:
        return "unknown"
    return "to voters" if r["type"] == "I" else "not enacted"


def statuses(biennium, rows, is_open, source):
    """Table rows and residue rows for one biennium."""
    groups = defaultdict(list)
    for r in rows:
        groups[r["type"], r["OriginalAgency"][0], int(r["BillNumber"])].append(r)
    out, residue = [], []
    for (kind, chamber, number), versions in groups.items():
        versions.sort(key=version)
        active = [v for v in versions if v["Active"] == "1"]
        first, last = versions[0], (active or versions)[-1]
        status = last["CurrentStatus.Status"].strip()
        chapter = CHAPTER.match(status)
        line = last["CurrentStatus.HistoryLine"]
        eff = EFFECTIVE.search(line)
        what = outcome(last, is_open)
        out.append({
            "biennium": biennium, "chamber": chamber, "number": number,
            "bill": f"{chamber}{kind} {number}", "legType": kind, "outcome": what,
            "vetoed": "Y" if last["CurrentStatus.Veto"] == "1" else "",
            "partialVeto": "Y" if last["CurrentStatus.PartialVeto"] == "1" else "",
            "chapterLaw": chapter[0] if chapter else "",
            "effectiveDate": eff[1] if eff else "",
            "finalVersion": last["BillId"], "finalStatus": status,
            "finalDate": last["CurrentStatus.ActionDate"],
            "sponsorId": first["PrimeSponsorID"], "sponsor": first["Sponsor"].strip("()"),
            "req": first["req"], "approp": "Y" if first["Appropriations"] == "1" else "",
            "companion": first["Companions.Companion.BillId"], "source": source,
        })

        def note(reason, detail):
            residue.append({"biennium": biennium, "chamber": chamber, "number": number,
                            "legType": kind, "reason": reason, "detail": detail})
        said = f"{last['BillId']}: {status or '(blank)'}; {line}"
        if what == "law" and not chapter:
            note("law, no chapter recorded", said)
        if what == "unknown":
            note("no status recorded", said)
        if what == "not enacted" and (
                re.match(r"[HS] Pres Signed|[HS] Speaker Signed", status)
                or re.match(r"[HS] Passed 3rd", status) and status[0] != chamber):
            note("passed both chambers, no later record", said)
        if what == "not enacted" and re.search(r"subst for", status):
            note("final version reads as replaced", said)
        live = {v["CurrentStatus.Status"] for v in active}
        if len(live) > 1:
            note("active versions disagree",
                 "; ".join(f"{v['BillId']}: {v['CurrentStatus.Status']}" for v in active))
        by_id = defaultdict(set)
        for v in versions:
            by_id[v["BillId"]].add(v["CurrentStatus.Status"])
        for bill_id, seen in by_id.items():
            if len(seen) > 1 or any(v.get("merged") for v in versions if v["BillId"] == bill_id):
                note("service returned a version twice", f"{bill_id}: {' | '.join(sorted(seen))}")

    by_number = defaultdict(set)
    for kind, chamber, number in groups:
        by_number[number].add(kind)
    for (kind, chamber, number) in groups:
        if kind == "I" and len(by_number[number]) > 1:
            residue.append({"biennium": biennium, "chamber": chamber, "number": number,
                            "legType": kind, "reason": "number shared with a bill",
                            "detail": "join on legType too, not on number alone"})
    # Skipped numbers inside each chamber's run of bill numbers.
    for chamber in "HS":
        have = sorted(n for k, c, n in groups if k == "B" and c == chamber)
        for a, b in zip(have, have[1:]):
            if b - a > 1:
                residue.append({"biennium": biennium, "chamber": chamber, "number": a + 1,
                                "legType": "B", "reason": "no record for the number",
                                "detail": str(a + 1) if b - a == 2 else f"{a + 1} to {b - 1}"})
    return out, residue


def chapters(table, current):
    """Session-law chapter numbers that no measure carries, or that two bills
    carry. An initiative has a House and a Senate row for one chapter. The open
    biennium is skipped: its chapters are still being numbered."""
    volumes = defaultdict(lambda: defaultdict(list))
    for r in table:
        m = re.match(r"C\s+(\d+)\s+L\s+(\d\d)(?:\s+(E\d))?", r["finalStatus"], re.I)
        if m:
            year = int(m[2]) + (1900 if int(m[2]) > 90 else 2000)
            volumes[year, m[3] or ""][int(m[1])].append(r)
    out = []
    for (year, extra), have in volumes.items():
        start = year - (year + 1) % 2
        biennium = f"{start}-{(start + 1) % 100:02d}"
        if biennium >= current:
            continue
        volume = f"Laws of {year}{' ' + extra if extra else ''}"
        blank = {"biennium": biennium, "chamber": "", "number": 0, "legType": ""}
        gaps = [str(n) for n in range(1, max(have)) if n not in have]
        if gaps:
            out.append({**blank, "reason": "chapter carried by no measure",
                        "detail": f"{volume}: {' '.join(gaps)}"})
        for n, rows in have.items():
            if len(rows) > 1 and any(r["legType"] != "I" for r in rows):
                out.append({**blank, "reason": "chapter carried by two bills",
                            "detail": f"{volume} chapter {n}: {', '.join(r['bill'] for r in rows)}"})
    return out


def correct(table):
    """Apply corrections.csv to the rows it names."""
    rows = {(r["biennium"], r["chamber"], str(r["number"]), r["legType"]): r for r in table}
    with open(HERE / "corrections.csv", encoding="utf-8", newline="") as fh:
        for c in csv.DictReader(fh):
            key = c["biennium"], c["chamber"], c["number"], c["legType"]
            new = {k: c[k] for k in ("outcome", "chapterLaw", "effectiveDate", "finalStatus", "finalDate")}
            if key not in rows:
                sys.exit(f"corrections.csv: no row for {key}")
            if all(rows[key][k] == v for k, v in new.items()):
                sys.exit(f"corrections.csv: the source now agrees for {key}; remove the line")
            rows[key].update(new, source="corrected")


def misdated(table):
    """Rows whose last action falls outside their biennium and the prefiling
    before it: a veto override in a later session, or another bill's record."""
    out = []
    for r in table:
        y, day = int(r["biennium"][:4]), r["finalDate"]
        if day and not f"{y - 1}-11-01" <= day <= f"{y + 1}-12-31":
            out.append({**{k: r[k] for k in ("biennium", "chamber", "number", "legType")},
                        "reason": "last action outside the biennium", "detail": f"{day}: {r['finalStatus']}"})
    return out


def build():
    pulls = {p.stem: p for p in PULL.glob("*.csv")}
    snaps = {p.name: p for p in SNAP.iterdir() if (p / "legislation.json").exists()}
    if not pulls or not snaps:
        sys.exit(f"missing sources: {len(pulls)} pulls in {PULL}, {len(snaps)} snapshots in {SNAP}")
    biennia = sorted({*pulls, *snaps})
    current = biennia[-1]
    table, residue, conflicts = [], [], []
    for b in biennia:
        if b in pulls:
            t, r = statuses(b, read_pull(pulls[b]), b == current, "pull")
            if b in snaps:            # the snapshot is a second reading of the bills
                mine = {(x["chamber"], x["number"]): x for x in t if x["legType"] == "B"}
                theirs = {(x["chamber"], x["number"]): x
                          for x in statuses(b, read_snapshot(snaps[b]), b == current, "")[0]}
                for k in sorted({*mine, *theirs}):
                    p, s = mine.get(k), theirs.get(k)
                    keep = ("outcome", "vetoed", "partialVeto", "chapterLaw")
                    if not p or not s or any(p[c] != s[c] for c in keep):
                        conflicts.append((b, *k, p and [p[c] for c in keep], s and [s[c] for c in keep]))
        else:
            t, r = statuses(b, read_snapshot(snaps[b]), b == current, "snapshot")
            have = {x["number"] for x in t}
            listed = json.loads((snaps[b] / "status.json").read_text(encoding="utf-8"))
            for n in sorted(int(x) for x in listed):
                if n not in have:
                    kind, chamber = next(((k, c) for lo, hi, k, c in RANGES if lo <= n <= hi), ("", ""))
                    day, line = listed[str(n)][-1]
                    r.append({"biennium": b, "chamber": chamber, "number": n, "legType": kind,
                              "reason": "listed in status.json, no record", "detail": f"{day}: {line}"})
        table += t
        residue += r
    correct(table)
    residue += chapters(table, current) + misdated(table)
    table.sort(key=lambda x: (x["biennium"], x["number"], x["legType"], x["chamber"]))
    residue.sort(key=lambda x: (x["biennium"], x["number"], x["legType"], x["chamber"], x["reason"], x["detail"]))
    for r in residue:
        r["number"] = r["number"] or ""
    return table, residue, conflicts, current


def as_csv(rows, cols):
    buf = io.StringIO()
    w = csv.DictWriter(buf, cols, lineterminator="\n")
    w.writeheader()
    w.writerows(rows)
    return buf.getvalue()


def check(files, current, strict):
    failed = False
    for name, text in files.items():
        path = HERE / name
        old = Counter(path.read_text(encoding="utf-8").splitlines()) if path.exists() else Counter()
        new = Counter(text.splitlines())
        closed = lagging = 0
        for line in (old - new) + (new - old):
            if line.startswith(current + ","):
                lagging += 1
            else:
                closed += 1
                print(f"  {name} {'extra' if line in old else 'missing'}: {line[:150]}")
        print(f"{name}: {closed} closed-biennium lines differ, {lagging} {current} lines trail the snapshot")
        failed |= bool(closed or (strict and lagging))
    return failed


def main():
    table, residue, conflicts, current = build()
    keys = Counter((r["biennium"], r["chamber"], r["number"], r["legType"]) for r in table)
    if max(keys.values()) > 1:
        sys.exit(f"duplicate keys: {[k for k, n in keys.items() if n > 1][:5]}")
    files = {"bill-status.csv": as_csv(table, COLS), "residue.csv": as_csv(residue, RES_COLS)}
    for c in conflicts:
        print("  snapshot and pull disagree:", c)
    if "--check" in sys.argv:
        failed = check(files, current, "--open" in sys.argv)
        sys.exit(1 if failed or conflicts else 0)
    for name, text in files.items():
        (HERE / name).write_text(text, encoding="utf-8", newline="")
    print(f"{len(table)} rows, {len({r['biennium'] for r in table})} biennia, open: {current}")
    print("outcome:", dict(Counter(r["outcome"] for r in table).most_common()))
    print("residue:", dict(Counter(r["reason"] for r in residue).most_common()))


if __name__ == "__main__":
    main()
