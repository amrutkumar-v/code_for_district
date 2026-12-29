# One image serves the API and the built BACKEND-mode web app from the same origin.
# No secrets are baked in: everything sensitive is read from the environment at run time.
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run server:build && npm run build:backend

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production \
    ECP_HOST=0.0.0.0 \
    ECP_PORT=8797 \
    ECP_STATIC_DIR=dist-backend \
    ECP_EVIDENCE_DIR=/data/evidence \
    ECP_SECURE_COOKIES=true
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/dist-backend dist-backend
COPY server/migrations server/migrations
COPY server/scripts/migrate.mjs server/scripts/migrate.mjs
# Evidence must live on a private persistent volume mounted here, never inside the image or a public bucket.
RUN mkdir -p /data/evidence && chown -R node:node /data
VOLUME /data/evidence
USER node
EXPOSE 8797
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+process.env.ECP_PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "server/dist/main.js"]
