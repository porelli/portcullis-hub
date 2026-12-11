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

# The minor before PostgreSQL's 2026-11-12 releases (16.16, 17.12, 18.7),
# which rescinded btree deduplication for bpchar (upstream commit
# 80c32ab93, "Rescind unsafe deduplication support"): an index on a
# character column built by it says "deduplication is safe" in its
# metapage, and the newer pg_amcheck reports exactly that (the helper's
# known-benign class, rebuilt before the upgrade). Same Alpine as the
# stages (test.sh checks it).
case "$FROM" in
  16) STALE_IMG=docker.io/library/postgres:16.15-alpine3.24@sha256:aa6cb33cf4c19c765cefcf48d96176258800870a9a1e930ad126200f9d825139 ;;
  17) STALE_IMG=docker.io/library/postgres:17.11-alpine3.24@sha256:e5d2edd28b1f8d40a0a6c0c9cdc545b19b56a0d5d88f94bc11a97d970d4700d0 ;;
  18) STALE_IMG=docker.io/library/postgres:18.6-alpine3.24@sha256:9ba53c7d41ea093baf5c1ba635ba5434c4f979880527d49bb7d9237d3193085b ;;
  *) STALE_IMG="" ;;
esac
[ -z "$STALE_IMG" ] || [ "$(alp "$STALE_IMG")" = "$(alp "$OLD_IMG")" ] || { echo "the stale-minor image's Alpine differs: $STALE_IMG"; exit 1; }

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

# seed <name> [initdb args] [image]: a flat (old-image) cluster with data,
# an extension present in both majors (pg_trgm), a trigram index, a second
# database and role. Leaves it stopped cleanly; prints the digest.
seed() {
  local name="$1" args="${2:-}" img="${3:-$OLD_IMG}" c="$PFX-$1-old"
  docker volume create "$PFX-$name" >/dev/null
  docker run -d --name "$c" --network "$NET" -e POSTGRES_USER=app -e POSTGRES_DB=app -e POSTGRES_PASSWORD="$PW" \
    ${args:+-e POSTGRES_INITDB_ARGS="$args"} -v "$PFX-$name:$(old_mount)" "$img" >/dev/null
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
  if [ -n "${SEED_SQL:-}" ]; then psql_in "$c" "$SEED_SQL" >/dev/null; fi
  if [ -n "${SEED_SQL_OTHER:-}" ]; then psql_in "$c" "$SEED_SQL_OTHER" other >/dev/null; fi
  if [ -n "${SEED_DB_ODD:-}" ]; then
    psql_in "$c" "create database \"$SEED_DB_ODD\"" >/dev/null
    psql_in "$c" "$SEED_SQL_OTHER" "$SEED_DB_ODD" >/dev/null
  fi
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
  docker rm -f "$c" >/dev/null 2>&1 || true
  docker run -d --name "$c" --network "$NET" -e POSTGRES_PASSWORD="$PW" -v "$PFX-$1:$(old_mount)" "$OLD_IMG" >/dev/null
  wait_ready "$c" || fail "$1: the old server didn't start on the old data"
  echo "$c"
}

# The old cluster's directory in the volume: its root (flat, before 18)
# or <from>/docker (18+, the versioned layout).
old_rel() { if [ "$FROM" -ge 18 ]; then echo "$FROM/docker"; else echo .; fi; }

# as_before <name>: the volume is the old cluster again, in its own layout
# (flat: PG_VERSION at the root; versioned: <from>/docker), no journal,
# no new cluster.
as_before() {
  if [ "$FROM" -ge 18 ]; then
    docker run --rm --network none -v "$PFX-$1:/v:ro" "$NEW_IMG" sh -c "test \"\$(cat /v/$FROM/docker/PG_VERSION)\" = $FROM && test ! -e /v/PG_VERSION && test ! -e /v/.portcullis-upgrade && test ! -e /v/$TO && test ! -e /v/.pcu-stage"
  else
    docker run --rm --network none -v "$PFX-$1:/v:ro" "$NEW_IMG" sh -c "test \"\$(cat /v/PG_VERSION)\" = $FROM && test ! -e /v/.portcullis-upgrade && test ! -e /v/$TO && test ! -e /v/$FROM && test ! -e /v/.pcu-stage"
  fi
}

