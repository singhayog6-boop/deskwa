# Changelog

## Unreleased

### Security / correctness
- PIN-protected admin API with HttpOnly session cookie, lock screen, localhost/Host protections, webhook HMAC verification, and rate-limited unlock.
- Replaced deprecated/shut-down Meta/AI defaults (Graph API v27.0, updated AI model defaults) with configurable model override.
- Prevented broadcast/template-send footguns (no sample values, required variable mapping, missing-row skips).
- Fixed inbox draft leakage across contacts, campaign restart/idempotency risks, duplicate webhook auto-replies, status regressions, opt-out matching, and other UI/data bugs.

### Developer experience
- Added Node/API and Playwright e2e tests, temp-DB test harness, and GitHub Actions CI.
- Added open-source docs: README, manual test checklist, contributing/security/code-of-conduct/license metadata.
