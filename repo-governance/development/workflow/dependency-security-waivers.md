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

## 2026-12-22 parse5 security update

The bump date is 2026-12-22 and the 60-day cutoff is 2026-10-23. The migration owner authorized dependencies at least
seven days old and free of known vulnerabilities. The migration agent applied this waiver under that authorization.

### parse5 8.1.1

Published 2026-11-07. This security release falls after the cutoff and fixes the following advisory. No compatible
patched version meets the cutoff. The release requires `entities` 9.0.0, published 2026-10-29, which also falls after
the cutoff. OSV returned no known advisories for either selected version.

- [GHSA-wp8c-jm64-5g84](https://github.com/advisories/GHSA-wp8c-jm64-5g84) — high, CVE-2026-133245.
- [Upstream release](https://github.com/inikulin/parse5/releases/tag/v8.1.1) and
  [Snyk advisory](https://security.snyk.io/vuln/SNYK-JS-PARSE5-22742152) identify the patched release.

The [NVD API](https://services.nvd.nist.gov/rest/json/cves/2.0?cveId=CVE-2026-133245) returns this CVE with status
Awaiting Analysis. Snyk lists no direct vulnerabilities for the selected versions of
[parse5](https://security.snyk.io/package/npm/parse5/8.1.1) and
[entities](https://security.snyk.io/package/npm/entities/9.0.0). The CISA KEV catalog dated 2026-12-18 does not list
this CVE. FIRST reported an EPSS score of 0.645% on 2026-12-21.

## 2026-12-22 browser security update

The migration owner authorized the exact official browser and test-tooling security patches younger than seven days,
with a clean dependency audit. The locked Playwright 1.64.0 includes Chromium 156.0.8078.4, which predates the Chrome
security fix for [CVE-2026-155242](https://nvd.nist.gov/vuln/detail/CVE-2026-155242) in version 159.0.8154.112. The
[Playwright 1.66.1 release](https://github.com/microsoft/playwright/releases/tag/v1.66.1) updates Chrome for Testing and
its headless shell to 161.0.8219.4, revision 1260, as recorded in the
[upstream browser manifest](https://raw.githubusercontent.com/microsoft/playwright/v1.66.1/packages/playwright-core/browsers.json).

- `@playwright/test` 1.66.1 was published 2026-12-17 at 23:42:38.333 UTC.
- `playwright` 1.66.1 was published 2026-12-17 at 23:43:04.519 UTC.
- `playwright-core` 1.66.1 was published 2026-12-17 at 23:46:01.714 UTC.

The three exact version selectors exempted these packages from the seven-day release-age floor until 2026-12-24 at
23:46:02 UTC. The exclusions were removed after that time. The migration agent verified the registry integrity values
and exact-version OSV queries, and the isolated frozen graph returned zero findings from `pnpm audit --audit-level low`.
No unrelated dependency version changed.
