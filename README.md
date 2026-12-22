# ApplyBook

A working index of **200 companies hiring for tech roles in India** — GCCs, MNCs, startups, and product-based companies (PBCs) — with official careers and internship links and a local, to-do-style application tracker.

Static HTML, CSS, and vanilla JavaScript. No framework, no build step, no runtime backend, no database, no accounts, no analytics, and no third-party requests.

## What it does

- **Jobs** (`#/jobs`) — regular, non-internship tech roles. Every row links to the company's official careers portal.
- **Internships** (`#/internships`) — dedicated internship/student pages and early-career pages first; companies without a dedicated page are still shown with a clear **“No dedicated internship page — check careers portal”** label.
- **Tracker** (`#/tracker`) — a plain ledger for applications: status, role, next step, follow-up date, and notes. Data stays in this browser's `localStorage`; export/import JSON is included.

Browse features: search across company, city, tech area, and sector; segment filters with counts; tech-area, city, and sector filters; “dedicated internship pages only” toggle; paginated results (30 at a time).

## Stack

| Layer | Choice |
| --- | --- |
| Frontend | `index.html`, `assets/styles.css`, `assets/app.js` — no dependencies |
| Data | `data/companies.json` — static JSON file |
| Tracker storage | Browser `localStorage` under `applybook.tracker.v1` |
| Validation | `scripts/validate_data.py` — Python 3 standard library |
| Link checking | `scripts/check_links.py` — Python 3 standard library |
| Hosting | GitHub Pages via GitHub Actions |
| Automation | GitHub Actions: data validation, Pages deploy, weekly link health check |

## Run locally

The site fetches `data/companies.json`, so serve the folder over HTTP rather than opening `index.html` directly:

```bash
python -m http.server 8000
# open http://localhost:8000
```

Validate the data and check links:

```bash
python scripts/validate_data.py
python scripts/check_links.py
```

Useful link-checker options:

```bash
python scripts/check_links.py --json link-report.json --markdown link-report.md
python scripts/check_links.py --workers 8 --timeout 20
```

The checker exits `0` when there are no broken or unreachable links. `401`, `403`, and `429` responses, bot-challenge pages, and TLS-chain errors are reported as **manual review** warnings and do not fail the run; `4xx` failures and persistent `5xx`/network errors do.

## Project layout

```text
index.html                     Single-page app shell and method notes
assets/
  styles.css                   Monochrome ledger design system
  app.js                       Routing, filters, rendering, tracker, import/export
  favicon.svg                  Square monochrome favicon
data/
  companies.json               The curated index (source of truth)
scripts/
  validate_data.py             Schema and count validation
  check_links.py               Concurrent HTTP link checker
.github/workflows/
  ci.yml                       Validate data and syntax-check code on push/PR
  deploy.yml                   Validate, assemble, and deploy to GitHub Pages
  link-check.yml               Weekly/manual link check; opens or updates an issue
README.md
```

## Data model

`data/companies.json` has this shape:

```json
{
  "meta": {
    "version": 1,
    "updatedAt": "2026-12-22",
    "total": 200,
    "counts": { "gcc": 50, "mnc": 50, "startup": 50, "pbc": 50 }
  },
  "companies": [
    {
      "id": "google-india",
      "name": "Google India",
      "segment": "gcc",
      "sectors": ["Big Tech", "Cloud", "AI/ML"],
      "techAreas": ["swe", "ml", "cloud", "sre"],
      "indiaLocations": ["Bengaluru", "Hyderabad", "Pune", "Gurugram"],
      "careersUrl": "https://www.google.com/about/careers/applications/",
      "internshipsUrl": "https://www.google.com/about/careers/applications/students/",
      "internshipLinkType": "dedicated",
      "linkStatus": "ok",
      "lastVerified": "2026-12-22",
      "note": "Filter location to India."
    }
  ]
}
```

### Segments

| Segment | Rule |
| --- | --- |
| `gcc` | India-based global capability / engineering center of a global organization |
| `mnc` | Multinational IT services, consulting, or enterprise/product company operating in India |
| `startup` | Venture-backed, high-growth private company |
| `pbc` | Established product-first company — bootstrapped, listed, or scaled product business |

One primary segment per company. Sector and tech-area tags are descriptive, not mutually exclusive.

### Controlled vocabularies

