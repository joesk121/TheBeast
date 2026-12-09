#!/usr/bin/env python3
"""
TheBeast Web — Local LAN Server & Transparent Proxy for ReQuest Audio (Audio1 / SPOS).

Serves the static Hi-Fi web interface and proxies /proxy/* requests to the
ReQuest music server on the local network without modifying the music server.
Zero external dependencies (Python 3 standard library only).
"""

import argparse
import http.client
import json
import os
import socket
import sys
import urllib.parse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

DEFAULT_TARGET = os.environ.get("THEBEAST_TARGET", "http://10.116.1.200")
DEFAULT_PORT = int(os.environ.get("THEBEAST_PORT", "8080"))
ROOT_DIR = os.path.dirname(os.path.abspath(__file__))

# Headers that should not be forwarded hop-by-hop
HOP_BY_HOP_HEADERS = {
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailers",
    "transfer-encoding",
    "upgrade",
    "host",
}


def get_lan_ips():
    """Return a list of likely LAN IPv4 addresses for this host."""
    ips = []
    # Primary outbound LAN interface IP
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(0.5)
        s.connect(("10.116.1.200", 80))
        ip = s.getsockname()[0]
        s.close()
        if ip and not ip.startswith("127."):
            ips.append(ip)
    except Exception:
        pass

    # Fallback via hostname resolution
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip and not ip.startswith("127.") and ip not in ips:
                ips.append(ip)
    except Exception:
        pass

    return ips or ["127.0.0.1"]


