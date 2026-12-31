FROM node:26-slim

RUN apt-get update && \
    apt-get install -y --no-install-recommends tini && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY src src
USER node

ENTRYPOINT ["tini", "--"]
CMD ["node", "src/main.ts"]
