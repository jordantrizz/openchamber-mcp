#!/usr/bin/env bash
# Create an OpenChamber client token and store it in the local .env file.
set -euo pipefail

usage() {
	cat <<'EOF'
Usage: scripts/oc-generate-token.sh [options]

Log in to OpenChamber with its UI password, create a client token labelled
openchamber-mcp, check that OpenChamber accepts it as a bearer token, and write
it to the env file as OPENCHAMBER_TOKEN.

Options:
  --pair              No password: use the local OpenChamber CLI
                      (`openchamber connect-url`) to create a single-use pairing
                      link and redeem it for a client token. Must run as the
                      host user that can read OpenChamber's data folder; set
                      OPENCHAMBER_BIN if the CLI is not `openchamber` on PATH.
                      Password mode is the default.
  --url <url>         OpenChamber base URL (default: OPENCHAMBER_URL from the
                      env file, else http://127.0.0.1:8420)
  --env-file <file>   Env file to read and update (default: ./.env)
  --label <label>     Client label (default: openchamber-mcp)
  --print             Print the token to stdout instead of writing the env file
  -h, --help          Show this help

In password mode the password is read silently from the terminal, or from
stdin when stdin is not a terminal. It is sent in the request body and never
passed as a command-line argument. curl and jq are required.
EOF
}

die() {
	printf 'oc-generate-token: %s\n' "$*" >&2
	exit 1
}

strip_url_credentials() {
	local url="$1"
	local scheme rest
	while [[ $url =~ ^([A-Za-z][A-Za-z0-9+.-]*://)[^/?#]*@(.*)$ ]]; do
		scheme="${BASH_REMATCH[1]}"
		rest="${BASH_REMATCH[2]}"
		url="${scheme}${rest}"
	done
	printf '%s' "$url"
}

env_file_value() {
	local file="$1" key="$2" line value
	[[ -f $file ]] || return 1
	while IFS= read -r line || [[ -n $line ]]; do
		if [[ $line =~ ^[[:space:]]*${key}=(.*)$ ]]; then
			value="${BASH_REMATCH[1]%$'\r'}"
			if [[ $value == \"*\" && $value == *\" && ${#value} -ge 2 ]]; then
				value="${value:1:${#value}-2}"
			elif [[ $value == \'*\' && $value == *\' && ${#value} -ge 2 ]]; then
				value="${value:1:${#value}-2}"
			fi
			if [[ -n $value ]]; then
				printf '%s' "$value"
				return 0
			fi
		fi
	done <"$file"
	return 1
}

url=""
env_file="./.env"
label="openchamber-mcp"
print_only=0
pair_mode=0

while (( $# )); do
	case "$1" in
		--url)
			(( $# >= 2 )) || die "--url needs a value"
			url="$2"
			shift 2
			;;
		--url=*)
			url="${1#*=}"
			shift
			;;
		--env-file)
			(( $# >= 2 )) || die "--env-file needs a value"
			env_file="$2"
			shift 2
			;;
		--env-file=*)
			env_file="${1#*=}"
			shift
			;;
		--label)
			(( $# >= 2 )) || die "--label needs a value"
			label="$2"
			shift 2
			;;
		--label=*)
			label="${1#*=}"
			shift
			;;
		--print)
			print_only=1
			shift
			;;
		--pair)
			pair_mode=1
			shift
			;;
		-h | --help)
			usage
			exit 0
			;;
		--)
			shift
			break
			;;
		-*)
			die "unknown option: $1 (try --help)"
			;;
		*)
			die "unexpected argument: $1 (try --help)"
			;;
	esac
done
(( $# == 0 )) || die "unexpected argument: $1 (try --help)"

[[ -n $env_file ]] || die "--env-file must not be empty"
[[ -n $label ]] || die "--label must not be empty"

command -v curl >/dev/null 2>&1 || die "curl is required but was not found on PATH"
command -v jq >/dev/null 2>&1 || die "jq is required but was not found on PATH"

if (( ! print_only )); then
	[[ -f $env_file ]] || die "env file not found: $env_file (copy .env.example to .env first)"
	[[ -r $env_file && -w $env_file ]] || die "env file is not readable and writable: $env_file"
fi

url_from_file=""
if url_from_file=$(env_file_value "$env_file" OPENCHAMBER_URL); then
	:
else
	url_from_file=""
fi
if [[ -z $url ]]; then
	if [[ -n $url_from_file ]]; then
		url="$url_from_file"
	else
		url="http://127.0.0.1:8420"
	fi
fi
url=$(strip_url_credentials "$url")
while [[ $url == */ ]]; do
	url="${url%/}"
done
[[ $url =~ ^https?://[^[:space:]]+$ ]] || die "OpenChamber URL must be an http:// or https:// URL without spaces"

set_url_in_file=0
if (( ! print_only )) && [[ -z $url_from_file ]]; then
	set_url_in_file=1
fi

tmp_jar=""
tmp_env=""
cleanup() {
	if [[ -n $tmp_jar ]]; then
		rm -f -- "$tmp_jar"
	fi
	if [[ -n $tmp_env ]]; then
		rm -f -- "$tmp_env"
	fi
}
trap cleanup EXIT

umask 077
token=""

issue_token_password() {
	local password login_rc login_raw login_status create_rc create_raw create_status create_body

	tmp_jar=$(mktemp "${TMPDIR:-/tmp}/oc-token-jar.XXXXXX") || die "could not create a temporary cookie jar"
	chmod 600 "$tmp_jar" || die "could not set permissions on the temporary cookie jar"

	if [[ -t 0 ]]; then
		printf 'OpenChamber password: ' >&2
		if ! IFS= read -rs password; then
			printf '\n' >&2
			die "password was not provided"
		fi
		printf '\n' >&2
	else
		if ! IFS= read -r password; then
			[[ -n ${password:-} ]] || die "password was not provided on stdin"
		fi
	fi
	[[ -n ${password:-} ]] || die "password is empty"

	login_rc=0
	login_raw=$(printf '%s\n' "$password" | jq -Rs '{password: rtrimstr("\n")}' | curl -sS --max-time 30 -o - -w $'\n%{http_code}' -c "$tmp_jar" -H 'Content-Type: application/json' -d @- "$url/auth/session" 2>/dev/null) || login_rc=$?
	unset password
	login_status=${login_raw##*$'\n'}
	if (( login_rc != 0 )) || [[ ! $login_status =~ ^[0-9]{3}$ ]] || [[ $login_status == 000 ]]; then
		unset login_raw
		die "OpenChamber unreachable at $url (check OPENCHAMBER_URL or --url)"
	fi
	if [[ $login_status == 401 || $login_status == 403 ]]; then
		unset login_raw
		die "OpenChamber login rejected (HTTP $login_status): check the OpenChamber UI password"
	fi
	if [[ ! $login_status =~ ^2[0-9][0-9]$ ]]; then
		unset login_raw
		die "OpenChamber login failed (HTTP $login_status)"
	fi
	unset login_raw

	create_rc=0
	create_raw=$(jq -nc --arg l "$label" '{"label": $l}' | curl -sS --max-time 30 -o - -w $'\n%{http_code}' -b "$tmp_jar" -H 'Content-Type: application/json' -H 'Accept: application/json' -d @- "$url/api/client-auth/clients" 2>/dev/null) || create_rc=$?
	create_status=${create_raw##*$'\n'}
	if (( create_rc != 0 )) || [[ ! $create_status =~ ^[0-9]{3}$ ]] || [[ $create_status == 000 ]]; then
		unset create_raw
		die "OpenChamber client creation failed: could not reach $url"
	fi
	if [[ ! $create_status =~ ^2[0-9][0-9]$ ]]; then
		unset create_raw
		die "OpenChamber client creation failed (HTTP $create_status)"
	fi
	create_body="${create_raw%$'\n'*}"
	unset create_raw
	token=$(printf '%s' "$create_body" | jq -r 'if type == "object" then (.token // empty) else empty end' 2>/dev/null || true)
	unset create_body
	[[ $token =~ ^oc_client_[A-Za-z0-9_-]+$ ]] || die "OpenChamber client creation failed: response did not include a client token"
}

issue_token_pair() {
	local port openchamber_bin resolved_bin cli_rc cli_out connect_url payload pairing_body
	local redeem_rc redeem_raw redeem_status redeem_body

	if [[ $url =~ ^https?://(\[[0-9A-Fa-f:]+\]|[^/:?#]+)(:([0-9]+))? ]]; then
		port="${BASH_REMATCH[3]:-}"
		if [[ -z $port ]]; then
			if [[ $url == https://* ]]; then
				port=443
			else
				port=80
			fi
		fi
	else
		die "could not determine the OpenChamber port from $url for --pair"
	fi
	[[ $port =~ ^[0-9]{1,5}$ ]] || die "OpenChamber port from $url is not valid for --pair"
	port=$((10#$port))
	(( port >= 1 && port <= 65535 )) || die "OpenChamber port from $url is not valid for --pair"

	openchamber_bin="${OPENCHAMBER_BIN:-}"
	resolved_bin=""
	if [[ -n $openchamber_bin ]]; then
		if [[ $openchamber_bin == */* ]]; then
			if [[ ! -f $openchamber_bin || ! -x $openchamber_bin ]]; then
				die "OpenChamber CLI not found or not executable: $openchamber_bin (set OPENCHAMBER_BIN or put openchamber on PATH); --pair must run as the host user that can read OpenChamber's data folder"
			fi
		else
			resolved_bin=$(command -v "$openchamber_bin" 2>/dev/null || true)
			if [[ -z $resolved_bin ]]; then
				die "OpenChamber CLI not found: $openchamber_bin (set OPENCHAMBER_BIN or put openchamber on PATH); --pair must run as the host user that can read OpenChamber's data folder"
			fi
			openchamber_bin="$resolved_bin"
		fi
	else
		resolved_bin=$(command -v openchamber 2>/dev/null || true)
		if [[ -z $resolved_bin ]]; then
			die "OpenChamber CLI not found (set OPENCHAMBER_BIN or put openchamber on PATH); --pair must run as the host user that can read OpenChamber's data folder"
		fi
		openchamber_bin="$resolved_bin"
	fi

	cli_rc=0
	cli_out=$("$openchamber_bin" connect-url --port "$port" --json --name "$label" 2>/dev/null) || cli_rc=$?
	if (( cli_rc != 0 )); then
		unset cli_out
		die "OpenChamber connect-url failed (exit $cli_rc); --pair must run as the host user that can read OpenChamber's data folder"
	fi
	connect_url=$(printf '%s' "$cli_out" | jq -r 'if type == "object" then (.connectUrl // empty) else empty end' 2>/dev/null || true)
	unset cli_out
	if [[ -z $connect_url ]]; then
		die "OpenChamber connect-url did not return a connection link"
	fi
	local connect_prefix='openchamber://connect?v=2&p='
	if [[ $connect_url != "$connect_prefix"* ]]; then
		unset connect_url
		die "OpenChamber connect-url returned an unexpected connection link"
	fi
	payload="${connect_url#"$connect_prefix"}"
	unset connect_url
	if [[ ! $payload =~ ^[A-Za-z0-9_-]+$ ]]; then
		unset payload
		die "OpenChamber connect-url returned an unexpected connection link"
	fi

	pairing_body=$(printf '%s' "$payload" | jq -Rc --arg cl "$label" '
		gsub("-"; "+") | gsub("_"; "/") |
		(length % 4) as $r |
		if $r == 1 then error("bad base64url")
		elif $r == 2 then . + "=="
		elif $r == 3 then . + "="
		else . end |
		@base64d | fromjson |
		if ((.pairingId | type) == "string") and ((.secret | type) == "string")
			and ((.pairingId | length) > 0) and ((.secret | length) > 0) then
			{pairingId: .pairingId, secret: .secret, clientKind: "mobile", clientLabel: $cl}
		else error("missing pairing fields") end
	' 2>/dev/null) || {
		unset payload pairing_body
		die "OpenChamber pairing link could not be decoded"
	}
	unset payload

	redeem_rc=0
	redeem_raw=$(printf '%s' "$pairing_body" | curl -sS --max-time 30 -o - -w $'\n%{http_code}' -H 'Content-Type: application/json' -H 'Accept: application/json' -d @- "$url/api/client-auth/pairing/redeem" 2>/dev/null) || redeem_rc=$?
	unset pairing_body
	redeem_status=${redeem_raw##*$'\n'}
	if (( redeem_rc != 0 )) || [[ ! $redeem_status =~ ^[0-9]{3}$ ]] || [[ $redeem_status == 000 ]]; then
		unset redeem_raw
		die "OpenChamber unreachable at $url (check OPENCHAMBER_URL or --url)"
	fi
	if [[ $redeem_status == 400 || $redeem_status == 401 || $redeem_status == 403 || $redeem_status == 404 ]]; then
		unset redeem_raw
		die "OpenChamber pairing link rejected (HTTP $redeem_status): it may be expired or already used"
	fi
	if [[ $redeem_status == 429 ]]; then
		unset redeem_raw
		die "OpenChamber pairing redemption rate limited (HTTP $redeem_status); try again later"
	fi
	if [[ ! $redeem_status =~ ^2[0-9][0-9]$ ]]; then
		unset redeem_raw
		die "OpenChamber pairing redemption failed (HTTP $redeem_status)"
	fi
	redeem_body="${redeem_raw%$'\n'*}"
	unset redeem_raw
	token=$(printf '%s' "$redeem_body" | jq -r 'if type == "object" then (.clientToken // empty) else empty end' 2>/dev/null || true)
	unset redeem_body
	if [[ ! $token =~ ^oc_client_[A-Za-z0-9_-]+$ ]]; then
		unset token
		die "OpenChamber pairing redemption failed: response did not include a client token"
	fi
}

if (( pair_mode )); then
	issue_token_pair
else
	issue_token_password
fi

verify_rc=0
verify_status=$(printf 'header = "Authorization: Bearer %s"\n' "$token" | curl -sS --max-time 30 -K - -o /dev/null -w '%{http_code}' -H 'Accept: application/json' "$url/api/client-auth/connection/candidates" 2>/dev/null) || verify_rc=$?
if (( verify_rc != 0 )) || [[ ! $verify_status =~ ^[0-9]{3}$ ]] || [[ $verify_status == 000 ]]; then
	die "token verification failed: could not reach $url (the new token was not saved)"
fi
if [[ $verify_status != 200 ]]; then
	die "token verification rejected: OpenChamber answered HTTP $verify_status (the new token was not saved)"
fi
printf 'oc-generate-token: token verification: works\n' >&2

if (( print_only )); then
	printf '%s\n' "$token"
	unset token
	exit 0
fi

timestamp=$(date +%Y%m%d-%H%M%S)
backup="${env_file}.bak-${timestamp}"
backup_n=1
while [[ -e $backup ]]; do
	backup="${env_file}.bak-${timestamp}-${backup_n}"
	backup_n=$(( backup_n + 1 ))
done
cp -p -- "$env_file" "$backup" || die "could not back up $env_file to $backup"

env_dir=$(dirname -- "$env_file")
tmp_env=$(mktemp "${env_dir}/.oc-token-env.XXXXXX") || die "could not create a temporary env file in $env_dir"
chmod --reference="$env_file" "$tmp_env" || die "could not copy permissions from $env_file"

token_re='^[[:space:]]*#?[[:space:]]*OPENCHAMBER_TOKEN='
url_re='^[[:space:]]*#?[[:space:]]*OPENCHAMBER_URL='
replaced_token=0
replaced_url=0
while IFS= read -r line || [[ -n $line ]]; do
	if [[ $line =~ $token_re ]]; then
		if (( replaced_token == 0 )); then
			printf 'OPENCHAMBER_TOKEN=%s\n' "$token" >>"$tmp_env"
			replaced_token=1
		fi
	elif (( set_url_in_file )) && [[ $line =~ $url_re ]]; then
		if (( replaced_url == 0 )); then
			printf 'OPENCHAMBER_URL=%s\n' "$url" >>"$tmp_env"
			replaced_url=1
		fi
	else
		printf '%s\n' "$line" >>"$tmp_env"
	fi
done <"$env_file"

if (( replaced_token == 0 )); then
	printf 'OPENCHAMBER_TOKEN=%s\n' "$token" >>"$tmp_env"
fi
if (( set_url_in_file && replaced_url == 0 )); then
	printf 'OPENCHAMBER_URL=%s\n' "$url" >>"$tmp_env"
fi
mv -- "$tmp_env" "$env_file" || die "could not replace $env_file"
tmp_env=""

printf 'OPENCHAMBER_TOKEN written to %s; run docker compose up -d\n' "$env_file"
unset token
