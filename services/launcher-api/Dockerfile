FROM rust:1.99-bookworm AS build
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN cargo build --release --locked

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
RUN useradd --system --no-create-home launcher
COPY --from=build /app/target/release/launcher-api /usr/local/bin/launcher-api
USER launcher
EXPOSE 8080
ENTRYPOINT ["launcher-api"]