upgrade_and_check() { # name [initdb args]
  local name="$1"
  seed "$name" "${2:-}"
  job "$PFX-$name" upgrade >"/tmp/$PFX-$name.log" 2>&1 || { cat "/tmp/$PFX-$name.log"; fail "$name: upgrade failed"; }
  grep -q '^PCU result=ok' "/tmp/$PFX-$name.log" || fail "$name: no result=ok"
  job "$PFX-$name" finalize >"/tmp/$PFX-$name.fin" 2>&1 || { cat "/tmp/$PFX-$name.fin"; fail "$name: finalize failed"; }
  grep -qx 'PCU result=finalized' "/tmp/$PFX-$name.fin" || fail "$name: no result=finalized"
  local c; c="$(start_new "$name")"
  [ "$(psql_in "$c" "show server_version_num" | cut -c1-2)" = "$TO" ] || fail "$name: not PostgreSQL $TO"
  [ "$(digest "$c")" = "$(cat "/tmp/$PFX-$name.digest")" ] || fail "$name: the data differ after the upgrade"
  # The trigram index is used and answers.
  [ "$(psql_in "$c" "set enable_seqscan = off; select count(*) from items where name like '%item 1999%'")" = 11 ] || fail "$name: the trigram index"
  # pg_hba.conf came over: a password login over the network.
  docker run --rm --network "$NET" -e PGPASSWORD="$PW" "$NEW_IMG" psql -X -A -t -h "$c" -U app -d app -c "select 1" >/dev/null || fail "$name: no password login over the network"
  # The old cluster is gone, the journal too. From 18 on the official
  # image made <major>/ root's: the empty docker/ in it stays, nothing else.
  docker run --rm -v "$PFX-$name:/v:ro" "$NEW_IMG" sh -c "test ! -e /v/.portcullis-upgrade && test -f /v/$TO/docker/PG_VERSION && { test ! -e /v/$FROM || test -z \"\$(find /v/$FROM ! -type d)\"; }" || fail "$name: leftovers after finalize"
  if [ "$FROM" -ge 18 ]; then grep -qx "PCU kept-empty=$FROM/docker" "/tmp/$PFX-$name.fin" || fail "$name: no kept-empty=$FROM/docker"; fi
  echo "$c"
}

echo "== $IMG: $FROM → $TO ($OLD_IMG → $NEW_IMG)"
grep -qx "new=$TO old=$FROM" <<<"$(docker run --rm "$IMG" version)" || fail "the image's majors"

# 1. Plain, checksums off (the default before 18), musl libc locale.
c="$(upgrade_and_check plain "$( [ "$FROM" -ge 18 ] && echo --no-data-checksums)")"
[ "$(psql_in "$c" "show data_checksums")" = off ] || fail "plain: checksums turned on"
ok "$( [ "$FROM" -ge 18 ] && echo "versioned → versioned" || echo "flat → versioned"), checksums off, data intact"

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
as_before blocked || fail "blocked: the layout wasn't put back"
c="$(start_old blocked)"
[ "$(psql_in "$c" "select count(*) from items")" = 20000 ] || fail "blocked: data lost"
docker rm -f "$c" >/dev/null
ok "a pg_upgrade --check blocker is refused, nothing changed"

# 4. Crashes the journal reverses: killed after the layout move, after
#    initdb, during and after the link (before the new server started).
# (moved: only the flat layout is moved into <from>/docker.)
crash_steps="initdb linking linked"
[ "$FROM" -ge 18 ] || crash_steps="moved $crash_steps"
for at in $crash_steps; do
  seed "crash-$at"
  set +e; job "$PFX-crash-$at" upgrade PCU_TEST_CRASH_AT="$at" >"/tmp/$PFX-crash.log" 2>&1; rc=$?; set -e
  [ "$rc" = 137 ] || { cat "/tmp/$PFX-crash.log"; fail "crash at $at: exit $rc, want 137 (killed)"; }
  st="$(job "$PFX-crash-$at" status)"
  grep -qx "step=$at" <<<"$st" || fail "crash at $at: journal says $st"
  grep -q '^PCU result=reversed' <<<"$(job "$PFX-crash-$at" reverse)" || fail "crash at $at: reverse"
  as_before "crash-$at" || fail "crash at $at: the layout wasn't put back"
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

