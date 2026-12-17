FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
# Mount a volume here so alert history (the duplicate guard) survives redeploys.
ENV DATABASE_PATH=/data/social-orbis.db
VOLUME /data
CMD ["node", "--disable-warning=ExperimentalWarning", "src/index.js"]
