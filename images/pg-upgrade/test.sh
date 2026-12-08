#!/usr/bin/env bash
# Real PostgreSQL major upgrades with portcullis-pg-upgrade (design
# 2026-12-08 §6.1): data seeded by the official old image, upgraded by the
# helper under the Hub's job isolation (no network, uid 70, every
# capability dropped, no-new-privileges, read-only root, tmpfs), then
# started by the official new image and compared; plus the refusals, the
# crashes the journal reverses, the commit point, and the trial restore.
#
#   test.sh <image> <from> <to>
#
# Needs Docker. Every container, volume and network it makes is named
# pcu-test-* and removed at the end.
set -euo pipefail
shopt -s inherit_errexit

IMG="$1" FROM="$2" TO="$3"
OLD_IMG="$(sed -n "s/^FROM \(docker.io\/library\/postgres:${FROM}[^ ]*\) AS pg${FROM}$/\1/p" "$(dirname "$0")/Dockerfile")"
NEW_IMG="$(sed -n "s/^FROM \(docker.io\/library\/postgres:${TO}[^ ]*\) AS pg${TO}$/\1/p" "$(dirname "$0")/Dockerfile")"
[ -n "$OLD_IMG" ] && [ -n "$NEW_IMG" ] || { echo "no stages pg$FROM / pg$TO in the Dockerfile"; exit 1; }
# Every stage on the same Alpine (the data's musl and ICU).
alp() { sed -n 's/.*-\(alpine[0-9.]*\)@.*/\1/p' <<<"$1"; }
[ "$(alp "$OLD_IMG")" = "$(alp "$NEW_IMG")" ] || { echo "the stages' Alpine differ: $OLD_IMG vs $NEW_IMG"; exit 1; }

PFX="pcu-test-$$"
NET="$PFX-net"
PW="$(head -c 18 /dev/urandom | base64 | tr -dc 'A-Za-z0-9')"
pass=0
fail() { echo "FAIL: $*"; exit 1; }
ok() { echo "ok: $*"; pass=$((pass + 1)); }

cleanup() {
  docker ps -aq --filter "name=$PFX" | xargs -r docker rm -f >/dev/null 2>&1 || true
  docker volume ls -q --filter "name=$PFX" | xargs -r docker volume rm >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}
trap cleanup EXIT
docker network create "$NET" >/dev/null

# job <volume> <cmd> [env…]: the helper as the Hub runs it.
job() {
  local vol="$1" cmd="$2"; shift 2
  local envs=()
  for e in PCU_FROM="$FROM" PCU_TO="$TO" "$@"; do envs+=(-e "$e"); done
  docker run --rm --name "$PFX-job" --network none --user 70:70 --read-only \
    --tmpfs /tmp:rw,size=256m --tmpfs /var/run/postgresql:rw,size=16m \
    --cap-drop ALL --security-opt no-new-privileges:true --pids-limit 256 --memory 1g \
    "${envs[@]}" -v "$vol:/var/lib/postgresql" "$IMG" "$cmd"
}

wait_ready() { # container
  for _ in $(seq 1 120); do
    docker exec "$1" pg_isready -q -U app -d app -h 127.0.0.1 2>/dev/null && return 0
    sleep 1
  done
  docker logs --tail 40 "$1"
  return 1
}

psql_in() { docker exec -i "$1" psql -X -q -A -t -v ON_ERROR_STOP=1 -U app -d "${3:-app}" -c "$2"; }

# The content digest: every table's rows in a fixed order, the index
# list, the extensions, the roles and the databases.
digest() {
  psql_in "$1" "select md5(coalesce(string_agg(x, '|' order by x), '')) from (
     select 'items:' || md5(string_agg(t::text, ',' order by id)) x from items t
     union all select 'notes:' || md5(string_agg(n::text, ',' order by id)) from notes n
     union all select 'idx:' || string_agg(indexname, ',' order by indexname) from pg_indexes where schemaname = 'public'
     union all select 'ext:' || string_agg(extname, ',' order by extname) from pg_extension
     union all select 'roles:' || string_agg(rolname, ',' order by rolname) from pg_roles where rolname !~ '^pg_'
     union all select 'dbs:' || string_agg(datname || '/' || datcollate || '/' || datctype || '/' || datlocprovider::text, ',' order by datname) from pg_database
   ) s"
}

