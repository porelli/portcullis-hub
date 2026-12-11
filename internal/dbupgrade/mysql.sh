# portcullis mysql-family upgrade job — one MariaDB or MySQL release-series
# hop of one data volume, by the target server's own upgrade (contract
# §13.19 "MariaDB and MySQL", §6 "Upgrade jobs"; design 2026-12-08 §2.2,
# §2.3; plan 2 P2-R1). The Hub embeds this file and runs it with the
# image's /bin/sh as a one-shot job in the engine's own image (the
# template's, or the catalogue's for an intermediate series, pinned by
# digest): the data owner's uid:gid, no network, every capability dropped,
# no-new-privileges, a read-only root filesystem with tmpfs /tmp and
# /run/mysqld, and only the database volume mounted at /var/lib/mysql.
#
#   upgrade   PCU_FROM → PCU_TO: the server of this image (PCU_TO) starts on
#             the data and upgrades it (MariaDB: mariadb-upgrade; MySQL: its
#             own upgrade at start), then starts again to check every table
#             and print the inventory
#   trial     the server of this image (the old one) starts on a copy (the
#             backup's trial restore) and prints the inventory
#   finalize  remove the journal once the Hub verified the upgrade
#   status    print the journal (or "step=none")
#
# The servers run with --skip-networking on a private socket, and with
# --skip-grant-tables where no login is needed otherwise: no password is
# ever read, passed or printed. Before the data is first touched, the
# journal $VOL/.portcullis-upgrade.state says step=started: from then on a
# failure can only be undone by the backup (neither engine downgrades
# upgraded system tables), which the Hub restores (exit 5).
#
# Output lines the Hub reads start with "PCU " (phase=<name> pct=<n>,
# result=…, refused=…, error=…, inventory=<sha256> databases=<n>,
# version=<server version>); the servers' own logs go to /tmp and only
# their tail is printed on a failure.
#
# Exit codes: 0 done; 2 refused, nothing changed; 5 failed after the data
# was touched (the Hub restores the backup).
set -eu
umask 077
export LC_ALL=C

CMD="${1:-}"
VOL=/var/lib/mysql
J="$VOL/.portcullis-upgrade.state"
SOCK=/run/mysqld/pcu.sock
PID=/tmp/pcu-server.pid
LOG=/tmp/pcu-server.log
MAXTIME="${PCU_START_TIMEOUT:-900}"
ENGINE="${PCU_ENGINE:-}"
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

case "$ENGINE" in
mariadb)
  SERVER=mariadbd
  ADMIN=mariadb-admin
  CLIENT=mariadb
  EXTRA=""
  ;;
mysql)
  SERVER=mysqld
  ADMIN=mysqladmin
  CLIENT=mysql
  # No file import or export (its default directory isn't the volume).
  EXTRA="--secure-file-priv=NULL --mysqlx=OFF"
  ;;
*) refuse "PCU_ENGINE must be mariadb or mysql" ;;
esac
command -v "$SERVER" >/dev/null 2>&1 || refuse "this image has no $SERVER"

series() { # a version string → its release series ("11.8.10-MariaDB" → 11.8)
  printf '%s\n' "$1" | sed -n 's/^\([0-9][0-9]*\)\.\([0-9][0-9]*\).*/\1.\2/p' | head -n 1
}

# The version the data was last upgraded to (the engine's own record).
data_version() {
  if [ "$ENGINE" = mariadb ]; then
    for f in "$VOL/mariadb_upgrade_info" "$VOL/mysql_upgrade_info"; do
      if [ -f "$f" ]; then
        head -c 64 "$f" | tr -d '\0' | head -n 1
        return 0
      fi
    done
    return 0
  fi
  [ -f "$VOL/mysql_upgrade_history" ] || return 0
  # The last "version":"…" of the history (one JSON line or several).
  tr ',{}[]' '\n\n\n\n\n' <"$VOL/mysql_upgrade_history" | sed -n 's/^ *"version" *: *"\([0-9.]*\)".*/\1/p' | tail -n 1
}

server_version() { "$SERVER" --version 2>/dev/null | sed -n 's/.*Ver \([0-9][0-9.]*\).*/\1/p' | head -n 1; }

valid_series() {
  case "$1" in
  [0-9]*.[0-9]*) ;;
  *) return 1 ;;
  esac
  case "$1" in *[!0-9.]* | *.*.*) return 1 ;; esac
  return 0
}

