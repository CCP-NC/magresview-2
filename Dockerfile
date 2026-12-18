# Stage 1: Base / development environment
FROM node:22-alpine AS base

WORKDIR /app
COPY package*.json ./
RUN npm ci --legacy-peer-deps

# Stage 2: Build production static bundle
FROM base AS builder

ARG VITE_ALLOWED_MESSAGE_ORIGINS="*"
ARG VITE_ALLOW_PRIVATE_NETWORK="false"

ENV VITE_ALLOWED_MESSAGE_ORIGINS=${VITE_ALLOWED_MESSAGE_ORIGINS}
ENV VITE_ALLOW_PRIVATE_NETWORK=${VITE_ALLOW_PRIVATE_NETWORK}
ENV NODE_OPTIONS="--max-old-space-size=4096"

COPY . .
RUN ./node_modules/.bin/vite build

# Stage 3: Lightweight static nginx server
FROM nginx:1.31.1-alpine AS prod

COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1
CMD ["nginx", "-g", "daemon off;"]