# seed <name> [initdb args]: a flat (old-image) cluster with data, an
# extension present in both majors (pg_trgm), a trigram index, a second
# database and role. Leaves it stopped cleanly; prints the digest.
seed() {
  local name="$1" args="${2:-}" c="$PFX-$1-old"
  docker volume create "$PFX-$name" >/dev/null
  docker run -d --name "$c" --network "$NET" -e POSTGRES_USER=app -e POSTGRES_DB=app -e POSTGRES_PASSWORD="$PW" \
    ${args:+-e POSTGRES_INITDB_ARGS="$args"} -v "$PFX-$name:$(old_mount)" "$OLD_IMG" >/dev/null
  wait_ready "$c" || fail "$name: the old server didn't start"
  psql_in "$c" "create extension pg_trgm;
    create table items (id int primary key, name text not null, payload jsonb);
    insert into items select g, 'item ' || g || ' ' || md5(g::text), jsonb_build_object('n', g) from generate_series(1, 20000) g;
    create index items_name_trgm on items using gin (name gin_trgm_ops);
    create table notes (id serial primary key, body text);
    insert into notes (body) select repeat('é', g % 50) from generate_series(1, 500) g;
    create role reader login password 'x';
    grant select on items to reader;" >/dev/null
  psql_in "$c" "create database other" >/dev/null
  docker stop -t 60 "$c" >/dev/null
  docker start "$c" >/dev/null && wait_ready "$c"
  digest "$c" >"/tmp/$PFX-$name.digest"
  docker stop -t 60 "$c" >/dev/null
  docker rm "$c" >/dev/null
}

# The old images mount the volume at /var/lib/postgresql/data (flat).
old_mount() { if [ "$FROM" -ge 18 ]; then echo /var/lib/postgresql; else echo /var/lib/postgresql/data; fi; }

start_new() { # name → container on the new image, 18+ layout
  local c="$PFX-$1-new"
  docker run -d --name "$c" --network "$NET" -e POSTGRES_PASSWORD="$PW" -v "$PFX-$1:/var/lib/postgresql" "$NEW_IMG" >/dev/null
  wait_ready "$c" || fail "$1: the new server didn't start on the upgraded data"
  echo "$c"
}

start_old() { # name → the old image on the (restored) old data
  local c="$PFX-$1-old2"
  docker run -d --name "$c" --network "$NET" -e POSTGRES_PASSWORD="$PW" -v "$PFX-$1:$(old_mount)" "$OLD_IMG" >/dev/null
  wait_ready "$c" || fail "$1: the old server didn't start on the old data"
  echo "$c"
}

# flat_again <name>: the volume is the old flat cluster again (PG_VERSION
# at its root, no journal, no new cluster).
flat_again() {
  docker run --rm --network none -v "$PFX-$1:/v:ro" "$NEW_IMG" sh -c "test \"\$(cat /v/PG_VERSION)\" = $FROM && test ! -e /v/.portcullis-upgrade && test ! -e /v/$TO && test ! -e /v/$FROM && test ! -e /v/.pcu-stage"
}

upgrade_and_check() { # name [initdb args]
  local name="$1"
  seed "$name" "${2:-}"
  job "$PFX-$name" upgrade >"/tmp/$PFX-$name.log" 2>&1 || { cat "/tmp/$PFX-$name.log"; fail "$name: upgrade failed"; }
  grep -q '^PCU result=ok' "/tmp/$PFX-$name.log" || fail "$name: no result=ok"
  job "$PFX-$name" finalize >/dev/null
  local c; c="$(start_new "$name")"
  [ "$(psql_in "$c" "show server_version_num" | cut -c1-2)" = "$TO" ] || fail "$name: not PostgreSQL $TO"
  [ "$(digest "$c")" = "$(cat "/tmp/$PFX-$name.digest")" ] || fail "$name: the data differ after the upgrade"
  # The trigram index is used and answers.
  [ "$(psql_in "$c" "set enable_seqscan = off; select count(*) from items where name like '%item 1999%'")" = 11 ] || fail "$name: the trigram index"
  # pg_hba.conf came over: a password login over the network.
  docker run --rm --network "$NET" -e PGPASSWORD="$PW" "$NEW_IMG" psql -X -A -t -h "$c" -U app -d app -c "select 1" >/dev/null || fail "$name: no password login over the network"
  # The old cluster is gone, the journal too.
  docker run --rm -v "$PFX-$name:/v:ro" "$NEW_IMG" sh -c "test ! -e /v/$FROM && test ! -e /v/.portcullis-upgrade && test -f /v/$TO/docker/PG_VERSION" || fail "$name: leftovers after finalize"
  echo "$c"
}

echo "== $IMG: $FROM → $TO ($OLD_IMG → $NEW_IMG)"
grep -qx "new=$TO old=$FROM" <<<"$(docker run --rm "$IMG" version)" || fail "the image's majors"

# 1. Plain, checksums off (the old default), musl libc locale.
c="$(upgrade_and_check plain)"
[ "$(psql_in "$c" "show data_checksums")" = off ] || fail "plain: checksums turned on"
ok "flat → versioned, checksums off, data intact"

