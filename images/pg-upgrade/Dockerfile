# portcullis-pg-upgrade: PostgreSQL's own pg_upgrade with exactly two majors
# (design 2026-12-08 "database major upgrades", ruling 2): the official
# postgres:<new>-alpine<A> image, plus /usr/local of the official
# postgres:<old>-alpine<A> image (the same Alpine, so the same musl and
# ICU as the data was initdb'd with) at /opt/pg/<old>. One target per
# pair; .github/workflows/pg-upgrade.yml builds, tests, scans and signs
# them as ghcr.io/porelli/portcullis-pg-upgrade:<old>-to-<new>.
#
# Every stage is an official image pinned by digest (Dependabot moves the
# patch and the digest; majors are one stage each, added by hand). Keep
# the Alpine suffix the same on every stage: test.sh checks it.

FROM docker.io/library/postgres:16.16-alpine3.24@sha256:39c81b2e7ff2cfdfbe6397eb75bffe03963fe596e17cfe73c0836fc6a8a79ca3 AS pg16
FROM docker.io/library/postgres:17.12-alpine3.24@sha256:b1a82bbd00d3a590fa07ae000cf6043af30b41589fe4d1bfc758239d5ea610d7 AS pg17
FROM docker.io/library/postgres:18.7-alpine3.24@sha256:35e905948140421ac0f2eb620a4c387d3d9de12d20e6654f14917dbd2851e0df AS pg18
FROM docker.io/library/postgres:19.0-alpine3.24@sha256:aa5f1dbf672ed8bedc75f350272ce9614808adb0891aeed17ddcc7178b210cb4 AS pg19

# The old major's server, tools, libraries and share files. PostgreSQL's
# official build is relocatable (bindir, libdir and sharedir under one
# prefix), so /opt/pg/<old>/bin/postgres finds its own share and $libdir.
FROM pg18 AS base-18
COPY --chmod=0755 portcullis-pg-upgrade /usr/local/bin/portcullis-pg-upgrade
LABEL org.opencontainers.image.source="https://github.com/porelli/portcullis-hub" \
      org.opencontainers.image.description="PostgreSQL major upgrade helper for Portcullis (pg_upgrade, two majors)" \
      org.opencontainers.image.licenses="PostgreSQL"
ENTRYPOINT ["/usr/local/bin/portcullis-pg-upgrade"]
CMD ["version"]

FROM pg19 AS base-19
COPY --chmod=0755 portcullis-pg-upgrade /usr/local/bin/portcullis-pg-upgrade
LABEL org.opencontainers.image.source="https://github.com/porelli/portcullis-hub" \
      org.opencontainers.image.description="PostgreSQL major upgrade helper for Portcullis (pg_upgrade, two majors)" \
      org.opencontainers.image.licenses="PostgreSQL"
ENTRYPOINT ["/usr/local/bin/portcullis-pg-upgrade"]
CMD ["version"]

FROM base-18 AS from16-to18
COPY --from=pg16 /usr/local/bin /opt/pg/16/bin
COPY --from=pg16 /usr/local/lib /opt/pg/16/lib
COPY --from=pg16 /usr/local/share /opt/pg/16/share

FROM base-18 AS from17-to18
COPY --from=pg17 /usr/local/bin /opt/pg/17/bin
COPY --from=pg17 /usr/local/lib /opt/pg/17/lib
COPY --from=pg17 /usr/local/share /opt/pg/17/share

FROM base-19 AS from16-to19
COPY --from=pg16 /usr/local/bin /opt/pg/16/bin
COPY --from=pg16 /usr/local/lib /opt/pg/16/lib
COPY --from=pg16 /usr/local/share /opt/pg/16/share

FROM base-19 AS from17-to19
COPY --from=pg17 /usr/local/bin /opt/pg/17/bin
COPY --from=pg17 /usr/local/lib /opt/pg/17/lib
COPY --from=pg17 /usr/local/share /opt/pg/17/share

FROM base-19 AS from18-to19
COPY --from=pg18 /usr/local/bin /opt/pg/18/bin
COPY --from=pg18 /usr/local/lib /opt/pg/18/lib
COPY --from=pg18 /usr/local/share /opt/pg/18/share
