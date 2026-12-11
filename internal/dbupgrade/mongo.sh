# portcullis MongoDB upgrade job — one major hop of one data volume, the
# server's own way: the new binaries on the old featureCompatibilityVersion,
# then the FCV raised (contract §13.19 "MongoDB"; design 2026-12-08 §2.4;
# plan 3). The Hub embeds this file and runs it with the image's /bin/sh as
# a one-shot job in the official image of the hop (the template's, or the
# catalogue's for an intermediate major, pinned by digest): the data
# owner's uid:gid, no network, every capability dropped, no-new-privileges,
# a read-only root filesystem with tmpfs /tmp, and only the database volume
# mounted at /data/db.
#
#   upgrade   PCU_FROM → PCU_TO (the next major): this image's mongod (PCU_TO)
#             starts on the data, whose FCV must be PCU_FROM; the FCV is set
#             to PCU_TO (confirm: true from 7.0); every collection validated;
#             the inventory printed
#   prepare   this image's mongod (PCU_FROM, the data's own) raises an older
#             FCV to PCU_FROM (the first hop's prerequisite)
#   trial     this image's mongod (the old one) on a copy (the backup's trial
#             restore): its FCV and the inventory printed
#   finalize  remove the journal once the Hub verified the upgrade
#   status    print the journal (or "step=none")
#
# mongod runs without access control (started without its auth option, so
# no password is read, passed or printed), bound to the container's own
# loopback only (the job has no network), its cache bounded. Before the
# data is first touched, the journal $VOL/.portcullis-upgrade.state says
# step=started: from then on a failure is undone by the backup, which the
# Hub restores (exit 5).
#
# Output lines the Hub reads start with "PCU " (phase=, result=, refused=,
# error=, fcv=, inventory=<sha256> databases=<n>, check=); mongod's own log
# goes to /tmp and only its tail is printed on a failure.
#
# Exit codes: 0 done; 2 refused, nothing changed; 5 failed after the data
# was touched (the Hub restores the backup).
set -eu
umask 077
export LC_ALL=C
export HOME=/tmp

CMD="${1:-}"
VOL=/data/db
J="$VOL/.portcullis-upgrade.state"
PORT=27017
LOG=/tmp/pcu-mongod.log
MAXTIME="${PCU_START_TIMEOUT:-900}"
CHECK="${PCU_CHECK:-1}"

# Every failure ends with a reason the Hub shows: fail's or refuse's own,
# or — a command that failed under set -e — the phase it stopped in.
SAID=""
PHASE=start
say() { # one protocol line: a value's newline or CR never starts another
  case "$*" in error=* | refused=*) SAID=1 ;; esac
  printf 'PCU %s\n' "$(printf '%s' "$*" | tr '\n\r' '  ')"
}
phase() { PHASE="$1"; say "phase=$1 pct=$2"; }
# A stray exit code (a failed command's own under set -e) is never taken
# for a refusal: 5 once the data was touched (the Hub restores the
# backup), else 1.
on_exit() {
  code=$?
  trap - EXIT
  [ "$code" != 0 ] && [ -z "$SAID" ] || exit "$code"
  say "error=stopped in phase $PHASE (exit $code)"
  if [ "$TOUCHED" = 1 ]; then
    stop_server || true
    say "result=committed"
    exit 5
  fi
  exit 1
}
trap on_exit EXIT
TOUCHED=0
SERVER_PID=""
fail() {
  say "error=$*"
  if [ -f "$LOG" ]; then tail -n 40 "$LOG" | sed 's/^/server: /' >&2 || true; fi
  stop_server || true
  if [ "$TOUCHED" = 1 ]; then
    say "result=committed"
    exit 5
  fi
  exit 1
}
refuse() {
  say "refused=$*"
  exit 2
}

command -v mongod >/dev/null 2>&1 || refuse "this image has no mongod"
command -v mongosh >/dev/null 2>&1 || refuse "this image has no mongosh"

series() { printf '%s\n' "$1" | sed -n 's/^v\{0,1\}\([0-9][0-9]*\)\.\([0-9][0-9]*\).*/\1.\2/p' | head -n 1; }
server_version() { mongod --version 2>/dev/null | sed -n 's/^db version v\([0-9][0-9.]*\).*/\1/p' | head -n 1; }

valid_series() {
  case "$1" in [0-9]*.[0-9]*) ;; *) return 1 ;; esac
  case "$1" in *[!0-9.]* | *.*.*) return 1 ;; esac
  return 0
}

# confirm: true is required from 7.0 on.
needs_confirm() { [ "${1%%.*}" -ge 7 ]; }

jset() {
  tmp="$J.tmp"
  {
    printf 'engine=mongo\nfrom=%s\nto=%s\nmethod=fcv_stepwise\n' "${PCU_FROM:-}" "${PCU_TO:-}"
    for kv in "$@"; do printf '%s\n' "$kv"; done
  } >"$tmp"
  sync "$tmp" 2>/dev/null || sync
  mv "$tmp" "$J"
  sync "$VOL" 2>/dev/null || sync
  crash_at "$@"
}

