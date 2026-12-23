# One image serves the React app, /api and /ws on a single port.

# ---- build: install everything and build the client ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY client/package.json client/
COPY server/package.json server/
RUN npm ci
COPY client client
COPY server server
RUN npm run build
# Drop dev tools (vite, vitest...) so only runtime packages are copied below.
RUN npm prune --omit=dev

# ---- runtime: server code, production deps and the built client only ----
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/server server
COPY --from=build /app/client/dist client/dist
USER node
EXPOSE 4000
# Run node directly (not via npm) so SIGTERM reaches the app and it shuts down cleanly.
CMD ["node", "server/src/index.js"]