class TheBeastHandler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    target_base = DEFAULT_TARGET
    server_port = DEFAULT_PORT

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT_DIR, **kwargs)

    def log_message(self, format, *args):
        # Keep logs concise (skip noisy artwork & polling unless error)
        msg = format % args
        if "/proxy/shared/mediaart.php" in msg and " 200 " in msg:
            return
        if "/proxy/services/ARQService/xmlstate.php" in msg and (" 200 " in msg or " 304 " in msg):
            return
        sys.stderr.write(f"[TheBeast] {self.address_string()} - {msg}\n")

    def end_headers(self):
        # Prevent stale iOS Safari caching of local HTML/CSS/JS while keeping proxy art cacheable
        if not self.path.startswith("/proxy/") and not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache, must-revalidate")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, If-Modified-Since, X-Target-Host")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_HEAD(self):
        if self.path.startswith("/proxy/"):
            self._handle_proxy("HEAD")
            return
        super().do_HEAD()

    def do_GET(self):
        if self.path == "/api/info" or self.path.startswith("/api/info?"):
            self._handle_info()
            return
        if self.path.startswith("/proxy/"):
            self._handle_proxy("GET")
            return
        if self.path == "/":
            self.path = "/index.html"
        super().do_GET()

    def do_POST(self):
        if self.path.startswith("/proxy/"):
            self._handle_proxy("POST")
            return
        self.send_error(405, "Method Not Allowed")

    def _handle_info(self):
        lan_ips = get_lan_ips()
        payload = json.dumps(
            {
                "app": "TheBeast Web",
                "target": self.target_base,
                "port": self.server_port,
                "lan_ips": lan_ips,
                "lan_urls": [f"http://{ip}:{self.server_port}" for ip in lan_ips],
            }
        ).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def _resolve_target(self):
        """Allow optional X-Target-Host override (restricted to LAN/private HTTP hosts)."""
        override = self.headers.get("X-Target-Host", "").strip()
        base = override if override else self.target_base
        if not base.startswith("http://") and not base.startswith("https://"):
            base = "http://" + base
        parsed = urllib.parse.urlparse(base)
        return parsed

    def _handle_proxy(self, method):
        target = self._resolve_target()
        upstream_path = self.path[len("/proxy"):]  # keeps leading '/' and query string
        if not upstream_path.startswith("/"):
            upstream_path = "/" + upstream_path

        content_length = int(self.headers.get("Content-Length", "0") or "0")

        # Build upstream headers
        out_headers = {}
        for k, v in self.headers.items():
            kl = k.lower()
            if kl in HOP_BY_HOP_HEADERS or kl == "x-target-host":
                continue
            out_headers[k] = v
        out_headers["Host"] = target.netloc
        out_headers["Connection"] = "close"

        # Generous timeouts for long-polling and large audio uploads/indexing
        if "upload_media.php" in upstream_path:
            timeout = 600
        elif "xmlstate.php" in upstream_path or "taskmanager.php" in upstream_path or "listsamba.php" in upstream_path:
            timeout = 90
        elif "mediaart.php" in upstream_path or "mediaedit.php" in upstream_path:
            timeout = 60
        else:
            timeout = 20

        conn = None
        try:
            host = target.hostname
            port = target.port or (443 if target.scheme == "https" else 80)
            if target.scheme == "https":
                conn = http.client.HTTPSConnection(host, port, timeout=timeout)
            else:
                conn = http.client.HTTPConnection(host, port, timeout=timeout)

            # Stream request body in 64KB chunks so large FLAC/WAV/DSF uploads use minimal RAM
            conn.putrequest(method, upstream_path, skip_host=True, skip_accept_encoding=True)
            for k, v in out_headers.items():
                conn.putheader(k, v)
            if method == "POST" and "Content-Length" not in out_headers and "content-length" not in {h.lower() for h in out_headers}:
                conn.putheader("Content-Length", str(content_length))
            conn.endheaders()

            if method == "POST" and content_length > 0:
                remaining = content_length
                chunk_size = 65536
                while remaining > 0:
                    chunk = self.rfile.read(min(chunk_size, remaining))
                    if not chunk:
                        break
                    conn.send(chunk)
                    remaining -= len(chunk)

            resp = conn.getresponse()

            self.send_response(resp.status, resp.reason)
            has_cache_control = False
            resp_length = None
            for k, v in resp.getheaders():
                kl = k.lower()
                if kl in HOP_BY_HOP_HEADERS:
                    continue
                if kl == "content-length":
                    resp_length = v
                if kl == "cache-control":
                    has_cache_control = True
                self.send_header(k, v)

            # Cache album art in browser for snappy scrolling
            if "/shared/mediaart.php" in upstream_path and resp.status == 200:
                if not has_cache_control:
                    self.send_header("Cache-Control", "public, max-age=86400")
            elif "/MP3/" in upstream_path or "getMedia.php" in upstream_path:
                if not has_cache_control:
                    self.send_header("Cache-Control", "private, max-age=3600")
            elif not has_cache_control:
                self.send_header("Cache-Control", "no-store")

            if resp_length is None and method != "HEAD":
                # Buffer only small/chunked dynamic XML/PHP responses without Content-Length
                data = resp.read()
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                if data:
                    self.wfile.write(data)
            else:
                self.end_headers()
                if method != "HEAD":
                    while True:
                        chunk = resp.read(65536)
                        if not chunk:
                            break
                        self.wfile.write(chunk)

        except (BrokenPipeError, ConnectionResetError):
            # Normal when HTML5 <audio> aborts/seeks a byte-range stream
            pass
        except Exception as exc:
            err_payload = json.dumps(
                {
                    "error": "Upstream connection failed",
                    "detail": str(exc),
                    "target": f"{target.scheme}://{target.netloc}{upstream_path}",
                }
            ).encode("utf-8")
            self.send_response(502)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(err_payload)))
            self.end_headers()
            self.wfile.write(err_payload)
        finally:
            if conn is not None:
                try:
                    conn.close()
                except Exception:
                    pass


def main():
    parser = argparse.ArgumentParser(description="TheBeast Web LAN Server & Proxy")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="Port to listen on (default: 8080)")
    parser.add_argument("--target", type=str, default=DEFAULT_TARGET, help="Music server URL (default: http://10.116.1.200)")
    parser.add_argument("--host", type=str, default="0.0.0.0", help="Bind address (default: 0.0.0.0)")
    args = parser.parse_args()

    TheBeastHandler.target_base = args.target.rstrip("/")
    TheBeastHandler.server_port = args.port

    ThreadingHTTPServer.allow_reuse_address = True
    httpd = ThreadingHTTPServer((args.host, args.port), TheBeastHandler)
    httpd.daemon_threads = True

    lan_ips = get_lan_ips()
    print("=" * 60)
    print("  TheBeast Web — Modern Hi-Fi Controller")
    print("=" * 60)
    print(f"  Music Server : {TheBeastHandler.target_base}")
    print(f"  Local URL    : http://localhost:{args.port}")
    for ip in lan_ips:
        print(f"  LAN URL      : http://{ip}:{args.port}  (เปิดบน iPad / มือถือ)")
    print("=" * 60)
    print("  กด Ctrl+C เพื่อหยุดเซิร์ฟเวอร์")
    print()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping TheBeast Web server...")
        httpd.server_close()


if __name__ == "__main__":
    main()
