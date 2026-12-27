# Construire depuis la racine : docker build -f web/Dockerfile .
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY services/catalog/package.json services/catalog/
COPY services/control/package.json services/control/
COPY web/package.json web/
RUN npm ci --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY tsconfig.base.json ./
COPY packages packages
COPY web web
RUN npm run build -w web

FROM nginxinc/nginx-unprivileged:1.31.7-alpine3.24
# Applique les correctifs de sécurité parus depuis la publication de l'image de base.
USER root
RUN apk upgrade --no-cache
COPY web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/web/dist /usr/share/nginx/html
USER 101:101
EXPOSE 8080
