#!/usr/bin/env bash
# Verify that Git ignores every protected path, in any letter case, so that a search which follows the ignore rules
# lists none of them. Each case runs in a disposable repository that holds a copy of the repository's own .gitignore
# and synthetic files; the checkout under test is never written. `--without-regression` runs every case except the
# isolation regression, which is how that regression runs this file again.
set -euo pipefail

# A hook or another caller can name a different repository in these variables.
local_variables=$(git rev-parse --local-env-vars)
while IFS= read -r name; do
	unset "$name"
done <<<"$local_variables"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null GIT_CONFIG_NOSYSTEM=1

repo=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
self="$repo/scripts/${BASH_SOURCE[0]##*/}"
work=$(mktemp -d "${TMPDIR:-/tmp}/protected-paths.XXXXXX")
# A signal must end the run, after the clean-up.
trap 'rm -rf -- "$work"' EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
work=$(CDPATH='' cd -- "$work" && pwd -P)
# No search for a repository climbs above the fixtures.
export GIT_CEILING_DIRECTORIES="$work"

failures=0
fail() {
	printf 'FAIL: %s\n' "$1" >&2
	failures=$((failures + 1))
}
die() {
	printf 'FAIL: %s\n' "$1" >&2
	exit 1
}

rg_binary=$(command -v rg) || die 'rg is not installed, so the search probe cannot run'
# A version manager's shim picks its tool by directory, and the search runs outside the checkout. So name the real
# binary from inside it. -ef compares the files the two names resolve to.
mise_binary=$(command -v mise) || mise_binary=''
if [[ -n $mise_binary && $rg_binary -ef $mise_binary ]]; then
	rg_binary=$(cd -- "$repo" && mise which rg) || die 'mise cannot name the rg of this checkout'
fi

# isolated_git TOP ARG...: run Git on the repository in TOP, with its Git directory named and no inherited work tree.
isolated_git() {
	local top=$1
	shift
	env -u GIT_WORK_TREE GIT_DIR="$top/.git" git -C "$top" "$@"
}
# proven_top TOP: end the run unless a Git command for TOP would use TOP as its work tree.
proven_top() {
	local found
	found=$(isolated_git "$1" rev-parse --show-toplevel) || die "there is no repository at $1"
	[[ $(CDPATH='' cd -- "$found" && pwd -P) == "$1" ]] || die "Git would write $found, not $1"
}
# fixture_git TOP ARG...: run one writing Git command in the fixture repository TOP, and nowhere else.
fixture_git() {
	local top=$1
	shift
	proven_top "$top"
	isolated_git "$top" "$@" || die "git $* failed in $top"
}
# make_tree TOP PATH...: a new repository under the fixture root, with the real .gitignore, a synthetic file at each
# PATH and at docs/note.md, and one commit of whatever the ignore rules let in.
make_tree() {
	local top=$1 path
	shift
	mkdir -p -- "$top"
	[[ $(CDPATH='' cd -- "$top" && pwd -P) == "$top" && $top == "$work"/* && ! -e $top/.git ]] ||
		die "$top is not a new directory under the fixture root"
	# There is no repository to prove yet: the named Git directory is the only one this command can create.
	isolated_git "$top" init -q --template= || die "git init failed in $top"
	proven_top "$top"
	for path in "$@" docs/note.md; do
		mkdir -p -- "$(dirname -- "$top/$path")"
		printf 'synthetic\n' >"$top/$path"
	done
	cp -- "$repo/.gitignore" "$top/.gitignore"
	fixture_git "$top" -c core.excludesFile=/dev/null add -A
	fixture_git "$top" -c user.name=test -c user.email=test@example.invalid commit -q -m fixture
}

rules="$work/rules"
make_tree "$rules"
# expect_ignore STATUS PATH: check-ignore exits 0 for an ignored PATH and 1 for any other; more is a Git error.
expect_ignore() {
	local status=0
	isolated_git "$rules" -c core.excludesFile=/dev/null -c core.ignoreCase=false \
		check-ignore --no-index -q -- "$2" || status=$?
	[[ $status == "$1" ]] || fail "git check-ignore $2: exit $status, expected $1"
}

for path in .env .envrc apps/web/.env.production secrets/token apps/web/secrets/deep/key credentials/key \
	apps/web/credentials/deep/key; do
	expect_ignore 0 "$path"
	upper=$(printf '%s' "$path" | tr '[:lower:]' '[:upper:]')
	expect_ignore 0 "$upper"
done
for path in docs/note.md docs/secrets.md; do
	expect_ignore 1 "$path"
done

# A search without a glob, or with a negated one, lists no protected stand-in.
protected=(secrets/token apps/web/credentials/key .env apps/web/.env.production apps/api/Secrets/key)
search="$work/search"
make_tree "$search" "${protected[@]}"
for glob in '' '!x' '!secrets/**' '!.env*' '!*' '!!*' '!* ' '!**/[]l]' '!{[}],*}'; do
	args=(--no-config --no-ignore-global --files --null --hidden)
	[[ -z $glob ]] || args+=(--glob "$glob")
	status=0
	(cd -- "$search" && "$rg_binary" "${args[@]}") >"$work/listing" 2>"$work/rg-error" || status=$?
	((status <= 1)) || fail "the glob '$glob': rg exits $status: $(head -n 3 "$work/rg-error")"
	note=0
	while IFS= read -r -d '' listed; do
		[[ $listed != docs/note.md ]] || note=1
		for path in "${protected[@]}"; do
			[[ $listed != "$path" ]] || fail "a search with the glob '$glob' lists $path"
		done
	done <"$work/listing"
	[[ -n $glob ]] || ((note == 1)) || fail 'a search without a glob does not list docs/note.md'
done

# Inherited Git variables must not send a fixture's write to another repository. The sentinel stands in for that one.
if [[ ${1:-} != --without-regression ]]; then
	sentinel="$work/sentinel"
	make_tree "$sentinel" tracked.txt
	# Pending work, as a real checkout has: a stray add or commit would take it up.
	printf 'changed\n' >"$sentinel/tracked.txt"
	printf 'untracked\n' >"$sentinel/untracked.txt"
	cp -R -- "$sentinel" "$work/sentinel.before"
	status=0
	GIT_DIR="$sentinel/.git" GIT_WORK_TREE="$sentinel" GIT_INDEX_FILE="$sentinel/.git/index" \
		bash "$self" --without-regression >"$work/hostile.log" 2>&1 || status=$?
	[[ $status == 0 ]] || fail "under hostile Git variables: exit $status: $(tail -n 3 "$work/hostile.log")"
	# The whole tree: the index, HEAD, the refs, the configuration and the tracked files.
	diff -r -- "$work/sentinel.before" "$sentinel" >"$work/sentinel.diff" 2>&1 ||
		fail "a fixture changed the sentinel repository: $(head -n 3 "$work/sentinel.diff")"
fi

if ((failures > 0)); then
	printf 'protected-path ignore test: %s failure(s)\n' "$failures" >&2
	exit 1
fi
printf 'protected-path ignore test: all cases pass\n'
