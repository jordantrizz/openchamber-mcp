#!/usr/bin/env bash
# Offline tests for scripts/oc-generate-token.sh using a fake OpenChamber on loopback.
set -euo pipefail

REPO_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
SCRIPT="$REPO_ROOT/scripts/oc-generate-token.sh"
TMP_ROOT=$(mktemp -d)
SERVER_PID=""

cleanup() {
	if [[ -n $SERVER_PID ]]; then
		kill "$SERVER_PID" 2>/dev/null || true
		wait "$SERVER_PID" 2>/dev/null || true
	fi
	rm -rf -- "$TMP_ROOT"
}
trap cleanup EXIT

fail() {
	printf 'not ok - %s\n' "$*" >&2
	exit 1
}
pass() {
	printf 'ok - %s\n' "$*"
}
assert_eq() {
	if [[ $1 != "$2" ]]; then
		printf 'expected: %s\nactual:   %s\n' "$2" "$1" >&2
		fail "$3"
	fi
}
assert_contains() {
	if ! grep -Fq -- "$2" "$1"; then
		printf 'missing %q in %s:\n' "$2" "$1" >&2
		cat "$1" >&2
		fail "$3"
	fi
}
assert_not_contains() {
	if grep -Fq -- "$2" "$1"; then
		printf 'unexpected %q in %s:\n' "$2" "$1" >&2
		cat "$1" >&2
		fail "$3"
	fi
}
assert_empty_dir() {
	local dir="$1" desc="$2"
	if [[ -n $(ls -A -- "$dir") ]]; then
		printf 'leftover files in %s:\n' "$dir" >&2
		ls -la -- "$dir" >&2
		fail "$desc"
	fi
}

cat >"$TMP_ROOT/fake-openchamber.mjs" <<'NODE'
import fs from 'node:fs';
import http from 'node:http';

const [portFile, logFile] = process.argv.slice(2);
const password = process.env.FAKE_PASSWORD;
const goodToken = process.env.FAKE_TOKEN;
const pairToken = process.env.FAKE_PAIR_TOKEN;

const log = (entry) => fs.appendFileSync(logFile, `${JSON.stringify(entry)}\n`);

const server = http.createServer((req, res) => {
	const chunks = [];
	req.on('data', (chunk) => chunks.push(chunk));
	req.on('end', () => {
		const raw = Buffer.concat(chunks).toString('utf8');
		let body = null;
		try {
			body = raw ? JSON.parse(raw) : null;
		} catch {
			body = null;
		}
		const url = new URL(req.url ?? '/', 'http://127.0.0.1');
		const send = (status, payload, headers = {}) => {
			res.writeHead(status, { 'content-type': 'application/json', ...headers });
			res.end(JSON.stringify(payload));
		};

		if (req.method === 'POST' && url.pathname === '/auth/session') {
			const passwordOk = typeof body?.password === 'string' && body.password === password;
			log({ step: 'login', passwordOk });
			if (!passwordOk) {
				return send(401, { error: 'Invalid credentials' });
			}
			return send(
				200,
				{ authenticated: true },
				{ 'set-cookie': 'oc_ui_session=test-session; Path=/; HttpOnly; SameSite=Lax' },
			);
		}

		if (req.method === 'POST' && url.pathname === '/api/client-auth/clients') {
			const hasCookie = (req.headers.cookie ?? '').includes('oc_ui_session=test-session');
			const label = typeof body?.label === 'string' ? body.label : null;
			log({ step: 'create', hasCookie, label });
			if (!hasCookie) {
				return send(401, { error: 'Client authentication required' });
			}
			if (label === 'fail-client') {
				return send(503, { error: 'fake-secret-body-do-not-print' });
			}
			const token = label === 'verify-fail' ? 'oc_client_wrongtoken' : goodToken;
			return send(201, { client: { id: 'client_test', label }, token, replacedClientIds: [] });
		}

		if (req.method === 'POST' && url.pathname === '/api/client-auth/pairing/redeem') {
			const pairingId = typeof body?.pairingId === 'string' ? body.pairingId : null;
			const secretOk = body?.secret === process.env.FAKE_PAIR_SECRET;
			const clientKind = typeof body?.clientKind === 'string' ? body.clientKind : null;
			const clientLabel = typeof body?.clientLabel === 'string' ? body.clientLabel : null;
			log({ step: 'redeem', pairingId, secretOk, clientKind, clientLabel });
			if (pairingId === 'pair_expired_1' || pairingId !== process.env.FAKE_PAIR_ID || !secretOk) {
				return send(400, { error: 'Invalid or expired pairing session' });
			}
			return send(200, {
				ok: true,
				server: { label: 'Test', url: 'http://127.0.0.1', fingerprint: 'ABCD-EFGH' },
				client: { id: 'client_pair', label: clientLabel },
				clientToken: pairToken,
			});
		}

		if (req.method === 'GET' && url.pathname === '/api/client-auth/connection/candidates') {
			const authOk = req.headers.authorization === `Bearer ${goodToken}` || req.headers.authorization === `Bearer ${pairToken}`;
			log({ step: 'verify', authOk });
			if (!authOk) {
				return send(401, { error: 'Client authentication required' });
			}
			return send(200, { label: 'Test', candidates: [] });
		}

		log({ step: 'unknown', method: req.method, path: url.pathname });
		return send(404, { error: 'not found' });
	});
});

