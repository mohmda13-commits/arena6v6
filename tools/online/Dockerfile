# ARENA 6v6 online server (game files + realtime server on one port). No npm install needed: server.cjs is self-contained.
FROM node:20-alpine
WORKDIR /app
COPY server.cjs package.json ./
COPY public ./public
ENV PORT=3000 NODE_ENV=production
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:${PORT}/health || exit 1
CMD ["node", "server.cjs"]
