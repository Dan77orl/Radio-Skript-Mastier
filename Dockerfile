# syntax=docker/dockerfile:1

# ---------- build stage ----------
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---------- runtime stage ----------
FROM node:22-bookworm-slim AS runtime
# ffmpeg/ffprobe: audio concatenation and probing (server/audio/mix.ts)
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
# drizzle-kit is a regular dependency (not dev) so it lands here and
# `npx drizzle-kit push` works inside the image — see DEPLOY.md, step 4.
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY drizzle.config.ts ./
COPY shared ./shared
RUN mkdir -p public/audio public/uploads
EXPOSE 5000
CMD ["node", "dist/index.cjs"]