server.listen(0, '127.0.0.1', () => {
	fs.writeFileSync(portFile, String(server.address().port));
});

process.on('SIGTERM', () => {
	server.close(() => process.exit(0));
});
NODE

PORT_FILE="$TMP_ROOT/fake.port"
SERVER_LOG="$TMP_ROOT/fake.log"
: >"$SERVER_LOG"
FAKE_PASSWORD="correct-horse" FAKE_TOKEN="oc_client_test_token_123" \
	FAKE_PAIR_ID="pair_ok_1" FAKE_PAIR_SECRET="pair-secret-ok" FAKE_PAIR_TOKEN="oc_client_pair_token_456" \
	node "$TMP_ROOT/fake-openchamber.mjs" "$PORT_FILE" "$SERVER_LOG" &
SERVER_PID=$!
for _ in $(seq 1 100); do
	[[ -s $PORT_FILE ]] && break
	sleep 0.05
done
[[ -s $PORT_FILE ]] || fail "fake OpenChamber did not start"
SERVER_URL="http://127.0.0.1:$(cat "$PORT_FILE")"

FAKE_CLI="$TMP_ROOT/fake-openchamber-cli"
cat >"$FAKE_CLI" <<'CLI'
#!/usr/bin/env bash
set -euo pipefail

if [[ -n ${FAKE_CLI_LOG:-} ]]; then
	printf 'args:' >>"$FAKE_CLI_LOG"
	for arg in "$@"; do
		printf ' %s' "$arg" >>"$FAKE_CLI_LOG"
	done
	printf '\n' >>"$FAKE_CLI_LOG"
fi

name=""
while (( $# )); do
	case "$1" in
		--port)
			shift 2
			;;
		--name)
			name="${2:-}"
			shift 2
			;;
		*)
			shift
			;;
	esac
done

pairing_id="${FAKE_CLI_PAIRING_ID:-pair_ok_1}"
secret="${FAKE_CLI_SECRET:-pair-secret-ok}"
url="${FAKE_PAIR_URL:-http://127.0.0.1}"

if [[ ${FAKE_CLI_MODE:-success} == fail ]]; then
	printf 'openchamber://connect?v=2&p=bGlua2xpbmtzZWNyZXQ\n'
	printf 'connect-url failed with openchamber://connect?v=2&p=bGlua2xpbmtzZWNyZXQ\n' >&2
	exit 2
fi

payload_json=$(printf '{"v":2,"pairingId":"%s","secret":"%s","label":"%s","candidates":[{"type":"lan","url":"%s"}]}' "$pairing_id" "$secret" "$name" "$url")
payload=$(printf '%s' "$payload_json" | base64 -w0 | tr '+/' '-_' | tr -d '=')
unset payload_json
link="openchamber://connect?v=2&p=${payload}"
unset payload
printf '{"serverUrl":"%s","connectUrl":"%s","pairingId":"%s","fingerprint":"ABCD-EFGH","expiresAt":"2099-01-01T00:00:00.000Z","candidates":[],"autoStarted":false}\n' "$url" "$link" "$pairing_id"
CLI
chmod +x "$FAKE_CLI"

new_case() {
	local name="$1"
	CASE_DIR="$TMP_ROOT/$name"
	RUN_TMP="$CASE_DIR/tmp"
	mkdir -p "$RUN_TMP"
	ENV_FILE="$CASE_DIR/.env"
	STDOUT_FILE="$CASE_DIR/stdout"
	STDERR_FILE="$CASE_DIR/stderr"
}

