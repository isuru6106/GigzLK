FROM node:22-bookworm-slim AS build
WORKDIR /repo
COPY packages ./packages
COPY services/chat/src/message-contract.ts ./services/chat/src/message-contract.ts
COPY ml-service/evaluation/frontend-mocks/jobs-results.json ./ml-service/evaluation/frontend-mocks/jobs-results.json
COPY services/auth/src/phase3/payload-proof-v1.ts ./services/auth/src/phase3/payload-proof-v1.ts
COPY apps/marketplace/package.json apps/marketplace/package-lock.json apps/marketplace/.npmrc ./apps/marketplace/
RUN npm --prefix apps/marketplace ci
COPY apps/marketplace ./apps/marketplace
RUN npm --prefix apps/marketplace run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /repo/apps/marketplace
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
COPY apps/marketplace/package.json apps/marketplace/package-lock.json apps/marketplace/.npmrc ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /repo/apps/marketplace/.next ./.next
COPY --from=build /repo/apps/marketplace/public ./public
COPY --from=build /repo/apps/marketplace/next.config.ts ./next.config.ts
EXPOSE 3000
USER node
CMD ["npx", "next", "start", "-H", "0.0.0.0", "-p", "3000"]
