---
description: >-
  Records approved dependency security waivers and the advisories requiring versions newer than the soak cutoff.
when_to_use: >-
  Use when reviewing or updating a dependency selected through the security waiver path.
---

# Dependency Security Waiver Register

## 2026-12-20 migration

The bump date is 2026-12-20 and the 60-day cutoff is 2026-10-21. The owner authorized the migration with dependencies at
least seven days old and free of known vulnerabilities. The migration agent applied the waivers below under that
authorization. Each version patches the listed advisories, and no patched version in the examined compatible major range
met the 60-day cutoff. Registry release metadata and advisory data were checked on the bump date. The post-update full
`pnpm audit --audit-level=low` reported zero vulnerabilities at every severity.

### cross-spawn 7.1.2

Published 2026-11-29. Security waiver applies because the patched release is newer than the cutoff.

- [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) — critical.
- [GHSA-m6qr-m48x-3xhh](https://github.com/advisories/GHSA-m6qr-m48x-3xhh) — high.
- [GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f) — high.

### dompurify 3.5.1

Published 2026-12-02. Security waiver applies because the patched release is newer than the cutoff.

- [GHSA-c6gr-qvv4-5v3f](https://github.com/advisories/GHSA-c6gr-qvv4-5v3f) — low.
- [GHSA-cg2g-xh64-v4q7](https://github.com/advisories/GHSA-cg2g-xh64-v4q7) — low.
- [GHSA-mrv2-3pqr-j5jr](https://github.com/advisories/GHSA-mrv2-3pqr-j5jr) — low.
- [GHSA-qm7q-q8h9-jg8q](https://github.com/advisories/GHSA-qm7q-q8h9-jg8q) — moderate.
- [GHSA-hrxw-jjj6-2g2j](https://github.com/advisories/GHSA-hrxw-jjj6-2g2j) — high.

### glob 14.0.9

Published 2026-12-08. Security waiver applies because the patched release is newer than the cutoff.

- [GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4) — moderate.
- [GHSA-qxr8-q827-836c](https://github.com/advisories/GHSA-qxr8-q827-836c) — moderate.
- [GHSA-c6wh-w8c3-cv3g](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g) — moderate.

### minimatch 11.0.13

Published 2026-12-12. Security waiver applies because the patched release is newer than the cutoff.

- [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) — moderate.
- [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) — moderate.

### semver 7.8.6

Published 2026-11-02. Security waiver applies because the patched release is newer than the cutoff.

- [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) — moderate.

## Soak-path patches

`undici` 8.12.3 and `fast-uri` 3.1.9 were published on 2026-10-19 and use the 60-day soak path.
