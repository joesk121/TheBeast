#!/bin/bash
cd "$(dirname "$0")"
PORT="${THEBEAST_PORT:-8080}"
TARGET="${THEBEAST_TARGET:-http://10.116.1.200}"

# Open browser after a short delay
(sleep 1 && open "http://localhost:${PORT}") &

exec python3 server.py --port "$PORT" --target "$TARGET"