seed_env() {
	cat >"$ENV_FILE" <<'EOF'
# test env
HOST_UID=1000
# OPENCHAMBER_URL=
# Client token once a known value exists.
# OPENCHAMBER_TOKEN=
OTHER=value
EOF
	chmod 640 "$ENV_FILE"
	cp "$ENV_FILE" "$CASE_DIR/original.env"
}

run_with_password() {
	local password="$1"
	shift
	local rc=0
	if printf '%s\n' "$password" | TMPDIR="$RUN_TMP" bash "$SCRIPT" "$@" >"$STDOUT_FILE" 2>"$STDERR_FILE"; then
		rc=0
	else
		rc=$?
	fi
	return "$rc"
}

# 1. Success writes the env file, preserves mode, backs up, verifies, prints one line.
new_case success
seed_env
if run_with_password "correct-horse" --url "$SERVER_URL" --env-file "$ENV_FILE"; then
	:
else
	fail "success case exited nonzero: $(cat "$STDERR_FILE")"
fi
assert_eq "$(cat "$STDOUT_FILE")" "OPENCHAMBER_TOKEN written to $ENV_FILE; run docker compose up -d" "success stdout line"
assert_eq "$(cat "$STDERR_FILE")" "oc-generate-token: token verification: works" "success stderr reports verification"
assert_eq "$(grep -c '^OPENCHAMBER_TOKEN=' "$ENV_FILE")" "1" "one active OPENCHAMBER_TOKEN line"
assert_eq "$(grep '^OPENCHAMBER_TOKEN=' "$ENV_FILE")" "OPENCHAMBER_TOKEN=oc_client_test_token_123" "token written"
assert_eq "$(grep '^OPENCHAMBER_URL=' "$ENV_FILE")" "OPENCHAMBER_URL=$SERVER_URL" "OPENCHAMBER_URL filled when empty"
assert_contains "$ENV_FILE" "OTHER=value" "other env lines preserved"
assert_contains "$ENV_FILE" "# test env" "comments preserved"
assert_not_contains "$STDOUT_FILE" "oc_client_test_token_123" "token absent from stdout"
assert_not_contains "$STDERR_FILE" "oc_client_test_token_123" "token absent from stderr"
assert_eq "$(stat -c '%a' "$ENV_FILE")" "640" "env file mode preserved"
backup_count=$(find "$CASE_DIR" -maxdepth 1 -name '.env.bak-*' | wc -l)
assert_eq "$backup_count" "1" "one backup created"
backup=$(find "$CASE_DIR" -maxdepth 1 -name '.env.bak-*')
if ! cmp -s "$backup" "$CASE_DIR/original.env"; then
	fail "backup content differs from original env file"
fi
assert_eq "$(stat -c '%a' "$backup")" "640" "backup mode preserved"
assert_empty_dir "$RUN_TMP" "cookie jar removed on success"
assert_contains "$SERVER_LOG" '"step":"create","hasCookie":true,"label":"openchamber-mcp"' "client created with label and session cookie"
assert_contains "$SERVER_LOG" '"step":"verify","authOk":true' "token verified as bearer"
pass "success writes env file, verifies token, backs up, removes jar"

# 2. --print prints only the token and leaves the env file alone.
new_case print
seed_env
if run_with_password "correct-horse" --print --url "$SERVER_URL" --env-file "$ENV_FILE"; then
	:
else
	fail "--print exited nonzero: $(cat "$STDERR_FILE")"
fi
assert_eq "$(cat "$STDOUT_FILE")" "oc_client_test_token_123" "--print stdout is only the token"
assert_eq "$(cat "$STDERR_FILE")" "oc-generate-token: token verification: works" "--print stderr reports verification"
if ! cmp -s "$ENV_FILE" "$CASE_DIR/original.env"; then
	fail "--print changed the env file"
fi
assert_eq "$(find "$CASE_DIR" -maxdepth 1 -name '.env.bak-*' | wc -l)" "0" "--print created no backup"
assert_empty_dir "$RUN_TMP" "--print removed the cookie jar"
pass "--print prints token without writing env file"

# 3. Wrong password reports login rejection and leaves the env file untouched.
new_case wrong-password
seed_env
if run_with_password "wrong-password" --url "$SERVER_URL" --env-file "$ENV_FILE"; then
	fail "wrong password unexpectedly succeeded"
