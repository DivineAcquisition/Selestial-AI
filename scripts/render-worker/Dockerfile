# Selestial's ad renderer (server.mjs). FFmpeg runs as its own program; Inter is the brand typeface.
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg fonts-inter fontconfig && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY render.mjs server.mjs ./
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
