FROM node:24-alpine
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATA_DIR=/app/data DEMO_MODE=true
WORKDIR /app
COPY --chown=node:node package.json domain.mjs admin-domain.mjs auth.mjs guest-access.mjs customer-access.mjs payments.mjs partnerships.mjs contracts.mjs contract-template.mjs contract-pdf.mjs server.mjs ./
COPY --chown=node:node public ./public
COPY --chown=node:node scripts/prepare-owner-recovery.mjs ./scripts/prepare-owner-recovery.mjs
RUN mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "server.mjs"]
