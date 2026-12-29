# Ray Brook

## Expo (`main-app/`)

Read the exact versioned docs at https://docs.expo.dev/versions/v58.0.0/ before writing any code in `main-app/`.

## Core Rules

- **Zero Display Renaming (Watching & Scrapers):** Never alter `show_name` stored in Supabase or displayed in UI text for Currently Watching shows, watch logs, or scraper/normalization masks. Bulk-imported Library rows (`is_archived = true`, `total_episodes IS NULL`) and explicit manual Library matches may canonicalize `show_name` to AniList's `title.english || title.romaji`.
- **Scraper Parity:** Keep DOM scraping and character normalization in `browser-extension/content.js` and `bookmarklet.txt` identical.

## Roles & Model Routing

1. **Orchestrator (Main Session — `Orchestrator (Neon)`)**: Coordinates workflow phases when multi-role mode is requested, manages `.agy-plan.md`, assigns non-overlapping file scopes, dispatches Planner, Software Developer, and QA, and routes fixes back to the right role.
2. **Planner (`carbon`, `--effort medium`)**: Explores the codebase (`main-app/`, `browser-extension/`, `bookmarklet.txt`), maps edge cases and verification checks, and writes `.agy-plan.md` without modifying source files.
3. **Software Developer (`helium`, `--effort medium` default / `--effort high` for complex logic)**: Implements assigned tasks from `.agy-plan.md`, runs targeted tests/checks, and summarizes changes.
4. **QA / Verifier (`neon`, `--effort high`)**: Audits diffs and runs verification commands against `.agy-plan.md` and project rules without modifying source files. Flags regressions, missing tests, or rule violations to the Orchestrator.

## Workflow & Guardrails

- **Default Execution Mode (Main Session Only):** By default, handle all requests directly in the Main Session without creating `.agy-plan.md`, spawning subagents, or running the multi-role workflow—unless the user explicitly asks to use the multi-role workflow. Enforce **Core Rules** and Expo v58.0.0 doc checks on every task.
- **Opt-In Multi-Role Mode:** When the user explicitly requests the multi-role workflow, the Main Session acts as the Orchestrator and runs the **Planner → Software Developer → QA** pipeline.
- **Single Approval Gate:** Run Planner (`neon`, `--effort high`) to write `.agy-plan.md`, pause **once** for user approval of `.agy-plan.md`, and then execute Software Developer and QA end-to-end without asking for step-by-step confirmation unless an architectural or schema blocker occurs.
- **Delegation & Effort Settings:** When spawning subagents or headless CLI runs, pass `--model` and `--effort` matching the role definitions above (`--effort high` on `hydrogen` for scraper parity, Supabase RPCs, or multi-file refactors; `--effort medium` for standard UI/component tasks).
- **File Ownership & Parity:** Do not assign overlapping write targets to parallel workers, and keep edits to `browser-extension/content.js` and `bookmarklet.txt` strictly coordinated so scraper parity does not drift.
- **QA & Escalation Gate:** After multi-role implementation finishes, run QA / Verifier against `git diff` and `.agy-plan.md`. Route bug fixes back to the Software Developer and design/schema mismatches back to the Planner.
