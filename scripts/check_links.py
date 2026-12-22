#!/usr/bin/env python3
"""Check ApplyBook's official career and internship links.

Uses only the Python standard library. Run from the repository root:

    python scripts/check_links.py
    python scripts/check_links.py --json link-report.json --markdown link-report.md

Exit codes:
    0 - no broken or unreachable links (401/403/429 bot blocks are reported as
        manual-review warnings and do not fail the run)
    1 - at least one broken (4xx) or unreachable (5xx / network) link
    2 - the data file could not be read
"""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import socket
import ssl
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DATA = ROOT / "data" / "companies.json"

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0.0.0 Safari/537.36"
)
HEADERS = {
    "User-Agent": USER_AGENT,
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Cache-Control": "no-cache",
}
SSL_CONTEXT = ssl.create_default_context()
STATUS_ORDER = {"broken": 0, "unreachable": 1, "manual": 2, "ok": 3}


def short_error(exc: BaseException) -> str:
    if isinstance(exc, HTTPError):
        return f"HTTP {exc.code} {exc.reason}"
    if isinstance(exc, URLError):
        return f"URL error: {exc.reason}"
    if isinstance(exc, (TimeoutError, socket.timeout)):
        return "Timed out"
    if isinstance(exc, ssl.SSLError):
        return f"TLS error: {exc.reason}"
    return f"{type(exc).__name__}: {exc}"


def request_once(url: str, timeout: float) -> tuple[str, int | None, str, str]:
    """Return (kind, http_status, final_url, detail). kind is ok/manual/broken/unreachable."""
    request = Request(url, headers=HEADERS, method="GET")
    try:
        with urlopen(request, timeout=timeout, context=SSL_CONTEXT) as response:
            status = getattr(response, "status", None) or response.getcode()
            final_url = response.geturl()
            try:
                response.read(512)
            except Exception:
                pass
            if 200 <= status < 300:
                final_host = (urlparse(final_url).hostname or "").lower()
                if any(token in final_host for token in ("perfdrive.com", "captcha", "challenge")):
                    return "manual", status, final_url, "Bot challenge page; verify in a browser"
                return "ok", status, final_url, ""
            if status in (401, 403, 429):
                return "manual", status, final_url, "Bot protection or rate limit; verify in a browser"
            if 400 <= status < 500:
                return "broken", status, final_url, f"HTTP {status}"
            return "unreachable", status, final_url, f"Unexpected HTTP {status}"
    except HTTPError as exc:
        status = exc.code
        final_url = exc.geturl() or url
        detail = f"HTTP {status} {exc.reason}"
        try:
            exc.close()
        except Exception:
            pass
        if status in (401, 403, 429):
            return "manual", status, final_url, "Bot protection or rate limit; verify in a browser"
        if 400 <= status < 500:
            return "broken", status, final_url, detail
        if 500 <= status < 600:
            return "unreachable", status, final_url, detail
        return "unreachable", status, final_url, detail
    except URLError as exc:
        if isinstance(exc.reason, ssl.SSLError):
            return "manual", None, url, f"TLS error ({exc.reason}); check in a browser"
        return "unreachable", None, url, short_error(exc)
    except ssl.SSLError as exc:
        return "manual", None, url, f"TLS error ({exc}); check in a browser"
    except (TimeoutError, socket.timeout, ConnectionError, OSError) as exc:
        return "unreachable", None, url, short_error(exc)


def check_url(url: str, timeout: float, retries: int = 1) -> dict:
    started = time.monotonic()
    kind, status, final_url, detail = request_once(url, timeout)
    attempts = 1
    while kind == "unreachable" and attempts <= retries:
        attempts += 1
        time.sleep(1.0)
        kind, status, final_url, detail = request_once(url, timeout)

    warnings: list[str] = []
    original = urlparse(url)
    final = urlparse(final_url)
    if final_url != url and final.hostname == original.hostname:
        original_path = original.path.rstrip("/")
        final_path = final.path.rstrip("/")
        if original_path and not final_path:
            warnings.append("Redirected to the site root; confirm the careers page still exists")

    return {
        "url": url,
        "status": kind,
        "httpStatus": status,
        "finalUrl": final_url,
        "detail": detail,
        "warnings": warnings,
        "attempts": attempts,
        "elapsedMs": int((time.monotonic() - started) * 1000),
    }