# PCU_TEST_CRASH_AT=<step> ends the job with 137 right after that step is
# journalled (what a Stop's SIGKILL leaves); PCU_TEST_FAIL_AT=<phase>
# fails it there. Tests only: they can only make the job fail.
crash_at() {
  [ -n "${PCU_TEST_CRASH_AT:-}" ] || return 0
  for kv in "$@"; do
    if [ "$kv" = "step=$PCU_TEST_CRASH_AT" ]; then
      say "test-crash=$PCU_TEST_CRASH_AT"
      trap - EXIT
      exit 137
    fi
  done
}
fail_at() {
  if [ -n "${PCU_TEST_FAIL_AT:-}" ] && [ "$PCU_TEST_FAIL_AT" = "$1" ]; then
    fail "test failure at $1"
  fi
}

js() { mongosh --quiet --norc --host 127.0.0.1 --port "$PORT" --eval "$1" 2>/tmp/pcu-js.err; }

start_server() {
  rm -f /tmp/mongodb-*.sock
  mongod --dbpath "$VOL" --bind_ip 127.0.0.1 --port "$PORT" --unixSocketPrefix /tmp \
    --wiredTigerCacheSizeGB 0.5 --setParameter diagnosticDataCollectionEnabled=false \
    --logpath "$LOG" --logappend >/dev/null 2>&1 &
  SERVER_PID=$!
  i=0
  while :; do
    if [ "$(js 'db.adminCommand({ping: 1}).ok' 2>/dev/null)" = 1 ]; then return 0; fi
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then
      SERVER_PID=""
      return 1
    fi
    i=$((i + 1))
    [ "$i" -lt "$MAXTIME" ] || return 1
    sleep 1
  done
}

stop_server() { # a clean shutdown (SIGTERM), waited for
  [ -n "$SERVER_PID" ] || return 0
  kill -TERM "$SERVER_PID" 2>/dev/null || true
  i=0
  while kill -0 "$SERVER_PID" 2>/dev/null; do
    i=$((i + 1))
    if [ "$i" -ge "$MAXTIME" ]; then
      SERVER_PID=""
      return 1
    fi
    sleep 1
  done
  wait "$SERVER_PID" 2>/dev/null && rc=0 || rc=$?
  SERVER_PID=""
  [ "$rc" = 0 ]
}

fcv() { js 'db.adminCommand({getParameter: 1, featureCompatibilityVersion: 1}).featureCompatibilityVersion.version'; }

set_fcv() { # version
  if needs_confirm "$1"; then
    r=$(js "db.adminCommand({setFeatureCompatibilityVersion: '$1', confirm: true}).ok")
  else
    r=$(js "db.adminCommand({setFeatureCompatibilityVersion: '$1'}).ok")
  fi
  [ "$r" = 1 ] || {
    sed 's/^/| /' /tmp/pcu-js.err >&2 || true
    return 1
  }
}

# The inventory: every user database's collections (name, exact document
# count, index names), as one sha256, plus the number of databases. It
# must be equal before (the trial on the backup's copy) and after.
INVENTORY_JS='
const out = [];
let n = 0;
for (const d of db.adminCommand({listDatabases: 1, nameOnly: true}).databases.map(x => x.name).sort()) {
  if (["admin", "config", "local"].includes(d)) continue;
  n++;
  const s = db.getSiblingDB(d);
  for (const c of s.getCollectionInfos({type: "collection"}).map(x => x.name).sort()) {
    if (c.startsWith("system.")) continue;
    const idx = s.getCollection(c).getIndexes().map(i => i.name).sort().join(",");
    out.push(d + "." + c + "=" + s.getCollection(c).countDocuments({}) + "[" + idx + "]");
  }
}
print(n + " " + out.join("\n"));
'

inventory() {
  raw=$(js "$INVENTORY_JS") || return 1
  n=${raw%% *}
  sum=$(printf '%s' "${raw#* }" | sha256sum | cut -c1-64)
  case "$n" in '' | *[!0-9]*) return 1 ;; esac
  say "inventory=$sum databases=$n"
}

VALIDATE_JS='
let bad = [], k = 0;
for (const d of db.adminCommand({listDatabases: 1, nameOnly: true}).databases.map(x => x.name)) {
  if (["config", "local"].includes(d)) continue;
  const s = db.getSiblingDB(d);
  for (const c of s.getCollectionInfos({type: "collection"}).map(x => x.name)) {
    k++;
    const r = s.runCommand({validate: c});
    if (r.ok !== 1 || r.valid !== true) bad.push(d + "." + c);
  }
}
print(bad.length ? "bad " + bad.join(",") : "ok " + k);
'