jset() { # jset step=… : the whole journal replaced atomically
  tmp="$J.tmp"
  {
    printf 'engine=%s\nfrom=%s\nto=%s\nmethod=server_upgrade\n' "$ENGINE" "${PCU_FROM:-}" "${PCU_TO:-}"
    for kv in "$@"; do printf '%s\n' "$kv"; done
  } >"$tmp"
  sync "$tmp" 2>/dev/null || sync
  mv "$tmp" "$J"
  sync "$VOL" 2>/dev/null || sync
  crash_at "$@"
}

# A killed job, for the tests: PCU_TEST_CRASH_AT=<step> ends the job with
# 137 right after that step is journalled, running no trap and stopping no
# server (what a Stop's SIGKILL leaves). It can only make the job fail.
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

# A forced failure, for the tests: PCU_TEST_FAIL_AT=<phase> fails the job
# at that phase (after the data was touched for upgrade's phases).
fail_at() {
  if [ -n "${PCU_TEST_FAIL_AT:-}" ] && [ "$PCU_TEST_FAIL_AT" = "$1" ]; then
    fail "test failure at $1"
  fi
}

SERVER_PID=""
start_server() { # extra server options…
  rm -f "$SOCK" "$PID"
  # --user is ignored when not root; the job never is.
  "$SERVER" --datadir="$VOL" --skip-networking --socket="$SOCK" --pid-file="$PID" \
    --tmpdir=/tmp --skip-log-bin --log-error="$LOG" $EXTRA \
    "$@" >>"$LOG" 2>&1 &
  SERVER_PID=$!
  i=0
  while :; do
    # mysqladmin ping answers 0 whenever the server runs, even when the
    # login is refused (no password is ever given).
    if "$ADMIN" --no-defaults --socket="$SOCK" --connect-timeout=2 ping >/dev/null 2>&1; then
      return 0
    fi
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
  # mysqld exits 0 on SIGTERM; anything else is an unclean stop.
  [ "$rc" = 0 ]
}

# The client's errors go to a file, shown prefixed on a failure: a table's
# name in them never passes for a "PCU " line.
sql() {
  "$CLIENT" --no-defaults --socket="$SOCK" -N -B -e "$1" 2>/tmp/pcu-sql.err || {
    rc=$?
    sed 's/^/| /' /tmp/pcu-sql.err >&2 || true
    return "$rc"
  }
}

SYSTEM="'mysql','information_schema','performance_schema','sys'"

# The inventory: every user database and table (schema, name, engine), as
# one sha256, plus the number of databases. It must be equal before (the
# trial on the backup's copy) and after (the upgraded data).
inventory() {
  dbs=$(sql "SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name NOT IN ($SYSTEM)") || return 1
  sum=$(sql "SELECT table_schema, table_name, COALESCE(engine,'') FROM information_schema.tables WHERE table_schema NOT IN ($SYSTEM) ORDER BY 1,2" | sha256sum | cut -c1-64) || return 1
  say "inventory=$sum databases=$dbs"
}

# Every user table checked by the server itself (CHECK TABLE: the
# engine's own consistency check; mysqlcheck isn't in every image): any
# row that isn't a note, a warning about nothing, or status OK fails.
check_tables() {
  [ "$CHECK" = 1 ] || {
    say "check=skipped"
    return 0
  }
  out=/tmp/pcu-check.out
  sql "SELECT CONCAT('CHECK TABLE \`', REPLACE(table_schema,'\`','\`\`'), '\`.\`', REPLACE(table_name,'\`','\`\`'), '\`;') FROM information_schema.tables WHERE table_type='BASE TABLE' AND table_schema NOT IN ($SYSTEM) ORDER BY table_schema, table_name" >/tmp/pcu-check.sql || return 1
  n=$(wc -l </tmp/pcu-check.sql | tr -d ' ')
  if [ "$n" -gt 0 ]; then
    "$CLIENT" --no-defaults --socket="$SOCK" -N -B </tmp/pcu-check.sql >"$out" 2>&1 || {
      tail -n 20 "$out" | sed 's/^/| /' >&2 || true
      CHECK_WHY="CHECK TABLE failed: $(tail -n 2 "$out" | tr '\t\n' '  ' | cut -c1-240)"
      return 1
    }
    # Columns: table, op, msg_type, msg_text.
    bad=$(awk -F '\t' '$3 == "error" || ($3 == "status" && $4 != "OK") { print }' "$out" | head -n 20)
    if [ -n "$bad" ]; then
      printf '%s\n' "$bad" | sed 's/^/| /' >&2
      CHECK_WHY="$(printf '%s\n' "$bad" | wc -l | tr -d ' ') problem rows, the first: $(printf '%s\n' "$bad" | head -n 3 | tr '\t\n' ' ;' | cut -c1-240)"
      return 1
    fi
  fi
  say "check=ok tables=$n"
}

