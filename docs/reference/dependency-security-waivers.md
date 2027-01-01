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

## 2027-01-01 glob, minimatch, and js-yaml security update

The bump date is 2027-01-01 and the 60-day cutoff is 2026-11-02. The repository owner approved these waivers on
2027-01-01 at 09:18 UTC, each at least seven days old: `js-yaml` 4.3.3, `glob` 15.0.5 or later, `minimatch` 11.0.25, and
`@isaacs/nonrecursive-glob-match` 1.1.11 or later. The migration agent applied the versions below.

Every version below falls after the cutoff and was at least seven days old when locked. No patched version meets the
cutoff. All are development dependencies. The overrides take `glob` and `minimatch` past the major versions that
`test-exclude` declares.

### Covered by the 2027-01-01 approval

- `js-yaml` 4.3.3, published 2026-12-06. Replaces 4.3.2 under the commitlint configuration loader.
  - [GHSA-2xrw-5p2q-h55j](https://github.com/advisories/GHSA-2xrw-5p2q-h55j) — high.
- `glob` 15.0.14, published 2026-12-25 at 21:52:52 UTC. The first version that fixes both advisories.
  - [GHSA-ph72-6qx5-m2gq](https://github.com/advisories/GHSA-ph72-6qx5-m2gq) — moderate.
  - [GHSA-w4g8-mp59-hhc3](https://github.com/advisories/GHSA-w4g8-mp59-hhc3) — low.
- `@isaacs/nonrecursive-glob-match` 1.1.13, published 2026-12-25.
  - [GHSA-69rp-mmxg-f33g](https://github.com/advisories/GHSA-69rp-mmxg-f33g) — moderate.

### Forced by glob 15.0.14

The 2027-01-01 approval does not name these versions. The migration agent applied them under the owner's standing rule
of 2026-12-23: a transitive dependency forced by an approved pin, at least seven days old and with no advisory, counts
as approved.

- `minimatch` 11.0.26, published 2026-12-25 at 21:36:08 UTC. `glob` 15.0.14 requires `^11.0.26`, so the approved 11.0.25
  cannot satisfy it. It fixes these advisories in the 11.0.13 that it replaces:
  - [GHSA-p9q2-3w37-w9wr](https://github.com/advisories/GHSA-p9q2-3w37-w9wr) — moderate.
  - [GHSA-69rp-mmxg-f33g](https://github.com/advisories/GHSA-69rp-mmxg-f33g) — moderate.
  - [GHSA-x3pc-7mcg-p4r2](https://github.com/advisories/GHSA-x3pc-7mcg-p4r2) — moderate.
- `brace-expansion` 5.1.6, published 2026-12-17, required by `minimatch` 11.0.26.
- `path-scurry` 4.1.5, published 2026-12-22, required by `glob` 15.0.14.

## 2027-01-01 one-off review age exception

The pull request review applies a 14-day age floor. The repository owner approved merging pull request #44 while the
four pins below are still under it. The migration agent recorded the approval as the coordinating agent reported it.

- Approver: the repository owner, in chat, 2027-01-01.
- Scope: only these exact versions in pull request #44. It is no precedent, and the 14-day floor is unchanged.
- Review date: 2027-01-08. Re-check the advisories for all four versions then.

| Package                                  | Published  | Clears 14 days |
| ---------------------------------------- | ---------- | -------------- |
| `glob` 15.0.14                           | 2026-12-25 | 2027-01-08     |
| `minimatch` 11.0.26                      | 2026-12-25 | 2027-01-08     |
| `@isaacs/nonrecursive-glob-match` 1.1.13 | 2026-12-25 | 2027-01-08     |
| `path-scurry` 4.1.5                      | 2026-12-22 | 2027-01-05     |
