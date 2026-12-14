FROM node:22-alpine
WORKDIR /app
COPY package.json server.mjs ./
COPY public ./public
ADD site-media.tar.gz ./public/
ENV NODE_ENV=production PORT=3000
USER node
EXPOSE 3000
CMD ["node", "server.mjs"]
