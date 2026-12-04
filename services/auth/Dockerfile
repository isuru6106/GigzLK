FROM node:24-bookworm-slim AS build

RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY nest-cli.json tsconfig.json tsconfig.build.json prisma.config.ts ./
COPY prisma ./prisma
COPY src ./src

RUN DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build npm run build

FROM node:24-bookworm-slim AS runtime

# Apply available Debian updates for packages reported by the runtime scan.
RUN apt-get update \
    && apt-get install -y --no-install-recommends --only-upgrade libpam-modules libzstd1 zlib1g \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV PORT=3006

WORKDIR /app

COPY package.json package-lock.json ./
# The image starts with node directly. Keep npm available only through installation.
RUN npm ci --omit=dev \
    && npm cache clean --force \
    && rm -rf /usr/local/lib/node_modules/npm \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx

COPY --from=build /app/dist ./dist

USER node
EXPOSE 3006
CMD ["node", "dist/main.js"]