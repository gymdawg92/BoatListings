# Playwright's official image has Chromium + all system deps pre-installed.
FROM mcr.microsoft.com/playwright:v1.48.0-jammy

WORKDIR /app

# Install deps first (leverages layer cache when source changes but package.json doesn't)
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev --no-audit --no-fund

# The Playwright base image ships with a fixed Chromium version, but npm may
# have resolved a newer playwright that expects a different Chromium build.
# Install whichever Chromium the installed playwright actually needs.
RUN npx -y playwright install chromium

# Copy source
COPY src ./src

# Persistent data directory — Railway mounts a volume here.
ENV DATA_DIR=/data
ENV HEADLESS_MODE=true
ENV NODE_ENV=production
ENV PORT=8080
RUN mkdir -p /data

EXPOSE 8080

CMD ["node", "src/cloud.js"]
