FROM node:22-slim AS build
WORKDIR /app
COPY package*.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data WEB_DIST=/app/web/dist PORT=8787
COPY --from=build /app /app
VOLUME /data
EXPOSE 8787
USER node
CMD ["node", "--import", "tsx", "server/src/main.ts"]
