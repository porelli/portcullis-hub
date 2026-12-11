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

FROM docker.io/library/postgres:16.16-alpine3.24@sha256:f2f98726820d0342055351c6e9d36e705f5bfffb3dd53ff556325114b08afb6d AS pg16
FROM docker.io/library/postgres:17.12-alpine3.24@sha256:f9cf3e1f0066f0eb0c48707d864f0ac5941e9ff454a072077d97a4d278d07d73 AS pg17
FROM docker.io/library/postgres:18.7-alpine3.24@sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71 AS pg18
FROM docker.io/library/postgres:19.0-alpine3.24@sha256:49d9f0e13889c07cc04f112a627f3a8804eaf61a01048f646de94e54eca54a04 AS pg19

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