# relfiles <container> <db> <index…>: each index's relfilenode (REINDEX
# gives it a new one; pg_upgrade keeps them, since PostgreSQL 15).
relfiles() {
  local c="$1" db="$2"; shift 2
  local i out=""
  for i in "$@"; do out="$out $i=$(psql_in "$c" "select relfilenode from pg_class where oid = to_regclass('$i')" "$db")"; done
  echo "$out"
}

# The stale-metapage fixture: character-column btree indexes (a unique
# char(1) as Synapse's schema_version has, an unconstrained bpchar with
# trailing-space duplicates, one in a schema with dots in its name, one in
# a second database), and indexes outside the class.
STALE_SQL="create table schema_version (lock char(1) not null default 'X' unique check (lock = 'X'), version int);
  insert into schema_version values ('X', 1);
  create table pads (id int primary key, v bpchar not null);
  insert into pads select g, case when g % 2 = 0 then 'a' else 'a  ' end from generate_series(1, 2000) g;
  create index pads_v on pads (v);
  create schema \"we.ird\";
  create table \"we.ird\".\"t x\" (c character(3));
  insert into \"we.ird\".\"t x\" values ('ab'), ('ab ');
  create index \"i.dx\" on \"we.ird\".\"t x\" (c);"
STALE_OTHER="create table o (c char(2) primary key); insert into o values ('ab');"
# A database whose name has a space and a quote (read one per line, passed
# as a quoted connection string).
ODD_DB="we ird'db"
STALE_IDX=(schema_version_lock_key pads_v '"we.ird"."i.dx"')
KEPT_IDX=(items_pkey pads_pkey items_name_trgm)

# 8. Stale "deduplication is safe" metapages (the known-benign class):
#    character-column btree indexes built by the minor before the fix, in
#    two databases and in a schema with dots in its name. The helper
#    rebuilds exactly those on the old cluster, pg_amcheck is clean again,
#    and the upgrade goes on; every other index is untouched.
if [ -n "$STALE_IMG" ]; then
  SEED_SQL="$STALE_SQL" SEED_SQL_OTHER="$STALE_OTHER" SEED_DB_ODD="$ODD_DB" seed stale "" "$STALE_IMG"
  c="$(start_old stale)"
  b_stale="$(relfiles "$c" app "${STALE_IDX[@]}")$(relfiles "$c" other o_pkey)"
  b_kept="$(relfiles "$c" app "${KEPT_IDX[@]}")"
  docker stop -t 60 "$c" >/dev/null && docker rm "$c" >/dev/null
  job "$PFX-stale" upgrade >"/tmp/$PFX-stale.log" 2>&1 || { cat "/tmp/$PFX-stale.log"; fail "stale: the upgrade failed"; }
  grep -q '^PCU result=ok' "/tmp/$PFX-stale.log" || fail "stale: no result=ok"
  r="$(sed -n 's/^PCU reindexed=//p' "/tmp/$PFX-stale.log")"
  [ "$r" = "app.public.pads_v,app.public.schema_version_lock_key,app.we.ird.i.dx,other.public.o_pkey,$ODD_DB.public.o_pkey" ] || { cat "/tmp/$PFX-stale.log"; fail "stale: reindexed=$r"; }
  grep -q '^PCU amcheck=ok stage=before reindexed=5' "/tmp/$PFX-stale.log" || fail "stale: no clean amcheck after the rebuild"
  grep -q '^PCU amcheck=ok stage=after' "/tmp/$PFX-stale.log" || fail "stale: amcheck after the upgrade"
  job "$PFX-stale" finalize >/dev/null
  c="$(start_new stale)"
  [ "$(digest "$c")" = "$(cat "/tmp/$PFX-stale.digest")" ] || fail "stale: the data differ after the upgrade"
  [ "$(psql_in "$c" "set enable_seqscan = off; set enable_bitmapscan = off; select count(*) from pads where v = 'a'")" = 2000 ] || fail "stale: the rebuilt index answers wrong"
  a_stale="$(relfiles "$c" app "${STALE_IDX[@]}")$(relfiles "$c" other o_pkey)"
  a_kept="$(relfiles "$c" app "${KEPT_IDX[@]}")"
  [ "$a_kept" = "$b_kept" ] || fail "stale: an index outside the class was rebuilt ($b_kept → $a_kept)"
  for i in "${STALE_IDX[@]}" o_pkey; do
    [ "$(grep -o " $i=[0-9]*" <<<"$b_stale" || true)" != "$(grep -o " $i=[0-9]*" <<<"$a_stale" || true)" ] || fail "stale: $i wasn't rebuilt"
  done
  docker rm -f "$c" >/dev/null
  ok "stale dedup-safe metapages: exactly those indexes rebuilt on the old cluster, then upgraded"
