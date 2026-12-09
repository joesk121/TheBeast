#!/usr/bin/env python3
"""
TheBeast Web — Local LAN Server & Transparent Proxy for ReQuest Audio (Audio1 / SPOS).

Serves the static Hi-Fi web interface and proxies /proxy/* requests to the
ReQuest music server on the local network without modifying the music server.
Zero external dependencies (Python 3 standard library only).
"""

import argparse
import base64
import collections
import http.client
import ipaddress
import json
import os
import platform
import signal
import socket
import ssl
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

DEFAULT_TARGET = os.environ.get("THEBEAST_TARGET", "http://10.116.1.200")
DEFAULT_PORT = int(os.environ.get("THEBEAST_PORT", "8080"))
ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.environ.get("THEBEAST_DATA_DIR", "").strip() or ROOT_DIR
TASTE_FILE = os.path.join(DATA_DIR, ".thebeast_taste.json")
TASTE_LOCK = threading.Lock()
CHARTS_CACHE = {}
CHARTS_CACHE_TTL = 1800  # 30 minutes
TIDAL_TOKEN_CACHE = {"token": "", "expires": 0.0}
SERVER_START_TS = time.time()
BUILD_SHA = os.environ.get("THEBEAST_BUILD_SHA", "").strip() or "local"
BUILD_TIME = os.environ.get("THEBEAST_BUILD_TIME", "").strip()
SERVER_LOG_BUFFER = collections.deque(maxlen=400)
LOG_LOCK = threading.Lock()
HTTPD_REF = {"server": None}


def append_server_log(line):
    ts = time.strftime("%Y-%m-%d %H:%M:%S")
    entry = f"[{ts}] {line.rstrip()}"
    with LOG_LOCK:
        SERVER_LOG_BUFFER.append(entry)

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


def _build_ssl_context():
    """Return an SSL context that works reliably on macOS & Linux Python installs."""
    ctx = ssl.create_default_context()
    if os.path.exists("/etc/ssl/cert.pem"):
        try:
            ctx.load_verify_locations(cafile="/etc/ssl/cert.pem")
        except Exception:
            pass
    return ctx


def _http_get_json(url, headers=None, timeout=12):
    req_headers = {
        "User-Agent": "TheBeast-HiFi-Controller/1.0 (+https://github.com/joesk121/TheBeast)",
        "Accept": "application/json",
    }
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, headers=req_headers, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=_build_ssl_context()) as resp:
            return json.loads(resp.read().decode("utf-8", errors="replace"))
    except urllib.error.URLError as exc:
        if "CERTIFICATE_VERIFY_FAILED" in str(exc):
            # Fallback only if host Python lacks CA bundle
            ctx = ssl._create_unverified_context()
            with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
                return json.loads(resp.read().decode("utf-8", errors="replace"))
        raise


def _default_taste():
    return {
        "version": 1,
        "tracks": {},
        "artists": {},
        "genres": {},
        "history": [],
        "tidal": {"clientId": "", "clientSecret": ""},
    }


