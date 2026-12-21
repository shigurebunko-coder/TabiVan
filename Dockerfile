FROM node:24-alpine AS build
WORKDIR /app
RUN npm install --global pnpm@11.25.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

# The build context includes only the public demo and the source allowlist.
COPY index.html manifest.webmanifest LICENSE NOTICE.txt ./
COPY tools/build.mjs tools/sw-template.js ./tools/
COPY src/ ./src/
COPY assets/ ./assets/
COPY data/demo.json data/example.json data/japan.json ./data/
RUN pnpm run build

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4173
COPY --from=build /app/dist/ ./dist/
COPY tools/serve.mjs ./tools/
USER node
EXPOSE 4173
CMD ["node", "tools/serve.mjs"]