preflight() { # the data's series and the image's
  [ "$(id -u)" != 0 ] || refuse "the job never runs as root"
  [ -d "$VOL/mysql" ] || refuse "no $ENGINE data in the volume"
  dv=$(data_version)
  ds=$(series "$dv")
  [ -n "$ds" ] || refuse "the data's version record is missing or unreadable"
  sv=$(server_version)
  ss=$(series "$sv")
  [ -n "$ss" ] || refuse "this image's server version is unreadable"
  say "data_version=$dv server_version=$sv"
}

cmd_trial() {
  preflight
  [ "$ss" = "${PCU_FROM:-}" ] || refuse "this image runs $ss, not $PCU_FROM"
  [ "$ds" = "$ss" ] || refuse "the copy is $ds, not $ss"
  [ ! -f "$J" ] || refuse "the copy has an upgrade journal"
  phase trial-start 10
  start_server --skip-grant-tables || fail "the old server didn't start on the copy"
  inventory || fail "listing the copy's tables failed"
  stop_server || fail "the old server didn't stop cleanly"
  phase trial-done 100
  say "result=ok"
}

cmd_upgrade() {
  preflight
  valid_series "${PCU_FROM:-}" && valid_series "${PCU_TO:-}" || refuse "PCU_FROM and PCU_TO must be release series"
  [ "$ss" = "$PCU_TO" ] || refuse "this image runs $ss, not $PCU_TO"
  if [ -f "$J" ]; then
    # A stepwise upgrade's next hop: the previous hop must have finished
    # on this series.
    [ "$(sed -n 's/^step=//p' "$J")" = done ] && [ "$(sed -n 's/^to=//p' "$J")" = "$PCU_FROM" ] ||
      refuse "an earlier upgrade stopped part-way (journal step $(sed -n 's/^step=//p' "$J"))"
  fi
  [ "$ds" = "$PCU_FROM" ] || refuse "the data is $ds, not $PCU_FROM"
  phase preflight 5
  TOUCHED=1
  jset step=started
  fail_at started
  phase upgrade 20
  if [ "$ENGINE" = mariadb ]; then
    # As the official image's MARIADB_AUTO_UPGRADE does: a server without
    # grant tables, then mariadb-upgrade (every table checked for the new
    # series, the system tables upgraded, mariadb_upgrade_info written).
    start_server --skip-grant-tables --loose-innodb_buffer_pool_dump_at_shutdown=0 || fail "the new server didn't start on the data"
    "$CLIENT-upgrade" --no-defaults --socket="$SOCK" --force >/tmp/pcu-upgrade.out 2>&1 || {
      tail -n 30 /tmp/pcu-upgrade.out | sed 's/^/| /' >&2 || true
      fail "mariadb-upgrade failed"
    }
  else
    # MySQL 8.0.16+ upgrades its data dictionary and system tables itself
    # as it starts (--upgrade=AUTO): it answers only once that is done.
    start_server --upgrade=AUTO --innodb-buffer-pool-dump-at-shutdown=OFF || fail "the new server didn't start (and upgrade) on the data"
  fi
  fail_at upgrade
  stop_server || fail "the new server didn't stop cleanly after the upgrade"
  jset step=upgraded
  nv=$(series "$(data_version)")
  [ "$nv" = "$PCU_TO" ] || fail "after the upgrade the data says $nv, not $PCU_TO"
  phase check 60
  start_server --skip-grant-tables || fail "the new server didn't start again for the checks"
  CHECK_WHY=""
  check_tables || fail "the table check found problems${CHECK_WHY:+: $CHECK_WHY}"
  fail_at check
  inventory || fail "listing the tables failed"
  stop_server || fail "the new server didn't stop cleanly after the checks"
  jset step=done
  phase done 100
  say "result=ok method=server_upgrade"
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
trial) cmd_trial ;;
finalize) cmd_finalize ;;
status) cmd_status ;;
*) refuse "usage: upgrade | trial | finalize | status" ;;
esac