fi

# 9. A real pg_amcheck error (an index whose expression changed under it:
#    heap tuples without their index tuple): the upgrade fails closed and
#    reversed, its error= names the index; nothing is rebuilt.
CORRUPT_SQL="create function pcu_f(int) returns int language sql immutable as 'select \$1';
  create index items_bad on items (pcu_f(id));
  create or replace function pcu_f(int) returns int language sql immutable as 'select \$1 + 1';"
SEED_SQL="$CORRUPT_SQL" seed corrupt
set +e; job "$PFX-corrupt" upgrade >"/tmp/$PFX-corrupt.log" 2>&1; rc=$?; set -e
[ "$rc" = 3 ] || { cat "/tmp/$PFX-corrupt.log"; fail "corrupt: exit $rc, want 3 (failed and reversed)"; }
e="$(grep '^PCU error=' "/tmp/$PFX-corrupt.log" | head -n 1 || true)"
grep -q 'items_bad' <<<"$e" && grep -q 'pg_amcheck' <<<"$e" && grep -q 'failing' <<<"$e" || { cat "/tmp/$PFX-corrupt.log"; fail "corrupt: the error doesn't name the index: $e"; }
[ "${#e}" -le 420 ] || fail "corrupt: the error isn't clipped (${#e} bytes)"
! grep -q '^PCU reindexed=' "/tmp/$PFX-corrupt.log" || fail "corrupt: something was rebuilt"
as_before corrupt || fail "corrupt: the layout wasn't put back"
c="$(start_old corrupt)"
[ "$(psql_in "$c" "select count(*) from items")" = 20000 ] || fail "corrupt: data lost"
[ "$(psql_in "$c" "select count(*) from pg_extension where extname = 'amcheck'")" = 0 ] || fail "corrupt: the amcheck extension was left"
docker rm -f "$c" >/dev/null
ok "a real amcheck error fails closed and reversed, error= names the index"

# 9b. A mix (a stale metapage and a real error): fails closed too, the
#     stale index isn't rebuilt either (the old cluster as it was).
if [ -n "$STALE_IMG" ]; then
  SEED_SQL="$STALE_SQL $CORRUPT_SQL" SEED_SQL_OTHER="$STALE_OTHER" seed mixed "" "$STALE_IMG"
  c="$(start_old mixed)"; b="$(relfiles "$c" app "${STALE_IDX[@]}")"; docker stop -t 60 "$c" >/dev/null && docker rm "$c" >/dev/null
  set +e; job "$PFX-mixed" upgrade >"/tmp/$PFX-mixed.log" 2>&1; rc=$?; set -e
  [ "$rc" = 3 ] || { cat "/tmp/$PFX-mixed.log"; fail "mixed: exit $rc, want 3"; }
  grep -q '^PCU error=.*items_bad' "/tmp/$PFX-mixed.log" || { cat "/tmp/$PFX-mixed.log"; fail "mixed: the error doesn't name the real problem"; }
  ! grep -q '^PCU reindexed=' "/tmp/$PFX-mixed.log" || fail "mixed: something was rebuilt"
  as_before mixed || fail "mixed: the layout wasn't put back"
  c="$(start_old mixed)"
  [ "$(relfiles "$c" app "${STALE_IDX[@]}")" = "$b" ] || fail "mixed: an index was rebuilt"
  docker rm -f "$c" >/dev/null
  ok "a mix of a stale metapage and a real error fails closed, nothing rebuilt"
fi

