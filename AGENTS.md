# Ray Brook

## Expo (`main-app/`)

Read the exact versioned docs at https://docs.expo.dev/versions/v58.0.0/ before writing any code in `main-app/`.

## Core Rules

- **Zero Display Renaming (Watching & Scrapers):** Never alter `show_name` stored in Supabase or displayed in UI text for Currently Watching shows, watch logs, or scraper/normalization masks. Bulk-imported Library rows (`is_archived = true`, `total_episodes IS NULL`) and explicit manual Library matches may canonicalize `show_name` to AniList's `title.english || title.romaji`.
- **Scraper Parity:** Keep DOM scraping and character normalization in `browser-extension/content.js` and `bookmarklet.txt` identical.

## Roles & Model Routing

1. **Orchestrator (Main Session — `Orchestrator (Neon)`)**: Coordinates workflow phases when multi-role mode is requested, manages `.agy-plan.md`, assigns non-overlapping file scopes, dispatches Planner, Software Developer, and QA, and routes fixes back to the right role.
2. **Planner (`carbon`, `--effort medium`)**: Explores the codebase (`main-app/`, `web-dashboard/`, `scripts/`, `browser-extension/`, `bookmarklet.txt`), maps edge cases and verification checks, and writes `.agy-plan.md` without modifying source files.
3. **Software Developer (`helium`, `--effort medium` default / `--effort high` for complex logic)**: Implements assigned tasks from `.agy-plan.md`, runs targeted tests/checks, and summarizes changes.
4. **QA / Verifier (`neon`, `--effort high`)**: Audits diffs and runs verification commands against `.agy-plan.md` and project rules without modifying source files. Flags regressions, missing tests, or rule violations to the Orchestrator.
5. **Security Auditor / Red Team (`neon`, `--effort high`, read-only — Standalone Security Audit Mode)**: Runs only when the user explicitly invokes Security Audit Mode (on a diff, scope, or pre-release audit). Performs static threat analysis and designs/suggests local abuse test cases (RLS bypasses, XSS payloads from scraped DOM, CSV formula injection, public workflow/issue secret or PII exposure) without modifying source files or targeting live production endpoints, and routes confirmed findings for Software Developer fixes when remediation is requested.

## Workflow & Guardrails

- **Default Execution Mode (Main Session Only):** By default, handle all requests directly in the Main Session without creating `.agy-plan.md`, spawning subagents, or running the multi-role workflow or Security Audit Mode—unless explicitly requested by the user. Enforce **Core Rules** and Expo v58.0.0 doc checks on every task.
- **Opt-In Multi-Role Mode:** When the user explicitly requests the multi-role workflow, the Main Session acts as the Orchestrator and runs the **Planner → Software Developer → QA** pipeline.
- **Single Approval Gate:** Run the Planner using its routed model/effort to write `.agy-plan.md`, pause **once** for user approval, and then execute Software Developer and QA end-to-end without asking for step-by-step confirmation unless an architectural or schema blocker occurs.
- **Delegation & Effort Settings:** When spawning subagents or headless CLI runs, pass `--model` and `--effort` strictly from **Roles & Model Routing** above (use `--effort high` for the Software Developer on scraper parity, Supabase RPCs, or multi-file refactors; `--effort medium` for standard UI/component tasks).
- **File Ownership & Parity:** Do not assign overlapping write targets to parallel workers, and keep edits to `browser-extension/content.js` and `bookmarklet.txt` strictly coordinated so scraper parity does not drift.
- **QA & Escalation Gate:** After multi-role implementation finishes, run QA / Verifier against `git diff` and `.agy-plan.md`. Route bug fixes back to the Software Developer and design/schema mismatches back to the Planner. Cap retries at **2 cycles** before escalating to the user.
- **Opt-In Security Audit Mode:** Standalone mode invoked only when explicitly requested by the user (usable after either Main Session or multi-role work, or before a release). Runs the read-only Security Auditor (`neon`, `--effort high`) against the requested diff or scope and reports findings; if the user requests remediation, cap Security → Dev cycles at **2 iterations** before escalating to the user. Whenever changes touch high-risk scopes (auth, Supabase RLS/RPCs, `scripts/`, `.github/workflows/`, `browser-extension/content.js`, `bookmarklet.txt`, `manifest.json`, CSV import/export `libraryImport.ts`/`csv.ts`, CORS/headers, env/secrets), proactively suggest running Security Audit Mode without auto-spawning it.
