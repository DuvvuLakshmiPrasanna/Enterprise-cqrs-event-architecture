FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm install

COPY tsconfig.json ./
COPY src ./src

RUN npm run build

RUN npm install --omit=dev && npm prune --omit=dev

EXPOSE 8082

CMD ["npm", "start"]
