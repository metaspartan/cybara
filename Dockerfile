FROM oven/bun:1.4.5 AS build

WORKDIR /app

ENV PUPPETEER_SKIP_DOWNLOAD=true

COPY . .

RUN bun install --frozen-lockfile --ignore-scripts && bun run scripts/postinstall.ts

RUN bun run build:all

FROM oven/bun:1.4.5 AS runtime

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=4269
ENV CYBARA_HOST=0.0.0.0

COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/ui/dist ./ui/dist

EXPOSE 4269

CMD ["bun", "run", "dist/index.js"]