# 2. Checksums on, an ICU locale.
c="$(upgrade_and_check icu "--data-checksums --locale-provider=icu --icu-locale=de-DE")"
[ "$(psql_in "$c" "show data_checksums")" = on ] || fail "icu: checksums lost"
[ "$(psql_in "$c" "select datlocprovider from pg_database where datname = 'app'")" = i ] || fail "icu: locale provider lost"
ok "checksums on, ICU locale kept"

# 3. A blocker: an extension the new major doesn't have. Refused, the
#    data as it was (layout and content), the old image starts.
seed blocked
docker run -d --name "$PFX-blk" -e POSTGRES_PASSWORD="$PW" -v "$PFX-blocked:$(old_mount)" "$OLD_IMG" >/dev/null
wait_ready "$PFX-blk"
docker exec "$PFX-blk" psql -X -q -U app -d app -c "create table regs (id int, f regproc)" >/dev/null
docker stop -t 60 "$PFX-blk" >/dev/null && docker rm "$PFX-blk" >/dev/null
set +e; job "$PFX-blocked" upgrade >"/tmp/$PFX-blocked.log" 2>&1; rc=$?; set -e
[ "$rc" = 2 ] || { cat "/tmp/$PFX-blocked.log"; fail "blocked: exit $rc, want 2 (refused)"; }
grep -q '^PCU refused=pg_upgrade --check' "/tmp/$PFX-blocked.log" || fail "blocked: no refusal line"
flat_again blocked || fail "blocked: the layout wasn't put back"
c="$(start_old blocked)"
[ "$(psql_in "$c" "select count(*) from items")" = 20000 ] || fail "blocked: data lost"
docker rm -f "$c" >/dev/null
ok "a pg_upgrade --check blocker is refused, nothing changed"

# 4. Crashes the journal reverses: killed after the layout move, after
#    initdb, during and after the link (before the new server started).
for at in moved initdb linking linked; do
  seed "crash-$at"
  set +e; job "$PFX-crash-$at" upgrade PCU_TEST_CRASH_AT="$at" >"/tmp/$PFX-crash.log" 2>&1; rc=$?; set -e
  [ "$rc" = 137 ] || { cat "/tmp/$PFX-crash.log"; fail "crash at $at: exit $rc, want 137 (killed)"; }
  st="$(job "$PFX-crash-$at" status)"
  grep -qx "step=$at" <<<"$st" || fail "crash at $at: journal says $st"
  grep -q '^PCU result=reversed' <<<"$(job "$PFX-crash-$at" reverse)" || fail "crash at $at: reverse"
  flat_again "crash-$at" || fail "crash at $at: the layout wasn't put back"
  c="$(start_old "crash-$at")"
  [ "$(digest "$c")" = "$(cat "/tmp/$PFX-crash-$at.digest")" ] || fail "crash at $at: data differ after reverse"
  docker stop -t 60 "$c" >/dev/null && docker rm "$c" >/dev/null
  # And it upgrades cleanly afterwards.
  job "$PFX-crash-$at" upgrade >/dev/null 2>&1 || fail "crash at $at: no upgrade after the reverse"
  ok "killed at $at: reversed with the same content, the old image starts, the retry upgrades"
done

# 5. Past the commit point (the new server started on linked files): the
#    reverse refuses (exit 5) — rollback is the backup's.
seed committed
set +e; job "$PFX-committed" upgrade PCU_TEST_CRASH_AT=started >/dev/null 2>&1; rc=$?; set -e
[ "$rc" = 137 ] || fail "committed: exit $rc, want 137"
set +e; out="$(job "$PFX-committed" reverse)"; rc=$?; set -e
[ "$rc" = 5 ] || fail "committed: reverse exit $rc, want 5"
grep -q 'restore the backup' <<<"$out" || fail "committed: no restore hint"
ok "past the commit point the reverse refuses (restore the backup)"

# 6. Trial restore: the old major starts on a copy and answers.
seed trial
grep -q '^PCU result=ok databases=5' <<<"$(job "$PFX-trial" trial)" || fail "trial: the old major didn't answer on the copy"
docker volume create "$PFX-empty" >/dev/null
set +e; job "$PFX-empty" trial >/dev/null 2>&1; rc=$?; set -e
[ "$rc" = 2 ] || fail "trial on an empty volume: exit $rc, want 2"
ok "trial restore starts the old major, refuses an empty copy"

# 7. Never as root, never a downgrade, never another major.
set +e
docker run --rm --network none --user 0:0 -e PCU_FROM="$FROM" -e PCU_TO="$TO" -v "$PFX-trial:/var/lib/postgresql" "$IMG" upgrade >/dev/null 2>&1; r1=$?
job "$PFX-trial" upgrade PCU_TO=99 >/dev/null 2>&1; r2=$?
set -e
[ "$r1" = 1 ] && [ "$r2" = 1 ] || fail "root / wrong target accepted ($r1 $r2)"
ok "refuses root and a target it doesn't carry"

echo "== $pass checks passed ($FROM → $TO)"
