# Multi-arch (linux/amd64, linux/arm64) Lightweight Python 3 Server for TheBeast Web
# Zero external dependencies (~50 MB image)
FROM python:3.12-alpine

ARG BUILD_SHA=local
ARG BUILD_TIME=""

ENV TZ=Asia/Bangkok \
    PYTHONUNBUFFERED=1 \
    THEBEAST_PORT=8080 \
    THEBEAST_TARGET=http://10.116.1.200 \
    THEBEAST_DATA_DIR=/app/data \
    THEBEAST_BUILD_SHA=${BUILD_SHA} \
    THEBEAST_BUILD_TIME=${BUILD_TIME}

RUN apk add --no-cache tzdata ca-certificates \
  && mkdir -p /app/data

WORKDIR /app

COPY server.py index.html app.js styles.css manifest.json icon.svg ./

VOLUME ["/app/data"]

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python3 -c "import os, urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"THEBEAST_PORT\", \"8080\")}/api/info', timeout=4).read()" || exit 1

CMD ["python3", "server.py"]
