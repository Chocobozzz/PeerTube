FROM node:22-trixie-slim AS build

ARG ALREADY_BUILT=0

RUN apt update \
 && apt install -y --no-install-recommends python3 ca-certificates build-essential \
 && rm /var/lib/apt/lists/* -fR

RUN npm install -g pnpm

WORKDIR /app
COPY . /app

# Build the application (unless already built), then keep only production dependencies
# Client sources are not needed at runtime, only client/dist is served
RUN if [ "${ALREADY_BUILT}" = 0 ]; then \
    npm run install-node-dependencies \
    && npm run build; \
  else \
    echo "Do not build application inside Docker because of ALREADY_BUILT build argument"; \
  fi; \
  rm -rf ./node_modules ./client/node_modules ./client/.angular \
  && npm run install-node-dependencies -- --production \
  && rm -rf ./client/src ./client/e2e

FROM node:22-trixie-slim

# Install dependencies
# pnpm, build-essential and git are kept at runtime: PeerTube installs plugins
# with pnpm, and some plugins need to compile native modules or fetch git dependencies
# python3-pip is used to install the local transcription engine
RUN apt update \
 && apt install -y --no-install-recommends openssl ffmpeg python3 python3-pip ca-certificates gnupg gosu build-essential curl git va-driver-all \
 && gosu nobody true \
 && rm /var/lib/apt/lists/* -fR

RUN npm install -g pnpm

# Node images hardcode the node uid to 1000 so that number is not available.
# The "peertube" user is created as a system account which selects a UID from
# the range of SYS_UID_MIN to SYS_UID_MAX (-1 to 1000] and consistently
# selects 999 given the current image build steps. The same is true for the
# system group range SYS_GID_MIN and SYS_GID_MAX. It is fine to manually assign
# them an ID outside of that range.
ENV DEFAULT_PEERTUBE_UID=999
ENV DEFAULT_PEERTUBE_GID=999

# Add peertube user
RUN groupadd -r -g ${PEERTUBE_GID:-${DEFAULT_PEERTUBE_GID}} peertube \
    && useradd -r -u ${PEERTUBE_UID:-${DEFAULT_PEERTUBE_UID}} -g peertube -m peertube

# Install PeerTube
COPY --from=build --chown=peertube:peertube /app /app
WORKDIR /app

USER root

RUN mkdir /data /config
RUN chown -R peertube:peertube /data /config

ENV NODE_ENV production
ENV NODE_CONFIG_DIR /app/config:/app/support/docker/production/config:/config
ENV PEERTUBE_LOCAL_CONFIG /config

VOLUME /data
VOLUME /config

COPY ./support/docker/production/entrypoint.sh /usr/local/bin/entrypoint.sh
ENTRYPOINT [ "/usr/local/bin/entrypoint.sh" ]

# Expose API, RTMP and RTMPS ports
EXPOSE 9000 1935 1936

# Run the application
CMD [ "node", "dist/server" ]
