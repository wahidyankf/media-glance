# Test suites

Unit tests exercise authored frontend and tooling behavior without browser or server journeys. Lua unit and
runtime tests live under `lua/`. Integration tests verify the installed Git hook against temporary local
repositories, and the browser journeys under `browser/` drive a local viewer; both are integration tests. The
end-to-end test, `lua/e2e.lua`, installs the matching release from GitHub and runs only in the scheduled workflow.
Go tests live beside the packages they exercise; integration tests use the `integration` build tag.
