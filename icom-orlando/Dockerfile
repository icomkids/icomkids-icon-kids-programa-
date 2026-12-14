FROM node:22-alpine
WORKDIR /app
COPY package.json server.mjs entrypoint.mjs ./
COPY lib ./lib
COPY seed.json ./seed.json
COPY public ./public
ADD site-media.tar.gz ./public/
RUN mkdir -p /app/data && chown node:node /app/data
ENV NODE_ENV=production PORT=3000 DATA_DIR=/app/data
EXPOSE 3000
CMD ["node", "entrypoint.mjs"]
