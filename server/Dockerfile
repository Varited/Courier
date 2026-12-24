# Build context: repository root (docker build -f server/Dockerfile .)
<<<<<<< HEAD
FROM rust:1.92-slim AS builder
=======
FROM rust:slim-bookworm AS builder
>>>>>>> origin/main

WORKDIR /app
RUN apt-get update && apt-get install -y pkg-config libssl-dev && rm -rf /var/lib/apt/lists/*

COPY Cargo.toml Cargo.lock ./
COPY server ./server
COPY transfer ./transfer
COPY src-tauri/Cargo.toml ./src-tauri/Cargo.toml
COPY src-tauri/src/lib.rs ./src-tauri/src/lib.rs
COPY src-tauri/src/main.rs ./src-tauri/src/main.rs
COPY src-tauri/build.rs ./src-tauri/build.rs
COPY src-tauri/tauri.conf.json ./src-tauri/tauri.conf.json
COPY src-tauri/tauri.macos.conf.json ./src-tauri/tauri.macos.conf.json
COPY src-tauri/tauri.windows.conf.json ./src-tauri/tauri.windows.conf.json
COPY src-tauri/tauri.linux.conf.json ./src-tauri/tauri.linux.conf.json

RUN cargo build --release -p courier-server

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y ca-certificates libssl3 && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app/target/release/courier-server /usr/local/bin/courier-server

EXPOSE 8080
CMD ["courier-server"]
