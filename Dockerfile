FROM rust:1.94-slim-bookworm AS build
WORKDIR /build
COPY Cargo.lock Cargo.toml ./
COPY src/ src/
COPY vendor/ vendor/
COPY apps/engine/originals.json apps/engine/
RUN cargo build --locked --release -j 2

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends poppler-utils sqlite3 curl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o 10001 -g 10001 -m 700 /data
WORKDIR /app
COPY --from=build /build/target/release/yeobaek ./yeobaek
COPY public/ public/
COPY deploy/backup.sh ./backup.sh
USER 10001:10001
ENV YB_BIND=0.0.0.0:4173 YB_SECURE=1 YB_DATA=/data YB_BACKUPS=/data/snapshots
HEALTHCHECK --interval=20s --timeout=4s --start-period=5s --retries=3 CMD curl -fsS http://127.0.0.1:4173/api/health || exit 1
ENTRYPOINT ["./yeobaek"]