def collect_targets(companies: list[dict]) -> dict[str, list[dict]]:
    targets: dict[str, list[dict]] = {}
    for company in companies:
        for field, label in (("careersUrl", "careers"), ("internshipsUrl", "internships")):
            url = company.get(field)
            if not isinstance(url, str) or not url:
                continue
            targets.setdefault(url, []).append(
                {"id": company.get("id", ""), "name": company.get("name", ""), "field": label}
            )
    return targets


def sort_results(results: list[dict]) -> list[dict]:
    def key(result: dict) -> tuple:
        first = result["usedBy"][0] if result["usedBy"] else {"name": "", "field": ""}
        return (
            STATUS_ORDER.get(result["status"], 9),
            first.get("name", "").casefold(),
            first.get("field", ""),
            result["url"],
        )

    return sorted(results, key=key)


def markdown_escape(value: object) -> str:
    return str(value).replace("|", "\\|").replace("\n", " ")


def build_markdown(report: dict) -> str:
    summary = report["summary"]
    lines: list[str] = []
    lines.append("# Link health report - ApplyBook")
    lines.append("")
    lines.append(f"Generated: `{report['generatedAt']}`")
    lines.append("")
    lines.append("## Summary")
    lines.append("")
    lines.append(f"- Unique URLs checked: **{summary['uniqueUrls']}** ({summary['references']} references)")
    lines.append(f"- OK (2xx): **{summary['ok']}**")
    lines.append(f"- Manual review (401/403/429): **{summary['manual']}**")
    lines.append(f"- Broken (4xx): **{summary['broken']}**")
    lines.append(f"- Unreachable (5xx/network): **{summary['unreachable']}**")
    lines.append("")

    failures = [r for r in report["results"] if r["status"] in ("broken", "unreachable")]
    lines.append("## Broken or unreachable links")
    lines.append("")
    if not failures:
        lines.append("None.")
    else:
        lines.append("| Company | Field | URL | HTTP | Detail | Final URL |")
        lines.append("| --- | --- | --- | --- | --- | --- |")
        for result in failures:
            for ref in result["usedBy"]:
                final = "" if result["finalUrl"] == result["url"] else result["finalUrl"]
                lines.append(
                    "| {name} | {field} | {url} | {http} | {detail} | {final} |".format(
                        name=markdown_escape(ref["name"]),
                        field=markdown_escape(ref["field"]),
                        url=markdown_escape(result["url"]),
                        http=markdown_escape(result["httpStatus"] if result["httpStatus"] is not None else "-"),
                        detail=markdown_escape(result["detail"] or "-"),
                        final=markdown_escape(final or "-"),
                    )
                )
    lines.append("")

    manual = [r for r in report["results"] if r["status"] == "manual"]
    lines.append("## Manual review - blocked to automated checks")
    lines.append("")
    if not manual:
        lines.append("None.")
    else:
        lines.append("Open these in a browser. If a link is dead or no longer relevant, update `data/companies.json`.")
        lines.append("")
        lines.append("| Company | Field | URL | HTTP |")
        lines.append("| --- | --- | --- | --- |")
        for result in manual:
            for ref in result["usedBy"]:
                lines.append(
                    "| {name} | {field} | {url} | {http} |".format(
                        name=markdown_escape(ref["name"]),
                        field=markdown_escape(ref["field"]),
                        url=markdown_escape(result["url"]),
                        http=markdown_escape(result["httpStatus"] if result["httpStatus"] is not None else "-"),
                    )
                )
    lines.append("")

    warned = [r for r in report["results"] if r.get("warnings")]
    if warned:
        lines.append("## Redirect warnings")
        lines.append("")
        lines.append("| Company | Field | URL | Final URL | Warning |")
        lines.append("| --- | --- | --- | --- | --- |")
        for result in warned:
            for ref in result["usedBy"]:
                for warning in result["warnings"]:
                    lines.append(
                        "| {name} | {field} | {url} | {final} | {warning} |".format(
                            name=markdown_escape(ref["name"]),
                            field=markdown_escape(ref["field"]),
                            url=markdown_escape(result["url"]),
                            final=markdown_escape(result["finalUrl"]),
                            warning=markdown_escape(warning),
                        )
                    )
        lines.append("")

    lines.append("_Generated by `scripts/check_links.py`._")
    lines.append("")
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description="Check ApplyBook career and internship URLs.")
    parser.add_argument("--data", type=Path, default=DEFAULT_DATA, help="Path to companies.json")
    parser.add_argument("--timeout", type=float, default=15.0, help="Per-request timeout in seconds")
    parser.add_argument("--workers", type=int, default=12, help="Concurrent workers")
    parser.add_argument("--json", type=Path, help="Write a JSON report to this path")
    parser.add_argument("--markdown", type=Path, help="Write a Markdown report to this path")
    parser.add_argument("--quiet", action="store_true", help="Suppress the per-category listing")
    args = parser.parse_args()

    try:
        payload = json.loads(args.data.read_text(encoding="utf-8"))
        companies = payload["companies"]
        if not isinstance(companies, list):
            raise ValueError("'companies' must be a list")
    except FileNotFoundError:
        print(f"ERROR: data file not found: {args.data}", file=sys.stderr)
        return 2
    except (json.JSONDecodeError, KeyError, TypeError, ValueError) as exc:
        print(f"ERROR: could not read company data from {args.data}: {exc}", file=sys.stderr)
        return 2

    targets = collect_targets(companies)
    urls = list(targets.keys())
    print(f"Checking {len(urls)} unique URLs from {len(companies)} companies with {args.workers} workers...", flush=True)

    results: list[dict] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        future_map = {pool.submit(check_url, url, args.timeout): url for url in urls}
        for future in concurrent.futures.as_completed(future_map):
            url = future_map[future]
            try:
                result = future.result()
            except Exception as exc:  # defensive: a worker should never crash the report
                result = {
                    "url": url,
                    "status": "unreachable",
                    "httpStatus": None,
                    "finalUrl": url,
                    "detail": f"Checker error: {type(exc).__name__}: {exc}",
                    "warnings": [],
                    "attempts": 1,
                    "elapsedMs": 0,
                }
            result["usedBy"] = targets[url]
            results.append(result)

    results = sort_results(results)
    counts = {key: 0 for key in ("ok", "manual", "broken", "unreachable")}
    for result in results:
        counts[result["status"]] = counts.get(result["status"], 0) + 1

    report = {
        "generatedAt": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "summary": {
            "companies": len(companies),
            "references": sum(len(refs) for refs in targets.values()),
            "uniqueUrls": len(urls),
            **counts,
        },
        "results": results,
    }

    if not args.quiet:
        for status in ("broken", "unreachable", "manual"):
            bucket = [r for r in results if r["status"] == status]
            if not bucket:
                continue
            print(f"\n{status.upper()} ({len(bucket)}):")
            for result in bucket:
                refs = ", ".join(f"{ref['name']} [{ref['field']}]" for ref in result["usedBy"])
                http = result["httpStatus"] if result["httpStatus"] is not None else "-"
                print(f"  [{http}] {result['url']}")
                print(f"        used by: {refs}")
                if result["detail"]:
                    print(f"        detail: {result['detail']}")
        print()

    print(
        "Summary: "
        f"{len(urls)} unique URLs | {counts['ok']} OK | {counts['manual']} manual | "
        f"{counts['broken']} broken | {counts['unreachable']} unreachable"
    )

    if args.json:
        args.json.parent.mkdir(parents=True, exist_ok=True)
        args.json.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"JSON report: {args.json}")

    if args.markdown:
        args.markdown.parent.mkdir(parents=True, exist_ok=True)
        args.markdown.write_text(build_markdown(report), encoding="utf-8")
        print(f"Markdown report: {args.markdown}")

    if counts["broken"] or counts["unreachable"]:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
