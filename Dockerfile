FROM node:22-alpine
WORKDIR /app
COPY package.json LICENSE ./
COPY server ./server
COPY web ./web
ENV PORT=8080 DATA_DIR=/data
USER node
EXPOSE 8080
CMD ["node", "server/server.mjs"]
HEALTHCHECK --interval=30s --timeout=3s --retries=3 CMD wget -qO- http://127.0.0.1:8080/health || exit 1
