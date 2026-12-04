#!/usr/bin/env bash
# Repository policy endpoint for the Muse and Pi harnesses. Reads one PreToolUse
# JSON payload on stdin. An allow stays silent with exit 0, a denial prints its
# reason on stdout with exit 0, and a broken invocation prints to stderr and
# exits 2. Only --harness muse and --harness pi are accepted; unknown tool names
# pass, while read, write, edit, and shell inputs referencing a protected .env
# file are denied. The explicitly permitted .env.example stays allowed. For Pi,
# names are judged in any letter case, and secrets and credentials folders are
# denied too.
set -euo pipefail
if [[ $# != 2 || $1 != --harness || ($2 != muse && $2 != pi) ]]; then
	printf '%s\n' 'Invalid harness' >&2
	exit 2
fi
harness=$2
label=Muse
if [[ $harness == pi ]]; then label=Pi; fi
payload=$(cat)
if [[ -z $payload ]]; then
	printf '%s\n' "Empty ${label} hook payload." >&2
	exit 2
fi
tool=$(printf '%s' "$payload" | sed -n 's/.*"tool_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p')
if [[ -z $tool ]]; then
	printf '%s\n' "Invalid ${label} hook payload." >&2
	exit 2
fi
case "$tool" in
read_file | write_file | edit_file | bash)
	env_name='\.env[a-zA-Z0-9_.]*'
	if [[ $harness == pi ]]; then
		shopt -s nocasematch
		env_name='\.[Ee][Nn][Vv][a-zA-Z0-9_.-]*'
		# A here-string, not a pipe: grep -q stops early, and a broken pipe must not read as no match.
		if grep -Eiq '(^|[^a-zA-Z0-9_.-])(secrets|credentials)($|[^a-zA-Z0-9_.-])' <<<"$payload"; then
			printf '%s\n' "Pi policy denied ${tool} referencing a secrets or credentials folder."
			exit 0
		fi
	fi
	hits=$(printf '%s' "$payload" | grep -o "$env_name" | sort -u || true)
	for hit in $hits; do
		if [[ $hit == .env.example ]]; then continue; fi
		printf '%s\n' "${label} policy denied ${tool} referencing a .env file."
		exit 0
	done
	;;
esac
exit 0
