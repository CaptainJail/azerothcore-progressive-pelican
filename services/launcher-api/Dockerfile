FROM rust:1.99-bookworm AS build
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo build --release --locked

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
RUN groupadd --system --gid 10001 launcher \
    && useradd --system --uid 10001 --gid launcher --no-create-home launcher \
    && mkdir -p /data/game \
    && chown -R 10001:10001 /data/game
COPY --from=build /app/target/release/launcher-api /usr/local/bin/launcher-api
ENV GAME_DATA_DIR=/data/game
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["launcher-api"]
