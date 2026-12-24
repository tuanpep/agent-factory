# syntax=docker/dockerfile:1
#
# Production PostgreSQL: the official Alpine image with pgvector, which knowledge search needs. It stays on Alpine
# because moving an existing data directory to another C library corrupts text indexes until they are rebuilt.
# Development uses pgvector's own Debian image (docker-compose.yml).
#
# Published under a tag naming both versions (see .github/workflows/deploy.yml); change it there and in
# docker-compose.prod.yml together with PGVECTOR_VERSION.

ARG PGVECTOR_VERSION=0.8.7

FROM postgres:17-alpine AS build
ARG PGVECTOR_VERSION
ADD --checksum=sha256:cac0b10c360f05b2d521200105ba3697e773d4cd3731f5a915a7e37ebe0bea85 \
  https://github.com/pgvector/pgvector/archive/refs/tags/v${PGVECTOR_VERSION}.tar.gz /tmp/pgvector.tar.gz
RUN apk add --no-cache build-base \
  && tar -xzf /tmp/pgvector.tar.gz -C /tmp \
  && cd /tmp/pgvector-${PGVECTOR_VERSION} \
  # OPTFLAGS="": the default -march=native would tie the binary to the CPU that built it.
  && make OPTFLAGS="" with_llvm=no \
  && make install with_llvm=no DESTDIR=/out

FROM postgres:17-alpine
COPY --from=build /out/ /