fi
assert_eq "$(cat "$STDOUT_FILE")" "" "wrong password stdout is empty"
assert_contains "$STDERR_FILE" "login rejected" "wrong password error names login rejection"
assert_not_contains "$STDERR_FILE" "Invalid credentials" "wrong password does not echo response body"
assert_not_contains "$STDERR_FILE" "oc_client_" "wrong password output has no token"
if ! cmp -s "$ENV_FILE" "$CASE_DIR/original.env"; then
	fail "wrong password changed the env file"
fi
assert_eq "$(find "$CASE_DIR" -maxdepth 1 -name '.env.bak-*' | wc -l)" "0" "wrong password created no backup"
assert_empty_dir "$RUN_TMP" "cookie jar removed after login failure"
pass "wrong password rejected and env file untouched"

# 4. Client creation failure does not echo the response body or touch the env file.
new_case create-failure
seed_env
if run_with_password "correct-horse" --url "$SERVER_URL" --env-file "$ENV_FILE" --label "fail-client"; then
	fail "client creation failure unexpectedly succeeded"
fi
assert_eq "$(cat "$STDOUT_FILE")" "" "create failure stdout is empty"
assert_contains "$STDERR_FILE" "client creation failed" "create failure names the step"
assert_contains "$STDERR_FILE" "HTTP 503" "create failure includes status"
assert_not_contains "$STDERR_FILE" "fake-secret-body-do-not-print" "create failure does not echo response body"
if ! cmp -s "$ENV_FILE" "$CASE_DIR/original.env"; then
	fail "create failure changed the env file"
fi
assert_eq "$(find "$CASE_DIR" -maxdepth 1 -name '.env.bak-*' | wc -l)" "0" "create failure created no backup"
assert_empty_dir "$RUN_TMP" "cookie jar removed after create failure"
pass "client creation failure reported without body or env changes"

# 5. Rejected token verification writes nothing and does not expose the token.
new_case verify-rejected
seed_env
if run_with_password "correct-horse" --url "$SERVER_URL" --env-file "$ENV_FILE" --label "verify-fail"; then
	fail "verification rejection unexpectedly succeeded"
fi
assert_eq "$(cat "$STDOUT_FILE")" "" "verify rejection stdout is empty"
assert_contains "$STDERR_FILE" "verification rejected" "verify rejection names the step"
assert_not_contains "$STDERR_FILE" "oc_client_wrongtoken" "verify rejection does not echo token"
assert_not_contains "$STDOUT_FILE" "oc_client_wrongtoken" "verify rejection stdout has no token"
if ! cmp -s "$ENV_FILE" "$CASE_DIR/original.env"; then
	fail "verify rejection changed the env file"
fi
assert_eq "$(find "$CASE_DIR" -maxdepth 1 -name '.env.bak-*' | wc -l)" "0" "verify rejection created no backup"
assert_empty_dir "$RUN_TMP" "cookie jar removed after verify rejection"
pass "rejected token verification writes nothing"

# 6. Unreachable OpenChamber is reported clearly.
new_case unreachable
seed_env
closed_port=$(node -e "const net=require('net');const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>process.stdout.write(String(p)));});")
if run_with_password "correct-horse" --url "http://127.0.0.1:$closed_port" --env-file "$ENV_FILE"; then
	fail "unreachable OpenChamber unexpectedly succeeded"
fi
assert_eq "$(cat "$STDOUT_FILE")" "" "unreachable stdout is empty"
assert_contains "$STDERR_FILE" "unreachable" "unreachable error names the condition"
if ! cmp -s "$ENV_FILE" "$CASE_DIR/original.env"; then
	fail "unreachable case changed the env file"
fi
assert_empty_dir "$RUN_TMP" "cookie jar removed when unreachable"
pass "unreachable OpenChamber reported clearly"

PAIR_BIN=""
PAIR_MODE=""
PAIR_ID=""
PAIR_SECRET=""
PAIR_CLI_LOG=""
run_pair() {
	local rc=0
	if TMPDIR="$RUN_TMP" \
		OPENCHAMBER_BIN="${PAIR_BIN:-$FAKE_CLI}" \
		FAKE_CLI_LOG="${PAIR_CLI_LOG:-}" \
		FAKE_CLI_MODE="${PAIR_MODE:-success}" \
		FAKE_PAIR_URL="$SERVER_URL" \
		FAKE_CLI_PAIRING_ID="${PAIR_ID:-pair_ok_1}" \
		FAKE_CLI_SECRET="${PAIR_SECRET:-pair-secret-ok}" \
		bash "$SCRIPT" --pair "$@" </dev/null >"$STDOUT_FILE" 2>"$STDERR_FILE"; then
		rc=0
	else
		rc=$?
	fi
	return "$rc"
}