- `segment`: `gcc`, `mnc`, `startup`, `pbc`
- `techAreas`: `swe` (software engineering), `ml` (ML/AI), `data`, `cloud` (cloud/DevOps), `sre` (SRE/infrastructure), `security`, `mobile`, `embedded` (embedded/hardware)
- `internshipLinkType`:
  - `dedicated` — a page specifically for internships/students
  - `early-careers` — a graduate/early-career page that includes internships
  - `fallback` — no dedicated page found; `internshipsUrl` must equal `careersUrl`
- `linkStatus`: `ok` (automated check returned 2xx) or `manual` (verified through browser/search where automated checks are blocked)

### Rules enforced by `validate_data.py`

- Exactly 200 companies, 50 in each segment.
- Unique kebab-case `id`, unique company name, unique `careersUrl` and `internshipsUrl`.
- HTTPS URLs only; no credentials, fragments, whitespace, or common tracking parameters.
- `fallback` internships reuse `careersUrl`; `dedicated`/`early-careers` links must be a different URL.
- Required fields, controlled vocabularies, 1–3 sectors, 1–5 tech areas, 1–6 India locations.
- `meta.total`, `meta.counts`, and `meta.updatedAt` must agree with the actual data.

## Link policy and verification

- Only official company domains or official applicant-tracking-system (ATS) tenants are used. No LinkedIn, Naukri, Glassdoor, Indeed, Unstop, Internshala, or other aggregators.
- Links are checked with automated HTTP requests. Where bot protection blocks automated checks, the page is verified manually and the company is marked `linkStatus: "manual"`.
- `lastVerified` records when a company's links were last checked.
- Tech-area tags describe typical engineering disciplines, **not live vacancies**. The site links out to official career portals; it does not scrape or mirror job listings.
- A `fallback` internship link is not a claim that the company currently runs an internship program — it points to the careers portal where early-career roles would appear.

## Tracker details

- Storage key: `applybook.tracker.v1` in `localStorage`.
- Statuses: `saved`, `applied`, `interview`, `offer`, `rejected`, `withdrawn`.
- Optional fields per company: role applied for, next step, follow-up date (`YYYY-MM-DD`), notes.
- Follow-ups that are due or overdue are stamped in the tracker; entries with follow-ups sort first.
- Export produces `applybook-tracker-YYYY-MM-DD.json` with `{ app, version, exportedAt, entries }`.
- Import validates entries and lets you **Merge** (newer `updatedAt` wins, new entries are added) or **Replace** the current tracker.
- Tracker data is per browser and per device. Clearing site data, using another browser, or using another device will not carry entries over — export a backup first.
- Tracker notes and imported text are rendered as text, never as HTML.

## Deploy to GitHub Pages

1. Create a GitHub repository and push this folder to the `main` branch.
2. In the repository, open **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**.
3. Push to `main` (or run the **Deploy to GitHub Pages** workflow manually from the Actions tab).
4. The workflow validates the data, copies `index.html`, `assets/`, and `data/companies.json` into `_site/`, and deploys it with the official Pages actions.

Notes:

- On GitHub's free plan, Pages requires a public repository (private-repo Pages needs GitHub Pro or higher).
- All paths are relative, so the site works at `https://<user>.github.io/<repo>/` without configuration.
- The **Link health** workflow runs weekly on Mondays at 03:30 UTC and can be triggered manually. If it finds broken/unreachable links, it uploads a report artifact and opens or updates an issue labelled `link-health`. It needs `issues: write` permission, which is declared in the workflow file.
- No secrets or environment variables are required.

## Updating the index

1. Edit `data/companies.json`.
2. Run `python scripts/validate_data.py`.
3. Run `python scripts/check_links.py --json link-report.json --markdown link-report.md` and fix or manually review anything reported.
4. Update `lastVerified` for changed rows and set `meta.updatedAt` to the latest `lastVerified` date.
5. Commit and push; CI validates and Pages deploys automatically.

If a company is removed from the data file, its tracker entry is pruned from `localStorage` on the next load; export first if you want to keep a record.

## Design notes

The interface is deliberately monochrome and utilitarian: black, white, and neutral grays; zero border radius; 1–2px rules; hard offset shadows only on dialogs; system sans and monospace stacks; no external fonts, icons, images, gradients, blur, or animations. The directory behaves like a printed ledger: numbered rows, boxed labels, exposed table rules, and text-first controls.
