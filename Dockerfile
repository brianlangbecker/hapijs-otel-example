FROM node:20-alpine

# Set working directory
WORKDIR /app

# Copy package files
COPY package*.json ./

# Install dependencies (including dev dependencies for potential debugging)
RUN npm ci

# Copy application source
COPY src ./src
COPY examples ./examples

# Expose the port the app runs on
EXPOSE 3000

# Set default environment variables
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    OTEL_SERVICE_NAME=hapijs-otel-example \
    OTEL_SERVICE_VERSION=2.0.0

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:3000/health || exit 1

# Run the application
CMD ["node", "src/server.js"]
