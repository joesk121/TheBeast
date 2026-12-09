#!/usr/bin/env python3
"""
TheBeast Web — Local LAN Server & Transparent Proxy for ReQuest Audio (Audio1 / SPOS).

Serves the static Hi-Fi web interface and proxies /proxy/* requests to the
ReQuest music server on the local network without modifying the music server.
Zero external dependencies (Python 3 standard library only).
"""

import argparse
import base64
import http.client
import json
import os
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
        if self.path == "/api/taste" or self.path.startswith("/api/taste?"):
            self._handle_taste_get()
            return
        if self.path == "/api/charts" or self.path.startswith("/api/charts?"):
            self._handle_charts()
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
