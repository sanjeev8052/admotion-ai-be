FROM node:22-bookworm-slim

# Install full FFmpeg (with drawtext, freetype, harfbuzz, libx264, aac), fonts, and OpenSSL (for Prisma)
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    fontconfig \
    fonts-dejavu-core \
    fonts-liberation \
    ca-certificates \
    openssl \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV FFMPEG_PATH=/usr/bin/ffmpeg
ENV PORT=3000

WORKDIR /app

# Install dependencies and Prisma schema first for better layer caching
COPY package.json package-lock.json ./
COPY prisma ./prisma/
RUN npm ci

# Copy application source and bundled assets (fallback images & Poppins TTF fonts)
COPY tsconfig.json ./
COPY src ./src/
COPY assets ./assets/

# Generate Prisma Client and compile TypeScript
RUN npm run build

# Ensure runtime directories exist
RUN mkdir -p renders uploads/logos data

EXPOSE 3000

CMD ["npm", "start"]
