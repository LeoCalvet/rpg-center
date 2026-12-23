FROM node:24-bookworm-slim AS frontend
WORKDIR /src/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM golang:1.26.10-bookworm AS backend
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
COPY internal/ internal/
RUN CGO_ENABLED=0 go build -tags server -trimpath -ldflags="-s -w" -o /mesa-rpg .

FROM alpine:3.23
RUN mkdir -p /dados && chown 65532:65532 /dados
COPY --from=backend /mesa-rpg /mesa-rpg
COPY --from=frontend /src/frontend/dist /app/frontend
COPY modelos-ia /app/modelos-ia
COPY mapas /app/mapas
ENV WAILS_SERVER_HOST=0.0.0.0 MESA_DATA_DIR=/dados MESA_FRONTEND_DIR=/app/frontend
EXPOSE 8080
USER 65532:65532
ENTRYPOINT ["/mesa-rpg"]
