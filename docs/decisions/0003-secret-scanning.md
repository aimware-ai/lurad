# 0003. Secret scanning with gitleaks

- Status: accepted
- Date: 2026-12-16

## Context

Secrets must never reach the repo; gitleaks runs as a pre-commit hook and in CI. Facts found on
2026-12-16:

- The official `gitleaks/gitleaks-action` README says a `GITLEAKS_LICENSE` key from gitleaks.io
  is "required for organizations". The repo lives in the `aimware-ai` org, and getting a key
  means signing up, which needs Moe's approval.
- gitleaks is not installed on the development PC; Docker is.
- The `aimware-ai` org is on GitHub Free, so GitHub's own push protection for private repos is
  not available to us.

## Options considered

1. `gitleaks-action` with a licence key (needs a sign-up).
2. Download the gitleaks release binary in CI, pinned by version and SHA-256.
3. Run the official container image `ghcr.io/gitleaks/gitleaks` in CI and locally.

## Decision

- **CI:** option 2. The workflow downloads gitleaks 8.30.1 for linux x64 from the official
  GitHub release, checks its SHA-256 against the value pinned in the workflow, then scans the
  full history with `gitleaks git --redact`.
- **Pre-commit:** `scripts/gitleaks.mjs`, installed by simple-git-hooks. It scans staged changes
  with a gitleaks on PATH if there is one, otherwise with the pinned container image
  `ghcr.io/gitleaks/gitleaks:v8.30.1`. With neither, it blocks the commit (fails closed).
- `pnpm secrets` scans the full local history the same way.

## Consequences

- No third-party sign-up; the binary is checksum-verified.
- Upgrading gitleaks means changing the version in three places: the workflow's version and
  hash, and `GITLEAKS_VERSION` in `scripts/gitleaks.mjs`.
- Developers without Docker or gitleaks cannot commit until they install one of them.
