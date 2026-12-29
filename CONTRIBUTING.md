# Contributing to DeskWA

Thanks for helping improve DeskWA.

## Before you start
- Read `README.md` and `SECURITY.md`.
- Do not open public issues for security vulnerabilities (see `SECURITY.md`).
- Do not include real tokens, API keys, PINs, phone numbers, customer data, `.env`, or `data/` in issues, PRs, logs, or screenshots.

## Development setup
1. Install Node.js 22.12+.
2. Install dependencies: `npm ci`
3. Run dev server: `npm run dev`
4. Run checks before opening a PR:
   - `npm run lint`
   - `npm run build`
   - `npm test`
   - `npm run test:e2e` (or at least the relevant e2e)

## Pull requests
- Keep changes small and focused.
- Add or update tests for bug fixes and behavior changes.
- Use fake data only in screenshots/tests.
- Do not commit `data/`, `.env*`, logs, or local databases.
- Describe the problem, the fix, and how you verified it.

## Reporting bugs
Use the bug report template and include reproduction steps, expected/actual behavior, and logs with secrets redacted.
