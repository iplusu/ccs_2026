FROM node:20-alpine
WORKDIR /app
COPY package.json /app/package.json
RUN npm install --silent
COPY contracts /app/contracts
COPY scripts /app/scripts
COPY abi /app/abi
COPY shared /app/shared
ENV NODE_OPTIONS=--max_old_space_size=2048
CMD ["npm","run","deploy"]
