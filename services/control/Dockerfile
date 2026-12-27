# Construire depuis la racine : docker build -f services/control/Dockerfile .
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
COPY services/control services/control
RUN npm run build -w packages/shared && npm run build -w services/control

FROM node:22-alpine AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY services/catalog/package.json services/catalog/
COPY services/control/package.json services/control/
COPY web/package.json web/
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund -w packages/shared -w services/control

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
# Correctifs de sécurité parus depuis l'image de base. npm et yarn ne servent pas à
# l'exécution : les retirer réduit la surface d'attaque.
RUN apk upgrade --no-cache && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /opt/yarn* /usr/local/bin/yarn*
COPY --from=dependencies /app/node_modules node_modules
COPY --from=dependencies /app/package.json ./
COPY --from=build /app/packages/shared/package.json packages/shared/
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/services/control/package.json services/control/
COPY --from=build /app/services/control/dist services/control/dist
USER 1000:1000
EXPOSE 3001
CMD ["node", "services/control/dist/main.js"]
