# The malware check adapter (server.mjs). It has no dependencies; clamd runs in its own container.
FROM node:22-alpine
WORKDIR /app
COPY server.mjs ./
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