check_collections() {
  [ "$CHECK" = 1 ] || {
    say "check=skipped"
    return 0
  }
  r=$(js "$VALIDATE_JS") || return 1
  case "$r" in
  ok\ *) say "check=ok collections=${r#ok }" ;;
  *)
    printf '%s\n' "$r" | sed 's/^/| /' >&2
    CHECK_WHY="$(printf '%s' "${r#bad }" | tr '\n' ' ' | cut -c1-240)"
    return 1
    ;;
  esac
}

preflight() {
  [ "$(id -u)" != 0 ] || refuse "the job never runs as root"
  [ -f "$VOL/WiredTiger" ] || refuse "no MongoDB data in the volume"
  sv=$(server_version)
  ss=$(series "$sv")
  [ -n "$ss" ] || refuse "this image's server version is unreadable"
  say "server_version=$sv"
}

cmd_trial() {
  preflight
  [ "$ss" = "${PCU_FROM:-}" ] || refuse "this image runs $ss, not $PCU_FROM"
  [ ! -f "$J" ] || refuse "the copy has an upgrade journal"
  phase trial-start 10
  start_server || fail "the old server didn't start on the copy"
  f=$(fcv) || fail "reading the featureCompatibilityVersion failed"
  say "fcv=$f"
  inventory || fail "listing the copy's collections failed"
  stop_server || fail "the old server didn't stop cleanly"
  phase trial-done 100
  say "result=ok"
}

cmd_prepare() {
  preflight
  [ "$ss" = "${PCU_FROM:-}" ] || refuse "this image runs $ss, not $PCU_FROM"
  [ ! -f "$J" ] || refuse "an earlier upgrade stopped part-way"
  TOUCHED=1
  jset step=started
  start_server || fail "the server didn't start on the data"
  f=$(fcv) || fail "reading the featureCompatibilityVersion failed"
  if [ "$f" != "$PCU_FROM" ]; then
    set_fcv "$PCU_FROM" || fail "raising the featureCompatibilityVersion from $f to $PCU_FROM failed"
    [ "$(fcv)" = "$PCU_FROM" ] || fail "the featureCompatibilityVersion isn't $PCU_FROM"
  fi
  stop_server || fail "the server didn't stop cleanly"
  jset step=done to="$PCU_FROM"
  say "fcv=$PCU_FROM"
  say "result=ok"
}

cmd_upgrade() {
  preflight
  valid_series "${PCU_FROM:-}" && valid_series "${PCU_TO:-}" || refuse "PCU_FROM and PCU_TO must be majors (7.0)"
  [ "$ss" = "$PCU_TO" ] || refuse "this image runs $ss, not $PCU_TO"
  if [ -f "$J" ]; then
    # The previous hop (or the prepare) must have finished on PCU_FROM.
    [ "$(sed -n 's/^step=//p' "$J")" = done ] && [ "$(sed -n 's/^to=//p' "$J" | tail -n 1)" = "$PCU_FROM" ] ||
      refuse "an earlier upgrade stopped part-way (journal step $(sed -n 's/^step=//p' "$J"))"
  fi
  phase preflight 5
  TOUCHED=1
  jset step=started
  fail_at started
  phase upgrade 20
  start_server || fail "the new server didn't start on the data (its featureCompatibilityVersion must be $PCU_FROM)"
  f=$(fcv) || fail "reading the featureCompatibilityVersion failed"
  [ "$f" = "$PCU_FROM" ] || fail "the data's featureCompatibilityVersion is $f, not $PCU_FROM"
  phase fcv 50
  set_fcv "$PCU_TO" || fail "setting the featureCompatibilityVersion to $PCU_TO failed"
  [ "$(fcv)" = "$PCU_TO" ] || fail "the featureCompatibilityVersion isn't $PCU_TO"
  say "fcv=$PCU_TO"
  fail_at fcv
  phase check 70
  CHECK_WHY=""
  check_collections || fail "validating the collections found problems${CHECK_WHY:+ (not valid: $CHECK_WHY)}"
  fail_at check
  inventory || fail "listing the collections failed"
  stop_server || fail "the new server didn't stop cleanly"
  jset step=done
  phase done 100
  say "result=ok method=fcv_stepwise"
}

cmd_finalize() {
  [ "$(id -u)" != 0 ] || refuse "the job never runs as root"
  rm -f "$J" "$J.tmp"
  sync "$VOL" 2>/dev/null || sync
  say "result=ok"
}

cmd_status() {
  if [ -f "$J" ]; then cat "$J"; else echo "step=none"; fi
}

case "$CMD" in
upgrade) cmd_upgrade ;;
prepare) cmd_prepare ;;
trial) cmd_trial ;;
finalize) cmd_finalize ;;
status) cmd_status ;;
*) refuse "usage: upgrade | prepare | trial | finalize | status" ;;
esac