# 10. A failure without its own die (the old server doesn't start: an
#     impossible max_connections): error= still says why.
seed nostart
docker run --rm --network none --user 70:70 --entrypoint sh -v "$PFX-nostart:/v" "$NEW_IMG" -c "echo 'max_connections = 3' >>/v/$(old_rel)/postgresql.conf"
set +e; job "$PFX-nostart" upgrade >"/tmp/$PFX-nostart.log" 2>&1; rc=$?; set -e
[ "$rc" = 3 ] || { cat "/tmp/$PFX-nostart.log"; fail "nostart: exit $rc, want 3"; }
grep -q '^PCU error=.*did not start.*max_connections' "/tmp/$PFX-nostart.log" || { cat "/tmp/$PFX-nostart.log"; fail "nostart: no reason in error="; }
as_before nostart || fail "nostart: the layout wasn't put back"
ok "the old server not starting: error= says why, reversed"

# 11. No text of the data passes for a protocol line: an event trigger
#     whose NOTICE carries "\nPCU result=ok …" (it fires on the helper's
#     DROP EXTENSION amcheck), a PG_VERSION with such a line, a database
#     named with one. The job's own lines are the only "PCU " lines.
FORGED='PCU result=ok method=forged'
SEED_SQL="create function pcu_forge() returns event_trigger language plpgsql as \$f\$ begin raise notice E'x\n$FORGED\nPCU reindexed=forged'; raise notice '%', repeat('y', 20480) || '$FORGED-20k'; end \$f\$;
  create event trigger pcu_forge_end on ddl_command_end execute function pcu_forge();
  create event trigger pcu_forge_drop on sql_drop execute function pcu_forge();" seed forge
job "$PFX-forge" upgrade >"/tmp/$PFX-forge.log" 2>&1 || { cat "/tmp/$PFX-forge.log"; fail "forge: the upgrade failed"; }
! grep -qE '^PCU .*forged' "/tmp/$PFX-forge.log" || { cat "/tmp/$PFX-forge.log"; fail "forge: a NOTICE of the data became a PCU line"; }
grep -q "^| .*PCU_ result=ok method=forged" "/tmp/$PFX-forge.log" || { cat "/tmp/$PFX-forge.log"; fail "forge: the NOTICE wasn't shown (prefixed, neutralized)"; }
! grep -q 'forged-20k' "/tmp/$PFX-forge.log" || fail "forge: a 20 KiB stderr line wasn't clipped"
! grep -q '^| .\{4001\}' "/tmp/$PFX-forge.log" || fail "forge: a stderr line longer than 4000 bytes"
grep -q '^PCU result=ok method=' "/tmp/$PFX-forge.log" || fail "forge: no result=ok"
docker volume create "$PFX-forgever" >/dev/null
docker run --rm --network none --entrypoint sh -v "$PFX-forgever:/v" "$NEW_IMG" -c "printf '15\n$FORGED\n' >/v/PG_VERSION && chown -R 70:70 /v && chmod 700 /v"
set +e; job "$PFX-forgever" upgrade >"/tmp/$PFX-forgever.log" 2>&1; rc=$?; set -e
[ "$rc" = 2 ] || { cat "/tmp/$PFX-forgever.log"; fail "forge PG_VERSION: exit $rc, want 2"; }
! grep -qE '^PCU .*forged' "/tmp/$PFX-forgever.log" || { cat "/tmp/$PFX-forgever.log"; fail "forge PG_VERSION: its content became a PCU line"; }
seed forgedb
c="$(start_old forgedb)"
docker exec -i "$c" psql -X -q -U app -d app >/dev/null <<<"select format('create database %I', E'odd\\n$FORGED') \\gexec"
docker stop -t 60 "$c" >/dev/null && docker rm "$c" >/dev/null
set +e; job "$PFX-forgedb" upgrade >"/tmp/$PFX-forgedb.log" 2>&1; rc=$?; set -e
[ "$rc" = 3 ] || { cat "/tmp/$PFX-forgedb.log"; fail "forge database name: exit $rc, want 3 (refused by the data check, reversed)"; }
! grep -qE '^PCU .*forged' "/tmp/$PFX-forgedb.log" || { cat "/tmp/$PFX-forgedb.log"; fail "forge database name: it became a PCU line"; }
grep -q '^PCU error=.*control character' "/tmp/$PFX-forgedb.log" || { cat "/tmp/$PFX-forgedb.log"; fail "forge database name: no reason"; }
ok "no text of the data becomes a protocol line (NOTICE, PG_VERSION, a database name)"

echo "== $pass checks passed ($FROM → $TO)"
