FROM node:22-bookworm-slim AS build
WORKDIR /repo
COPY packages ./packages
COPY services/chat/src/message-contract.ts ./services/chat/src/message-contract.ts
COPY apps/marketplace ./apps/marketplace
COPY apps/admin/package.json apps/admin/package-lock.json apps/admin/.npmrc ./apps/admin/
RUN npm --prefix apps/admin ci
COPY apps/admin ./apps/admin
RUN npm --prefix apps/admin run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /repo/apps/admin
ENV NODE_ENV=production
ENV PORT=3001
ENV HOSTNAME=0.0.0.0
COPY apps/admin/package.json apps/admin/package-lock.json apps/admin/.npmrc ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /repo/apps/admin/.next ./.next
COPY --from=build /repo/apps/admin/next.config.ts ./next.config.ts
EXPOSE 3001
USER node
CMD ["npx", "next", "start", "-H", "0.0.0.0", "-p", "3001"]
