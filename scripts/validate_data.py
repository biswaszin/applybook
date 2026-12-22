#!/usr/bin/env python3
"""Validate ApplyBook's curated company index.

Uses only the Python standard library. Run from the repository root:

    python scripts/validate_data.py
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter
from datetime import date
from pathlib import Path
from urllib.parse import parse_qsl, urlparse

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DATA = ROOT / "data" / "companies.json"

SEGMENTS = ("gcc", "mnc", "startup", "pbc")
TARGET_COUNTS = {"gcc": 50, "mnc": 50, "startup": 50, "pbc": 50}
TARGET_TOTAL = sum(TARGET_COUNTS.values())
TECH_AREAS = ("swe", "ml", "data", "cloud", "sre", "security", "mobile", "embedded")
LINK_TYPES = ("dedicated", "early-careers", "fallback")
LINK_STATUSES = ("ok", "manual")
REQUIRED_KEYS = (
    "id",
    "name",
    "segment",
    "sectors",
    "techAreas",
    "indiaLocations",
    "careersUrl",
    "internshipsUrl",
    "internshipLinkType",
    "linkStatus",
    "lastVerified",
)
OPTIONAL_KEYS = ("note",)
ALLOWED_KEYS = set(REQUIRED_KEYS) | set(OPTIONAL_KEYS)
TRACKING_PARAMS = {"utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "fbclid", "mc_cid", "mc_eid"}

ID_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def is_iso_date(value: object) -> bool:
    if not isinstance(value, str) or not DATE_RE.match(value):
        return False
    try:
        date.fromisoformat(value)
    except ValueError:
        return False
    return True


def is_string_list(value: object, *, min_len: int, max_len: int) -> bool:
    if not isinstance(value, list) or not (min_len <= len(value) <= max_len):
        return False
    return all(isinstance(item, str) and item.strip() == item and 0 < len(item) <= 80 for item in value)


def check_url(value: object) -> list[str]:
    problems: list[str] = []
    if not isinstance(value, str) or not value:
        return ["URL must be a non-empty string"]
    if value != value.strip() or any(ch.isspace() for ch in value):
        problems.append("URL must not contain whitespace")
    parsed = urlparse(value)
    if parsed.scheme != "https":
        problems.append("URL must use https://")
    if not parsed.hostname or "." not in parsed.hostname:
        problems.append("URL must have a public hostname")
    if parsed.username or parsed.password:
        problems.append("URL must not contain credentials")
    if parsed.fragment:
        problems.append("URL must not contain a fragment")
    tracking = sorted({key for key, _ in parse_qsl(parsed.query, keep_blank_values=True) if key.lower() in TRACKING_PARAMS})
    if tracking:
        problems.append("URL contains tracking parameters: " + ", ".join(tracking))
    return problems


def validate(payload: object) -> tuple[list[str], list[str], dict]:
    errors: list[str] = []
    warnings: list[str] = []

    if not isinstance(payload, dict):
        return ["Top-level JSON value must be an object with 'meta' and 'companies'."], warnings, {}

    meta = payload.get("meta")
    companies = payload.get("companies")
    if not isinstance(meta, dict):
        errors.append("'meta' must be an object.")
        meta = {}
    if not isinstance(companies, list):
        errors.append("'companies' must be an array.")
        return errors, warnings, {}

    seen_ids: dict[str, int] = {}
    seen_names: dict[str, int] = {}
    seen_careers: dict[str, int] = {}
    seen_internships: dict[str, int] = {}
    segments = Counter()
    link_types = Counter()
    link_statuses = Counter()
    latest_verified = ""

    for index, company in enumerate(companies):
        where = f"companies[{index}]"
        if not isinstance(company, dict):
            errors.append(f"{where}: must be an object")
            continue

        name = company.get("name")
        if isinstance(name, str) and name:
            where = f"companies[{index}] ({name})"

        missing = [key for key in REQUIRED_KEYS if key not in company]
        if missing:
            errors.append(f"{where}: missing required keys: {', '.join(missing)}")
        unknown = sorted(set(company) - ALLOWED_KEYS)
        if unknown:
            errors.append(f"{where}: unknown keys: {', '.join(unknown)}")

        company_id = company.get("id")
        if not isinstance(company_id, str) or not ID_RE.match(company_id):
            errors.append(f"{where}: id must be lowercase kebab-case")
        elif company_id in seen_ids:
            errors.append(f"{where}: duplicate id '{company_id}' (first at companies[{seen_ids[company_id]}])")
        else:
            seen_ids[company_id] = index

        if not isinstance(name, str) or not name.strip():
            errors.append(f"{where}: name must be a non-empty string")
        elif len(name) > 80:
            errors.append(f"{where}: name is longer than 80 characters")
        else:
            key = name.casefold()
            if key in seen_names:
                errors.append(f"{where}: duplicate name '{name}' (first at companies[{seen_names[key]}])")
            else:
                seen_names[key] = index

        segment = company.get("segment")
        if segment not in SEGMENTS:
            errors.append(f"{where}: segment must be one of {', '.join(SEGMENTS)}")
        else:
            segments[segment] += 1

        sectors = company.get("sectors")
        if not is_string_list(sectors, min_len=1, max_len=3):
            errors.append(f"{where}: sectors must be a list of 1-3 non-empty strings")
        elif len(set(sectors)) != len(sectors):
            errors.append(f"{where}: sectors contains duplicates")

        tech_areas = company.get("techAreas")
        if not is_string_list(tech_areas, min_len=1, max_len=5):
            errors.append(f"{where}: techAreas must be a list of 1-5 strings")
        else:
            if len(set(tech_areas)) != len(tech_areas):
                errors.append(f"{where}: techAreas contains duplicates")
            bad = [item for item in tech_areas if item not in TECH_AREAS]
            if bad:
                errors.append(f"{where}: unknown techAreas: {', '.join(bad)}")

        locations = company.get("indiaLocations")
        if not is_string_list(locations, min_len=1, max_len=6):
            errors.append(f"{where}: indiaLocations must be a list of 1-6 strings")
        elif len(set(locations)) != len(locations):
            errors.append(f"{where}: indiaLocations contains duplicates")

        careers = company.get("careersUrl")
        careers_problems = check_url(careers)
        for problem in careers_problems:
            errors.append(f"{where}: careersUrl - {problem}")
        if isinstance(careers, str):
            if careers in seen_careers:
                errors.append(f"{where}: duplicate careersUrl (first at companies[{seen_careers[careers]}])")
            else:
                seen_careers[careers] = index

        internships = company.get("internshipsUrl")
        internships_problems = check_url(internships)
        for problem in internships_problems:
            errors.append(f"{where}: internshipsUrl - {problem}")
        if isinstance(internships, str):
            if internships in seen_internships:
                errors.append(f"{where}: duplicate internshipsUrl (first at companies[{seen_internships[internships]}])")
            else:
                seen_internships[internships] = index

        link_type = company.get("internshipLinkType")
        if link_type not in LINK_TYPES:
            errors.append(f"{where}: internshipLinkType must be one of {', '.join(LINK_TYPES)}")
        else:
            link_types[link_type] += 1
            if link_type == "fallback" and careers != internships:
                errors.append(f"{where}: fallback internships must use the same URL as careersUrl")
            if link_type in ("dedicated", "early-careers") and careers == internships:
                errors.append(f"{where}: {link_type} internships must not reuse careersUrl")

        link_status = company.get("linkStatus")
        if link_status not in LINK_STATUSES:
            errors.append(f"{where}: linkStatus must be one of {', '.join(LINK_STATUSES)}")
        else:
            link_statuses[link_status] += 1

        last_verified = company.get("lastVerified")
        if not is_iso_date(last_verified):
            errors.append(f"{where}: lastVerified must be an ISO date (YYYY-MM-DD)")
        elif last_verified > latest_verified:
            latest_verified = last_verified

        if "note" in company:
            note = company.get("note")
            if not isinstance(note, str):
                errors.append(f"{where}: note must be a string")
            elif len(note) > 240:
                errors.append(f"{where}: note is longer than 240 characters")

    total = len(companies)
    if total != TARGET_TOTAL:
        errors.append(f"companies: expected {TARGET_TOTAL} entries, found {total}")

    for segment in SEGMENTS:
        expected = TARGET_COUNTS[segment]
        if segments.get(segment, 0) != expected:
            errors.append(f"companies: expected {expected} '{segment}' entries, found {segments.get(segment, 0)}")

    if meta.get("version") != 1:
        errors.append("meta.version must be 1")
    if not is_iso_date(meta.get("updatedAt")):
        errors.append("meta.updatedAt must be an ISO date (YYYY-MM-DD)")
    elif latest_verified and meta.get("updatedAt") != latest_verified:
        errors.append(f"meta.updatedAt ({meta.get('updatedAt')}) must equal the latest lastVerified ({latest_verified})")
    if meta.get("total") != total:
        errors.append(f"meta.total ({meta.get('total')}) must equal companies length ({total})")
    counts = meta.get("counts")
    if not isinstance(counts, dict):
        errors.append("meta.counts must be an object")
    else:
        if set(counts) != set(SEGMENTS):
            errors.append("meta.counts must contain exactly: " + ", ".join(SEGMENTS))
        for segment in SEGMENTS:
            if counts.get(segment) != segments.get(segment, 0):
                errors.append(f"meta.counts.{segment} ({counts.get(segment)}) must equal actual count ({segments.get(segment, 0)})")

    summary = {
        "total": total,
        "segments": {segment: segments.get(segment, 0) for segment in SEGMENTS},
        "internshipLinkTypes": {key: link_types.get(key, 0) for key in LINK_TYPES},
        "linkStatuses": {key: link_statuses.get(key, 0) for key in LINK_STATUSES},
        "uniqueCareersUrls": len(seen_careers),
        "uniqueInternshipsUrls": len(seen_internships),
    }
    return errors, warnings, summary


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate ApplyBook company data.")
    parser.add_argument("--data", type=Path, default=DEFAULT_DATA, help="Path to companies.json")
    parser.add_argument("--quiet", action="store_true", help="Only print errors and the final result")
    args = parser.parse_args()

    try:
        payload = json.loads(args.data.read_text(encoding="utf-8"))
    except FileNotFoundError:
        print(f"ERROR: data file not found: {args.data}", file=sys.stderr)
        return 2
    except json.JSONDecodeError as exc:
        print(f"ERROR: invalid JSON in {args.data}: {exc}", file=sys.stderr)
        return 2

    errors, warnings, summary = validate(payload)

    if not args.quiet and summary:
        print(f"Data file: {args.data}")
        print(f"Companies: {summary['total']}")
        print("Segments: " + " | ".join(f"{k.upper()} {v}" for k, v in summary["segments"].items()))
        print("Internship links: " + " | ".join(f"{k} {v}" for k, v in summary["internshipLinkTypes"].items()))
        print("Link status: " + " | ".join(f"{k} {v}" for k, v in summary["linkStatuses"].items()))

    for warning in warnings:
        print(f"WARN: {warning}")

    if errors:
        print(f"\nFAILED - {len(errors)} validation error(s):", file=sys.stderr)
        for error in errors:
            print(f"  - {error}", file=sys.stderr)
        return 1

    print(f"OK - {summary['total']} companies validated with no errors.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
