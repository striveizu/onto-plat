FROM maven:3.9.11-eclipse-temurin-8 AS java-build
WORKDIR /build
COPY backend/pom.xml .
RUN mvn -B -q dependency:go-offline
COPY backend/src ./src
RUN mvn -B -q -DskipTests package

FROM node:22-bookworm-slim AS web-build
ARG VITE_WEKNORA_DEFAULT_URL=http://host.docker.internal:8080
ENV VITE_WEKNORA_DEFAULT_URL=${VITE_WEKNORA_DEFAULT_URL}
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/index.html frontend/vite.config.mjs ./
COPY frontend/src ./src
RUN npm run build

FROM eclipse-temurin:8-jre-jammy AS java-runtime

FROM python:3.12-slim-bookworm
ENV JAVA_HOME=/opt/java/openjdk PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
ENV PATH="${JAVA_HOME}/bin:${PATH}"
COPY --from=java-runtime /opt/java/openjdk /opt/java/openjdk
COPY --from=web-build /usr/local/bin/node /usr/local/bin/node
COPY deploy/requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt
RUN apt-get update && apt-get install -y --no-install-recommends libstdc++6 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=java-build /build/target/product-platform-1.0.0.jar /app/backend/product-platform.jar
COPY --from=web-build /build/node_modules /app/frontend/node_modules
COPY --from=web-build /build/dist /app/frontend/dist
COPY frontend/vite.config.mjs /app/frontend/
COPY agent /app/agent
COPY deploy/start-container.sh /app/deploy/start-container.sh
EXPOSE 15174
ENTRYPOINT ["/bin/bash", "/app/deploy/start-container.sh"]
