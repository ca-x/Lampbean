# Resolve the hash-pinned wheel for the target architecture. Only native assets
# and their original notices are shipped; models are managed separately in /data.
FROM python:3.12-slim-bookworm AS neutts-runtime
RUN apt-get update && apt-get install --yes --no-install-recommends libstdc++6 && rm -rf /var/lib/apt/lists/*
COPY scripts/neutts-runtime.txt /tmp/neutts-runtime.txt
RUN python -m pip install --target /wheel --no-cache-dir --no-deps \
      --only-binary=:all: --require-hashes -r /tmp/neutts-runtime.txt && \
    python -c 'import ctypes; ctypes.CDLL("/wheel/neutts/libneutts.so")'

FROM docker.io/library/node:22.23.5-trixie-slim@sha256:f0960f8dc047f358e3fb428f36ccba21732194fa5f0cac849f401e63e62fb9e6 AS web
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl python3 && rm -rf /var/lib/apt/lists/*
WORKDIR /build
COPY scripts/install-nsh.py scripts/install-nsh.py
ENV PATH="/opt/reader-tools/nsh/bin:${PATH}"
RUN python3 scripts/install-nsh.py /opt/reader-tools && nsh component add web
COPY scripts/package.py scripts/package.py
COPY client/web/ client/web/
COPY web/ web/
COPY logo.png ./
RUN python3 scripts/package.py web

FROM docker.io/library/rust:1.100.0-trixie@sha256:e84068000361bf3d4a5ba2b7647f62893528b1eb9f847d7a23b493f5ce8ea254 AS build
WORKDIR /build
COPY Cargo.toml Cargo.lock logo.png ./
COPY crates/ crates/
COPY web/openapi.json web/openapi.json
COPY --from=web /build/web/assets/ web/assets/
COPY --from=web /build/client/dist-web/ client/dist-web/
RUN cargo build --release --locked -p rd-api --bin rd-server

FROM docker.io/library/debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0 AS runtime
LABEL org.opencontainers.image.source="https://github.com/ca-x/Lampbean"
LABEL org.opencontainers.image.licenses="Apache-2.0 AND LicenseRef-NeuTTS-1.1"
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libstdc++6 poppler-utils tesseract-ocr tesseract-ocr-chi-sim tesseract-ocr-jpn fonts-dejavu-core djvulibre-bin && rm -rf /var/lib/apt/lists/* && install -d -m 0750 -o 10001 -g 10001 /data
COPY --from=build /build/target/release/rd-server /usr/local/bin/rd-server
COPY --from=neutts-runtime /wheel/neutts/libneutts.so /opt/neutts/libneutts.so
COPY --from=neutts-runtime /wheel/neutts/neutts-data/ /opt/neutts/neutts-data/
COPY --from=neutts-runtime /wheel/neutts/voices/ /opt/neutts/voices/
COPY --from=neutts-runtime /wheel/neutts-2.0.1.dist-info/licenses/ /usr/share/licenses/neutts/
ENV LAMPBEAN_NEUTTS_RUNTIME=/opt/neutts
ENV LAMPBEAN_DATA_DIR=/data LAMPBEAN_LISTEN=0.0.0.0:8080
USER 10001:10001
RUN test -s /usr/share/licenses/neutts/LICENSE && test -s /opt/neutts/voices/mei.mtv && \
    test -d /opt/neutts/neutts-data && ldd /opt/neutts/libneutts.so > /tmp/linked && \
    ! grep -q 'not found' /tmp/linked && rm /tmp/linked
EXPOSE 8080
VOLUME ["/data"]
ENTRYPOINT ["/usr/local/bin/rd-server"]