def load_taste_store():
    with TASTE_LOCK:
        if not os.path.exists(TASTE_FILE):
            return _default_taste()
        try:
            with open(TASTE_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
            base = _default_taste()
            if isinstance(data, dict):
                base.update({k: data[k] for k in ("tracks", "artists", "genres", "history") if k in data})
                if isinstance(data.get("tidal"), dict):
                    base["tidal"].update({
                        "clientId": str(data["tidal"].get("clientId") or ""),
                        "clientSecret": str(data["tidal"].get("clientSecret") or ""),
                    })
            return base
        except Exception:
            return _default_taste()


def save_taste_store(data):
    with TASTE_LOCK:
        os.makedirs(DATA_DIR, exist_ok=True)
        tmp = TASTE_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        os.replace(tmp, TASTE_FILE)


def _public_taste_view(data):
    tidal = data.get("tidal") or {}
    has_env = bool(os.environ.get("TIDAL_CLIENT_ID") and os.environ.get("TIDAL_CLIENT_SECRET"))
    has_saved = bool(tidal.get("clientId") and tidal.get("clientSecret"))
    return {
        "version": 1,
        "tracks": data.get("tracks") or {},
        "artists": data.get("artists") or {},
        "genres": data.get("genres") or {},
        "history": (data.get("history") or [])[:120],
        "tidalClientId": tidal.get("clientId") or "",
        "hasTidalCreds": has_env or has_saved,
    }


def _make_search_links(title, artist):
    q = urllib.parse.quote(f"{artist} {title}".strip())
    return {
        "tidalSearchUrl": f"https://listen.tidal.com/search?q={q}",
        "itunesSearchUrl": f"https://music.apple.com/search?term={q}",
        "qobuzSearchUrl": f"https://www.qobuz.com/us-en/search?q={q}",
        "hdtracksSearchUrl": f"https://www.hdtracks.com/#/search/{q}",
    }


def _fetch_itunes_rss(country="us"):
    cc = "th" if country == "th" else "us"
    url = f"https://itunes.apple.com/{cc}/rss/topsongs/limit=10/json"
    data = _http_get_json(url)
    entries = data.get("feed", {}).get("entry", []) or []
    items = []
    for idx, entry in enumerate(entries[:10], start=1):
        title = (entry.get("im:name") or {}).get("label") or ""
        artist = (entry.get("im:artist") or {}).get("label") or ""
        album = ((entry.get("im:collection") or {}).get("im:name") or {}).get("label") or ""
        genre = ((entry.get("category") or {}).get("attributes") or {}).get("label") or ""
        images = entry.get("im:image") or []
        art = images[-1].get("label", "") if images else ""
        if art:
            art = art.replace("170x170bb.png", "300x300bb.jpg").replace("170x170bb.jpg", "300x300bb.jpg")
        links = entry.get("link") or []
        if isinstance(links, dict):
            links = [links]
        store_url = ""
        preview_url = ""
        for lnk in links:
            attrs = lnk.get("attributes") or {}
            if attrs.get("rel") == "alternate" and not store_url:
                store_url = attrs.get("href") or ""
            elif attrs.get("rel") == "enclosure" and not preview_url:
                preview_url = attrs.get("href") or ""
        extra = _make_search_links(title, artist)
        items.append({
            "rank": idx,
            "title": title,
            "artist": artist,
            "album": album,
            "genre": genre,
            "artwork": art,
            "url": store_url or extra["itunesSearchUrl"],
            "previewUrl": preview_url,
            **extra,
        })
    return {
        "source": "itunes",
        "country": cc,
        "chartTitle": f"iTunes Top 10 ({'Thailand' if cc == 'th' else 'Global / US'})",
        "liveSource": "Apple iTunes Store RSS",
        "items": items,
    }


def _fetch_apple_music_most_played(country="us"):
    cc = "th" if country == "th" else "us"
    url = f"https://rss.applemarketingtools.com/api/v2/{cc}/music/most-played/10/songs.json"
    data = _http_get_json(url)
    results = data.get("feed", {}).get("results", []) or []
    items = []
    for idx, r in enumerate(results[:10], start=1):
        title = r.get("name") or ""
        artist = r.get("artistName") or ""
        genres = r.get("genres") or []
        genre = genres[0].get("name", "") if genres and isinstance(genres[0], dict) else ""
        art = (r.get("artworkUrl100") or "").replace("100x100bb", "300x300bb")
        extra = _make_search_links(title, artist)
        items.append({
            "rank": idx,
            "title": title,
            "artist": artist,
            "album": r.get("collectionName") or "",
            "genre": genre,
            "artwork": art,
            "url": r.get("url") or extra["itunesSearchUrl"],
            "previewUrl": "",
            **extra,
        })
    return items


def _fetch_deezer_top10():
    data = _http_get_json("https://api.deezer.com/chart/0/tracks?limit=10")
    rows = data.get("data") or []
    items = []
    for idx, r in enumerate(rows[:10], start=1):
        title = r.get("title") or ""
        artist = (r.get("artist") or {}).get("name") or ""
        album_obj = r.get("album") or {}
        album = album_obj.get("title") or ""
        art = album_obj.get("cover_medium") or album_obj.get("cover_big") or album_obj.get("cover") or ""
        extra = _make_search_links(title, artist)
        items.append({
            "rank": idx,
            "title": title,
            "artist": artist,
            "album": album,
            "genre": "",
            "artwork": art,
            "url": extra["tidalSearchUrl"],
            "previewUrl": r.get("preview") or "",
            **extra,
        })
    return items


def _get_tidal_token(client_id, client_secret):
    now = time.time()
    if TIDAL_TOKEN_CACHE["token"] and TIDAL_TOKEN_CACHE["expires"] > now + 30:
        return TIDAL_TOKEN_CACHE["token"]
    creds = base64.b64encode(f"{client_id}:{client_secret}".encode("utf-8")).decode("ascii")
    body = urllib.parse.urlencode({"grant_type": "client_credentials"}).encode("utf-8")
    req = urllib.request.Request(
        "https://auth.tidal.com/v1/oauth2/token",
        data=body,
        headers={
            "Authorization": f"Basic {creds}",
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": "TheBeast-HiFi-Controller/1.0",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=12, context=_build_ssl_context()) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    token = data.get("access_token") or ""
    expires_in = int(data.get("expires_in") or 3600)
    if token:
        TIDAL_TOKEN_CACHE["token"] = token
        TIDAL_TOKEN_CACHE["expires"] = now + expires_in
    return token


def _fetch_tidal_top10(country="us"):
    cc = "th" if country == "th" else "us"
    taste = load_taste_store()
    tidal_cfg = taste.get("tidal") or {}
    client_id = os.environ.get("TIDAL_CLIENT_ID") or tidal_cfg.get("clientId") or ""
    client_secret = os.environ.get("TIDAL_CLIENT_SECRET") or tidal_cfg.get("clientSecret") or ""

    # 1) Try official Tidal OpenAPI v2 if user configured free developer credentials
    if client_id and client_secret:
        try:
            token = _get_tidal_token(client_id, client_secret)
            if token:
                cc_up = cc.upper()
                search_url = (
                    f"https://openapi.tidal.com/v2/searchResults/{urllib.parse.quote('Top Hits')}"
                    f"?countryCode={cc_up}&include=tracks,artists,albums"
                )
                data = _http_get_json(
                    search_url,
                    headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.api+json"},
                )
                included = data.get("included") or []
                artists_by_id = {}
                albums_by_id = {}
                tracks = []
                for inc in included:
                    t = inc.get("type")
                    if t == "artists":
                        artists_by_id[inc.get("id")] = (inc.get("attributes") or {}).get("name", "")
                    elif t == "albums":
                        attrs = inc.get("attributes") or {}
                        links = attrs.get("imageLinks") or []
                        albums_by_id[inc.get("id")] = {
                            "title": attrs.get("title", ""),
                            "art": links[-1].get("href", "") if links else "",
                        }
                    elif t == "tracks":
                        tracks.append(inc)
                items = []
                for idx, tr in enumerate(tracks[:10], start=1):
                    attrs = tr.get("attributes") or {}
                    rels = tr.get("relationships") or {}
                    a_ids = [x.get("id") for x in (rels.get("artists") or {}).get("data") or []]
                    al_ids = [x.get("id") for x in (rels.get("albums") or {}).get("data") or []]
                    title = attrs.get("title") or ""
                    artist = ", ".join(filter(None, [artists_by_id.get(i, "") for i in a_ids]))
                    al_info = albums_by_id.get(al_ids[0], {}) if al_ids else {}
                    extra = _make_search_links(title, artist)
                    tid = tr.get("id") or ""
                    items.append({
                        "rank": idx,
                        "title": title,
                        "artist": artist,
                        "album": al_info.get("title", ""),
                        "genre": "",
                        "artwork": al_info.get("art", ""),
                        "url": f"https://listen.tidal.com/track/{tid}" if tid else extra["tidalSearchUrl"],
                        "previewUrl": "",
                        **extra,
                    })
                if items:
                    return {
                        "source": "tidal",
                        "country": cc,
                        "chartTitle": f"Tidal Top 10 ({'Thailand' if cc == 'th' else 'Global / US'})",
                        "liveSource": "Tidal Official OpenAPI v2",
                        "tidalDirect": True,
                        "items": items,
                    }
        except Exception:
            pass

    # 2) Zero-config live Hi-Fi streaming Top 10 (with direct Tidal open/search links)
    items = []
    live_source = ""
    if cc == "us":
        try:
            items = _fetch_deezer_top10()
            live_source = "Live Global Streaming Top 10 (Deezer Hi-Fi) · เปิดฟัง/ค้นหาบน Tidal ได้ทันที"
        except Exception:
            items = []
    if not items:
        items = _fetch_apple_music_most_played(cc)
        for it in items:
            it["url"] = it["tidalSearchUrl"]
        live_source = f"Live Streaming Top 10 ({'TH' if cc == 'th' else 'US'}) · เปิดค้นหาบน Tidal ได้ทันที"

    return {
        "source": "tidal",
        "country": cc,
        "chartTitle": f"Tidal Explore Top 10 ({'Thailand' if cc == 'th' else 'Global'})",
        "liveSource": live_source,
        "tidalDirect": False,
        "needsTidalKey": not (client_id and client_secret),
        "items": items,
    }


def fetch_world_chart(source="itunes", country="us", force_refresh=False):
    src = "tidal" if source == "tidal" else "itunes"
    cc = "th" if country == "th" else "us"
    cache_key = f"{src}:{cc}"
    now = time.time()
    cached = CHARTS_CACHE.get(cache_key)
    if cached and not force_refresh and (now - cached["ts"] < CHARTS_CACHE_TTL):
        return cached["payload"]

    if src == "itunes":
        try:
            payload = _fetch_itunes_rss(cc)
            if not payload.get("items"):
                raise RuntimeError("Empty iTunes RSS")
        except Exception:
            items = _fetch_apple_music_most_played(cc)
            payload = {
                "source": "itunes",
                "country": cc,
                "chartTitle": f"iTunes / Apple Music Top 10 ({'Thailand' if cc == 'th' else 'Global / US'})",
                "liveSource": "Apple Music RSS v2",
                "items": items,
            }
    else:
        payload = _fetch_tidal_top10(cc)

    payload["fetchedAt"] = int(now)
    CHARTS_CACHE[cache_key] = {"ts": now, "payload": payload}
    return payload


def _format_uptime(seconds):
    s = max(0, int(seconds))
    days, rem = divmod(s, 86400)
    hours, rem = divmod(rem, 3600)
    mins, secs = divmod(rem, 60)
    parts = []
    if days:
        parts.append(f"{days}d")
    if hours or days:
        parts.append(f"{hours}h")
    if mins or hours or days:
        parts.append(f"{mins}m")
    parts.append(f"{secs}s")
    return " ".join(parts)


def _get_memory_rss_mb():
    try:
        if os.path.exists("/proc/self/status"):
            with open("/proc/self/status", "r", encoding="utf-8") as f:
                for line in f:
                    if line.startswith("VmRSS:"):
                        kb = int(line.split()[1])
                        return round(kb / 1024.0, 1)
    except Exception:
        pass
    return None


def _check_upstream_health(target_base):
    parsed = urllib.parse.urlparse(target_base if "://" in target_base else "http://" + target_base)
    host = parsed.hostname or "10.116.1.200"
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    t0 = time.time()
    try:
        conn = http.client.HTTPConnection(host, port, timeout=3)
        conn.request("HEAD", "/", headers={"Host": parsed.netloc})
        resp = conn.getresponse()
        resp.read()
        conn.close()
        ms = int((time.time() - t0) * 1000)
        return {"online": True, "status": resp.status, "latencyMs": ms, "host": f"{host}:{port}"}
    except Exception as exc:
        return {"online": False, "error": str(exc), "host": f"{host}:{port}"}


def _docker_unix_request(method, api_path):
    sock_path = "/var/run/docker.sock"
    if not os.path.exists(sock_path):
        return None
    try:
        s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        s.settimeout(5)
        s.connect(sock_path)
        req = f"{method} {api_path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"
        s.sendall(req.encode("utf-8"))
        chunks = []
        while True:
            c = s.recv(65536)
            if not c:
                break
            chunks.append(c)
        s.close()
        raw = b"".join(chunks)
        header_end = raw.find(b"\r\n\r\n")
        if header_end == -1:
            return None
        header_txt = raw[:header_end].decode("utf-8", errors="replace")
        body = raw[header_end + 4:]
        if "transfer-encoding: chunked" in header_txt.lower():
            out = bytearray()
            pos = 0
            while pos < len(body):
                nl = body.find(b"\r\n", pos)
                if nl == -1:
                    break
                size = int(body[pos:nl].decode("ascii", errors="ignore").split(";")[0] or "0", 16)
                if size == 0:
                    break
                out.extend(body[nl + 2:nl + 2 + size])
                pos = nl + 2 + size + 2
            body = bytes(out)
        status_line = header_txt.splitlines()[0] if header_txt else ""
        parts = status_line.split()
        code = int(parts[1]) if len(parts) >= 2 and parts[1].isdigit() else 500
        return {"status": code, "body": body.decode("utf-8", errors="replace")}
    except Exception:
        return None


def _get_docker_containers_summary():
    res = _docker_unix_request("GET", "/containers/json?all=1")
    if not res or res["status"] != 200:
        return None
    try:
        items = json.loads(res["body"])
        matched = []
        for c in items:
            names = [n.lstrip("/") for n in (c.get("Names") or [])]
            joined = ",".join(names).lower()
            img = (c.get("Image") or "").lower()
            if "thebeast" in joined or "watchtower" in joined or "thebeast" in img:
                matched.append({
                    "name": names[0] if names else (c.get("Id") or "")[:12],
                    "image": c.get("Image") or "",
                    "state": c.get("State") or "",
                    "status": c.get("Status") or "",
                })
        return matched
    except Exception:
        return None


def _check_github_latest_commit():
    url = "https://api.github.com/repos/joesk121/TheBeast/commits/main"
    data = _http_get_json(url, timeout=8)
    sha_full = data.get("sha") or ""
    commit = data.get("commit") or {}
    msg = (commit.get("message") or "").splitlines()[0] if commit.get("message") else ""
    date = ((commit.get("committer") or {}).get("date")) or ""
    return {
        "sha": sha_full[:7],
        "shaFull": sha_full,
        "message": msg,
        "date": date,
    }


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
        line = f"[TheBeast] {self.address_string()} - {msg}"
        append_server_log(line)
        sys.stderr.write(line + "\n")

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
        if self.path == "/api/taste" or self.path.startswith("/api/taste?"):
            self._handle_taste_get()
            return
        if self.path == "/api/charts" or self.path.startswith("/api/charts?"):
            self._handle_charts()
            return
        if self.path == "/api/server-ops" or self.path.startswith("/api/server-ops?"):
            self._handle_server_ops_get()
            return
        if self.path.startswith("/proxy/"):
            self._handle_proxy("GET")
            return
        if self.path == "/":
            self.path = "/index.html"
        super().do_GET()

    def do_POST(self):
        if self.path == "/api/taste" or self.path.startswith("/api/taste?"):
            self._handle_taste_post()
            return
        if self.path == "/api/server-ops" or self.path.startswith("/api/server-ops?"):
            self._handle_server_ops_post()
            return
        if self.path.startswith("/proxy/"):
            self._handle_proxy("POST")
            return
        self.send_error(405, "Method Not Allowed")

    def _send_json(self, status_code, obj):
        payload = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def _handle_taste_get(self):
        self._send_json(200, _public_taste_view(load_taste_store()))

    def _handle_taste_post(self):
        try:
            length = int(self.headers.get("Content-Length", "0") or "0")
            raw = self.rfile.read(min(length, 2 * 1024 * 1024)) if length > 0 else b"{}"
            body = json.loads(raw.decode("utf-8", errors="replace"))
        except Exception as exc:
            self._send_json(400, {"error": f"Invalid JSON: {exc}"})
            return

        action = (body.get("action") or "record").strip()
        store = load_taste_store()
        now_ms = int(time.time() * 1000)

        if action == "reset":
            tidal_keep = store.get("tidal") or {"clientId": "", "clientSecret": ""}
            store = _default_taste()
            store["tidal"] = tidal_keep
            save_taste_store(store)
            self._send_json(200, _public_taste_view(store))
            return

        if action == "set_tidal":
            store["tidal"] = {
                "clientId": str(body.get("clientId") or "").strip(),
                "clientSecret": str(body.get("clientSecret") or "").strip(),
            }
            TIDAL_TOKEN_CACHE["token"] = ""
            TIDAL_TOKEN_CACHE["expires"] = 0.0
            CHARTS_CACHE.pop("tidal:us", None)
            CHARTS_CACHE.pop("tidal:th", None)
            save_taste_store(store)
            self._send_json(200, _public_taste_view(store))
            return

        if action == "record":
            tr = body.get("track") or {}
            tid = str(tr.get("id") or "").strip()
            title = str(tr.get("title") or "").strip()
            artist = str(tr.get("artist") or "").strip()
            album = str(tr.get("album") or "").strip()
            genre = str(tr.get("genre") or "").strip()
            art_url = str(tr.get("artUrl") or "").strip()
            listen_sec = int(tr.get("listenSec") or 0)
            if not tid and not title:
                self._send_json(200, _public_taste_view(store))
                return
            key = tid or f"t:{artist.lower()}|{title.lower()}"
            tracks = store.setdefault("tracks", {})
            prev = tracks.get(key) or {
                "id": tid,
                "title": title,
                "artist": artist,
                "album": album,
                "genre": genre,
                "artUrl": art_url,
                "plays": 0,
                "lastPlayed": 0,
                "totalListenSec": 0,
            }
            # Deduplicate rapid double-fires for the exact same track within 45s
            if now_ms - int(prev.get("lastPlayed") or 0) < 45000:
                if genre and not prev.get("genre"):
                    prev["genre"] = genre
                if art_url and not prev.get("artUrl"):
                    prev["artUrl"] = art_url
                tracks[key] = prev
                save_taste_store(store)
                self._send_json(200, _public_taste_view(store))
                return

            prev["id"] = tid or prev.get("id") or ""
            prev["title"] = title or prev.get("title") or ""
            prev["artist"] = artist or prev.get("artist") or ""
            prev["album"] = album or prev.get("album") or ""
            prev["genre"] = genre or prev.get("genre") or ""
            prev["artUrl"] = art_url or prev.get("artUrl") or ""
            prev["plays"] = int(prev.get("plays") or 0) + 1
            prev["lastPlayed"] = now_ms
            prev["totalListenSec"] = int(prev.get("totalListenSec") or 0) + max(0, listen_sec)
            tracks[key] = prev

            if prev["artist"]:
                artists = store.setdefault("artists", {})
                a = artists.get(prev["artist"]) or {"plays": 0, "lastPlayed": 0}
                a["plays"] = int(a.get("plays") or 0) + 1
                a["lastPlayed"] = now_ms
                artists[prev["artist"]] = a

            if prev["genre"]:
                genres = store.setdefault("genres", {})
                g = genres.get(prev["genre"]) or {"plays": 0, "lastPlayed": 0}
                g["plays"] = int(g.get("plays") or 0) + 1
                g["lastPlayed"] = now_ms
                genres[prev["genre"]] = g

            hist = store.setdefault("history", [])
            hist.insert(0, {
                "id": prev["id"],
                "title": prev["title"],
                "artist": prev["artist"],
                "album": prev["album"],
                "genre": prev["genre"],
                "ts": now_ms,
            })
            store["history"] = hist[:300]
            save_taste_store(store)
            self._send_json(200, _public_taste_view(store))
            return

        self._send_json(400, {"error": f"Unknown action: {action}"})

    def _handle_charts(self):
        parsed = urllib.parse.urlparse(self.path)
        qs = urllib.parse.parse_qs(parsed.query)
        source = (qs.get("source") or ["itunes"])[0].lower()
        country = (qs.get("country") or ["us"])[0].lower()
        refresh = (qs.get("refresh") or ["0"])[0] in ("1", "true", "yes")
        try:
            payload = fetch_world_chart(source=source, country=country, force_refresh=refresh)
            self._send_json(200, payload)
        except Exception as exc:
            self._send_json(502, {
                "error": "ไม่สามารถดึงชาร์ตเพลงจากอินเทอร์เน็ตได้",
                "detail": str(exc),
                "source": source,
                "country": country,
                "items": [],
            })

    def _handle_server_ops_get(self):
        parsed = urllib.parse.urlparse(self.path)
        qs = urllib.parse.parse_qs(parsed.query)
        action = (qs.get("action") or ["status"])[0].lower()

        if action == "logs":
            lines_n = min(400, max(20, int((qs.get("lines") or ["120"])[0] or "120")))
            with LOG_LOCK:
                buf_lines = list(SERVER_LOG_BUFFER)[-lines_n:]
            text = "\n".join(buf_lines) if buf_lines else "(ยังไม่มี Log ใหม่ — ลองกดใช้งานหน้าเว็บแล้วรีเฟรช)"
            self._send_json(200, {
                "ok": True,
                "action": "logs",
                "command": "cd /opt/thebeast && docker compose logs -f thebeast",
                "count": len(buf_lines),
                "output": text,
            })
            return

        # Default: live status report
        in_docker = os.path.exists("/.dockerenv")
        uptime_sec = int(time.time() - SERVER_START_TS)
        uptime_str = _format_uptime(uptime_sec)
        rss_mb = _get_memory_rss_mb()
        lan_ips = get_lan_ips()
        upstream = _check_upstream_health(self.target_base)
        taste = load_taste_store()
        total_plays = sum(int(t.get("plays") or 0) for t in (taste.get("tracks") or {}).values())
        docker_ps = _get_docker_containers_summary()
        has_docker_sock = os.path.exists("/var/run/docker.sock")

        lines = [
            "$ cd /opt/thebeast && docker compose ps",
            "─" * 58,
            f"  Status        : Up & Healthy ({uptime_str})",
            f"  Runtime       : {'Docker Container' if in_docker else 'Host Python Process'} ({socket.gethostname()})",
            f"  Build Version : {BUILD_SHA}" + (f" ({BUILD_TIME})" if BUILD_TIME else ""),
            f"  OS / Python   : {platform.system()} {platform.machine()} · Python {platform.python_version()}",
            f"  Memory (RSS)  : {f'{rss_mb} MB' if rss_mb is not None else 'N/A'}",
            f"  Listen Port   : :{self.server_port}  (" + ", ".join(f"http://{ip}:{self.server_port}" for ip in lan_ips) + ")",
            f"  Music Server  : {self.target_base}  →  " + (
                f"ONLINE (HTTP {upstream['status']}, {upstream['latencyMs']} ms)"
                if upstream.get("online")
                else f"OFFLINE ({upstream.get('error', 'unreachable')})"
            ),
            f"  Data Dir      : {DATA_DIR}  (AI Taste: {total_plays} plays, {len(taste.get('artists') or {})} artists, {len(taste.get('genres') or {})} genres)",
        ]
        if docker_ps is not None:
            lines.append("─" * 58)
            lines.append("  NAME                 STATE      STATUS                         IMAGE")
            for c in docker_ps:
                lines.append(f"  {c['name']:<20} {c['state']:<10} {c['status']:<30} {c['image']}")
        else:
            lines.append("─" * 58)
            lines.append("  Auto-Update   : Watchtower (ตรวจสอบเวอร์ชันใหม่จาก GHCR ทุก 5 นาที)")

        self._send_json(200, {
            "ok": True,
            "action": "status",
            "command": "cd /opt/thebeast && docker compose ps",
            "inDocker": in_docker,
            "hasDockerSock": has_docker_sock,
            "uptime": uptime_str,
            "buildSha": BUILD_SHA,
            "buildTime": BUILD_TIME,
            "memoryMb": rss_mb,
            "upstream": upstream,
            "containers": docker_ps,
            "output": "\n".join(lines),
        })

    def _handle_server_ops_post(self):
        try:
            length = int(self.headers.get("Content-Length", "0") or "0")
            raw = self.rfile.read(min(length, 65536)) if length > 0 else b"{}"
            body = json.loads(raw.decode("utf-8", errors="replace"))
        except Exception as exc:
            self._send_json(400, {"error": f"Invalid JSON: {exc}"})
            return

        action = (body.get("action") or "").strip().lower()
        in_docker = os.path.exists("/.dockerenv")
        has_docker_sock = os.path.exists("/var/run/docker.sock")

        if action == "update":
            append_server_log("[ServerOps] Checking GitHub latest release / update status")
            CHARTS_CACHE.clear()
            lines = [
                "$ cd /opt/thebeast && docker compose pull && docker compose up -d thebeast",
                "─" * 58,
                f"  Running Build : {BUILD_SHA}" + (f" ({BUILD_TIME})" if BUILD_TIME else ""),
            ]
            gh = None
            try:
                gh = _check_github_latest_commit()
                lines.append(f"  GitHub Latest : {gh['sha']} — {gh['message']}")
                if gh.get("date"):
                    lines.append(f"  Committed At  : {gh['date']}")
                cur_short = BUILD_SHA.replace("sha-", "")[:7]
                if cur_short and cur_short != "local" and gh["sha"] and cur_short == gh["sha"]:
                    lines.append("  Result        : ✅ เซิร์ฟเวอร์รันเวอร์ชันล่าสุดตรงกับ GitHub แล้ว!")
                elif cur_short == "local":
                    lines.append("  Result        : ℹ️ รันแบบ Local (ไม่ใช่ Docker Image) — ใช้ git pull เพื่ออัปเดต")
                else:
                    lines.append("  Result        : 🆕 พบเวอร์ชันใหม่บน GitHub! Watchtower จะดึงมาอัปเดตอัตโนมัติภายใน ~5 นาที")
                    lines.append("                  หรือรันคำสั่งด้านบนใน Terminal ของ Ubuntu เพื่อบังคับอัปเดตทันที")
            except Exception as exc:
                lines.append(f"  GitHub Check  : ⚠️ ตรวจสอบ GitHub ไม่สำเร็จ ({exc})")
                lines.append("  Tip           : รันคำสั่งด้านบนบน Ubuntu Server เพื่อบังคับอัปเดตทันที")

            self._send_json(200, {
                "ok": True,
                "action": "update",
                "command": "cd /opt/thebeast && docker compose pull && docker compose up -d thebeast",
                "currentSha": BUILD_SHA,
                "github": gh,
                "output": "\n".join(lines),
            })
            return

        if action == "restart":
            append_server_log("[ServerOps] Server restart requested via Web Admin")
            self._send_json(200, {
                "ok": True,
                "action": "restart",
                "command": "cd /opt/thebeast && docker compose restart thebeast",
                "output": (
                    "$ cd /opt/thebeast && docker compose restart thebeast\n"
                    "──────────────────────────────────────────────────────────\n"
                    "  กำลังสั่งรีสตาร์ทเซิร์ฟเวอร์ TheBeast…\n"
                    "  (บน Docker ระบบ restart: unless-stopped จะเปิดกลับมาอัตโนมัติใน ~2–3 วินาที)"
                ),
            })
            httpd_srv = HTTPD_REF.get("server")
            if httpd_srv is not None:
                def _delayed_restart():
                    time.sleep(0.6)
                    httpd_srv.shutdown()
                threading.Thread(target=_delayed_restart, daemon=True).start()
            return

        if action == "stop":
            append_server_log("[ServerOps] Server stop requested via Web Admin")
            if in_docker and has_docker_sock:
                cid = socket.gethostname()
                self._send_json(200, {
                    "ok": True,
                    "action": "stop",
                    "stopped": True,
                    "command": "cd /opt/thebeast && docker compose down",
                    "output": (
                        "$ cd /opt/thebeast && docker compose down\n"
                        "──────────────────────────────────────────────────────────\n"
                        f"  กำลังหยุดคอนเทนเนอร์ {cid} ผ่าน Docker Engine…"
                    ),
                })
                def _delayed_docker_stop():
                    time.sleep(0.5)
                    _docker_unix_request("POST", f"/containers/{cid}/stop?t=3")
                threading.Thread(target=_delayed_docker_stop, daemon=True).start()
                return

            self._send_json(200, {
                "ok": True,
                "action": "stop",
                "stopped": False,
                "command": "cd /opt/thebeast && docker compose down",
                "output": (
                    "$ cd /opt/thebeast && docker compose down\n"
                    "──────────────────────────────────────────────────────────\n"
                    "  ℹ️ คอนเทนเนอร์ไม่ได้ mount /var/run/docker.sock เพื่อความปลอดภัย\n"
                    "  หากต้องการหยุดระบบถาวร กรุณาคัดลอกคำสั่งด้านบนไปรันบนเครื่อง Ubuntu:\n"
                    "    cd /opt/thebeast && docker compose down\n"
                    "  (หรือกดปุ่ม 'รีสตาร์ทเซิร์ฟเวอร์' หากต้องการรีเฟรชการทำงานของเซิร์ฟเวอร์)"
                ),
            })
            return

        self._send_json(400, {"error": f"Unknown server-ops action: {action}"})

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

    def _is_allowed_lan_host(self, hostname):
        if not hostname:
            return False
        h = hostname.strip().lower().rstrip(".")
        if h in ("localhost", "ip6-localhost") or h.endswith(".local") or h.endswith(".lan"):
            return True
        try:
            ip = ipaddress.ip_address(h)
            if ip.is_link_local or ip.is_multicast or ip.is_unspecified:
                return False
            return ip.is_private or ip.is_loopback
        except ValueError:
            # Allow simple single-label LAN hostnames (e.g. "audio1", "request") without dots
            return "." not in h and all(c.isalnum() or c == "-" for c in h)

    def _resolve_target(self):
        """Allow optional X-Target-Host override (strictly restricted to LAN/private HTTP hosts)."""
        override = self.headers.get("X-Target-Host", "").strip()
        base = override if override else self.target_base
        if not base.startswith("http://") and not base.startswith("https://"):
            base = "http://" + base
        parsed = urllib.parse.urlparse(base)
        if parsed.scheme not in ("http", "https"):
            return None
        if override and not self._is_allowed_lan_host(parsed.hostname):
            return None
        return parsed

    def _handle_proxy(self, method):
        target = self._resolve_target()
        if target is None:
            self._send_json(403, {"error": "Forbidden target host (only private LAN hosts are allowed)"})
            return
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
    HTTPD_REF["server"] = httpd

    lan_ips = get_lan_ips()
    append_server_log(
        f"Server started on :{args.port} | Target={TheBeastHandler.target_base} | Build={BUILD_SHA} | DataDir={DATA_DIR}"
    )
    print("=" * 60, flush=True)
    print("  TheBeast Web — Modern Hi-Fi Controller", flush=True)
    print("=" * 60, flush=True)
    print(f"  Music Server : {TheBeastHandler.target_base}", flush=True)
    print(f"  Data Dir     : {DATA_DIR}", flush=True)
    print(f"  Local URL    : http://localhost:{args.port}", flush=True)
    for ip in lan_ips:
        print(f"  LAN URL      : http://{ip}:{args.port}  (เปิดบน iPad / มือถือ)", flush=True)
    print("=" * 60, flush=True)
    print("  กด Ctrl+C เพื่อหยุดเซิร์ฟเวอร์", flush=True)
    print(flush=True)

    def _handle_sigterm(signum, frame):
        print("\nReceived SIGTERM — stopping TheBeast Web server...", flush=True)
        threading.Thread(target=httpd.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, _handle_sigterm)

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping TheBeast Web server...", flush=True)
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