# 7. --pair uses connect-url and redeems the single-use link without a password.
new_case pair-success
seed_env
PAIR_BIN="$FAKE_CLI"
PAIR_MODE="success"
PAIR_ID="pair_ok_1"
PAIR_SECRET="pair-secret-ok"
PAIR_CLI_LOG="$CASE_DIR/cli.log"
: >"$PAIR_CLI_LOG"
if run_pair --url "$SERVER_URL" --env-file "$ENV_FILE" --label "pair-label"; then
	:
else
	fail "pair success exited nonzero: $(cat "$STDERR_FILE")"
fi
assert_eq "$(cat "$STDOUT_FILE")" "OPENCHAMBER_TOKEN written to $ENV_FILE; run docker compose up -d" "pair success stdout line"
assert_eq "$(cat "$STDERR_FILE")" "oc-generate-token: token verification: works" "pair success stderr reports verification"
assert_eq "$(grep '^OPENCHAMBER_TOKEN=' "$ENV_FILE")" "OPENCHAMBER_TOKEN=oc_client_pair_token_456" "pair mode token written"
assert_eq "$(grep '^OPENCHAMBER_URL=' "$ENV_FILE")" "OPENCHAMBER_URL=$SERVER_URL" "pair mode fills OPENCHAMBER_URL"
assert_not_contains "$STDOUT_FILE" "oc_client_pair_token_456" "pair token absent from stdout"
assert_not_contains "$STDERR_FILE" "oc_client_pair_token_456" "pair token absent from stderr"
assert_not_contains "$STDOUT_FILE" "pair-secret-ok" "pairing secret absent from stdout"
assert_not_contains "$STDERR_FILE" "pair-secret-ok" "pairing secret absent from stderr"
assert_not_contains "$STDOUT_FILE" "openchamber://connect" "pairing link absent from stdout"
assert_not_contains "$STDERR_FILE" "openchamber://connect" "pairing link absent from stderr"
assert_eq "$(stat -c '%a' "$ENV_FILE")" "640" "pair mode keeps env file mode"
assert_eq "$(find "$CASE_DIR" -maxdepth 1 -name '.env.bak-*' | wc -l)" "1" "pair mode backs up env file"
assert_contains "$PAIR_CLI_LOG" "args: connect-url --port " "pair mode calls connect-url with port"
assert_contains "$PAIR_CLI_LOG" "--json --name pair-label" "pair mode passes label to connect-url"
assert_contains "$SERVER_LOG" '"step":"redeem","pairingId":"pair_ok_1","secretOk":true,"clientKind":"mobile","clientLabel":"pair-label"' "pair mode redeems expected request body"
assert_contains "$SERVER_LOG" '"step":"verify","authOk":true' "pair token verified as bearer"
assert_empty_dir "$RUN_TMP" "pair mode leaves no temp files"
pass "pair mode creates token via connect-url, redeems link and writes env file"

# 8. --pair --print prints only the token and does not touch the env file.
new_case pair-print
seed_env
PAIR_BIN="$FAKE_CLI"
PAIR_MODE="success"
PAIR_ID="pair_ok_1"
PAIR_SECRET="pair-secret-ok"
PAIR_CLI_LOG="$CASE_DIR/cli.log"
if run_pair --print --url "$SERVER_URL" --env-file "$ENV_FILE"; then
	:
else
	fail "pair --print exited nonzero: $(cat "$STDERR_FILE")"
fi
assert_eq "$(cat "$STDOUT_FILE")" "oc_client_pair_token_456" "pair --print stdout is only the token"
assert_eq "$(cat "$STDERR_FILE")" "oc-generate-token: token verification: works" "pair --print stderr reports verification"
if ! cmp -s "$ENV_FILE" "$CASE_DIR/original.env"; then
	fail "pair --print changed the env file"
fi
assert_eq "$(find "$CASE_DIR" -maxdepth 1 -name '.env.bak-*' | wc -l)" "0" "pair --print created no backup"
pass "pair --print prints token without writing env file"

