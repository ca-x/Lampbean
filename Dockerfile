FROM docker.io/library/node:22.23.5-trixie-slim@sha256:f0960f8dc047f358e3fb428f36ccba21732194fa5f0cac849f401e63e62fb9e6 AS web
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl python3 && rm -rf /var/lib/apt/lists/*
WORKDIR /build
COPY scripts/install-nsh.py scripts/install-nsh.py
ENV PATH="/opt/reader-tools/nsh/bin:${PATH}"
RUN python3 scripts/install-nsh.py /opt/reader-tools && nsh component add web
COPY scripts/package.py scripts/package.py
COPY client/web/ client/web/
COPY web/ web/
RUN python3 scripts/package.py web

FROM docker.io/library/rust:1.100.0-trixie@sha256:e84068000361bf3d4a5ba2b7647f62893528b1eb9f847d7a23b493f5ce8ea254 AS build
WORKDIR /build
COPY Cargo.toml Cargo.lock logo.png ./
COPY crates/ crates/
COPY web/openapi.json web/openapi.json
COPY web/samples/ web/samples/
COPY --from=web /build/web/assets/ web/assets/
COPY --from=web /build/client/dist-web/ client/dist-web/
RUN cargo build --release --locked -p rd-api --bin rd-server

FROM docker.io/library/debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0 AS runtime
LABEL org.opencontainers.image.source="https://github.com/ca-x/Lampbean"
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates poppler-utils tesseract-ocr tesseract-ocr-chi-sim tesseract-ocr-jpn fonts-dejavu-core djvulibre-bin && rm -rf /var/lib/apt/lists/* && install -d -m 0750 -o 10001 -g 10001 /data
COPY --from=build /build/target/release/rd-server /usr/local/bin/rd-server
ENV LAMPBEAN_DATA_DIR=/data LAMPBEAN_LISTEN=0.0.0.0:8080
USER 10001:10001
EXPOSE 8080
VOLUME ["/data"]
ENTRYPOINT ["/usr/local/bin/rd-server"]
