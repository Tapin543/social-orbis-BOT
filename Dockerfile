FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
# Mount a persistent volume at /data (docker run -v, or a Railway volume) so the
# alert history (the duplicate guard) survives redeploys.
ENV DATABASE_PATH=/data/social-orbis.db
CMD ["node", "--disable-warning=ExperimentalWarning", "src/index.js"]