# 9. Expired or already-used pairing link is rejected cleanly.
new_case pair-rejected
seed_env
PAIR_BIN="$FAKE_CLI"
PAIR_MODE="success"
PAIR_ID="pair_expired_1"
PAIR_SECRET="pair-secret-ok"
PAIR_CLI_LOG="$CASE_DIR/cli.log"
if run_pair --url "$SERVER_URL" --env-file "$ENV_FILE"; then
	fail "expired pair link unexpectedly succeeded"
fi
assert_eq "$(cat "$STDOUT_FILE")" "" "pair rejection stdout is empty"
assert_contains "$STDERR_FILE" "pairing link rejected" "pair rejection names rejection"
assert_contains "$STDERR_FILE" "expired or already used" "pair rejection explains expiry"
assert_not_contains "$STDERR_FILE" "Invalid or expired pairing session" "pair rejection does not echo response body"
assert_not_contains "$STDERR_FILE" "pair-secret-ok" "pair rejection output has no secret"
assert_not_contains "$STDOUT_FILE" "pair-secret-ok" "pair rejection stdout has no secret"
assert_not_contains "$STDERR_FILE" "openchamber://connect" "pair rejection output has no link"
assert_not_contains "$STDERR_FILE" "oc_client_" "pair rejection output has no token"
if ! cmp -s "$ENV_FILE" "$CASE_DIR/original.env"; then
	fail "pair rejection changed the env file"
fi
assert_eq "$(find "$CASE_DIR" -maxdepth 1 -name '.env.bak-*' | wc -l)" "0" "pair rejection created no backup"
assert_empty_dir "$RUN_TMP" "pair rejection leaves no temp files"
pass "expired or used pairing link rejected without env changes"

# 10. Missing OpenChamber CLI dies clearly without touching the env file.
new_case pair-cli-missing
seed_env
PAIR_BIN="$TMP_ROOT/missing-openchamber-cli"
PAIR_MODE="success"
PAIR_ID="pair_ok_1"
PAIR_SECRET="pair-secret-ok"
PAIR_CLI_LOG=""
if run_pair --url "$SERVER_URL" --env-file "$ENV_FILE"; then
	fail "missing CLI unexpectedly succeeded"
fi
assert_eq "$(cat "$STDOUT_FILE")" "" "missing CLI stdout is empty"
assert_contains "$STDERR_FILE" "OpenChamber CLI not found" "missing CLI error names CLI"
assert_contains "$STDERR_FILE" "host user that can read OpenChamber's data folder" "missing CLI error names host-user requirement"
if ! cmp -s "$ENV_FILE" "$CASE_DIR/original.env"; then
	fail "missing CLI changed the env file"
fi
assert_eq "$(find "$CASE_DIR" -maxdepth 1 -name '.env.bak-*' | wc -l)" "0" "missing CLI created no backup"
pass "missing OpenChamber CLI reported clearly"

# 11. Failing connect-url output (with a link on it) never reaches the terminal.
new_case pair-cli-fail
seed_env
PAIR_BIN="$FAKE_CLI"
PAIR_MODE="fail"
PAIR_ID="pair_ok_1"
PAIR_SECRET="pair-secret-ok"
PAIR_CLI_LOG="$CASE_DIR/cli.log"
: >"$PAIR_CLI_LOG"
if run_pair --url "$SERVER_URL" --env-file "$ENV_FILE"; then
	fail "failing connect-url unexpectedly succeeded"
fi
assert_eq "$(cat "$STDOUT_FILE")" "" "CLI failure stdout is empty"
assert_contains "$STDERR_FILE" "connect-url failed" "CLI failure names connect-url"
assert_not_contains "$STDOUT_FILE" "openchamber://connect" "CLI failure link absent from stdout"
assert_not_contains "$STDERR_FILE" "openchamber://connect" "CLI failure link absent from stderr"
assert_not_contains "$STDOUT_FILE" "bGlua2xpbmtzZWNyZXQ" "CLI failure link payload absent from stdout"
assert_not_contains "$STDERR_FILE" "bGlua2xpbmtzZWNyZXQ" "CLI failure link payload absent from stderr"
if ! cmp -s "$ENV_FILE" "$CASE_DIR/original.env"; then
	fail "CLI failure changed the env file"
fi
assert_eq "$(find "$CASE_DIR" -maxdepth 1 -name '.env.bak-*' | wc -l)" "0" "CLI failure created no backup"
pass "failing connect-url output containing a link is suppressed"

printf 'all oc-generate-token tests passed\n'
