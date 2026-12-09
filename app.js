/* ==========================================================================
   TheBeast Web — Frontend Controller for ReQuest Audio (Audio1 / SPOS)
   Zero-dependency Vanilla JS · Read/Control via existing ReQuest HTTP API
   ========================================================================== */

(() => {
  'use strict';

  const MIME_FILTER = '.*(flac|mp3|wav|ogg|dff|dsf|arq)';
  const PAGE_SIZE_GRID = 48;
  const PAGE_SIZE_LIST = 60;

  const STORAGE_KEY = 'thebeast_web_cfg_v1';
  const DEFAULT_CFG = {
    target: 'http://10.116.1.200',
    zone: 1,
    outputMode: 'room', // 'room' (Music Room) | 'browser' (This Browser)
    browserQuality: 'lossless', // 'lossless' | 'mp3'
    viewMode: 'icon', // 'icon' | 'list'
    pageTitle: 'The Beast',
    playlistGroupMode: 'album', // 'album' | 'artist' | 'tracks'
  };

  // --- App State ---
  let cfg = loadConfig();
  let useProxy = false;
  let serverInfo = null;
  let lastBrowseRender = null; // { parsed, opts } for instant Icon <-> List toggle

  let currentRootView = 'home';
  let currentSort = 'artist:asc';
  const viewSortState = {}; // per-view remembered sort value
  let currentAlpha = '';
  let currentAlphaFilters = [];
  let currentSearchQuery = '';
  let navStack = []; // Drill-down stack
  let activePageState = null; // For "Load More" pagination
  let loadSeq = 0; // Cancels stale UI fetches

  // Player state merged incrementally from xmlstate.php
  const player = {
    status: 'stopped', // 'playing' | 'paused' | 'stopped'
    title: '',
    artist: '',
    album: '',
    genre: '',
    mime: '',
    sampleString: '',
    artUrl: '',
    mediaId: '',
    elapsed: 0,
    total: 0,
    volume: 100,
    muted: false,
    shuffle: false,
    repeat: 0,
    position: 0,
    listSize: 0,
  };

  // Browser-local HTML5 audio player state (independent from Music Room)
  const browserPlayer = {
    status: 'stopped',
    title: '',
    artist: '',
    album: '',
    mime: '',
    sampleString: '',
    artUrl: '',
    mediaId: '',
    elapsed: 0,
    total: 0,
    volume: 100,
    muted: false,
    shuffle: false,
    repeat: 0,
    position: -1,
    listSize: 0,
    queue: [],
    currentStreamUrl: '',
    fallbackDualUrl: '',
    usingFallbackMp3: false,
  };

  let lastEpoch = '0';
  let pollAbort = null;
  let pollTimer = null;
  let isSeeking = false;
  let isVolDragging = false;
  let volDebounce = null;
  let searchDebounce = null;

  // --- DOM References ---
  const $ = (id) => document.getElementById(id);
  const el = {
    connDot: $('connDot'),
    connText: $('connText'),
    sideQueueBadge: $('sideQueueBadge'),
    sideUploadBadge: $('sideUploadBadge'),
    btnBack: $('btnBack'),
    viewTitle: $('viewTitle'),
    viewCount: $('viewCount'),
    searchInput: $('searchInput'),
    btnClearSearch: $('btnClearSearch'),
    sortSelect: $('sortSelect'),
    viewModeSwitch: $('viewModeSwitch'),
    alphaBar: $('alphaBar'),
    contentScroll: $('contentScroll'),
    contentRoot: $('contentRoot'),
    loadMoreWrap: $('loadMoreWrap'),
    btnLoadMore: $('btnLoadMore'),

    // Now Playing bar
    npArt: $('npArt'),
    npArtFallback: $('npArtFallback'),
    npTitle: $('npTitle'),
    npSub: $('npSub'),
    npSignal: $('npSignal'),
    btnFileInfoBar: $('btnFileInfoBar'),
    btnFileInfoModal: $('btnFileInfoModal'),
    btnShuffle: $('btnShuffle'),
    btnPrev: $('btnPrev'),
    btnPlayPause: $('btnPlayPause'),
    iconPlay: $('iconPlay'),
    iconPause: $('iconPause'),
    btnNext: $('btnNext'),
    btnRepeat: $('btnRepeat'),
    npElapsed: $('npElapsed'),
    npTotal: $('npTotal'),
    seekSlider: $('seekSlider'),
    btnMute: $('btnMute'),
    iconVol: $('iconVol'),
    iconMute: $('iconMute'),
    volSlider: $('volSlider'),
    volValue: $('volValue'),

    // Queue Drawer
    queueBackdrop: $('queueBackdrop'),
    queueDrawer: $('queueDrawer'),
    queueHeaderTitle: $('queueHeaderTitle'),
    queueCountText: $('queueCountText'),
    queueList: $('queueList'),

    // Expanded Now Playing Modal
    npModal: $('npModal'),
    modalZoneLabel: $('modalZoneLabel'),
    modalArt: $('modalArt'),
    modalArtFallback: $('modalArtFallback'),
    modalTitle: $('modalTitle'),
    modalArtist: $('modalArtist'),
    modalAlbum: $('modalAlbum'),
    modalSignal: $('modalSignal'),
    modalSeek: $('modalSeek'),
    modalElapsed: $('modalElapsed'),
    modalTotal: $('modalTotal'),
    mBtnShuffle: $('mBtnShuffle'),
    mBtnPrev: $('mBtnPrev'),
    mBtnPlayPause: $('mBtnPlayPause'),
    mIconPlay: $('mIconPlay'),
    mIconPause: $('mIconPause'),
    mBtnNext: $('mBtnNext'),
    mBtnRepeat: $('mBtnRepeat'),
    mBtnMute: $('mBtnMute'),
    modalVol: $('modalVol'),
    modalVolVal: $('modalVolVal'),

    // Settings Modal
    brandTitle: $('brandTitle'),
    settingsModal: $('settingsModal'),
    cfgPageTitle: $('cfgPageTitle'),
    cfgTarget: $('cfgTarget'),
    cfgZone: $('cfgZone'),
    cfgBrowserQuality: $('cfgBrowserQuality'),
    cfgTidalClientId: $('cfgTidalClientId'),
    cfgTidalClientSecret: $('cfgTidalClientSecret'),
    tidalCredStatus: $('tidalCredStatus'),
    lanUrlsBox: $('lanUrlsBox'),

    // World Explore Download Advice Modal
    downloadAdviceModal: $('downloadAdviceModal'),
    dlModalSub: $('dlModalSub'),
    dlModalBody: $('dlModalBody'),

    // Track Metadata Editor Modal & Audio Engine
    fileInfoModal: $('fileInfoModal'),
    fiHeaderSub: $('fiHeaderSub'),
    fileInfoBody: $('fileInfoBody'),
    btnFileInfoEdit: $('btnFileInfoEdit'),
    trackEditModal: $('trackEditModal'),
    teHeaderSub: $('teHeaderSub'),
    teFileBar: $('teFileBar'),
    btnTePrev: $('btnTePrev'),
    btnTeNext: $('btnTeNext'),
    btnTePreview: $('btnTePreview'),
    browserAudio: $('browserAudio'),

    // Playlist Create/Add-Songs & Rename Modals
    plSongsModal: $('plSongsModal'),
    plSongsModalTitle: $('plSongsModalTitle'),
    plSongsModalSub: $('plSongsModalSub'),
    plSongsNameGroup: $('plSongsNameGroup'),
    plCreateNameInput: $('plCreateNameInput'),
    plSongsSearchInput: $('plSongsSearchInput'),
    plSongsResults: $('plSongsResults'),
    renamePlModal: $('renamePlModal'),
    renamePlInput: $('renamePlInput'),

    // Admin Modals
    editModal: $('editModal'),
    editAlbum: $('editAlbum'),
    editArtist: $('editArtist'),
    editGenre: $('editGenre'),
    editRecordDate: $('editRecordDate'),
    editDisk: $('editDisk'),

    artModal: $('artModal'),
    artUploadPreview: $('artUploadPreview'),
    artUploadDrop: $('artUploadDrop'),
    artFileInput: $('artFileInput'),
    btnSaveArt: $('btnSaveArt'),

    playlistModal: $('playlistModal'),
    plModalTargetName: $('plModalTargetName'),
    newPlaylistName: $('newPlaylistName'),
    plPickList: $('plPickList'),

    confirmModal: $('confirmModal'),
    confirmTitle: $('confirmTitle'),
    confirmMessage: $('confirmMessage'),
    btnDoConfirm: $('btnDoConfirm'),
    rowActionMenu: $('rowActionMenu'),
    mobileMoreModal: $('mobileMoreModal'),

    toastContainer: $('toastContainer'),
  };

  // --- Utilities ---
  function loadConfig() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      return {
        target: (saved.target || DEFAULT_CFG.target).replace(/\/+$/, ''),
        zone: Number(saved.zone) || DEFAULT_CFG.zone,
        outputMode: saved.outputMode === 'browser' ? 'browser' : 'room',
        browserQuality: saved.browserQuality === 'mp3' ? 'mp3' : 'lossless',
        viewMode: saved.viewMode === 'list' ? 'list' : 'icon',
        pageTitle: (saved.pageTitle || DEFAULT_CFG.pageTitle).trim() || DEFAULT_CFG.pageTitle,
        playlistGroupMode: ['album', 'artist', 'tracks'].includes(saved.playlistGroupMode)
          ? saved.playlistGroupMode
          : DEFAULT_CFG.playlistGroupMode,
      };
    } catch {
      return { ...DEFAULT_CFG };
    }
  }

  function saveConfig(next) {
    cfg = {
      target: (next.target ?? cfg.target ?? DEFAULT_CFG.target).trim().replace(/\/+$/, ''),
      zone: Math.max(1, Number(next.zone ?? cfg.zone) || 1),
      outputMode: (next.outputMode ?? cfg.outputMode) === 'browser' ? 'browser' : 'room',
      browserQuality: (next.browserQuality ?? cfg.browserQuality) === 'mp3' ? 'mp3' : 'lossless',
      viewMode: (next.viewMode ?? cfg.viewMode) === 'list' ? 'list' : 'icon',
      pageTitle: (next.pageTitle ?? cfg.pageTitle ?? DEFAULT_CFG.pageTitle).trim() || DEFAULT_CFG.pageTitle,
      playlistGroupMode: ['album', 'artist', 'tracks'].includes(next.playlistGroupMode ?? cfg.playlistGroupMode)
        ? (next.playlistGroupMode ?? cfg.playlistGroupMode)
        : DEFAULT_CFG.playlistGroupMode,
    };
    if (!/^https?:\/\//i.test(cfg.target)) {
      cfg.target = 'http://' + cfg.target;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  }

  function applyPageTitle() {
    const title = cfg.pageTitle || DEFAULT_CFG.pageTitle;
    document.title = title;
    if (el.brandTitle) el.brandTitle.textContent = title;
  }

  function setViewMode(mode) {
    const next = mode === 'list' ? 'list' : 'icon';
    saveConfig({ viewMode: next });
    document.querySelectorAll('#viewModeSwitch .view-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === next);
    });
    if (plViewState.active) {
      renderPlaylistDetailContent();
      return;
    }
    if (lastBrowseRender && !el.viewModeSwitch.classList.contains('hidden')) {
      renderBrowseResult(lastBrowseRender.parsed, { ...lastBrowseRender.opts, append: false });
    }
  }

  function isBrowserMode() {
    return cfg.outputMode === 'browser';
  }

  function getActivePlayer() {
    return isBrowserMode() ? browserPlayer : player;
  }

  function apiUrl(path) {
    const cleanPath = path.startsWith('/') ? path : '/' + path;
    if (useProxy) {
      return '/proxy' + cleanPath;
    }
    return cfg.target + cleanPath;
  }

  function apiHeaders(extra = {}) {
    const headers = { ...extra };
    if (useProxy && cfg.target) {
      headers['X-Target-Host'] = cfg.target;
    }
    return headers;
  }

  async function apiFetchText(path, opts = {}) {
    const resp = await fetch(apiUrl(path), {
      ...opts,
      headers: apiHeaders(opts.headers || {}),
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    return resp.text();
  }

  function buildArtUrl(rawUrl, size = 300) {
    if (!rawUrl) return '';
    if (rawUrl.includes('value0=-1')) return '';
    let cleaned = rawUrl.trim();
    if (!cleaned.startsWith('/')) {
      cleaned = '/' + cleaned;
    }
    // Strip existing width/height params so we request crisp artwork
    cleaned = cleaned.replace(/([?&])(width|height)=\d+/gi, '$1');
    cleaned = cleaned.replace(/[?&]+$/g, '').replace(/\?&/, '?').replace(/&&+/g, '&');
    const sep = cleaned.includes('?') ? '&' : '?';
    return apiUrl(`${cleaned}${sep}width=${size}&height=${size}`);
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) {
      return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
    }
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function formatSignalPath(mime, sampleString) {
    let fmt = '';
    const m = (mime || '').toLowerCase();
    if (m.includes('flac')) fmt = 'FLAC';
    else if (m.includes('wav')) fmt = 'WAV';
    else if (m.includes('dsf') || m.includes('dff') || m.includes('dsd')) fmt = 'DSD';
    else if (m.includes('mp3') || m.includes('mpeg')) fmt = 'MP3';
    else if (m.includes('ogg')) fmt = 'OGG';
    else if (m.includes('aac') || m.includes('mp4')) fmt = 'AAC';

    const parts = [];
    if (fmt) parts.push(fmt);

    if (sampleString) {
      const bw = sampleString.match(/bitwidth=(\d+)/i);
      const freq = sampleString.match(/frequency=(\d+)/i);
      const br = sampleString.match(/bitrate=(\d+)/i);
      if (bw && Number(bw[1]) > 0) {
        parts.push(`${bw[1]}-bit`);
      }
      if (freq && Number(freq[1]) > 0) {
        const khz = Number(freq[1]) / 1000;
        parts.push(`${Number.isInteger(khz) ? khz : khz.toFixed(1)} kHz`);
      } else if (br && Number(br[1]) > 0) {
        parts.push(`${br[1]} kbps`);
      }
    }
    return parts.join(' · ');
  }

  function escHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(message) {
    const node = document.createElement('div');
    node.className = 'toast';
    node.textContent = message;
    el.toastContainer.appendChild(node);
    setTimeout(() => {
      node.style.opacity = '0';
      node.style.transition = 'opacity 0.25s';
      setTimeout(() => node.remove(), 260);
    }, 2400);
  }

  function setConnStatus(state, text) {
    el.connDot.className = 'status-dot ' + (state === 'online' ? 'online' : state === 'error' ? 'error' : '');
    el.connText.textContent = text;
  }

  // --- XML Parsing for mediabrowser.php ---
  function parseXmlDoc(xmlText) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'text/xml');
    if (doc.querySelector('parsererror')) {
      // Fallback: strip invalid control chars
      const sanitized = xmlText.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
      return parser.parseFromString(sanitized, 'text/xml');
    }
    return doc;
  }

  function parseBrowseXml(xmlText) {
    const doc = parseXmlDoc(xmlText);
    const root = doc.querySelector('root');
    const callback = root?.getAttribute('callback') || '';

    const filters = Array.from(doc.querySelectorAll('filters > filter')).map((f) => ({
      value: f.getAttribute('value') ?? '',
      display: f.getAttribute('display') ?? '',
    }));

    const albumEl = doc.querySelector('root > album');
    let album = null;
    if (albumEl) {
      album = {
        name: albumEl.getAttribute('name') || '',
        artist: albumEl.getAttribute('artist') || albumEl.getAttribute('artist_list') || '',
        artistlink: albumEl.getAttribute('artistlink') || '',
        albumlink: albumEl.getAttribute('albumlink') || '',
        durationDisplay: albumEl.getAttribute('duration_display') || '',
        count: Number(albumEl.getAttribute('count') || 0),
        recorddate: albumEl.getAttribute('recorddate') || albumEl.getAttribute('releasedate') || '',
        releasedate: albumEl.getAttribute('releasedate') || '',
        disk: albumEl.getAttribute('disk') || '',
        genre: albumEl.getAttribute('genre') || '',
        artlink: albumEl.getAttribute('artlink') || '',
      };
    }

    const listEl = doc.querySelector('list');
    const offset = Number(listEl?.getAttribute('offset') || 0);
    const windowSize = Number(listEl?.getAttribute('window') || 0);
    const count = Number(listEl?.getAttribute('count') || 0);

    const rows = Array.from(doc.querySelectorAll('list > data > row')).map((rowEl) => {
      const cols = {};
      for (const colEl of rowEl.querySelectorAll(':scope > column')) {
        const name = colEl.getAttribute('name') || '';
        cols[name] = {
          display: colEl.getAttribute('display') || '',
          value: colEl.getAttribute('value') || '',
          type: colEl.getAttribute('type') || '',
          alt: colEl.getAttribute('alt') || '',
        };
      }
      return {
        stacklink: rowEl.getAttribute('stacklink') || '',
        media_id: rowEl.getAttribute('media_id') || '',
        mime: rowEl.getAttribute('mime') || '',
        cols,
      };
    });

    return { callback, filters, album, offset, windowSize, count, rows };
  }

  // --- Playback & Transport Commands (supports Music Room & This Browser) ---
  async function stopOutputRoom(roomMode) {
    if (roomMode === 'browser') {
      if (el.browserAudio) {
        el.browserAudio.pause();
        try { el.browserAudio.currentTime = 0; } catch {}
      }
      browserPlayer.status = 'stopped';
      browserPlayer.elapsed = 0;
      renderPlayerUI();
      return;
    }
    // Stop Music Room hardware playback cleanly
    try {
      await apiFetchText(`/shared/mediatransport.php?zone=${cfg.zone}&cmd=stop`);
    } catch {
      // ignore transport error if already stopped
    }
    player.status = 'stopped';
    player.elapsed = 0;
    renderPlayerUI();
    setTimeout(forceRefreshState, 300);
  }

  function requestOutputModeSwitch(targetMode, onSwitched = null) {
    const next = targetMode === 'browser' ? 'browser' : 'room';
    const current = cfg.outputMode;
    if (next === current) {
      if (typeof onSwitched === 'function') onSwitched();
      return;
    }

    const fromName = current === 'browser' ? 'This Browser (เครื่องนี้)' : 'Music Room (ห้องเพลง)';
    const toName = next === 'browser' ? 'This Browser (เครื่องนี้)' : 'Music Room (ห้องเพลง)';
    const prevActive = current === 'browser' ? browserPlayer : player;
    const isPlayingOrPaused = prevActive.status === 'playing' || prevActive.status === 'paused';

    const msg = isPlayingOrPaused
      ? `ขณะนี้มีการเล่นเพลงอยู่ใน ${fromName} — หากสลับไปที่ ${toName} ระบบจะหยุด (Stop) เพลงใน ${fromName} ก่อนเสมอ ยืนยันการสลับห้องฟังหรือไม่?`
      : `ต้องการสลับปลายทางเสียงจาก ${fromName} ไปยัง ${toName} หรือไม่?`;

    confirmDelete(
      `ยืนยันสลับห้องฟังไปที่ ${next === 'browser' ? 'This Browser' : 'Music Room'}?`,
      msg,
      async () => {
        // Always stop the previous room before switching
        await stopOutputRoom(current);
        setOutputMode(next, false);
        if (typeof onSwitched === 'function') onSwitched();
      },
      { confirmLabel: 'ยืนยันสลับห้อง', danger: false }
    );
  }

  function setOutputMode(mode, silent = false) {
    const next = mode === 'browser' ? 'browser' : 'room';
    const changed = cfg.outputMode !== next;
    saveConfig({ outputMode: next });

    document.querySelectorAll('#outputSwitch .out-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.output === next);
    });
    if (el.queueHeaderTitle) {
      el.queueHeaderTitle.textContent = next === 'browser' ? 'คิวเพลง (This Browser)' : 'คิวเพลง (Music Room)';
    }
    if (el.modalZoneLabel) {
      el.modalZoneLabel.textContent = next === 'browser' ? 'NOW PLAYING · THIS BROWSER' : 'NOW PLAYING · MUSIC ROOM';
    }

    if (next === 'room' && el.browserAudio && !el.browserAudio.paused) {
      el.browserAudio.pause();
    }

    renderPlayerUI();
    if (!el.queueDrawer.classList.contains('hidden')) {
      loadQueue();
    }
    if (changed && !silent) {
      showToast(next === 'browser' ? 'หยุดห้องเพลงและสลับมาที่ This Browser แล้ว' : 'หยุดเสียงเบราว์เซอร์และสลับไปที่ Music Room แล้ว');
    }
  }

  async function resolveStackToTracks(stacklink) {
    const clean = stacklink.replace(/^\?/, '');
    // Single track direct ID?
    const idMatch = clean.match(/(?:^|&)type0=id&value0=(\d+)(?:&|$)/);
    if (idMatch) {
      return [{ media_id: idMatch[1], stacklink: clean, title: '', artist: '', album: '' }];
    }

    const fetchTracks = async (sl) => {
      const xml = await apiFetchText(`/shared/mediabrowser.php?centerwidth=1000&${sl}&offset=0&window=300&force_list=true`);
      return parseBrowseXml(xml);
    };

    let parsed = await fetchTracks(clean);
    if (parsed.rows.length > 0 && parsed.rows.some((r) => r.media_id)) {
      return parsed.rows
        .filter((r) => r.media_id)
        .map((r) => ({
          media_id: r.media_id,
          stacklink: r.stacklink,
          title: r.cols.title?.display || '',
          artist: r.cols.artist?.display || parsed.album?.artist || '',
          album: r.cols.album?.display || parsed.album?.name || '',
          durationDisplay: r.cols.duration?.display || '',
          artUrl: parsed.album?.artlink || `/shared/mediaart.php?type0=id&value0=${r.media_id}`,
        }));
    }

    // If Artist / Genre / Title group returned albums or sub-items, ask for tracks directly (&type1=id)
    if (!clean.includes('type1=')) {
      parsed = await fetchTracks(`${clean}&type1=id`);
      if (parsed.rows.some((r) => r.media_id)) {
        return parsed.rows
          .filter((r) => r.media_id)
          .map((r) => ({
            media_id: r.media_id,
            stacklink: r.stacklink,
            title: r.cols.title?.display || '',
            artist: r.cols.artist?.display || '',
            album: r.cols.album?.display || '',
            durationDisplay: r.cols.duration?.display || '',
            artUrl: `/shared/mediaart.php?type0=id&value0=${r.media_id}`,
          }));
      }
    }

    // Fallback: drill into first row if it has a stacklink
    if (parsed.rows.length > 0 && parsed.rows[0].stacklink && parsed.rows[0].stacklink !== clean) {
      return resolveStackToTracks(parsed.rows[0].stacklink);
    }
    return [];
  }

  async function fetchTrackAudioMeta(mediaId) {
    const xml = await apiFetchText(
      `/m2/php/query_service.php?service=mediamanager&mime=xml&name=mediagetmetadata&payload=${encodeURIComponent(mediaId)}`
    );
    const doc = parseXmlDoc(xml);
    const item = doc.querySelector('item');
    if (!item) throw new Error('ไม่พบข้อมูลไฟล์เพลงบนเซิร์ฟเวอร์');

    const dual = item.querySelector('dual_media');
    const attrs = {};
    for (const a of item.querySelectorAll('attribute')) {
      const k = a.getAttribute('key');
      const v = a.getAttribute('value') || '';
      if (k && !attrs[k]) attrs[k] = v;
    }

    return {
      media_id: item.getAttribute('id') || String(mediaId),
      fileUrl: item.getAttribute('file_url') || '',
      fileMime: item.getAttribute('mime_type') || '',
      dualUrl: dual?.getAttribute('file_url') || '',
      dualMime: dual?.getAttribute('mime_type') || 'audio/mpeg',
      dualBitrate: dual?.getAttribute('sample_bitrate') || '192',
      title: attrs.title || '',
      artist: attrs.artist || '',
      album: attrs.album || '',
      duration: Number(attrs.duration) || 0,
      sampleString: attrs.sample_string || '',
      artUrl: `/shared/mediaart.php?type0=id&value0=${encodeURIComponent(mediaId)}`,
    };
  }

  function pickBrowserAudioSource(meta) {
    const audio = el.browserAudio;
    const ext = (meta.fileUrl || '').split('.').pop().toLowerCase();
    const canPlayLossless = () => {
      if (!meta.fileUrl) return false;
      if (ext === 'dsf' || ext === 'dff') return false;
      if (ext === 'flac') return Boolean(audio.canPlayType('audio/flac') || audio.canPlayType('audio/x-flac'));
      if (ext === 'wav' || ext === 'wave') return Boolean(audio.canPlayType('audio/wav') || audio.canPlayType('audio/x-wav'));
      if (ext === 'mp3') return Boolean(audio.canPlayType('audio/mpeg'));
      if (ext === 'ogg') return Boolean(audio.canPlayType('audio/ogg'));
      return false;
    };

    if (cfg.browserQuality === 'mp3' && meta.dualUrl) {
      return {
        url: meta.dualUrl,
        mime: 'audio/mpeg',
        sampleString: `bitrate=${meta.dualBitrate}`,
        isFallback: true,
      };
    }
    if (canPlayLossless()) {
      return {
        url: meta.fileUrl,
        mime: meta.fileMime || (ext === 'flac' ? 'audio/flac' : ext === 'wav' ? 'audio/x-wav' : 'audio/mpeg'),
        sampleString: meta.sampleString,
        isFallback: false,
      };
    }
    if (meta.dualUrl) {
      return {
        url: meta.dualUrl,
        mime: 'audio/mpeg',
        sampleString: `bitrate=${meta.dualBitrate}`,
        isFallback: true,
      };
    }
    return { url: meta.fileUrl, mime: meta.fileMime, sampleString: meta.sampleString, isFallback: true };
  }

  async function browserPlayIndex(index) {
    if (!browserPlayer.queue.length) return;
    const clamped = Math.max(0, Math.min(browserPlayer.queue.length - 1, index));
    browserPlayer.position = clamped;
    browserPlayer.listSize = browserPlayer.queue.length;

    const entry = browserPlayer.queue[clamped];
    browserPlayer.title = entry.title || 'กำลังโหลดเพลง…';
    browserPlayer.artist = entry.artist || '';
    browserPlayer.album = entry.album || '';
    browserPlayer.mediaId = entry.media_id;
    browserPlayer.artUrl = entry.artUrl || `/shared/mediaart.php?type0=id&value0=${entry.media_id}`;
    browserPlayer.elapsed = 0;
    renderPlayerUI();

    try {
      const meta = await fetchTrackAudioMeta(entry.media_id);
      if (browserPlayer.position !== clamped) return;

      const srcInfo = pickBrowserAudioSource(meta);
      if (!srcInfo.url) throw new Error('ไม่พบไฟล์เสียงสำหรับเล่นในเบราว์เซอร์');

      entry.title = meta.title || entry.title;
      entry.artist = meta.artist || entry.artist;
      entry.album = meta.album || entry.album;

      browserPlayer.title = entry.title || 'Untitled';
      browserPlayer.artist = entry.artist;
      browserPlayer.album = entry.album;
      browserPlayer.total = meta.duration || 0;
      browserPlayer.mime = srcInfo.mime;
      browserPlayer.sampleString = srcInfo.sampleString;
      browserPlayer.artUrl = meta.artUrl;
      browserPlayer.currentStreamUrl = srcInfo.url;
      browserPlayer.fallbackDualUrl = !srcInfo.isFallback && meta.dualUrl ? meta.dualUrl : '';
      browserPlayer.usingFallbackMp3 = srcInfo.isFallback;

      const audio = el.browserAudio;
      audio.volume = browserPlayer.volume / 100;
      audio.muted = browserPlayer.muted;
      audio.src = apiUrl(srcInfo.url);
      await audio.play();

      browserPlayer.status = 'playing';
      updateMediaSession();
      renderPlayerUI();
      if (!el.queueDrawer.classList.contains('hidden')) loadQueue();
    } catch (err) {
      browserPlayer.status = 'stopped';
      renderPlayerUI();
      showToast('เล่นใน This Browser ไม่สำเร็จ: ' + err.message);
    }
  }

  function browserNext(fromEnded = false) {
    const len = browserPlayer.queue.length;
    if (!len) return;
    if (fromEnded && browserPlayer.repeat === 2) {
      el.browserAudio.currentTime = 0;
      el.browserAudio.play().catch(() => {});
      return;
    }
    if (browserPlayer.shuffle && len > 1) {
      let nextIdx = browserPlayer.position;
      while (nextIdx === browserPlayer.position) {
        nextIdx = Math.floor(Math.random() * len);
      }
      browserPlayIndex(nextIdx);
      return;
    }
    const nextIdx = browserPlayer.position + 1;
    if (nextIdx < len) {
      browserPlayIndex(nextIdx);
    } else if (browserPlayer.repeat >= 1) {
      browserPlayIndex(0);
    } else {
      browserPlayer.status = 'stopped';
      renderPlayerUI();
    }
  }

  function browserPrev() {
    if (!browserPlayer.queue.length) return;
    if (el.browserAudio.currentTime > 3) {
      el.browserAudio.currentTime = 0;
      return;
    }
    const prevIdx = browserPlayer.position > 0 ? browserPlayer.position - 1 : browserPlayer.queue.length - 1;
    browserPlayIndex(prevIdx);
  }

  function updateMediaSession() {
    if (!('mediaSession' in navigator)) return;
    try {
      const art = buildArtUrl(browserPlayer.artUrl, 300);
      navigator.mediaSession.metadata = new MediaMetadata({
        title: browserPlayer.title || 'TheBeast',
        artist: browserPlayer.artist || '',
        album: browserPlayer.album || '',
        artwork: art ? [{ src: art, sizes: '300x300', type: 'image/jpeg' }] : [],
      });
      navigator.mediaSession.setActionHandler('play', () => el.browserAudio.play());
      navigator.mediaSession.setActionHandler('pause', () => el.browserAudio.pause());
      navigator.mediaSession.setActionHandler('previoustrack', browserPrev);
      navigator.mediaSession.setActionHandler('nexttrack', () => browserNext(false));
    } catch {
      // ignore if unsupported
    }
  }

  // Remember where the current song was played from so clicking Now Playing jumps back cleanly
  const lastPlaySource = {
    room: null,
    browser: null,
  };
  const roomMetaCache = new Map(); // mediaId -> authoritative UTF-8 metadata from mediamanager

  function fixMojibake(str) {
    if (!str || typeof str !== 'string') return '';
    // Fix UTF-8 bytes misread as Latin-1 / ISO-8859-1 (e.g. "à¸£à¸±à¸" -> "รัก")
    if (/[\u00C0-\u00FF]/.test(str) && !/[\u0100-\uFFFF]/.test(str)) {
      try {
        const bytes = new Uint8Array(str.length);
        for (let i = 0; i < str.length; i++) bytes[i] = str.charCodeAt(i) & 0xff;
        const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        if (decoded && decoded !== str) return decoded;
      } catch {
        // Not UTF-8 mojibake; return original
      }
    }
    return str;
  }

  function buildStatusLedHtml(numLabel) {
    return `
      <span class="status-cell">
        <span class="play-led"></span>
        <span class="eq-bars" aria-hidden="true"><i></i><i></i><i></i></span>
        <span class="track-num-text">${escHtml(numLabel)}</span>
      </span>
    `;
  }

  function syncActiveTrackIndicators() {
    const active = getActivePlayer();
    const activeId = active.mediaId ? String(active.mediaId) : '';
    const isPlaying = active.status === 'playing';
    const isPaused = active.status === 'paused';
    const showActive = Boolean(activeId && (isPlaying || isPaused));

    document.querySelectorAll('[data-media-id]').forEach((node) => {
      const mid = node.getAttribute('data-media-id') || '';
      const matched = showActive && mid === activeId;
      node.classList.toggle('active-track', matched);
      node.classList.toggle('is-playing', matched && isPlaying);
      node.classList.toggle('is-paused', matched && isPaused);
      const led = node.querySelector('.play-led');
      if (led) {
        led.classList.toggle('playing', matched && isPlaying);
        led.classList.toggle('paused', matched && isPaused);
      }
    });
  }

  function scrollToActiveTrack() {
    setTimeout(() => {
      syncActiveTrackIndicators();
      const hit = el.contentRoot.querySelector('.active-track');
      if (hit && typeof hit.scrollIntoView === 'function') {
        hit.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 120);
  }

  function captureCurrentPlaySource() {
    if (navStack.length > 0) {
      const top = navStack[navStack.length - 1];
      return {
        kind: 'stack',
        stacklink: top.stacklink,
        title: top.title,
        parentKind: top.parentKind || '',
      };
    }
    if (currentSearchQuery) {
      return { kind: 'search', query: currentSearchQuery };
    }
    return { kind: 'root', viewName: currentRootView };
  }

  async function ensureCleanRoomMetadata(mediaId) {
    const idStr = String(mediaId || '').trim();
    if (!idStr || idStr === '-1') return;
    if (roomMetaCache.has(idStr)) {
      const cached = roomMetaCache.get(idStr);
      if (String(player.mediaId) === idStr && cached) {
        if (cached.title) player.title = cached.title;
        if (cached.artist) player.artist = cached.artist;
        if (cached.album) player.album = cached.album;
        if (cached.sampleString) player.sampleString = cached.sampleString;
        if (cached.fileMime) player.mime = cached.fileMime;
        renderPlayerUI();
      }
      return;
    }
    // Mark in-flight to avoid duplicate fetches
    roomMetaCache.set(idStr, null);
    try {
      const meta = await fetchTrackAudioMeta(idStr);
      roomMetaCache.set(idStr, meta);
      if (String(player.mediaId) === idStr) {
        if (meta.title) player.title = meta.title;
        if (meta.artist) player.artist = meta.artist;
        if (meta.album) player.album = meta.album;
        if (meta.sampleString) player.sampleString = meta.sampleString;
        if (meta.fileMime) player.mime = meta.fileMime;
        renderPlayerUI();
      }
    } catch {
      roomMetaCache.delete(idStr);
    }
  }

  async function navigateToNowPlayingSource() {
    const mode = isBrowserMode() ? 'browser' : 'room';
    const active = getActivePlayer();
    const src = lastPlaySource[mode];

    if (src) {
      if (src.kind === 'stack' && src.stacklink) {
        await openStacklink(src.stacklink, src.title, {
          pushHistory: true,
          parentKind: src.parentKind || '',
        });
        scrollToActiveTrack();
        return;
      }
      if (src.kind === 'search' && src.query) {
        el.searchInput.value = src.query;
        el.btnClearSearch.classList.remove('hidden');
        await runGlobalSearch(src.query);
        scrollToActiveTrack();
        return;
      }
      if (src.kind === 'root' && src.viewName) {
        await selectRootView(src.viewName);
        scrollToActiveTrack();
        return;
      }
    }

    // Smart fallback when track was started externally before opening this web page
    if (active.album) {
      const encMime = encodeURIComponent(MIME_FILTER);
      const stack = active.artist
        ? `type0=artist&value0=${encodeURIComponent(active.artist)}&type1=album&value1=${encodeURIComponent(active.album)}&mime=${encMime}`
        : `type0=album&value0=${encodeURIComponent(active.album)}&mime=${encMime}`;
      await openStacklink(stack, active.album, { pushHistory: true });
      scrollToActiveTrack();
      return;
    }

    // Final fallback: open Queue Drawer
    openQueueDrawer();
  }

  async function playStack(stacklink, playPos = 0, label = '') {
    const sourceSnapshot = captureCurrentPlaySource();
    if (isBrowserMode()) {
      lastPlaySource.browser = sourceSnapshot;
      try {
        showToast(label ? `กำลังเปิดใน This Browser: ${label}` : 'กำลังโหลดเพลง…');
        const tracks = await resolveStackToTracks(stacklink);
        if (!tracks.length) {
          showToast('ไม่พบไฟล์เพลงในรายการนี้');
          return;
        }
        browserPlayer.queue = tracks;
        browserPlayer.listSize = tracks.length;
        await browserPlayIndex(Math.min(playPos, tracks.length - 1));
      } catch (err) {
        showToast('เล่นใน This Browser ไม่สำเร็จ: ' + err.message);
      }
      return;
    }

    lastPlaySource.room = sourceSnapshot;
    try {
      const q = `/shared/mediaplay.php?zone=${cfg.zone}&${stacklink}&play_pos=${playPos}`;
      await apiFetchText(q);
      showToast(label ? `กำลังเล่น (Music Room): ${label}` : 'เริ่มเล่นเพลงแล้ว');
      setTimeout(forceRefreshState, 350);
    } catch (err) {
      showToast('สั่งเล่นเพลงไม่สำเร็จ: ' + err.message);
    }
  }

  async function queueStack(stacklink, label = '') {
    if (isBrowserMode()) {
      try {
        const tracks = await resolveStackToTracks(stacklink);
        if (!tracks.length) {
          showToast('ไม่พบไฟล์เพลงในรายการนี้');
          return;
        }
        const wasEmpty = browserPlayer.queue.length === 0;
        browserPlayer.queue.push(...tracks);
        browserPlayer.listSize = browserPlayer.queue.length;
        showToast(label ? `เพิ่มเข้าคิว (This Browser): ${label}` : `เพิ่มเข้าคิว ${tracks.length} เพลงแล้ว`);
        renderPlayerUI();
        if (wasEmpty) browserPlayIndex(0);
      } catch (err) {
        showToast('เพิ่มเข้าคิวไม่สำเร็จ: ' + err.message);
      }
      return;
    }

    try {
      const q = `/shared/mediaplay.php?zone=${cfg.zone}&${stacklink}&action=queue`;
      await apiFetchText(q);
      showToast(label ? `เพิ่มเข้าคิว (Music Room): ${label}` : 'เพิ่มเข้าคิวแล้ว');
      setTimeout(forceRefreshState, 350);
    } catch (err) {
      showToast('เพิ่มเข้าคิวไม่สำเร็จ: ' + err.message);
    }
  }

  async function playNextStack(stacklink, label = '') {
    if (isBrowserMode()) {
      try {
        const tracks = await resolveStackToTracks(stacklink);
        if (!tracks.length) return;
        const insertAt = browserPlayer.position >= 0 ? browserPlayer.position + 1 : 0;
        browserPlayer.queue.splice(insertAt, 0, ...tracks);
        browserPlayer.listSize = browserPlayer.queue.length;
        showToast(label ? `เล่นถัดไป (This Browser): ${label}` : 'เพิ่มเป็นเพลงถัดไปแล้ว');
        renderPlayerUI();
        if (browserPlayer.position < 0) browserPlayIndex(0);
      } catch (err) {
        showToast('เพิ่มคิวถัดไปไม่สำเร็จ: ' + err.message);
      }
      return;
    }

    try {
      const nextPos = Math.max(0, Number(player.position) || 0) + 1;
      const q = `/shared/mediaplay.php?zone=${cfg.zone}&${stacklink}&position=${nextPos}&action=queue`;
      await apiFetchText(q);
      showToast(label ? `เล่นถัดไป (Music Room): ${label}` : 'เพิ่มเป็นเพลงถัดไปแล้ว');
      setTimeout(forceRefreshState, 350);
    } catch (err) {
      showToast('เพิ่มคิวถัดไปไม่สำเร็จ: ' + err.message);
    }
  }

  async function sendTransport(cmd, extra = '') {
    if (isBrowserMode()) {
      const audio = el.browserAudio;
      if (cmd === 'play') {
        if (audio.src) audio.play().catch(() => {});
        else if (browserPlayer.queue.length) browserPlayIndex(Math.max(0, browserPlayer.position));
      } else if (cmd === 'pause') {
        audio.pause();
      } else if (cmd === 'stop') {
        audio.pause();
        audio.currentTime = 0;
        browserPlayer.status = 'stopped';
      } else if (cmd === 'next') {
        browserNext(false);
      } else if (cmd === 'previous') {
        browserPrev();
      } else if (cmd === 'shuffle') {
        browserPlayer.shuffle = !browserPlayer.shuffle;
      } else if (cmd === 'repeat_toggle') {
        browserPlayer.repeat = (browserPlayer.repeat + 1) % 3;
      } else if (cmd === 'mute_toggle') {
        browserPlayer.muted = !browserPlayer.muted;
        audio.muted = browserPlayer.muted;
      } else if (cmd === 'seek') {
        const m = extra.match(/seconds=(\d+)/);
        if (m && Number.isFinite(audio.duration)) {
          audio.currentTime = Math.min(audio.duration, Number(m[1]));
          browserPlayer.elapsed = audio.currentTime;
        }
      } else if (cmd === 'volume') {
        const m = extra.match(/volume=(\d+)/);
        if (m) {
          browserPlayer.volume = Math.max(0, Math.min(100, Number(m[1])));
          audio.volume = browserPlayer.volume / 100;
        }
      }
      renderPlayerUI();
      return;
    }

    try {
      const q = `/shared/mediatransport.php?zone=${cfg.zone}&cmd=${encodeURIComponent(cmd)}${extra}`;
      await apiFetchText(q);
      setTimeout(forceRefreshState, 250);
    } catch (err) {
      showToast('ส่งคำสั่งไม่สำเร็จ: ' + err.message);
    }
  }

  async function jumpQueue(position) {
    if (isBrowserMode()) {
      browserPlayIndex(position);
      return;
    }
    try {
      const dj = encodeURIComponent(`/jump?zone=${cfg.zone}&position=${position}`);
      await apiFetchText(`/m2/php/query_service.php?service=djdaemon&query=${dj}`);
      setTimeout(() => {
        forceRefreshState();
        loadQueue();
      }, 300);
    } catch (err) {
      showToast('ข้ามเพลงในคิวไม่สำเร็จ: ' + err.message);
    }
  }

  async function removeQueueItem(position) {
    if (isBrowserMode()) {
      if (position < 0 || position >= browserPlayer.queue.length) return;
      browserPlayer.queue.splice(position, 1);
      browserPlayer.listSize = browserPlayer.queue.length;
      if (position === browserPlayer.position) {
        if (browserPlayer.queue.length > 0) {
          browserPlayIndex(Math.min(position, browserPlayer.queue.length - 1));
        } else {
          el.browserAudio.pause();
          el.browserAudio.removeAttribute('src');
          browserPlayer.position = -1;
          browserPlayer.status = 'stopped';
          browserPlayer.title = '';
          renderPlayerUI();
        }
      } else if (position < browserPlayer.position) {
        browserPlayer.position -= 1;
      }
      loadQueue();
      return;
    }
    try {
      const dj = encodeURIComponent(`/remove_media_at?zone=${cfg.zone}&position=${position}`);
      await apiFetchText(`/m2/php/query_service.php?service=djdaemon&query=${dj}`);
      setTimeout(() => {
        forceRefreshState();
        loadQueue();
      }, 300);
    } catch (err) {
      showToast('ลบเพลงจากคิวไม่สำเร็จ: ' + err.message);
    }
  }

  async function clearAllQueue() {
    if (isBrowserMode()) {
      el.browserAudio.pause();
      el.browserAudio.removeAttribute('src');
      browserPlayer.queue = [];
      browserPlayer.position = -1;
      browserPlayer.listSize = 0;
      browserPlayer.status = 'stopped';
      browserPlayer.title = '';
      browserPlayer.artist = '';
      browserPlayer.album = '';
      browserPlayer.mediaId = '';
      browserPlayer.elapsed = 0;
      browserPlayer.total = 0;
      renderPlayerUI();
      loadQueue();
      showToast('ล้างคิวเพลง (This Browser) ทั้งหมดแล้ว');
      return;
    }

    // Music Room: stop playback and remove all items tail-first via djdaemon /remove_media_at
    try {
      showToast('กำลังล้างคิวเพลง Music Room…');
      await apiFetchText(`/shared/mediatransport.php?zone=${cfg.zone}&cmd=stop`).catch(() => {});

      let safetyLoops = 0;
      let totalRemoved = 0;
      while (safetyLoops < 5) {
        safetyLoops++;
        const xml = await apiFetchText(
          `/shared/mediabrowser.php?centerwidth=1000&type0=nowplaying&value0=${cfg.zone}&offset=0&window=200&force_list=true`
        );
        const parsed = parseBrowseXml(xml);
        const n = parsed.rows.length;
        if (n === 0) break;

        for (let pos = n - 1; pos >= 0; pos--) {
          const dj = encodeURIComponent(`/remove_media_at?zone=${cfg.zone}&position=${pos}`);
          await apiFetchText(`/m2/php/query_service.php?service=djdaemon&query=${dj}`);
          totalRemoved++;
        }
        if (parsed.count <= n) break;
      }

      player.listSize = 0;
      player.status = 'stopped';
      forceRefreshState();
      loadQueue();
      showToast(totalRemoved ? `ล้างคิวเพลงทั้งหมดแล้ว (${totalRemoved} เพลง)` : 'คิวเพลงว่างอยู่แล้ว');
    } catch (err) {
      showToast('ล้างคิวเพลงไม่สำเร็จ: ' + err.message);
      loadQueue();
    }
  }

  // --- Real-time xmlstate.php Polling ---
  function applyXmlState(xmlText) {
    const doc = parseXmlDoc(xmlText);
    const root = doc.querySelector('XMLSTATE');
    if (!root) return;

    const nextEpoch = root.getAttribute('LAST_EPOCH') || root.getAttribute('CURRENT_EPOCH');
    if (nextEpoch) {
      lastEpoch = nextEpoch;
    }

    // 1) Parse <zonestatus zone="N">
    const zs = doc.querySelector(`zonestatus[zone="${cfg.zone}"]`) || doc.querySelector('zonestatus');
    if (zs) {
      const statusMap = {};
      for (const s of zs.querySelectorAll(':scope > status')) {
        statusMap[s.getAttribute('key')] = s.getAttribute('value');
      }
      if (statusMap.status) player.status = statusMap.status.toLowerCase();
      if (statusMap.repeat !== undefined) player.repeat = Number(statusMap.repeat) || 0;
      if (statusMap.shuffle !== undefined) player.shuffle = statusMap.shuffle.toLowerCase() === 'true';
      if (statusMap.position !== undefined) player.position = Number(statusMap.position) || 0;
      if (statusMap.list_size !== undefined) player.listSize = Number(statusMap.list_size) || 0;
      if (statusMap.media_progress !== undefined && !isSeeking) {
        player.elapsed = Number(statusMap.media_progress) || 0;
      }

      const media = zs.querySelector('current_media > media');
      if (media) {
        player.mediaId = media.getAttribute('id') || '';
        player.artUrl = media.getAttribute('art_url') || (player.mediaId ? `/shared/mediaart.php?type0=id&value0=${player.mediaId}` : '');
        const attrs = {};
        for (const a of media.querySelectorAll('attribute')) {
          const k = a.getAttribute('key');
          const v = a.getAttribute('value') || '';
          if (k && (!attrs[k] || k !== 'mime')) {
            attrs[k] = v;
          }
        }
        if (attrs.title !== undefined) player.title = fixMojibake(attrs.title);
        if (attrs.artist !== undefined) player.artist = fixMojibake(attrs.artist);
        if (attrs.album !== undefined) player.album = fixMojibake(attrs.album);
        if (attrs.genre !== undefined) player.genre = fixMojibake(attrs.genre);
        if (attrs.mime !== undefined) player.mime = attrs.mime;
        if (attrs.sample_string !== undefined) player.sampleString = attrs.sample_string;
        if (attrs.duration) player.total = Number(attrs.duration) || 0;
      }
    }

    // 2) Merge incremental <GUI><PLAYER> tags (never overwrite clean UTF-8 metadata from zonestatus/mediamanager)
    const imgPath = doc.querySelector('PATH[MODE="player"][WHICH="current"][SIZE="large"]');
    if (imgPath && imgPath.textContent.trim()) {
      const pTxt = imgPath.textContent.trim();
      player.artUrl = pTxt;
      const idMatch = pTxt.match(/value0=(\d+)/);
      if (idMatch && idMatch[1] && idMatch[1] !== '-1') {
        player.mediaId = idMatch[1];
      }
    }

    const hasZonestatusMedia = Boolean(zs && zs.querySelector('current_media > media'));
    const hasAuthoritativeMeta = Boolean(player.mediaId && roomMetaCache.get(String(player.mediaId)));

    const textOf = (sel) => {
      const n = doc.querySelector(sel);
      return n ? fixMojibake(n.textContent.trim()) : null;
    };
    const curSong = textOf('GUI PLAYER CURSONG');
    const curArtist = textOf('GUI PLAYER CURARTIST');
    const curAlbum = textOf('GUI PLAYER CURALBUM');
    const fileFormat = textOf('GUI PLAYER FILE_FORMAT');
    const totalTime = textOf('GUI PLAYER TIME[TYPE="total"]');
    const elapsedTime = textOf('GUI PLAYER TIME[TYPE="elapsed"]');
    const totalTracks = textOf('GUI PLAYER TOTALTRACKS');

    if (!hasZonestatusMedia && !hasAuthoritativeMeta) {
      if (curSong !== null) player.title = curSong;
      if (curArtist !== null) player.artist = curArtist;
      if (curAlbum !== null) player.album = curAlbum;
    }
    if (fileFormat !== null && fileFormat) player.mime = fileFormat;
    if (totalTime !== null) player.total = Number(totalTime) || 0;
    if (elapsedTime !== null && !isSeeking) player.elapsed = Number(elapsedTime) || 0;
    if (totalTracks !== null) player.listSize = Number(totalTracks) || 0;

    const playEl = doc.querySelector('GUI PLAYER PLAY');
    if (playEl) {
      const st = (playEl.getAttribute('STATE') || '').toLowerCase();
      if (st === 'play' || st === 'playing') player.status = 'playing';
      else if (st === 'pause' || st === 'paused') player.status = 'paused';
      else if (st === 'stop' || st === 'stopped') player.status = 'stopped';
    }
    const shufEl = doc.querySelector('GUI PLAYER SHUFFLE');
    if (shufEl) player.shuffle = shufEl.getAttribute('STATE') === '1';
    const repEl = doc.querySelector('GUI PLAYER REPEAT');
    if (repEl) player.repeat = Number(repEl.getAttribute('STATE') || 0);

    // Ensure authoritative UTF-8 Thai/Unicode metadata from mediamanager for the current mediaId
    if (player.mediaId && player.mediaId !== '-1') {
      ensureCleanRoomMetadata(player.mediaId);
    }

    // 3) Volume & events
    const volEl = doc.querySelector('STATUS VOLLVL');
    if (volEl && !isVolDragging) {
      const v = Number(volEl.textContent.trim());
      if (!Number.isNaN(v)) player.volume = v;
    }

    const msgZone = doc.querySelector(`message[zone="${cfg.zone}"]`) || doc.querySelector('message');
    if (msgZone) {
      for (const ev of msgZone.querySelectorAll('event')) {
        const type = ev.getAttribute('type');
        const data = ev.querySelector('data');
        if (type === 'changedVolume' && data && !isVolDragging) {
          const lvl = Number(data.getAttribute('level'));
          if (!Number.isNaN(lvl)) player.volume = lvl;
          const m = data.getAttribute('mute');
          if (m !== null) player.muted = m === 'true';
        } else if (type === 'changedPlayerState' && data) {
          const st = (data.getAttribute('state') || '').toLowerCase();
          if (st.includes('play')) player.status = 'playing';
          else if (st.includes('pause')) player.status = 'paused';
          else if (st.includes('stop')) player.status = 'stopped';
        } else if (type === 'movedPlayhead' && data && !isSeeking) {
          const t = Number(data.getAttribute('time'));
          if (!Number.isNaN(t)) player.elapsed = t;
        } else if (type === 'changedNowPlayingItem' && data) {
          const idx = Number(data.getAttribute('index'));
          if (!Number.isNaN(idx)) player.position = idx;
        } else if (type === 'changedQueue') {
          if (!el.queueDrawer.classList.contains('hidden')) {
            loadQueue();
          }
        }
      }
    }

    renderPlayerUI();
  }

  function renderPlayerUI() {
    const active = getActivePlayer();
    const browserMode = isBrowserMode();
    const isPlaying = active.status === 'playing';
    el.iconPlay.classList.toggle('hidden', isPlaying);
    el.iconPause.classList.toggle('hidden', !isPlaying);
    el.mIconPlay.classList.toggle('hidden', isPlaying);
    el.mIconPause.classList.toggle('hidden', !isPlaying);

    const hasSong = Boolean(active.title && active.title !== 'End of Playlist');
    el.npTitle.textContent = hasSong ? active.title : (browserMode ? 'This Browser — พร้อมเล่น' : 'ไม่ได้เล่นเพลง');
    const subParts = [active.artist, active.album].filter(Boolean);
    el.npSub.textContent = hasSong
      ? (subParts.join(' · ') || (browserMode ? 'This Browser' : 'ReQuest Audio1'))
      : (browserMode ? 'เลือกเพลงเพื่อฟังบนเครื่องนี้โดยไม่รบกวนห้องเพลง' : 'เลือกเพลงจากคลังด้านบนเพื่อเริ่มเล่น');

    el.modalTitle.textContent = el.npTitle.textContent;
    el.modalArtist.textContent = active.artist || '—';
    el.modalAlbum.textContent = active.album || '—';

    // Audiophile Signal Path badge
    const baseSig = hasSong ? formatSignalPath(active.mime, active.sampleString) : '';
    const sig = browserMode ? (baseSig ? `This Browser · ${baseSig}` : hasSong ? 'This Browser' : '') : baseSig;
    el.npSignal.textContent = sig;
    el.npSignal.classList.toggle('hidden', !sig);
    el.npSignal.classList.toggle('browser-mode', browserMode);
    el.modalSignal.textContent = sig;
    el.modalSignal.classList.toggle('hidden', !sig);
    el.modalSignal.classList.toggle('browser-mode', browserMode);

    // Art
    const smallArt = hasSong ? buildArtUrl(active.artUrl, 160) : '';
    const bigArt = hasSong ? buildArtUrl(active.artUrl, 400) : '';
    updateImageWithFallback(el.npArt, el.npArtFallback, smallArt);
    updateImageWithFallback(el.modalArt, el.modalArtFallback, bigArt);

    // Time & Seek
    const total = Math.max(0, Math.floor(active.total));
    const elapsed = Math.min(total || 99999, Math.max(0, Math.floor(active.elapsed)));
    el.npElapsed.textContent = formatTime(elapsed);
    el.npTotal.textContent = formatTime(total);
    el.modalElapsed.textContent = formatTime(elapsed);
    el.modalTotal.textContent = formatTime(total);

    if (!isSeeking) {
      const pct = total > 0 ? Math.round((elapsed / total) * 1000) : 0;
      el.seekSlider.max = 1000;
      el.seekSlider.value = pct;
      el.modalSeek.max = 1000;
      el.modalSeek.value = pct;
    }

    // Shuffle / Repeat
    el.btnShuffle.classList.toggle('active', active.shuffle);
    el.mBtnShuffle.classList.toggle('active', active.shuffle);
    el.btnRepeat.classList.toggle('active', active.repeat > 0);
    el.mBtnRepeat.classList.toggle('active', active.repeat > 0);

    // Volume & Mute
    if (!isVolDragging) {
      el.volSlider.value = active.volume;
      el.modalVol.value = active.volume;
      el.volValue.textContent = active.volume;
      el.modalVolVal.textContent = active.volume;
    }
    el.iconVol.classList.toggle('hidden', active.muted || active.volume === 0);
    el.iconMute.classList.toggle('hidden', !(active.muted || active.volume === 0));

    // Queue badge & live playing indicator lights across all visible track lists
    el.sideQueueBadge.textContent = String(active.listSize || 0);
    const hasFileInfoTarget = Boolean(hasSong || (active.mediaId && active.mediaId !== '-1'));
    if (el.btnFileInfoBar) el.btnFileInfoBar.classList.toggle('is-disabled', !hasFileInfoTarget);
    if (el.btnFileInfoModal) el.btnFileInfoModal.classList.toggle('is-disabled', !hasFileInfoTarget);
    syncActiveTrackIndicators();
  }

  function updateImageWithFallback(imgEl, fallbackEl, src) {
    if (!src) {
      imgEl.removeAttribute('src');
      imgEl.classList.add('hidden');
      fallbackEl.classList.remove('hidden');
      return;
    }
    if (imgEl.dataset.lastSrc === src) return;
    imgEl.dataset.lastSrc = src;
    imgEl.onload = () => {
      imgEl.classList.remove('hidden');
      fallbackEl.classList.add('hidden');
    };
    imgEl.onerror = () => {
      imgEl.classList.add('hidden');
      fallbackEl.classList.remove('hidden');
    };
    imgEl.src = src;
  }

  async function pollLoop() {
    if (pollAbort) pollAbort.abort();
    pollAbort = new AbortController();
    const waitSec = lastEpoch === '0' ? 0 : 12;

    try {
      const xml = await apiFetchText(
        `/services/ARQService/xmlstate.php?epoch=${encodeURIComponent(lastEpoch)}&categories=player,status&wait=${waitSec}`,
        { signal: pollAbort.signal }
      );
      setConnStatus('online', 'Connected · Audio1');
      applyXmlState(xml);
      pollTimer = setTimeout(pollLoop, 400);
    } catch (err) {
      if (err.name === 'AbortError') return;
      setConnStatus('error', 'Reconnecting…');
      pollTimer = setTimeout(pollLoop, 3000);
    }
  }

  function forceRefreshState() {
    if (pollTimer) clearTimeout(pollTimer);
    if (pollAbort) pollAbort.abort();
    lastEpoch = '0';
    pollLoop();
  }

  // Tick local elapsed seconds smoothly while playing in Music Room mode + AI Taste observer
  setInterval(() => {
    if (!isBrowserMode() && player.status === 'playing' && !isSeeking && player.total > 0) {
      if (player.elapsed < player.total) {
        player.elapsed += 1;
        renderPlayerUI();
      }
    }
    observeActivePlayback();
  }, 1000);

  // --- Thai / UTF-8 Search & Alphabet Helpers ---
  const THAI_CONSONANTS = [
    'ก','ข','ค','ฆ','ง','จ','ฉ','ช','ซ','ฌ','ญ','ฎ','ฏ','ฐ','ฑ','ฒ','ณ',
    'ด','ต','ถ','ท','ธ','น','บ','ป','ผ','ฝ','พ','ฟ','ภ','ม','ย','ร','ล','ว',
    'ศ','ษ','ส','ห','ฬ','อ','ฮ',
  ];
  let alphaScriptMode = 'en'; // 'en' (A-Z) | 'th' (ก-ฮ)
  let adminAlphaScriptMode = 'en';
  let utf8TrackCache = { key: '', rows: [] };

  function hasNonAscii(str) {
    return /[^\x00-\x7F]/.test(String(str || ''));
  }

  function escapeReQuestRegex(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\/']/g, '\\$&');
  }

  function parseDurationSeconds(durStr) {
    const parts = String(durStr || '').split(':').map((n) => Number(n) || 0);
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return parts[0] || 0;
  }

  function sortTrackRowsLocal(rows, sortCol, sortDir) {
    const mult = sortDir === 'desc' ? -1 : 1;
    return [...rows].sort((a, b) => {
      if (sortCol === 'duration') {
        return (parseDurationSeconds(a.cols.duration?.display) - parseDurationSeconds(b.cols.duration?.display)) * mult;
      }
      if (sortCol === 'track') {
        return ((Number(a.cols.track?.display) || 0) - (Number(b.cols.track?.display) || 0)) * mult;
      }
      const field = ['title', 'artist', 'album'].includes(sortCol) ? sortCol : 'title';
      const va = a.cols[field]?.display || '';
      const vb = b.cols[field]?.display || '';
      return va.localeCompare(vb, 'th', { sensitivity: 'base' }) * mult;
    });
  }

  async function resolveUtf8Tracks(query, { maxTitles = 24, maxArtists = 6, maxAlbums = 6, prefixField = '' } = {}) {
    const cacheKey = `${prefixField}|${query}|${maxTitles}|${maxArtists}|${maxAlbums}`;
    if (utf8TrackCache.key === cacheKey) {
      return utf8TrackCache.rows;
    }

    const encMime = encodeURIComponent(MIME_FILTER);
    const esc = escapeReQuestRegex(query);
    const pat = prefixField ? `^${esc}.*` : `.*${esc}.*`;

    const fetchXml = (u) => apiFetchText(u).catch(() => '');

    let titleRows = [];
    let artistRows = [];
    let albumRows = [];

    if (prefixField) {
      const targetType = prefixField === 'artist' ? 'artist' : prefixField === 'album' ? 'album' : 'title';
      const xml = await fetchXml(
        `/shared/mediabrowser.php?centerwidth=1000&type0=${targetType}&filter=${encodeURIComponent(`:${targetType}~'/${pat}/'`)}&offset=0&window=30&mime=${encMime}&force_list=true`
      );
      const parsed = xml ? parseBrowseXml(xml) : { rows: [] };
      if (targetType === 'artist') artistRows = parsed.rows.slice(0, 12);
      else if (targetType === 'album') albumRows = parsed.rows.slice(0, 12);
      else titleRows = parsed.rows.slice(0, 30);
    } else {
      const [tXml, aXml, alXml] = await Promise.all([
        fetchXml(`/shared/mediabrowser.php?centerwidth=1000&type0=title&filter=${encodeURIComponent(`:title~'/${pat}/'`)}&offset=0&window=${maxTitles}&mime=${encMime}&force_list=true`),
        fetchXml(`/shared/mediabrowser.php?centerwidth=1000&type0=artist&filter=${encodeURIComponent(`:artist~'/${pat}/'`)}&offset=0&window=${maxArtists}&mime=${encMime}&force_list=true`),
        fetchXml(`/shared/mediabrowser.php?centerwidth=1000&type0=album&filter=${encodeURIComponent(`:album~'/${pat}/'`)}&offset=0&window=${maxAlbums}&mime=${encMime}&force_list=true`),
      ]);
      titleRows = tXml ? parseBrowseXml(tXml).rows : [];
      artistRows = aXml ? parseBrowseXml(aXml).rows : [];
      albumRows = alXml ? parseBrowseXml(alXml).rows : [];
    }

    // Drill down into matched titles, artists, and albums to get exact individual track rows (media_id)
    const drillUrls = [];
    for (const r of titleRows) {
      const link = r.cols.numtrack?.value || (r.stacklink ? `${r.stacklink}&type1=id` : '');
      if (link) drillUrls.push(`/shared/mediabrowser.php?centerwidth=1000&${link}&offset=0&window=50&force_list=true`);
    }
    for (const r of artistRows) {
      const link = r.cols.numtrack?.value || (r.stacklink ? `${r.stacklink}&type1=id` : '');
      if (link) drillUrls.push(`/shared/mediabrowser.php?centerwidth=1000&${link}&offset=0&window=80&force_list=true`);
    }
    for (const r of albumRows) {
      if (r.stacklink) drillUrls.push(`/shared/mediabrowser.php?centerwidth=1000&${r.stacklink}&type1=id&offset=0&window=80&force_list=true`);
    }

    // Fetch in small parallel batches to stay gentle on Audio1
    const byId = new Map();
    const batchSize = 8;
    for (let i = 0; i < drillUrls.length; i += batchSize) {
      const batch = drillUrls.slice(i, i + batchSize);
      const xmls = await Promise.all(batch.map(fetchXml));
      for (const x of xmls) {
        if (!x) continue;
        const p = parseBrowseXml(x);
        for (const row of p.rows) {
          if (row.media_id && !byId.has(row.media_id)) {
            byId.set(row.media_id, row);
          }
        }
      }
    }

    const resolved = Array.from(byId.values());
    utf8TrackCache = { key: cacheKey, rows: resolved };
    return resolved;
  }

  // --- Browse URL Builders ---
  function buildBrowseQuery({ type0, sort, offset = 0, windowSize = PAGE_SIZE_GRID, alpha = '', extra = '' }) {
    let effType0 = type0;
    let effSort = sort;
    const isThaiAlpha = alpha && alpha.startsWith('th:');
    const thaiChar = isThaiAlpha ? alpha.slice(3) : '';

    // type0=id does not support UTF-8 regex filters; switch to type0=title when browsing Thai consonants on tracks
    if (isThaiAlpha && effType0 === 'id') {
      effType0 = 'title';
      effSort = 'title';
    }

    const params = [
      'centerwidth=1000',
      `type0=${encodeURIComponent(effType0)}`,
      `offset=${offset}`,
      `window=${windowSize}`,
      `mime=${encodeURIComponent(MIME_FILTER)}`,
      'force_list=true',
    ];
    if (effSort) {
      params.push(`sort=${encodeURIComponent(effSort)}`);
    }
    if (alpha) {
      if (isThaiAlpha) {
        if (effType0 !== 'playlists') {
          let field = effType0 === 'home' ? (effSort === 'album' ? 'album' : 'artist') : effType0;
          if (effSort) {
            const baseSort = effSort.split(':')[0];
            if (baseSort && baseSort !== 'added_date' && baseSort !== 'last_played') {
              field = baseSort;
            }
          }
          const fExpr = `:${field}~'/^${escapeReQuestRegex(thaiChar)}.*/'`;
          params.push(`filter=${encodeURIComponent(fExpr)}`);
        }
      } else if (effType0 === 'playlists') {
        params.push(`filter=${encodeURIComponent(alpha)}`);
      } else {
        let sortField = effType0 === 'home' ? (effSort === 'album' ? 'album' : 'artist') : effType0 === 'id' ? 'title' : effType0;
        if (effSort) {
          const baseSort = effSort.split(':')[0];
          if (baseSort && baseSort !== 'added_date' && baseSort !== 'last_played') {
            sortField = baseSort;
          }
        }
        const fExpr = `:${sortField}.sort~'/${alpha}.*/'`;
        params.push(`filter=${encodeURIComponent(fExpr)}`);
      }
    }
    if (extra) params.push(extra);
    return `/shared/mediabrowser.php?${params.join('&')}`;
  }

  // --- Navigation & Root Views + Universal Sorting ---
  const VIEW_SORT_OPTIONS = {
    albums: [
      ['artist:asc', 'ศิลปิน (A → Z)'],
      ['artist:desc', 'ศิลปิน (Z → A)'],
      ['album:asc', 'ชื่ออัลบั้ม (A → Z)'],
      ['album:desc', 'ชื่ออัลบั้ม (Z → A)'],
      ['added_date:desc', 'เพิ่มล่าสุด'],
      ['last_played:desc', 'เล่นล่าสุด'],
    ],
    recent_added: [
      ['added_date:desc', 'เพิ่มล่าสุด'],
      ['album:asc', 'ชื่ออัลบั้ม (A → Z)'],
      ['album:desc', 'ชื่ออัลบั้ม (Z → A)'],
      ['artist:asc', 'ศิลปิน (A → Z)'],
      ['artist:desc', 'ศิลปิน (Z → A)'],
    ],
    recent_played: [
      ['last_played:desc', 'เล่นล่าสุด'],
      ['album:asc', 'ชื่ออัลบั้ม (A → Z)'],
      ['album:desc', 'ชื่ออัลบั้ม (Z → A)'],
      ['artist:asc', 'ศิลปิน (A → Z)'],
      ['artist:desc', 'ศิลปิน (Z → A)'],
    ],
    artists: [
      ['artist:asc', 'ศิลปิน (A → Z)'],
      ['artist:desc', 'ศิลปิน (Z → A)'],
      ['local:numalbum:desc', 'จำนวนอัลบั้ม (มาก → น้อย)'],
      ['local:numtrack:desc', 'จำนวนเพลง (มาก → น้อย)'],
      ['local:duration:desc', 'เวลารวม (มาก → น้อย)'],
    ],
    tracks: [
      ['title:asc', 'ชื่อเพลง (A → Z)'],
      ['title:desc', 'ชื่อเพลง (Z → A)'],
      ['artist:asc', 'ศิลปิน (A → Z)'],
      ['artist:desc', 'ศิลปิน (Z → A)'],
      ['album:asc', 'อัลบั้ม (A → Z)'],
      ['album:desc', 'อัลบั้ม (Z → A)'],
      ['added_date:desc', 'เพิ่มล่าสุด'],
      ['last_played:desc', 'เล่นล่าสุด'],
      ['duration:desc', 'ความยาว (มาก → น้อย)'],
      ['duration:asc', 'ความยาว (น้อย → มาก)'],
    ],
    playlists: [
      ['local:default', 'ลำดับเดิม'],
      ['local:playlist:asc', 'ชื่อเพลย์ลิสต์ (A → Z)'],
      ['local:playlist:desc', 'ชื่อเพลย์ลิสต์ (Z → A)'],
      ['local:count:desc', 'จำนวนเพลง (มาก → น้อย)'],
      ['local:count:asc', 'จำนวนเพลง (น้อย → มาก)'],
      ['local:duration:desc', 'เวลารวม (มาก → น้อย)'],
    ],
    genres: [
      ['genre:asc', 'แนวเพลง (A → Z)'],
      ['genre:desc', 'แนวเพลง (Z → A)'],
      ['local:numalbum:desc', 'จำนวนอัลบั้ม (มาก → น้อย)'],
      ['local:numtrack:desc', 'จำนวนเพลง (มาก → น้อย)'],
      ['local:duration:desc', 'เวลารวม (มาก → น้อย)'],
    ],
    drilldown: [
      ['local:default', 'ค่าเริ่มต้น'],
      ['local:name:asc', 'ชื่อ (A → Z)'],
      ['local:name:desc', 'ชื่อ (Z → A)'],
      ['local:numtrack:desc', 'จำนวนเพลง (มาก → น้อย)'],
      ['local:duration:desc', 'เวลารวม (มาก → น้อย)'],
    ],
  };

  function populateSortSelect(viewKey, activeVal) {
    const opts = VIEW_SORT_OPTIONS[viewKey];
    if (!opts || opts.length === 0) {
      el.sortSelect.classList.add('hidden');
      return '';
    }
    el.sortSelect.classList.remove('hidden');
    el.sortSelect.innerHTML = opts
      .map(([v, label]) => `<option value="${escHtml(v)}">${escHtml(label)}</option>`)
      .join('');
    const chosen = opts.some(([v]) => v === activeVal) ? activeVal : opts[0][0];
    el.sortSelect.value = chosen;
    viewSortState[viewKey] = chosen;
    return chosen;
  }

  function sortGenericRows(rows, sortVal) {
    if (!sortVal || !sortVal.startsWith('local:') || sortVal === 'local:default') {
      return rows;
    }
    const [, field, dir] = sortVal.split(':');
    const mult = dir === 'desc' ? -1 : 1;
    return [...rows].sort((a, b) => {
      if (field === 'duration') {
        return (parseDurationSeconds(a.cols.duration?.display) - parseDurationSeconds(b.cols.duration?.display)) * mult;
      }
      if (field === 'numalbum' || field === 'numtrack' || field === 'count') {
        const na = Number(a.cols[field]?.display || 0);
        const nb = Number(b.cols[field]?.display || 0);
        return (na - nb) * mult;
      }
      const getName = (r) =>
        r.cols[field]?.display ||
        r.cols.album?.display ||
        r.cols.title?.display ||
        r.cols.artist?.display ||
        r.cols.playlist?.display ||
        r.cols.genre?.display ||
        '';
      return getName(a).localeCompare(getName(b), 'th', { sensitivity: 'base' }) * mult;
    });
  }

  const VIEW_META = {
    home: { title: 'หน้าหลัก', isHome: true },
    albums: { title: 'อัลบั้ม', type0: 'home', windowSize: PAGE_SIZE_GRID, hasSort: true, hasAlpha: true },
    recent_added: { title: 'เพิ่มล่าสุด', type0: 'home', sort: 'added_date:desc', windowSize: PAGE_SIZE_GRID, hasSort: true, hasAlpha: false },
    recent_played: { title: 'เล่นล่าสุด', type0: 'home', sort: 'last_played:desc', windowSize: PAGE_SIZE_GRID, hasSort: true, hasAlpha: false },
    artists: { title: 'ศิลปิน', type0: 'artist', sort: 'artist:asc', windowSize: PAGE_SIZE_LIST, hasSort: true, hasAlpha: true },
    tracks: { title: 'เพลงทั้งหมด', type0: 'id', sort: 'title:asc', windowSize: PAGE_SIZE_LIST, hasSort: true, hasAlpha: true },
    playlists: { title: 'เพลย์ลิสต์', type0: 'playlists', sort: '', windowSize: 200, hasSort: true, hasAlpha: true },
    genres: { title: 'แนวเพลง', type0: 'genre', sort: 'genre:asc', windowSize: PAGE_SIZE_LIST, hasSort: true, hasAlpha: true },
    upload: { title: 'นำเข้าเพลง (HTML5)', isAdmin: true },
    all_tracks: { title: 'เพลงทั้งหมด (แก้ไข & จัดเรียง)', isAdmin: true },
    system: { title: 'สถานะระบบ & พื้นที่จัดเก็บ', isAdmin: true },
    tasks: { title: 'สแกนคลังเพลง & งานระบบ', isAdmin: true },
  };

  function updateNavHighlight(viewName) {
    document.querySelectorAll('.nav-item[data-view], .mnav-item[data-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });
  }

  function showLoading(msg = 'กำลังโหลดคลังเพลง…') {
    el.loadMoreWrap.classList.add('hidden');
    el.contentRoot.innerHTML = `
      <div class="state-box">
        <div class="spinner"></div>
        <div>${escHtml(msg)}</div>
      </div>
    `;
  }

  function showError(msg) {
    el.loadMoreWrap.classList.add('hidden');
    el.contentRoot.innerHTML = `
      <div class="state-box">
        <h3>ไม่สามารถเชื่อมต่อเครื่องเล่นเพลงได้</h3>
        <p>${escHtml(msg)}</p>
        <div style="margin-top:14px;">
          <button class="btn-secondary" id="btnRetryView">ลองใหม่อีกครั้ง</button>
        </div>
      </div>
    `;
    const retry = $('btnRetryView');
    if (retry) retry.onclick = () => selectRootView(currentRootView);
  }

  function renderAlphaBar(filters, activeVal) {
    if ((!filters || filters.length === 0) && alphaScriptMode === 'en') {
      el.alphaBar.classList.add('hidden');
      return;
    }
    el.alphaBar.classList.remove('hidden');

    const items =
      alphaScriptMode === 'th'
        ? [{ value: '', display: 'ทั้งหมด' }, ...THAI_CONSONANTS.map((ch) => ({ value: `th:${ch}`, display: ch }))]
        : filters;

    const toggleLabel = alphaScriptMode === 'th' ? 'A–Z' : 'ก–ฮ';

    el.alphaBar.innerHTML =
      `<button class="alpha-mode-btn" id="btnToggleAlphaScript" title="สลับแถบตัวอักษร A–Z / ก–ฮ">${toggleLabel}</button><span class="alpha-sep"></span>` +
      items
        .map(
          (f) => `
          <button class="alpha-pill ${f.value === activeVal ? 'active' : ''}" data-val="${escHtml(f.value)}">
            ${escHtml(f.display)}
          </button>`
        )
        .join('');

    const toggleBtn = $('btnToggleAlphaScript');
    if (toggleBtn) {
      toggleBtn.onclick = () => {
        alphaScriptMode = alphaScriptMode === 'en' ? 'th' : 'en';
        renderAlphaBar(currentAlphaFilters, currentAlpha);
      };
    }

    el.alphaBar.querySelectorAll('.alpha-pill').forEach((btn) => {
      btn.onclick = () => {
        currentAlpha = btn.dataset.val;
        loadRootViewData(currentRootView, false);
      };
    });
  }

  async function selectRootView(viewName) {
    currentRootView = viewName;
    currentAlpha = '';
    currentSearchQuery = '';
    el.searchInput.value = '';
    el.btnClearSearch.classList.add('hidden');
    navStack = [];
    plViewState.active = false;
    updateNavHighlight(viewName);
    el.btnBack.classList.add('hidden');

    const meta = VIEW_META[viewName] || VIEW_META.home;
    el.viewTitle.textContent = meta.title;
    el.viewCount.textContent = '';
    el.viewModeSwitch.classList.toggle('hidden', Boolean(meta.isAdmin || meta.isHome));

    if (meta.hasSort && !meta.isAdmin && !meta.isHome) {
      currentSort = populateSortSelect(viewName, viewSortState[viewName]);
    } else {
      el.sortSelect.classList.add('hidden');
    }

    el.contentScroll.scrollTop = 0;
    lastBrowseRender = null;

    if (meta.isHome) {
      el.alphaBar.classList.add('hidden');
      el.loadMoreWrap.classList.add('hidden');
      activePageState = null;
      await renderHomeView();
      return;
    }

    if (meta.isAdmin) {
      el.alphaBar.classList.add('hidden');
      el.loadMoreWrap.classList.add('hidden');
      activePageState = null;
      if (viewName === 'upload') renderUploadView();
      else if (viewName === 'all_tracks') renderAllTracksAdminView();
      else if (viewName === 'system') await loadSystemView();
      else if (viewName === 'tasks') await loadTasksView();
      return;
    }

    await loadRootViewData(viewName, false);
  }

  async function loadRootViewData(viewName, append = false) {
    const seq = ++loadSeq;
    const meta = VIEW_META[viewName] || VIEW_META.albums;
    const sortChoice = viewSortState[viewName] || currentSort || meta.sort || '';
    const isLocalSort = sortChoice.startsWith('local:');
    const serverSort = isLocalSort ? (meta.sort || '') : sortChoice;
    const offset = append && activePageState ? activePageState.nextOffset : 0;

    if (!append) showLoading();

    try {
      const url = buildBrowseQuery({
        type0: meta.type0,
        sort: serverSort,
        offset,
        windowSize: meta.windowSize,
        alpha: currentAlpha,
      });
      const xml = await apiFetchText(url);
      if (seq !== loadSeq) return;

      const parsed = parseBrowseXml(xml);

      // Client-side Thai prefix filter for playlists (since server returns all 148 playlists)
      if (meta.type0 === 'playlists' && currentAlpha.startsWith('th:')) {
        const ch = currentAlpha.slice(3);
        const filteredRows = parsed.rows.filter((r) => (r.cols.playlist?.display || '').trim().startsWith(ch));
        parsed.rows = filteredRows;
        parsed.count = filteredRows.length;
      }

      if (isLocalSort) {
        parsed.rows = sortGenericRows(parsed.rows, sortChoice);
      }

      el.viewCount.textContent = parsed.count ? `${parsed.count.toLocaleString()} รายการ` : '';

      if (meta.hasAlpha && !append) {
        if (parsed.filters.length) currentAlphaFilters = parsed.filters;
        renderAlphaBar(currentAlphaFilters, currentAlpha);
      } else if (!meta.hasAlpha) {
        el.alphaBar.classList.add('hidden');
      }

      const nextOffset = offset + parsed.rows.length;
      activePageState = {
        mode: 'root',
        viewName,
        nextOffset,
        total: parsed.count,
      };

      renderBrowseResult(parsed, { append, viewType: viewName });
      updateLoadMore(nextOffset, parsed.count);
    } catch (err) {
      if (seq !== loadSeq) return;
      showError(err.message);
    }
  }

  // --- Drill-Down Navigation (Album / Artist / Genre / Playlist) ---
  async function openStacklink(stacklink, title, opts = {}) {
    const { pushHistory = true, append = false, parentKind = '' } = opts;
    const seq = ++loadSeq;

    if (pushHistory) {
      navStack.push({ stacklink, title, parentKind });
    }

    plViewState.active = false;
    el.btnBack.classList.remove('hidden');
    el.viewTitle.textContent = title || 'รายละเอียด';
    el.sortSelect.classList.add('hidden');
    el.alphaBar.classList.add('hidden');

    const cleanStack = stacklink.replace(/^\?/, '');

    // Playlist Detail: fetch full playlist tracks so we can group by Album / Artist cleanly
    if (parentKind === 'playlist_detail') {
      el.contentScroll.scrollTop = 0;
      el.loadMoreWrap.classList.add('hidden');
      el.viewModeSwitch.classList.remove('hidden');
      activePageState = null;
      lastBrowseRender = null;
      showLoading('กำลังโหลดเพลงในเพลย์ลิสต์…');

      try {
        const firstXml = await apiFetchText(
          `/shared/mediabrowser.php?centerwidth=1000&${cleanStack}&offset=0&window=500&force_list=true`
        );
        if (seq !== loadSeq) return;
        const firstParsed = parseBrowseXml(firstXml);
        let allRows = firstParsed.rows.map((r, i) => ({ ...r, origPos: i }));

        // Fetch remaining chunks if playlist has >500 songs
        let fetched = allRows.length;
        while (fetched < firstParsed.count && fetched < 2000) {
          const moreXml = await apiFetchText(
            `/shared/mediabrowser.php?centerwidth=1000&${cleanStack}&offset=${fetched}&window=500&force_list=true`
          );
          if (seq !== loadSeq) return;
          const moreParsed = parseBrowseXml(moreXml);
          if (moreParsed.rows.length === 0) break;
          moreParsed.rows.forEach((r, idx) => allRows.push({ ...r, origPos: fetched + idx }));
          fetched += moreParsed.rows.length;
        }

        el.viewCount.textContent = `${allRows.length.toLocaleString()} เพลง`;
        plViewState = {
          active: true,
          stacklink: cleanStack,
          title,
          allRows,
          groupMode: cfg.playlistGroupMode || 'album',
          sortVal: cfg.playlistGroupMode === 'tracks' ? 'orig:asc' : 'name:asc',
          selectedGroupKey: null,
          selectedGroupLabel: '',
          groupTrackSort: 'orig:asc',
        };
        renderPlaylistDetailShell();
      } catch (err) {
        if (seq !== loadSeq) return;
        showError(err.message);
      }
      return;
    }

    const offset = append && activePageState ? activePageState.nextOffset : 0;
    const windowSize = PAGE_SIZE_LIST;

    if (!append) {
      el.contentScroll.scrollTop = 0;
      showLoading('กำลังโหลดข้อมูล…');
    }

    try {
      const url = `/shared/mediabrowser.php?centerwidth=1000&${cleanStack}&offset=${offset}&window=${windowSize}&force_list=true`;
      const xml = await apiFetchText(url);
      if (seq !== loadSeq) return;

      const parsed = parseBrowseXml(xml);

      if (parsed.album) {
        el.viewTitle.textContent = parsed.album.name || title;
        el.viewCount.textContent = `${parsed.rows.length} เพลง`;
        el.viewModeSwitch.classList.add('hidden');
        el.sortSelect.classList.add('hidden');
        activePageState = null;
        lastBrowseRender = null;
        el.loadMoreWrap.classList.add('hidden');
        renderAlbumDetail(parsed.album, parsed.rows);
        return;
      }

      el.viewModeSwitch.classList.remove('hidden');
      const drillSort = populateSortSelect('drilldown', viewSortState.drilldown || 'local:default');
      if (drillSort && drillSort.startsWith('local:')) {
        parsed.rows = sortGenericRows(parsed.rows, drillSort);
      }

      el.viewCount.textContent = parsed.count ? `${parsed.count.toLocaleString()} รายการ` : '';
      const nextOffset = offset + parsed.rows.length;
      activePageState = {
        mode: 'stack',
        stacklink: cleanStack,
        title,
        parentKind,
        nextOffset,
        total: parsed.count,
      };

      renderBrowseResult(parsed, {
        append,
        viewType: parentKind || 'drilldown',
        parentStacklink: cleanStack,
        parentTitle: title,
      });
      updateLoadMore(nextOffset, parsed.count);
    } catch (err) {
      if (seq !== loadSeq) return;
      showError(err.message);
    }
  }

  function goBack() {
    if (navStack.length > 1) {
      navStack.pop();
      const prev = navStack[navStack.length - 1];
      openStacklink(prev.stacklink, prev.title, { pushHistory: false, parentKind: prev.parentKind });
    } else if (navStack.length === 1) {
      navStack.pop();
      if (currentSearchQuery) {
        el.btnBack.classList.add('hidden');
        runGlobalSearch(currentSearchQuery);
      } else {
        selectRootView(currentRootView);
      }
    }
  }

  // --- Unified Search ---
  async function runGlobalSearch(query) {
    const q = query.trim();
    currentSearchQuery = q;
    if (!q) {
      selectRootView(currentRootView);
      return;
    }

    const seq = ++loadSeq;
    navStack = [];
    activePageState = null;
    el.btnBack.classList.add('hidden');
    el.sortSelect.classList.add('hidden');
    el.alphaBar.classList.add('hidden');
    el.loadMoreWrap.classList.add('hidden');
    el.viewTitle.textContent = `ค้นหา: "${q}"`;
    el.viewCount.textContent = '';
    el.contentScroll.scrollTop = 0;
    showLoading(`กำลังค้นหา "${q}"…`);

    const encQ = encodeURIComponent(q);
    const encMime = encodeURIComponent(MIME_FILTER);
    const unicodeMode = hasNonAscii(q);
    const escRe = escapeReQuestRegex(q);

    // Use exact UTF-8 regex filters for Thai/Chinese/Japanese (Audio1's .search index strips non-ASCII)
    const albumUrl = unicodeMode
      ? `/shared/mediabrowser.php?centerwidth=1000&type0=home&filter=${encodeURIComponent(`:album~'/.*${escRe}.*/'`)}&offset=0&window=30&mime=${encMime}&force_list=true`
      : `/shared/mediabrowser.php?centerwidth=1000&type0=advancedsearch&value0=${encQ}&type1=home&category0=album.search&category1=artist.search&offset=0&window=24&mime=${encMime}&force_list=true`;

    const artistUrl = unicodeMode
      ? `/shared/mediabrowser.php?centerwidth=1000&type0=artist&filter=${encodeURIComponent(`:artist~'/.*${escRe}.*/'`)}&offset=0&window=24&mime=${encMime}&force_list=true`
      : `/shared/mediabrowser.php?centerwidth=1000&type0=advancedsearch&value0=${encQ}&type1=artist&category0=artist.search&offset=0&window=16&mime=${encMime}&force_list=true`;

    const trackUrl = unicodeMode
      ? `/shared/mediabrowser.php?centerwidth=1000&type0=title&filter=${encodeURIComponent(`:title~'/.*${escRe}.*/'`)}&offset=0&window=40&mime=${encMime}&force_list=true`
      : `/shared/mediabrowser.php?centerwidth=1000&type0=advancedsearch&value0=${encQ}&type1=title&category0=title.search&offset=0&window=30&mime=${encMime}&force_list=true`;

    const playlistUrl = unicodeMode
      ? `/shared/mediabrowser.php?centerwidth=1000&type0=playlists&no_counts=true&mime=${encMime}&force_list=true`
      : `/shared/mediabrowser.php?centerwidth=1000&type0=playlists&search=${encQ}&offset=0&window=20&mime=${encMime}&force_list=true`;

    try {
      const [albXml, artXml, trkXml, plXml] = await Promise.all([
        apiFetchText(albumUrl).catch(() => ''),
        apiFetchText(artistUrl).catch(() => ''),
        apiFetchText(trackUrl).catch(() => ''),
        apiFetchText(playlistUrl).catch(() => ''),
      ]);
      if (seq !== loadSeq) return;

      let albums = albXml ? parseBrowseXml(albXml) : { count: 0, rows: [] };
      // Fallback for ASCII if type1=home returned nothing in advancedsearch
      if (!unicodeMode && albums.rows.length === 0) {
        const fbUrl = `/shared/mediabrowser.php?centerwidth=1000&type0=advancedsearch&value0=${encQ}&type1=album&category0=album.search&category1=artist.search&offset=0&window=24&mime=${encMime}&force_list=true`;
        const fbXml = await apiFetchText(fbUrl).catch(() => '');
        if (seq !== loadSeq) return;
        if (fbXml) albums = parseBrowseXml(fbXml);
      }

      const artists = artXml ? parseBrowseXml(artXml) : { count: 0, rows: [] };
      const tracks = trkXml ? parseBrowseXml(trkXml) : { count: 0, rows: [] };
      let playlists = plXml ? parseBrowseXml(plXml) : { count: 0, rows: [] };
      if (unicodeMode && playlists.rows.length > 0) {
        const ql = q.toLowerCase();
        const matched = playlists.rows.filter((r) => (r.cols.playlist?.display || '').toLowerCase().includes(ql));
        playlists = { ...playlists, rows: matched, count: matched.length };
      }

      const totalFound = albums.count + artists.count + tracks.count + playlists.count;
      el.viewCount.textContent = `พบ ${totalFound.toLocaleString()} รายการ`;

      if (totalFound === 0) {
        el.contentRoot.innerHTML = `
          <div class="state-box">
            <h3>ไม่พบผลลัพธ์สำหรับ "${escHtml(q)}"</h3>
            <p>ลองค้นหาด้วยคำสั้นลง หรือชื่อศิลปิน/อัลบั้มภาษาอังกฤษหรือไทย</p>
          </div>
        `;
        return;
      }

      el.contentRoot.innerHTML = '';

      let searchSort = 'local:default';
      const renderSearchSections = () => {
        el.contentRoot.innerHTML = '';
        const bar = document.createElement('div');
        bar.className = 'sub-toolbar';
        bar.innerHTML = `
          <div class="sub-toolbar-left"><span style="font-size:13px;color:var(--text-1);">ผลลัพธ์การค้นหา "${escHtml(q)}"</span></div>
          <div class="sub-toolbar-right">
            <select id="searchSortSelect" class="select-control" aria-label="เรียงลำดับผลค้นหา">
              <option value="local:default" ${searchSort === 'local:default' ? 'selected' : ''}>เรียงตามค่าเริ่มต้น</option>
              <option value="local:name:asc" ${searchSort === 'local:name:asc' ? 'selected' : ''}>ชื่อ (A → Z)</option>
              <option value="local:name:desc" ${searchSort === 'local:name:desc' ? 'selected' : ''}>ชื่อ (Z → A)</option>
            </select>
          </div>
        `;
        bar.querySelector('#searchSortSelect').onchange = (e) => {
          searchSort = e.target.value;
          renderSearchSections();
        };
        el.contentRoot.appendChild(bar);

        const albRows = sortGenericRows(albums.rows, searchSort);
        const artRows = sortGenericRows(artists.rows, searchSort);
        const trkRows = sortGenericRows(tracks.rows, searchSort);
        const plRows = sortGenericRows(playlists.rows, searchSort);

        if (albRows.length > 0) {
          const sec = document.createElement('section');
          sec.className = 'section-block';
          sec.innerHTML = `<h2 class="section-heading">อัลบั้ม <span>(${albums.count})</span></h2>`;
          sec.appendChild(
            albRows[0].cols.art ? buildCoverGridElement(albRows) : buildListElement(albRows, 'albums')
          );
          el.contentRoot.appendChild(sec);
        }

        if (artRows.length > 0) {
          const sec = document.createElement('section');
          sec.className = 'section-block';
          sec.innerHTML = `<h2 class="section-heading">ศิลปิน <span>(${artists.count})</span></h2>`;
          sec.appendChild(buildListElement(artRows, 'artists'));
          el.contentRoot.appendChild(sec);
        }

        if (trkRows.length > 0) {
          const sec = document.createElement('section');
          sec.className = 'section-block';
          sec.innerHTML = `<h2 class="section-heading">เพลง <span>(${tracks.count})</span></h2>`;
          sec.appendChild(buildListElement(trkRows, 'tracks'));
          el.contentRoot.appendChild(sec);
        }

        if (plRows.length > 0) {
          const sec = document.createElement('section');
          sec.className = 'section-block';
          sec.innerHTML = `<h2 class="section-heading">เพลย์ลิสต์ <span>(${playlists.count})</span></h2>`;
          sec.appendChild(buildListElement(plRows, 'playlists'));
          el.contentRoot.appendChild(sec);
        }
        syncActiveTrackIndicators();
      };
      renderSearchSections();
    } catch (err) {
      if (seq !== loadSeq) return;
      showError(err.message);
    }
  }

  // --- Renderers ---
  function renderBrowseResult(parsed, opts = {}) {
    const { append = false, viewType = '', parentStacklink = '', parentTitle = '' } = opts;

    // Maintain full accumulated rows in lastBrowseRender for instant Icon <-> List switching
    if (append && lastBrowseRender) {
      lastBrowseRender = {
        parsed: { ...parsed, rows: [...lastBrowseRender.parsed.rows, ...parsed.rows] },
        opts,
      };
    } else {
      lastBrowseRender = {
        parsed: { ...parsed, rows: [...parsed.rows] },
        opts,
      };
    }

    const isPlaylistsRoot = viewType === 'playlists' && !parentStacklink;

    if (!append && parsed.rows.length === 0) {
      el.contentRoot.innerHTML = '';
      if (isPlaylistsRoot) el.contentRoot.appendChild(buildPlaylistsToolbar());
      const empty = document.createElement('div');
      empty.className = 'state-box';
      empty.innerHTML = `<h3>ไม่พบรายการเพลง</h3><p>ลองเลือกตัวอักษรอื่นหรือเปลี่ยนหมวดหมู่</p>`;
      el.contentRoot.appendChild(empty);
      return;
    }

    const hasArtCol = parsed.rows.length > 0 && Boolean(parsed.rows[0].cols.art);
    const isPlaylistTracks = viewType === 'playlist_detail' && parentStacklink;
    const useIconMode = cfg.viewMode === 'icon' && !isPlaylistTracks;

    if (useIconMode) {
      const grid = append ? el.contentRoot.querySelector('.album-grid') : null;
      const newCards = hasArtCol
        ? buildCoverGridCards(parsed.rows)
        : buildIconGridCards(parsed.rows, viewType, parentStacklink, parsed.offset);
      if (grid) {
        grid.appendChild(newCards);
      } else {
        el.contentRoot.innerHTML = '';
        if (isPlaylistsRoot) el.contentRoot.appendChild(buildPlaylistsToolbar());
        const wrap = document.createElement('div');
        wrap.className = 'album-grid';
        wrap.appendChild(newCards);
        el.contentRoot.appendChild(wrap);
      }
      return;
    }

    if (isPlaylistTracks) {
      const existingTbody = append ? el.contentRoot.querySelector('#plDetailTbody') : null;
      const rowsFrag = buildPlaylistTableRows(parsed.rows, parentStacklink, parentTitle, parsed.offset);
      if (existingTbody) {
        existingTbody.appendChild(rowsFrag);
      } else {
        el.contentRoot.innerHTML = '';
        const hero = document.createElement('div');
        hero.className = 'detail-hero';
        hero.innerHTML = `
          <div class="detail-info">
            <div class="detail-kicker">PLAYLIST</div>
            <h2 class="detail-title">${escHtml(parentTitle)}</h2>
            <div class="detail-specs"><span>${parsed.count.toLocaleString()} เพลง</span></div>
            <div class="detail-actions">
              <button class="btn-primary" id="btnPlayPlAll">
                <svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>
                เล่นเพลย์ลิสต์
              </button>
              <button class="btn-secondary" id="btnQueuePlAll">+ เพิ่มเข้าคิว</button>
              <button class="btn-secondary" id="btnAddSongsToPl">+ เพิ่มเพลงเข้าลิสต์</button>
              <button class="btn-secondary" id="btnRenamePl">เปลี่ยนชื่อ</button>
              <button class="btn-danger" id="btnDeletePl">ลบเพลย์ลิสต์</button>
            </div>
          </div>
        `;
        hero.querySelector('#btnPlayPlAll').onclick = () => playStack(parentStacklink, 0, parentTitle);
        hero.querySelector('#btnQueuePlAll').onclick = () => queueStack(parentStacklink, parentTitle);
        hero.querySelector('#btnAddSongsToPl').onclick = () => openAddSongsToPlaylistModal(parentTitle, parentStacklink);
        hero.querySelector('#btnRenamePl').onclick = () => openRenamePlaylistModal(parentTitle, parentStacklink);
        hero.querySelector('#btnDeletePl').onclick = () => {
          confirmDelete(
            `ลบเพลย์ลิสต์ "${parentTitle}"?`,
            `การลบเพลย์ลิสต์จะไม่ลบไฟล์เพลงจริงออกจากคลัง ยืนยันลบเพลย์ลิสต์นี้หรือไม่?`,
            async () => {
              await deleteMediaItem(parentStacklink, parentTitle);
              selectRootView('playlists');
            }
          );
        };
        el.contentRoot.appendChild(hero);

        const wrap = document.createElement('div');
        wrap.className = 'tracks-table-wrap';
        wrap.innerHTML = `
          <table class="tracks-table pl-table">
            <thead>
              <tr>
                <th style="width:48px;text-align:right;">#</th>
                <th style="width:28%;">ชื่อเพลง</th>
                <th class="pl-col-artist" style="width:21%;">ศิลปิน</th>
                <th class="pl-col-album" style="width:23%;">อัลบั้ม</th>
                <th style="width:54px;text-align:right;">เวลา</th>
                <th style="width:186px;text-align:right;">จัดการ</th>
              </tr>
            </thead>
            <tbody id="plDetailTbody"></tbody>
          </table>
        `;
        wrap.querySelector('#plDetailTbody').appendChild(rowsFrag);
        el.contentRoot.appendChild(wrap);
      }
      syncActiveTrackIndicators();
      return;
    }

    const existingList = append ? el.contentRoot.querySelector('.list-table') : null;
    const rowsFrag = buildListRows(parsed.rows, viewType, parentStacklink, parsed.offset, parentTitle);

    if (existingList) {
      existingList.appendChild(rowsFrag);
    } else {
      el.contentRoot.innerHTML = '';
      if (isPlaylistsRoot) {
        el.contentRoot.appendChild(buildPlaylistsToolbar());
      }
      const table = document.createElement('div');
      table.className = 'list-table';
      table.appendChild(rowsFrag);
      el.contentRoot.appendChild(table);
    }
    syncActiveTrackIndicators();
  }

  // --- Playlist Detail Grouped View (Albums / Artists / All Tracks + Full Sorting) ---
  let plViewState = {
    active: false,
    stacklink: '',
    title: '',
    allRows: [],
    groupMode: 'album', // 'album' | 'artist' | 'tracks'
    sortVal: 'name:asc',
    selectedGroupKey: null,
    selectedGroupLabel: '',
    groupTrackSort: 'orig:asc',
  };

  function buildPlaylistGroups(rows, byMode) {
    const map = new Map();
    for (const r of rows) {
      const artist = r.cols.artist?.display || 'ไม่ระบุศิลปิน';
      const album = r.cols.album?.display || r.cols.performance?.display || 'ไม่ระบุอัลบั้ม';
      const key = byMode === 'artist' ? artist : `${album}|||${artist}`;
      const label = byMode === 'artist' ? artist : album;
      if (!map.has(key)) {
        map.set(key, {
          key,
          label,
          artist,
          album,
          firstMediaId: r.media_id || '',
          albumsSet: new Set(),
          tracks: [],
          totalSec: 0,
        });
      }
      const g = map.get(key);
      g.tracks.push(r);
      g.albumsSet.add(album);
      g.totalSec += parseDurationSeconds(r.cols.duration?.display);
    }
    return Array.from(map.values());
  }

  function sortPlaylistGroups(groups, sortVal) {
    const [field, dir] = (sortVal || 'name:asc').split(':');
    const mult = dir === 'desc' ? -1 : 1;
    return [...groups].sort((a, b) => {
      if (field === 'count') return (a.tracks.length - b.tracks.length) * mult;
      if (field === 'albums') return (a.albumsSet.size - b.albumsSet.size) * mult;
      if (field === 'duration') return (a.totalSec - b.totalSec) * mult;
      if (field === 'artist') return a.artist.localeCompare(b.artist, 'th', { sensitivity: 'base' }) * mult;
      return a.label.localeCompare(b.label, 'th', { sensitivity: 'base' }) * mult;
    });
  }

  function sortPlaylistTrackRows(rows, sortVal) {
    if (!sortVal || sortVal === 'orig:asc') return [...rows].sort((a, b) => a.origPos - b.origPos);
    if (sortVal === 'orig:desc') return [...rows].sort((a, b) => b.origPos - a.origPos);
    const [col, dir] = sortVal.split(':');
    return sortTrackRowsLocal(rows, col, dir || 'asc');
  }

  function renderPlaylistDetailShell() {
    el.contentRoot.innerHTML = '';

    const hero = document.createElement('div');
    hero.className = 'detail-hero';
    hero.innerHTML = `
      <div class="detail-info">
        <div class="detail-kicker">PLAYLIST</div>
        <h2 class="detail-title">${escHtml(plViewState.title)}</h2>
        <div class="detail-specs">
          <span>${plViewState.allRows.length.toLocaleString()} เพลง</span>
          <span>·</span>
          <span>${buildPlaylistGroups(plViewState.allRows, 'album').length.toLocaleString()} อัลบั้ม</span>
          <span>·</span>
          <span>${buildPlaylistGroups(plViewState.allRows, 'artist').length.toLocaleString()} ศิลปิน</span>
        </div>
        <div class="detail-actions">
          <button class="btn-primary" id="btnPlayPlAll">
            <svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>
            เล่นเพลย์ลิสต์
          </button>
          <button class="btn-secondary" id="btnQueuePlAll">+ เพิ่มเข้าคิว</button>
          <button class="btn-secondary" id="btnAddSongsToPl">+ เพิ่มเพลงเข้าลิสต์</button>
          <button class="btn-secondary" id="btnRenamePl">เปลี่ยนชื่อ</button>
          <button class="btn-danger" id="btnDeletePl">ลบเพลย์ลิสต์</button>
        </div>
      </div>
    `;
    hero.querySelector('#btnPlayPlAll').onclick = () => playStack(plViewState.stacklink, 0, plViewState.title);
    hero.querySelector('#btnQueuePlAll').onclick = () => queueStack(plViewState.stacklink, plViewState.title);
    hero.querySelector('#btnAddSongsToPl').onclick = () => openAddSongsToPlaylistModal(plViewState.title, plViewState.stacklink);
    hero.querySelector('#btnRenamePl').onclick = () => openRenamePlaylistModal(plViewState.title, plViewState.stacklink);
    hero.querySelector('#btnDeletePl').onclick = () => {
      confirmDelete(
        `ลบเพลย์ลิสต์ "${plViewState.title}"?`,
        `การลบเพลย์ลิสต์จะไม่ลบไฟล์เพลงจริงออกจากคลัง ยืนยันลบเพลย์ลิสต์นี้หรือไม่?`,
        async () => {
          await deleteMediaItem(plViewState.stacklink, plViewState.title);
          selectRootView('playlists');
        }
      );
    };
    el.contentRoot.appendChild(hero);

    const bodyHost = document.createElement('div');
    bodyHost.id = 'plDetailHost';
    el.contentRoot.appendChild(bodyHost);

    renderPlaylistDetailContent();
  }

  function renderPlaylistDetailContent() {
    const host = $('plDetailHost');
    if (!host) return;
    host.innerHTML = '';

    if (plViewState.allRows.length === 0) {
      host.innerHTML = `<div class="state-box"><h3>ยังไม่มีเพลงในเพลย์ลิสต์นี้</h3><p>กดปุ่ม "+ เพิ่มเพลงเข้าลิสต์" ด้านบนเพื่อเพิ่มเพลง</p></div>`;
      return;
    }

    const mode = plViewState.groupMode;
    const isDrill = Boolean((mode === 'album' || mode === 'artist') && plViewState.selectedGroupKey);

    // Show Icon/List toggle when browsing grouped Albums/Artists overview
    el.viewModeSwitch.classList.toggle('hidden', mode === 'tracks' || isDrill);

    // Build Group / Sort toolbar
    const bar = document.createElement('div');
    bar.className = 'sub-toolbar';

    let sortOptionsHtml = '';
    if (isDrill) {
      const opts = [
        ['orig:asc', 'ลำดับในเพลย์ลิสต์'],
        ['title:asc', 'ชื่อเพลง (A → Z)'],
        ['title:desc', 'ชื่อเพลง (Z → A)'],
        ['album:asc', 'อัลบั้ม (A → Z)'],
        ['duration:desc', 'เวลา (มาก → น้อย)'],
        ['duration:asc', 'เวลา (น้อย → มาก)'],
      ];
      sortOptionsHtml = opts
        .map(([v, l]) => `<option value="${v}" ${plViewState.groupTrackSort === v ? 'selected' : ''}>${l}</option>`)
        .join('');
    } else if (mode === 'album') {
      const opts = [
        ['name:asc', 'ชื่ออัลบั้ม (A → Z)'],
        ['name:desc', 'ชื่ออัลบั้ม (Z → A)'],
        ['artist:asc', 'ศิลปิน (A → Z)'],
        ['artist:desc', 'ศิลปิน (Z → A)'],
        ['count:desc', 'จำนวนเพลง (มาก → น้อย)'],
        ['duration:desc', 'เวลารวม (มาก → น้อย)'],
      ];
      sortOptionsHtml = opts
        .map(([v, l]) => `<option value="${v}" ${plViewState.sortVal === v ? 'selected' : ''}>${l}</option>`)
        .join('');
    } else if (mode === 'artist') {
      const opts = [
        ['name:asc', 'ชื่อศิลปิน (A → Z)'],
        ['name:desc', 'ชื่อศิลปิน (Z → A)'],
        ['count:desc', 'จำนวนเพลง (มาก → น้อย)'],
        ['albums:desc', 'จำนวนอัลบั้ม (มาก → น้อย)'],
        ['duration:desc', 'เวลารวม (มาก → น้อย)'],
      ];
      sortOptionsHtml = opts
        .map(([v, l]) => `<option value="${v}" ${plViewState.sortVal === v ? 'selected' : ''}>${l}</option>`)
        .join('');
    } else {
      const opts = [
        ['orig:asc', 'ลำดับเดิมในเพลย์ลิสต์'],
        ['orig:desc', 'ลำดับย้อนกลับ'],
        ['title:asc', 'ชื่อเพลง (A → Z)'],
        ['title:desc', 'ชื่อเพลง (Z → A)'],
        ['artist:asc', 'ศิลปิน (A → Z)'],
        ['artist:desc', 'ศิลปิน (Z → A)'],
        ['album:asc', 'อัลบั้ม (A → Z)'],
        ['album:desc', 'อัลบั้ม (Z → A)'],
        ['duration:desc', 'เวลา (มาก → น้อย)'],
        ['duration:asc', 'เวลา (น้อย → มาก)'],
      ];
      sortOptionsHtml = opts
        .map(([v, l]) => `<option value="${v}" ${plViewState.sortVal === v ? 'selected' : ''}>${l}</option>`)
        .join('');
    }

    bar.innerHTML = `
      <div class="sub-toolbar-left">
        ${isDrill ? `<button class="group-back-pill" id="btnPlGroupBack">← กลับไปหน้ารวม${mode === 'artist' ? 'ศิลปิน' : 'อัลบั้ม'}</button><strong style="font-size:14.5px;">${escHtml(plViewState.selectedGroupLabel)}</strong>` : `
          <div class="pl-group-switch" role="group" aria-label="จัดกลุ่มเพลย์ลิสต์">
            <button class="pl-group-btn ${mode === 'album' ? 'active' : ''}" data-gmode="album">รวมตามอัลบั้ม</button>
            <button class="pl-group-btn ${mode === 'artist' ? 'active' : ''}" data-gmode="artist">รวมตามศิลปิน</button>
            <button class="pl-group-btn ${mode === 'tracks' ? 'active' : ''}" data-gmode="tracks">เพลงทั้งหมด</button>
          </div>
        `}
      </div>
      <div class="sub-toolbar-right">
        ${isDrill ? `<button class="mini-action-btn" id="btnPlPlayGroup" style="background:var(--gold);color:#0b0c10;border-color:var(--gold);">▶ เล่นกลุ่มนี้</button>` : ''}
        <select id="plSortSelect" class="select-control" aria-label="เรียงลำดับ">${sortOptionsHtml}</select>
      </div>
    `;
    host.appendChild(bar);

    bar.querySelectorAll('.pl-group-btn').forEach((btn) => {
      btn.onclick = () => {
        const nextMode = btn.dataset.gmode;
        plViewState.groupMode = nextMode;
        plViewState.selectedGroupKey = null;
        plViewState.sortVal = nextMode === 'tracks' ? 'orig:asc' : 'name:asc';
        saveConfig({ playlistGroupMode: nextMode });
        renderPlaylistDetailContent();
      };
    });

    const backGroupBtn = bar.querySelector('#btnPlGroupBack');
    if (backGroupBtn) {
      backGroupBtn.onclick = () => {
        plViewState.selectedGroupKey = null;
        plViewState.selectedGroupLabel = '';
        renderPlaylistDetailContent();
      };
    }

    const sortSel = bar.querySelector('#plSortSelect');
    sortSel.onchange = () => {
      if (isDrill) plViewState.groupTrackSort = sortSel.value;
      else plViewState.sortVal = sortSel.value;
      renderPlaylistDetailContent();
    };

    // Case A: Grouped Overview (Albums or Artists)
    if ((mode === 'album' || mode === 'artist') && !isDrill) {
      const groups = sortPlaylistGroups(buildPlaylistGroups(plViewState.allRows, mode), plViewState.sortVal);

      if (cfg.viewMode === 'icon') {
        const grid = document.createElement('div');
        grid.className = 'album-grid';
        groups.forEach((g) => {
          const artSrc = g.firstMediaId ? buildArtUrl(`/shared/mediaart.php?type0=id&value0=${g.firstMediaId}`, 280) : '';
          const subText =
            mode === 'artist'
              ? `${g.albumsSet.size} อัลบั้ม · ${g.tracks.length} เพลง · ${formatTime(g.totalSec)}`
              : `${g.artist} · ${g.tracks.length} เพลง`;
          const card = document.createElement('article');
          card.className = 'album-card';
          card.innerHTML = `
            ${mode === 'album' ? `
              <div class="cover-box">
                <div class="cover-placeholder"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/></svg></div>
                ${artSrc ? `<img loading="lazy" decoding="async" src="${escHtml(artSrc)}" alt="" onload="this.previousElementSibling.style.display='none'" onerror="this.style.display='none'">` : ''}
                <div class="cover-overlay">
                  <button class="card-fab play" title="เล่นเพลงในกลุ่มนี้"><svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg></button>
                </div>
              </div>` : `
              <div class="icon-card-art round">
                <div class="icon-card-glyph">${escHtml((Array.from(g.label.trim())[0] || '♪').toUpperCase())}</div>
                <div class="cover-overlay">
                  <button class="card-fab play" title="เล่นเพลงของศิลปินนี้"><svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg></button>
                </div>
              </div>`}
            <div class="album-card-title">${escHtml(g.label)}</div>
            <div class="album-card-sub">${escHtml(subText)}</div>
          `;
          card.querySelector('.card-fab.play').onclick = (e) => {
            e.stopPropagation();
            playPlaylistGroupTracks(g.tracks, 0, g.label);
          };
          card.onclick = () => {
            plViewState.selectedGroupKey = g.key;
            plViewState.selectedGroupLabel = g.label;
            plViewState.groupTrackSort = 'orig:asc';
            renderPlaylistDetailContent();
          };
          grid.appendChild(card);
        });
        host.appendChild(grid);
      } else {
        const list = document.createElement('div');
        list.className = 'list-table';
        groups.forEach((g) => {
          const artSrc = g.firstMediaId ? buildArtUrl(`/shared/mediaart.php?type0=id&value0=${g.firstMediaId}`, 96) : '';
          const subText =
            mode === 'artist'
              ? `${g.albumsSet.size} อัลบั้ม · ${g.tracks.length} เพลง`
              : `${g.artist} · ${g.tracks.length} เพลง`;
          const div = document.createElement('div');
          div.className = 'list-row';
          div.innerHTML = `
            ${mode === 'album' && artSrc
              ? `<div class="row-thumb"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.2"/></svg><img loading="lazy" src="${escHtml(artSrc)}" alt="" onload="this.previousElementSibling.style.display='none'" onerror="this.style.display='none'"></div>`
              : `<div class="row-icon">${escHtml((Array.from(g.label.trim())[0] || '♪').toUpperCase())}</div>`}
            <div class="row-main">
              <div class="row-title">${escHtml(g.label)}</div>
              <div class="row-sub">${escHtml(subText)}</div>
            </div>
            <div class="row-meta">${formatTime(g.totalSec)}</div>
            <div class="row-actions">
              <button class="mini-action-btn icon-only btn-play" title="เล่นเพลงในกลุ่มนี้">
                <svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>
              </button>
              <button class="mini-action-btn">ดูเพลง →</button>
            </div>
          `;
          div.querySelector('.btn-play').onclick = (e) => {
            e.stopPropagation();
            playPlaylistGroupTracks(g.tracks, 0, g.label);
          };
          div.onclick = () => {
            plViewState.selectedGroupKey = g.key;
            plViewState.selectedGroupLabel = g.label;
            plViewState.groupTrackSort = 'orig:asc';
            renderPlaylistDetailContent();
          };
          list.appendChild(div);
        });
        host.appendChild(list);
      }
      return;
    }

    // Case B: Track Table (either inside a selected Album/Artist group OR flat All Tracks mode)
    let displayRows = plViewState.allRows;
    if (isDrill) {
      const groups = buildPlaylistGroups(plViewState.allRows, mode);
      const found = groups.find((g) => g.key === plViewState.selectedGroupKey);
      displayRows = found ? sortPlaylistTrackRows(found.tracks, plViewState.groupTrackSort) : [];
      const playGrpBtn = bar.querySelector('#btnPlPlayGroup');
      if (playGrpBtn) {
        playGrpBtn.onclick = () => playPlaylistGroupTracks(displayRows, 0, plViewState.selectedGroupLabel);
      }
    } else {
      displayRows = sortPlaylistTrackRows(plViewState.allRows, plViewState.sortVal);
    }

    const wrap = document.createElement('div');
    wrap.className = 'tracks-table-wrap';
    wrap.innerHTML = `
      <table class="tracks-table pl-table">
        <thead>
          <tr>
            <th style="width:48px;text-align:right;">#</th>
            <th style="width:36%;">ชื่อเพลง</th>
            <th class="pl-col-artist" style="width:24%;">ศิลปิน</th>
            <th class="pl-col-album" style="width:26%;">อัลบั้ม</th>
            <th style="width:56px;text-align:right;">เวลา</th>
            <th style="width:46px;text-align:right;"></th>
          </tr>
        </thead>
        <tbody id="plDetailTbody"></tbody>
      </table>
    `;
    const rowsFrag = buildPlaylistTableRows(displayRows, plViewState.stacklink, plViewState.title, isDrill ? displayRows : null);
    wrap.querySelector('#plDetailTbody').appendChild(rowsFrag);
    host.appendChild(wrap);
    syncActiveTrackIndicators();
  }

  async function playPlaylistGroupTracks(groupRows, startIdx, label) {
    if (!groupRows || !groupRows.length) return;
    if (isBrowserMode()) {
      lastPlaySource.browser = captureCurrentPlaySource();
      browserPlayer.queue = groupRows
        .filter((r) => r.media_id)
        .map((r) => ({
          media_id: r.media_id,
          stacklink: r.stacklink,
          title: r.cols.title?.display || '',
          artist: r.cols.artist?.display || '',
          album: r.cols.album?.display || '',
          durationDisplay: r.cols.duration?.display || '',
          artUrl: `/shared/mediaart.php?type0=id&value0=${r.media_id}`,
        }));
      browserPlayer.listSize = browserPlayer.queue.length;
      if (browserPlayer.queue.length) {
        await browserPlayIndex(Math.min(startIdx, browserPlayer.queue.length - 1));
      }
      return;
    }
    const targetRow = groupRows[Math.min(startIdx, groupRows.length - 1)];
    const pos = targetRow && typeof targetRow.origPos === 'number' ? targetRow.origPos : 0;
    playStack(plViewState.stacklink, pos, label || targetRow?.cols?.title?.display || plViewState.title);
  }

  function buildPlaylistTableRows(rows, parentStacklink, parentTitle, groupSubsetRows = null) {
    const frag = document.createDocumentFragment();
    rows.forEach((row, idx) => {
      const c = row.cols;
      const title = c.title?.display || 'Untitled';
      const artist = c.artist?.display || '—';
      const album = c.album?.display || c.performance?.display || '—';
      const dur = c.duration?.display || '—';
      const origPos = typeof row.origPos === 'number' ? row.origPos : idx;

      const tr = document.createElement('tr');
      if (row.media_id) tr.setAttribute('data-media-id', String(row.media_id));
      tr.innerHTML = `
        <td class="cell-num cell-status">${buildStatusLedHtml(idx + 1)}</td>
        <td class="cell-title" title="${escHtml(title)}">
          <div>${escHtml(title)}</div>
          <div class="pl-mobile-meta">
            ${artist !== '—' ? `<span class="pl-meta-chip"><strong>ศิลปิน:</strong> ${escHtml(artist)}</span>` : ''}
            ${album !== '—' ? `<span class="pl-meta-chip"><strong>อัลบั้ม:</strong> ${escHtml(album)}</span>` : ''}
          </div>
        </td>
        <td class="pl-col-artist pl-artist-badge cell-ellip ${c.artist?.value ? 'cell-link pl-art-link' : ''}" title="${escHtml(artist)}">${escHtml(artist)}</td>
        <td class="pl-col-album pl-album-badge cell-ellip ${c.album?.value ? 'cell-link pl-alb-link' : ''}" title="${escHtml(album)}">${escHtml(album)}</td>
        <td class="cell-num">${escHtml(dur)}</td>
        <td style="text-align:right;overflow:visible;">
          <button class="btn-more-row" title="ตัวเลือกเพิ่มเติม" aria-label="ตัวเลือกเพิ่มเติม">${MORE_ICON_SVG}</button>
        </td>
      `;

      const playHere = (e) => {
        if (e) e.stopPropagation();
        if (groupSubsetRows && isBrowserMode()) {
          playPlaylistGroupTracks(groupSubsetRows, idx, title);
        } else {
          playStack(parentStacklink, origPos, title);
        }
      };

      tr.querySelector('.btn-more-row').onclick = (e) => {
        e.stopPropagation();
        const menuItems = [
          { label: '▶ เล่นจากเพลงนี้', onClick: () => playHere() },
          { label: '+ เพิ่มเข้าคิว', onClick: () => queueStack(row.stacklink, title) },
        ];
        if (row.media_id) {
          menuItems.push({
            label: '✎ แก้ไขรายละเอียดเพลง',
            onClick: () => openTrackEditModal(row.media_id, () => {
              openStacklink(parentStacklink, parentTitle, { pushHistory: false, parentKind: 'playlist_detail' });
            }),
          });
        }
        menuItems.push('sep');
        menuItems.push({
          label: '↑ เลื่อนขึ้นในเพลย์ลิสต์',
          onClick: async () => {
            await movePlaylistTrack(row.stacklink, parentTitle, origPos, 'up');
            openStacklink(parentStacklink, parentTitle, { pushHistory: false, parentKind: 'playlist_detail' });
          },
        });
        menuItems.push({
          label: '↓ เลื่อนลงในเพลย์ลิสต์',
          onClick: async () => {
            await movePlaylistTrack(row.stacklink, parentTitle, origPos, 'down');
            openStacklink(parentStacklink, parentTitle, { pushHistory: false, parentKind: 'playlist_detail' });
          },
        });
        menuItems.push('sep');
        menuItems.push({
          label: '× เอาออกจากเพลย์ลิสต์',
          danger: true,
          onClick: () => {
            confirmDelete(
              'นำเพลงออกจากเพลย์ลิสต์?',
              `ต้องการนำ "${title}" ออกจากเพลย์ลิสต์ "${parentTitle}" หรือไม่?`,
              async () => {
                await removeTrackFromPlaylist(parentStacklink, origPos, title);
                openStacklink(parentStacklink, parentTitle, { pushHistory: false, parentKind: 'playlist_detail' });
              }
            );
          },
        });
        openRowActionMenu(e.currentTarget, menuItems);
      };

      const artLink = tr.querySelector('.pl-art-link');
      if (artLink && c.artist?.value) {
        artLink.onclick = (e) => {
          e.stopPropagation();
          openStacklink(c.artist.value, artist, { parentKind: 'artist_albums' });
        };
      }
      const albLink = tr.querySelector('.pl-alb-link');
      if (albLink && c.album?.value) {
        albLink.onclick = (e) => {
          e.stopPropagation();
          openStacklink(c.album.value, album);
        };
      }

      tr.onclick = () => playHere();
      frag.appendChild(tr);
    });
    return frag;
  }

  function buildPlaylistsToolbar() {
    const bar = document.createElement('div');
    bar.className = 'view-toolbar';
    bar.innerHTML = `
      <div style="font-size:13px;color:var(--text-1);">คลิกเพลย์ลิสต์เพื่อเปิดดู/เพิ่ม/เรียงลำดับเพลง หรือสร้างเพลย์ลิสต์ใหม่</div>
      <button class="btn-primary" id="btnCreateNewPlaylist">+ สร้างเพลย์ลิสต์ใหม่</button>
    `;
    bar.querySelector('#btnCreateNewPlaylist').onclick = () => openCreatePlaylistModal();
    return bar;
  }

  function buildIconGridCards(rows, viewType, parentStacklink = '', baseOffset = 0) {
    const frag = document.createDocumentFragment();
    rows.forEach((row, idx) => {
      const c = row.cols;
      const isPlayableTrack = Boolean(row.media_id) || Boolean(c.title && !c.album && !c.artist && !c.genre && !c.playlist);
      const isPlaylist = Boolean(c.playlist);
      const isArtist = Boolean(c.artist && !c.title && !c.album);
      const isGenre = Boolean(c.genre && !c.title && !c.album);
      const isAlbumRow = Boolean(c.album && !c.title);

      const primary =
        c.title?.display ||
        c.album?.display ||
        c.artist?.display ||
        c.playlist?.display ||
        c.genre?.display ||
        Object.values(c)[0]?.display ||
        '—';

      const subParts = [];
      if (isAlbumRow && (c.artistlist?.display || c.artist?.display)) subParts.push(c.artistlist?.display || c.artist?.display);
      if (row.media_id && c.artist?.display) subParts.push(c.artist.display);
      if (c.numalbum?.display && !isAlbumRow) subParts.push(`${c.numalbum.display} อัลบั้ม`);
      if (c.numtrack?.display) subParts.push(`${c.numtrack.display} เพลง`);
      if (c.count?.display && isPlaylist) subParts.push(`${c.count.display} เพลง`);
      if (c.duration?.display && !subParts.length) subParts.push(c.duration.display);

      const card = document.createElement('article');
      card.className = 'album-card';
      if (row.media_id) card.setAttribute('data-media-id', String(row.media_id));

      let artInner = '';
      if (row.media_id) {
        const artSrc = buildArtUrl(`/shared/mediaart.php?type0=id&value0=${row.media_id}`, 240);
        artInner = `
          <div class="cover-box">
            <div class="cover-placeholder"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg></div>
            ${artSrc ? `<img loading="lazy" decoding="async" src="${escHtml(artSrc)}" alt="" onload="this.previousElementSibling.style.display='none'" onerror="this.style.display='none'">` : ''}
            <div class="cover-overlay">
              <button class="card-fab queue" title="เพิ่มเข้าคิว"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
              <button class="card-fab play" title="เล่นเพลงนี้"><svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg></button>
            </div>
          </div>`;
      } else {
        let glyph = '';
        if (isPlaylist) {
          glyph = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><line x1="3" y1="6" x2="15" y2="6"/><line x1="3" y1="12" x2="15" y2="12"/><line x1="3" y1="18" x2="11" y2="18"/><polygon points="16,12 22,15.5 16,19" fill="currentColor" stroke="none"/></svg>`;
        } else if (isGenre) {
          glyph = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><circle cx="7" cy="7" r="1.5" fill="currentColor"/></svg>`;
        } else if (isArtist) {
          const ch = Array.from(primary.trim())[0] || '♪';
          glyph = escHtml(ch.toUpperCase());
        } else {
          glyph = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/></svg>`;
        }
        artInner = `
          <div class="icon-card-art ${isArtist ? 'round' : ''}">
            <div class="icon-card-glyph">${glyph}</div>
            <div class="cover-overlay">
              <button class="card-fab queue" title="เพิ่มเข้าคิว"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
              <button class="card-fab play" title="เล่นทันที"><svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg></button>
            </div>
          </div>`;
      }

      card.innerHTML = `
        ${artInner}
        <div class="album-card-title">${escHtml(primary)}</div>
        <div class="album-card-sub">${escHtml(subParts.join(' · ') || '—')}</div>
      `;

      card.querySelector('.card-fab.play').onclick = (e) => {
        e.stopPropagation();
        playStack(row.stacklink, 0, primary);
      };
      card.querySelector('.card-fab.queue').onclick = (e) => {
        e.stopPropagation();
        queueStack(row.stacklink, primary);
      };
      card.onclick = () => {
        if (isPlayableTrack && !isAlbumRow && !isArtist && !isGenre && !isPlaylist) {
          playStack(row.stacklink, 0, primary);
        } else if (isArtist || isGenre) {
          const targetLink = c.numalbum?.value || row.stacklink;
          openStacklink(targetLink, primary, { parentKind: isArtist ? 'artist_albums' : 'genre_albums' });
        } else if (isPlaylist) {
          openStacklink(row.stacklink, primary, { parentKind: 'playlist_detail' });
        } else {
          openStacklink(row.stacklink, primary);
        }
      };
      frag.appendChild(card);
    });
    return frag;
  }

  function buildCoverGridElement(rows) {
    const grid = document.createElement('div');
    grid.className = 'album-grid';
    grid.appendChild(buildCoverGridCards(rows));
    return grid;
  }

  function buildCoverGridCards(rows) {
    const frag = document.createDocumentFragment();
    for (const row of rows) {
      const title = row.cols.album?.display || row.cols.title?.display || 'Untitled';
      const artist = row.cols.artist?.display || row.cols.artistlist?.display || '';
      const artSrc = buildArtUrl(row.cols.art?.value || '', 300);

      const card = document.createElement('article');
      card.className = 'album-card';
      if (row.media_id) card.setAttribute('data-media-id', String(row.media_id));
      card.innerHTML = `
        <div class="cover-box">
          <div class="cover-placeholder">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/></svg>
          </div>
          ${artSrc ? `<img loading="lazy" decoding="async" src="${escHtml(artSrc)}" alt="" onload="this.previousElementSibling.style.display='none'" onerror="this.style.display='none'">` : ''}
          <div class="cover-overlay">
            <button class="card-fab queue" title="เพิ่มเข้าคิว" aria-label="เพิ่มเข้าคิว">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            </button>
            <button class="card-fab play" title="เล่นอัลบั้มนี้" aria-label="เล่นอัลบั้มนี้">
              <svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>
            </button>
          </div>
        </div>
        <div class="album-card-title">${escHtml(title)}</div>
        <div class="album-card-sub">${escHtml(artist || '—')}</div>
      `;

      card.querySelector('.card-fab.play').onclick = (e) => {
        e.stopPropagation();
        playStack(row.stacklink, 0, title);
      };
      card.querySelector('.card-fab.queue').onclick = (e) => {
        e.stopPropagation();
        queueStack(row.stacklink, title);
      };
      card.onclick = () => openStacklink(row.stacklink, title);
      frag.appendChild(card);
    }
    return frag;
  }

  function buildListElement(rows, viewType, parentStacklink = '') {
    const table = document.createElement('div');
    table.className = 'list-table';
    table.appendChild(buildListRows(rows, viewType, parentStacklink, 0));
    return table;
  }

  function buildListRows(rows, viewType, parentStacklink = '', baseOffset = 0, parentTitle = '') {
    const frag = document.createDocumentFragment();

    rows.forEach((row, idx) => {
      const c = row.cols;
      const isPlayableTrack = Boolean(row.media_id) || Boolean(c.title && !c.album && !c.artist && !c.genre && !c.playlist);
      const isPlaylist = Boolean(c.playlist);
      const isArtist = Boolean(c.artist && !c.title && !c.album);
      const isGenre = Boolean(c.genre && !c.title && !c.album);
      const isAlbumRow = Boolean(c.album && !c.title);

      let primary =
        c.title?.display ||
        c.album?.display ||
        c.artist?.display ||
        c.playlist?.display ||
        c.genre?.display ||
        Object.values(c)[0]?.display ||
        '—';

      let subParts = [];
      if (isAlbumRow && (c.artistlist?.display || c.artist?.display)) {
        subParts.push(c.artistlist?.display || c.artist?.display);
      }
      if (row.media_id && c.artist?.display) subParts.push(c.artist.display);
      if (row.media_id && c.album?.display) subParts.push(c.album.display);
      if (c.numalbum?.display && !isAlbumRow) subParts.push(`${c.numalbum.display} อัลบั้ม`);
      if (c.numtrack?.display) subParts.push(`${c.numtrack.display} เพลง`);
      if (c.count?.display && isPlaylist) subParts.push(`${c.count.display} เพลง`);

      const duration = c.duration?.display || '';
      const globalPos = baseOffset + idx;

      const div = document.createElement('div');
      div.className = 'list-row';
      if (row.media_id) div.setAttribute('data-media-id', String(row.media_id));

      let iconHtml = '';
      if (c.art?.value) {
        const thumbSrc = buildArtUrl(c.art.value, 96);
        iconHtml = `<div class="row-thumb"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.2"/></svg>${thumbSrc ? `<img loading="lazy" src="${escHtml(thumbSrc)}" alt="" onload="this.previousElementSibling.style.display='none'" onerror="this.style.display='none'">` : ''}</div>`;
      } else if (row.media_id) {
        iconHtml = `<div class="row-index">${buildStatusLedHtml(globalPos + 1)}</div>`;
      } else if (isPlaylist) {
        iconHtml = `<div class="row-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="4" y1="7" x2="16" y2="7"/><line x1="4" y1="12" x2="16" y2="12"/><line x1="4" y1="17" x2="12" y2="17"/></svg></div>`;
      } else if (isArtist || isGenre) {
        const ch = Array.from(primary.trim())[0] || '♪';
        iconHtml = `<div class="row-icon">${escHtml(ch.toUpperCase())}</div>`;
      } else {
        iconHtml = `<div class="row-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.2"/></svg></div>`;
      }

      div.innerHTML = `
        ${iconHtml}
        <div class="row-main">
          <div class="row-title">${escHtml(primary)}</div>
          ${subParts.length ? `<div class="row-sub">${escHtml(subParts.join(' · '))}</div>` : ''}
        </div>
        ${duration ? `<div class="row-meta">${escHtml(duration)}</div>` : ''}
        <div class="row-actions">
          <button class="btn-more-row" title="ตัวเลือกเพิ่มเติม" aria-label="ตัวเลือกเพิ่มเติม">${MORE_ICON_SVG}</button>
        </div>
      `;

      const playHandler = (e) => {
        if (e) e.stopPropagation();
        if (viewType === 'playlist_detail' && parentStacklink) {
          playStack(parentStacklink, globalPos, primary);
        } else {
          playStack(row.stacklink, 0, primary);
        }
      };

      div.querySelector('.btn-more-row').onclick = (e) => {
        e.stopPropagation();
        const menuItems = [
          { label: '▶ เล่นทันที', onClick: () => playHandler() },
          { label: '→ เล่นถัดไป', onClick: () => playNextStack(row.stacklink, primary) },
          { label: '+ เพิ่มเข้าคิว', onClick: () => queueStack(row.stacklink, primary) },
        ];
        if (!isPlaylist) {
          menuItems.push({ label: '♪ เพิ่มเข้าเพลย์ลิสต์', onClick: () => openAddToPlaylistModal(row.stacklink, primary) });
        }
        if (isPlaylist) {
          menuItems.push('sep');
          menuItems.push({
            label: '✎ เปิดดู / แก้ไขเพลย์ลิสต์',
            onClick: () => openStacklink(row.stacklink, primary, { parentKind: 'playlist_detail' }),
          });
        }
        if (row.media_id) {
          menuItems.push('sep');
          menuItems.push({
            label: '✎ แก้ไขรายละเอียดเพลง',
            onClick: () => openTrackEditModal(row.media_id, () => {
              if (parentStacklink) {
                openStacklink(parentStacklink, el.viewTitle.textContent, { pushHistory: false, parentKind: viewType });
              } else {
                loadRootViewData(currentRootView, false);
              }
            }),
          });
        }
        openRowActionMenu(e.currentTarget, menuItems);
      };

      div.onclick = () => {
        if (isPlayableTrack && !isAlbumRow && !isArtist && !isGenre && !isPlaylist) {
          // If clicking a track in a playlist or track list, play it
          playHandler();
        } else if (isArtist || isGenre) {
          // Drill down into artist/genre albums (use numalbum link if available for cleaner album list)
          const targetLink = c.numalbum?.value || row.stacklink;
          openStacklink(targetLink, primary, { parentKind: isArtist ? 'artist_albums' : 'genre_albums' });
        } else if (isPlaylist) {
          openStacklink(row.stacklink, primary, { parentKind: 'playlist_detail' });
        } else {
          openStacklink(row.stacklink, primary);
        }
      };

      frag.appendChild(div);
    });

    return frag;
  }

  function renderAlbumDetail(album, rows) {
    const coverUrl = buildArtUrl(album.artlink, 420);
    const specs = [];
    if (album.recorddate) specs.push(album.recorddate);
    if (album.genre) specs.push(album.genre);
    if (rows.length) specs.push(`${rows.length} เพลง`);
    if (album.durationDisplay) specs.push(album.durationDisplay.replace(/^Duration:\s*/i, ''));

    el.contentRoot.innerHTML = '';

    const hero = document.createElement('div');
    hero.className = 'detail-hero';
    hero.innerHTML = `
      ${coverUrl ? `<div class="detail-hero-bg" style="background-image:url('${escHtml(coverUrl)}')"></div>` : ''}
      <div class="detail-cover">
        ${coverUrl ? `<img src="${escHtml(coverUrl)}" alt="" onerror="this.style.display='none'">` : `<div class="art-fallback lg"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/></svg></div>`}
      </div>
      <div class="detail-info">
        <div class="detail-kicker">ALBUM</div>
        <h2 class="detail-title">${escHtml(album.name)}</h2>
        ${album.artist ? `<div class="detail-artist ${album.artistlink ? 'clickable' : ''}" id="detailArtistLink">${escHtml(album.artist)}</div>` : ''}
        <div class="detail-specs">${specs.map((s) => `<span>${escHtml(s)}</span>`).join('<span>·</span>')}</div>
        <div class="detail-actions">
          <button class="btn-primary" id="btnPlayAlbum">
            <svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>
            เล่นอัลบั้ม
          </button>
          <button class="btn-secondary" id="btnPlayAlbumNext">เล่นถัดไป</button>
          <button class="btn-secondary" id="btnQueueAlbum">+ คิว</button>
          <button class="btn-secondary" id="btnAddAlbumPl">+ เพลย์ลิสต์</button>
          <button class="btn-secondary" id="btnEditAlbum">แก้ไขข้อมูล</button>
          <button class="btn-secondary" id="btnEditArt">เปลี่ยนปก</button>
          <button class="btn-danger" id="btnDeleteAlbum">ลบอัลบั้ม</button>
        </div>
      </div>
    `;

    hero.querySelector('#btnPlayAlbum').onclick = () => playStack(album.albumlink, 0, album.name);
    hero.querySelector('#btnPlayAlbumNext').onclick = () => playNextStack(album.albumlink, album.name);
    hero.querySelector('#btnQueueAlbum').onclick = () => queueStack(album.albumlink, album.name);
    hero.querySelector('#btnAddAlbumPl').onclick = () => openAddToPlaylistModal(album.albumlink, album.name);
    hero.querySelector('#btnEditAlbum').onclick = () => openEditAlbumModal(album);
    hero.querySelector('#btnEditArt').onclick = () => openArtModal(album);
    hero.querySelector('#btnDeleteAlbum').onclick = () => {
      confirmDelete(
        `ลบอัลบั้ม "${album.name}"?`,
        `คำเตือน: การลบนี้จะลบไฟล์เพลงทั้งหมด ${rows.length} เพลงในอัลบั้ม "${album.name}" ออกจากเครื่อง Audio1 ถาวร ยืนยันหรือไม่?`,
        async () => {
          await deleteMediaItem(album.albumlink, album.name);
          goBack();
        }
      );
    };

    const artistEl = hero.querySelector('#detailArtistLink');
    if (artistEl && album.artistlink) {
      artistEl.onclick = () => openStacklink(album.artistlink, album.artist, { parentKind: 'artist_albums' });
    }

    el.contentRoot.appendChild(hero);

    const indexedRows = rows.map((row, i) => ({ ...row, origIdx: i }));
    let albumTrackSort = 'track:asc';

    const sortBar = document.createElement('div');
    sortBar.className = 'sub-toolbar';
    sortBar.innerHTML = `
      <div class="sub-toolbar-left"><span style="font-size:13px;color:var(--text-1);">รายชื่อเพลงในอัลบั้ม (${rows.length} เพลง)</span></div>
      <div class="sub-toolbar-right">
        <select id="albumTrackSortSelect" class="select-control" aria-label="เรียงลำดับเพลงในอัลบั้ม">
          <option value="track:asc">เลขแทร็ก (1 → จบ)</option>
          <option value="track:desc">เลขแทร็ก (จบ → 1)</option>
          <option value="title:asc">ชื่อเพลง (A → Z)</option>
          <option value="title:desc">ชื่อเพลง (Z → A)</option>
          <option value="duration:desc">ความยาว (มาก → น้อย)</option>
          <option value="duration:asc">ความยาว (น้อย → มาก)</option>
        </select>
      </div>
    `;
    el.contentRoot.appendChild(sortBar);

    const table = document.createElement('div');
    table.className = 'list-table';
    el.contentRoot.appendChild(table);

    const renderAlbumRows = () => {
      let ordered;
      if (albumTrackSort === 'track:asc') {
        ordered = [...indexedRows].sort((a, b) => a.origIdx - b.origIdx);
      } else if (albumTrackSort === 'track:desc') {
        ordered = [...indexedRows].sort((a, b) => b.origIdx - a.origIdx);
      } else {
        const [col, dir] = albumTrackSort.split(':');
        ordered = sortTrackRowsLocal(indexedRows, col, dir);
      }

      table.innerHTML = '';
      ordered.forEach((row) => {
        const origIdx = row.origIdx;
        const trackNum = row.cols.track?.display || String(origIdx + 1);
        const title = row.cols.title?.display || 'Untitled';
        const dur = row.cols.duration?.display || '';

        const r = document.createElement('div');
        r.className = 'list-row';
        if (row.media_id) r.setAttribute('data-media-id', String(row.media_id));
        r.innerHTML = `
          <div class="row-index">${buildStatusLedHtml(trackNum)}</div>
          <div class="row-main">
            <div class="row-title">${escHtml(title)}</div>
          </div>
          <div class="row-meta">${escHtml(dur)}</div>
          <div class="row-actions">
            <button class="btn-more-row" title="ตัวเลือกเพิ่มเติม" aria-label="ตัวเลือกเพิ่มเติม">${MORE_ICON_SVG}</button>
          </div>
        `;

        r.querySelector('.btn-more-row').onclick = (e) => {
          e.stopPropagation();
          openRowActionMenu(e.currentTarget, [
            { label: '▶ เล่นจากเพลงนี้', onClick: () => playStack(album.albumlink, origIdx, title) },
            { label: '→ เล่นถัดไป', onClick: () => playNextStack(row.stacklink, title) },
            { label: '+ เพิ่มเข้าคิว', onClick: () => queueStack(row.stacklink, title) },
            { label: '♪ เพิ่มเข้าเพลย์ลิสต์', onClick: () => openAddToPlaylistModal(row.stacklink, title) },
            'sep',
            {
              label: '✎ แก้ไขรายละเอียดเพลง',
              onClick: () => openTrackEditModal(row.media_id, () => {
                openStacklink(album.albumlink, album.name, { pushHistory: false });
              }),
            },
            {
              label: '🗑 ลบเพลงนี้',
              danger: true,
              onClick: () => {
                confirmDelete(
                  `ลบเพลง "${title}"?`,
                  `คำเตือน: ไฟล์เพลง "${title}" จะถูกลบออกจากเครื่อง Audio1 ถาวร ยืนยันหรือไม่?`,
                  async () => {
                    await deleteMediaItem(row.stacklink, title);
                    openStacklink(album.albumlink, album.name, { pushHistory: false });
                  }
                );
              },
            },
          ]);
        };
        r.onclick = () => {
          // Always play from this track's true album index even when sorted differently
          playStack(album.albumlink, origIdx, title);
        };

        table.appendChild(r);
      });
      syncActiveTrackIndicators();
    };

    sortBar.querySelector('#albumTrackSortSelect').onchange = (e) => {
      albumTrackSort = e.target.value;
      renderAlbumRows();
    };
    renderAlbumRows();
  }

  function updateLoadMore(loaded, total) {
    const remaining = Math.max(0, total - loaded);
    if (remaining > 0) {
      el.loadMoreWrap.classList.remove('hidden');
      el.btnLoadMore.textContent = `โหลดเพิ่มเติม (เหลืออีก ${remaining.toLocaleString()} รายการ)`;
    } else {
      el.loadMoreWrap.classList.add('hidden');
    }
  }

  // --- Now Playing Queue Drawer ---
  function openQueueDrawer() {
    el.queueBackdrop.classList.remove('hidden');
    el.queueDrawer.classList.remove('hidden');
    loadQueue();
  }

  function closeQueueDrawer() {
    el.queueBackdrop.classList.add('hidden');
    el.queueDrawer.classList.add('hidden');
  }

  async function loadQueue() {
    if (isBrowserMode()) {
      const q = browserPlayer.queue;
      el.queueCountText.textContent = `${q.length.toLocaleString()} เพลง`;
      el.sideQueueBadge.textContent = String(q.length);

      if (q.length === 0) {
        el.queueList.innerHTML = `<div class="state-box"><h3>ยังไม่มีเพลงในคิว (This Browser)</h3><p>กดเลือกเพลงหรืออัลบั้มเพื่อฟังบนเครื่องนี้</p></div>`;
        return;
      }

      const list = document.createElement('div');
      list.className = 'list-table';
      q.forEach((entry, idx) => {
        const isCurrent = idx === browserPlayer.position;
        const item = document.createElement('div');
        item.className = 'list-row' + (isCurrent ? ' active-track' : '');
        if (entry.media_id) item.setAttribute('data-media-id', String(entry.media_id));
        item.innerHTML = `
          <div class="row-index">${buildStatusLedHtml(idx + 1)}</div>
          <div class="row-main">
            <div class="row-title">${escHtml(entry.title || `Track #${entry.media_id}`)}</div>
            <div class="row-sub">${escHtml([entry.artist, entry.album].filter(Boolean).join(' · '))}</div>
          </div>
          <div class="row-meta">${escHtml(entry.durationDisplay || '')}</div>
          <button class="mini-action-btn icon-only btn-rm" title="ลบออกจากคิว" aria-label="ลบออกจากคิว">×</button>
        `;
        item.querySelector('.btn-rm').onclick = (e) => {
          e.stopPropagation();
          removeQueueItem(idx);
        };
        item.onclick = () => jumpQueue(idx);
        list.appendChild(item);
      });
      el.queueList.innerHTML = '';
      el.queueList.appendChild(list);
      syncActiveTrackIndicators();
      return;
    }

    el.queueList.innerHTML = `<div class="state-box"><div class="spinner"></div><div>กำลังโหลดคิวเพลง…</div></div>`;
    try {
      const xml = await apiFetchText(
        `/shared/mediabrowser.php?centerwidth=1000&type0=nowplaying&value0=${cfg.zone}&offset=0&window=200&force_list=true`
      );
      const parsed = parseBrowseXml(xml);
      el.queueCountText.textContent = `${parsed.count.toLocaleString()} เพลง`;
      el.sideQueueBadge.textContent = String(parsed.count || 0);

      if (parsed.rows.length === 0) {
        el.queueList.innerHTML = `<div class="state-box"><h3>ยังไม่มีเพลงในคิว</h3><p>เลือกเพลงหรืออัลบั้มเพื่อเริ่มฟัง</p></div>`;
        return;
      }

      const list = document.createElement('div');
      list.className = 'list-table';
      parsed.rows.forEach((row, idx) => {
        const title = row.cols.title?.display || 'Untitled';
        const artist = row.cols.artist?.display || '';
        const album = row.cols.album?.display || '';
        const dur = row.cols.duration?.display || '';
        const isCurrent = idx === player.position;

        const item = document.createElement('div');
        item.className = 'list-row' + (isCurrent ? ' active-track' : '');
        if (row.media_id) item.setAttribute('data-media-id', String(row.media_id));
        item.innerHTML = `
          <div class="row-index">${buildStatusLedHtml(idx + 1)}</div>
          <div class="row-main">
            <div class="row-title">${escHtml(title)}</div>
            <div class="row-sub">${escHtml([artist, album].filter(Boolean).join(' · '))}</div>
          </div>
          <div class="row-meta">${escHtml(dur)}</div>
          <button class="mini-action-btn icon-only btn-rm" title="ลบออกจากคิว" aria-label="ลบออกจากคิว">×</button>
        `;
        item.querySelector('.btn-rm').onclick = (e) => {
          e.stopPropagation();
          removeQueueItem(idx);
        };
        item.onclick = () => jumpQueue(idx);
        list.appendChild(item);
      });

      el.queueList.innerHTML = '';
      el.queueList.appendChild(list);
      syncActiveTrackIndicators();
    } catch (err) {
      el.queueList.innerHTML = `<div class="state-box"><p>โหลดคิวไม่สำเร็จ: ${escHtml(err.message)}</p></div>`;
    }
  }

  // ==========================================================================
  // ADMIN / BACKEND FUNCTIONS (HTML5 Uploader, System Info, Tasks, Edit/Art/PL)
  // ==========================================================================

  const ALLOWED_UPLOAD_EXTS = new Set(['mp3', 'wav', 'flac', 'ogg', 'fla', 'wave', 'm3u', 'dff', 'dsf']);
  const MAX_UPLOAD_BYTES = 1000 * 1024 * 1024; // 1000 MB (matches ReQuest SWFUpload limit)

  const uploadState = {
    items: [], // { id, file, name, size, status: 'pending'|'uploading'|'indexing'|'done'|'duplicate'|'error', progress, speedText, message }
    running: false,
    paused: false,
    currentXhr: null,
    nextId: 1,
  };

  function formatBytes(bytes) {
    if (!bytes) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    let v = bytes;
    let i = 0;
    while (v >= 1024 && i < units.length - 1) {
      v /= 1024;
      i++;
    }
    return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
  }

  function updateUploadBadge() {
    const activeCount = uploadState.items.filter(
      (it) => it.status === 'pending' || it.status === 'uploading' || it.status === 'indexing'
    ).length;
    el.sideUploadBadge.textContent = String(activeCount);
    el.sideUploadBadge.classList.toggle('hidden', activeCount === 0);
  }

  function enqueueUploadFiles(fileList) {
    let added = 0;
    let skipped = 0;
    let tooLarge = 0;

    for (const file of fileList) {
      const name = file.name || '';
      // Skip macOS hidden/AppleDouble junk files
      if (!name || name.startsWith('.') || name.startsWith('._')) {
        skipped++;
        continue;
      }
      const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
      if (!ALLOWED_UPLOAD_EXTS.has(ext)) {
        skipped++;
        continue;
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        tooLarge++;
        continue;
      }
      uploadState.items.push({
        id: `up_${uploadState.nextId++}`,
        file,
        name: file.webkitRelativePath || name,
        shortName: name,
        size: file.size,
        status: 'pending',
        progress: 0,
        speedText: '',
        message: 'รอคิวอัปโหลด',
      });
      added++;
    }

    if (added > 0) {
      showToast(`เพิ่มไฟล์เพลงเข้าคิว ${added} ไฟล์` + (skipped ? ` (ข้ามไฟล์ไม่ใช่เพลง ${skipped} ไฟล์)` : ''));
    } else if (tooLarge > 0) {
      showToast(`ไฟล์มีขนาดเกิน 1,000 MB (${tooLarge} ไฟล์)`);
    } else if (skipped > 0) {
      showToast('ไม่พบไฟล์เพลงที่รองรับ (.flac, .wav, .mp3, .dsf, .dff, .ogg, .m3u)');
    }

    updateUploadBadge();
    if (currentRootView === 'upload') renderUploadQueueList();
  }

  async function collectDroppedFiles(dataTransfer) {
    const files = [];
    const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];

    async function readEntry(entry) {
      if (entry.isFile) {
        await new Promise((resolve) => {
          entry.file((f) => {
            files.push(f);
            resolve();
          }, () => resolve());
        });
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        const readAll = async () => {
          const batch = await new Promise((resolve) => reader.readEntries(resolve, () => resolve([])));
          if (batch.length > 0) {
            for (const child of batch) {
              await readEntry(child);
            }
            await readAll();
          }
        };
        await readAll();
      }
    }

    if (items.length && typeof items[0].webkitGetAsEntry === 'function') {
      for (const item of items) {
        const entry = item.webkitGetAsEntry();
        if (entry) await readEntry(entry);
      }
    } else if (dataTransfer.files) {
      files.push(...Array.from(dataTransfer.files));
    }
    return files;
  }

  function uploadPass1(item) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      uploadState.currentXhr = xhr;
      const startTime = Date.now();

      xhr.open('POST', apiUrl('/shared/upload_media.php?pass=1'), true);
      if (useProxy && cfg.target) {
        xhr.setRequestHeader('X-Target-Host', cfg.target);
      }

      xhr.upload.onprogress = (ev) => {
        if (!ev.lengthComputable) return;
        const pct = Math.min(100, Math.round((ev.loaded / ev.total) * 100));
        const elapsedSec = Math.max(0.1, (Date.now() - startTime) / 1000);
        const speed = ev.loaded / elapsedSec;
        item.progress = pct;
        item.speedText = `${pct}% · ${formatBytes(speed)}/s`;
        item.message = `กำลังอัปโหลดไฟล์ไปยัง Audio1 (${item.speedText})`;
        patchUploadRowUI(item);
      };

      xhr.onload = () => {
        uploadState.currentXhr = null;
        const text = (xhr.responseText || '').trim();
        if (xhr.status === 415) {
          reject({ code: 'unsupported', message: 'รูปแบบไฟล์ไม่รองรับ (HTTP 415)' });
          return;
        }
        if (xhr.status === 409) {
          reject({ code: 'duplicate', message: 'มีเพลงนี้อยู่ในคลังแล้ว (HTTP 409)' });
          return;
        }
        if (xhr.status < 200 || xhr.status >= 300) {
          reject({ code: 'http', message: `อัปโหลดไม่สำเร็จ (HTTP ${xhr.status}): ${text.slice(0, 120)}` });
          return;
        }
        resolve(text);
      };

      xhr.onerror = () => {
        uploadState.currentXhr = null;
        reject({ code: 'network', message: 'การเชื่อมต่อขัดข้องระหว่างอัปโหลด' });
      };

      xhr.onabort = () => {
        uploadState.currentXhr = null;
        reject({ code: 'abort', message: 'ยกเลิกการอัปโหลด' });
      };

      const fd = new FormData();
      // Exact field name expected by ReQuest /shared/upload_media.php?pass=1 (SWFUpload Filedata)
      fd.append('Filedata', item.file, item.shortName);
      xhr.send(fd);
    });
  }

  async function processUploadQueue() {
    if (uploadState.running) return;
    uploadState.running = true;
    uploadState.paused = false;
    if (currentRootView === 'upload') renderUploadQueueList();

    while (!uploadState.paused) {
      const next = uploadState.items.find((it) => it.status === 'pending');
      if (!next) break;

      next.status = 'uploading';
      next.progress = 0;
      next.message = 'กำลังอัปโหลดไฟล์ (Pass 1/2)…';
      patchUploadRowUI(next);

      try {
        const pass1Resp = await uploadPass1(next);

        if (pass1Resp.toLowerCase().startsWith('okay ')) {
          const stagedFile = pass1Resp.slice(5).trim();
          next.status = 'indexing';
          next.progress = 100;
          next.message = 'กำลังนำเข้าและจัดทำดัชนีในคลังเพลง (Pass 2/2)…';
          patchUploadRowUI(next);

          const pass2Url = `/shared/upload_media.php?pass=2&file=${encodeURIComponent(stagedFile)}&file_id=${encodeURIComponent(next.id)}&original_name=${encodeURIComponent(next.shortName)}`;
          const pass2Resp = (await apiFetchText(pass2Url)).trim();

          if (pass2Resp.toLowerCase().startsWith('okay')) {
            next.status = 'done';
            next.message = 'นำเข้าสู่คลังเพลงเรียบร้อยแล้ว';
          } else if (pass2Resp.toLowerCase().includes('duplicate')) {
            next.status = 'duplicate';
            next.message = `ซ้ำในคลังเพลง: ${pass2Resp}`;
          } else {
            next.status = 'error';
            next.message = pass2Resp || 'เซิร์ฟเวอร์ไม่สามารถประมวลผลไฟล์ได้';
          }
        } else if (pass1Resp.toLowerCase().startsWith('okay')) {
          next.status = 'done';
          next.progress = 100;
          next.message = 'นำเข้าสู่คลังเพลงเรียบร้อยแล้ว';
        } else if (pass1Resp.toLowerCase().includes('duplicate')) {
          next.status = 'duplicate';
          next.message = pass1Resp;
        } else {
          next.status = 'error';
          next.message = pass1Resp || 'อัปโหลดไม่สำเร็จ';
        }
      } catch (err) {
        if (err && err.code === 'abort') {
          next.status = 'pending';
          next.progress = 0;
          next.message = 'หยุดชั่วคราว (รอเริ่มใหม่)';
          break;
        } else if (err && err.code === 'duplicate') {
          next.status = 'duplicate';
          next.message = err.message;
        } else {
          next.status = 'error';
          next.message = err?.message || String(err);
        }
      }

      updateUploadBadge();
      patchUploadRowUI(next);
    }

    uploadState.running = false;
    updateUploadBadge();
    if (currentRootView === 'upload') renderUploadQueueList();

    const stillPending = uploadState.items.some((it) => it.status === 'pending');
    if (!stillPending && uploadState.items.length > 0 && !uploadState.paused) {
      const okCount = uploadState.items.filter((it) => it.status === 'done').length;
      showToast(`นำเข้าเพลงเสร็จสิ้น (${okCount}/${uploadState.items.length} ไฟล์)`);
    }
  }

  function renderUploadView() {
    el.contentRoot.innerHTML = `
      <div class="admin-stack">
        <div class="upload-dropzone" id="uploadDropzone">
          <div class="upload-dropzone-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
              <polyline points="17 8 12 3 7 8"/>
              <line x1="12" y1="3" x2="12" y2="15"/>
            </svg>
          </div>
          <h3>นำเข้าเพลงเข้าสู่เครื่อง Audio1 (HTML5 แทน Flash)</h3>
          <p>ลากไฟล์เพลงหรือโฟลเดอร์ทั้งอัลบั้มมาวางที่นี่ เพื่ออัปโหลดและนำเข้าคลังเพลงอัตโนมัติ (รองรับสูงสุด 1,000 MB / ไฟล์)</p>
          <div class="upload-picker-row">
            <button class="btn-primary" id="btnPickAudioFiles">เลือกไฟล์เพลง</button>
            <button class="btn-secondary" id="btnPickAudioFolder">เลือกโฟลเดอร์ทั้งอัลบั้ม</button>
          </div>
          <div class="format-pills">
            ${['FLAC', 'WAV', 'DSF', 'DFF', 'MP3', 'OGG', 'M3U'].map((f) => `<span class="format-pill">${f}</span>`).join('')}
          </div>
          <input type="file" id="inputAudioFiles" multiple accept=".mp3,.wav,.flac,.ogg,.fla,.wave,.m3u,.dff,.dsf" class="hidden" />
          <input type="file" id="inputAudioFolder" webkitdirectory multiple class="hidden" />
        </div>

        <div class="admin-card" id="uploadQueueCard">
          <div class="upload-toolbar">
            <div class="upload-stats" id="uploadStatsText">ยังไม่มีไฟล์ในคิว</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button class="btn-primary" id="btnStartUpload">เริ่มนำเข้าเพลง</button>
              <button class="btn-secondary hidden" id="btnPauseUpload">หยุดชั่วคราว</button>
              <button class="btn-secondary" id="btnClearDoneUpload">ล้างที่เสร็จแล้ว</button>
              <button class="btn-secondary" id="btnClearAllUpload">ล้างคิวทั้งหมด</button>
            </div>
          </div>
          <div class="upload-list" id="uploadList"></div>
        </div>
      </div>
    `;

    const dz = $('uploadDropzone');
    const inFiles = $('inputAudioFiles');
    const inFolder = $('inputAudioFolder');

    $('btnPickAudioFiles').onclick = () => inFiles.click();
    $('btnPickAudioFolder').onclick = () => inFolder.click();

    inFiles.onchange = () => {
      if (inFiles.files && inFiles.files.length) {
        enqueueUploadFiles(Array.from(inFiles.files));
        inFiles.value = '';
      }
    };
    inFolder.onchange = () => {
      if (inFolder.files && inFolder.files.length) {
        enqueueUploadFiles(Array.from(inFolder.files));
        inFolder.value = '';
      }
    };

    dz.addEventListener('dragover', (e) => {
      e.preventDefault();
      dz.classList.add('dragover');
    });
    dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
    dz.addEventListener('drop', async (e) => {
      e.preventDefault();
      dz.classList.remove('dragover');
      const files = await collectDroppedFiles(e.dataTransfer);
      if (files.length) enqueueUploadFiles(files);
    });

    $('btnStartUpload').onclick = () => processUploadQueue();
    $('btnPauseUpload').onclick = () => {
      uploadState.paused = true;
      if (uploadState.currentXhr) uploadState.currentXhr.abort();
      showToast('หยุดการนำเข้าเพลงชั่วคราวแล้ว');
      renderUploadQueueList();
    };
    $('btnClearDoneUpload').onclick = () => {
      uploadState.items = uploadState.items.filter((it) => it.status !== 'done' && it.status !== 'duplicate');
      updateUploadBadge();
      renderUploadQueueList();
    };
    $('btnClearAllUpload').onclick = () => {
      if (uploadState.running) {
        uploadState.paused = true;
        if (uploadState.currentXhr) uploadState.currentXhr.abort();
      }
      uploadState.items = [];
      updateUploadBadge();
      renderUploadQueueList();
    };

    renderUploadQueueList();
  }

  function statusLabel(status) {
    switch (status) {
      case 'pending': return 'รอคิว';
      case 'uploading': return 'กำลังอัปโหลด';
      case 'indexing': return 'กำลังนำเข้าคลัง';
      case 'done': return 'สำเร็จ';
      case 'duplicate': return 'ซ้ำในคลัง';
      case 'error': return 'ผิดพลาด';
      default: return status;
    }
  }

  function renderUploadQueueList() {
    const listEl = $('uploadList');
    const statsEl = $('uploadStatsText');
    const startBtn = $('btnStartUpload');
    const pauseBtn = $('btnPauseUpload');
    if (!listEl || !statsEl) return;

    const total = uploadState.items.length;
    const done = uploadState.items.filter((i) => i.status === 'done').length;
    const pending = uploadState.items.filter((i) => i.status === 'pending').length;
    const totalBytes = uploadState.items.reduce((acc, i) => acc + i.size, 0);

    statsEl.innerHTML = total
      ? `ทั้งหมด <strong>${total}</strong> ไฟล์ (${formatBytes(totalBytes)}) · สำเร็จ <strong>${done}</strong> · รอคิว <strong>${pending}</strong>`
      : 'ยังไม่มีไฟล์ในคิว — เลือกไฟล์หรือลากโฟลเดอร์เพลงมาวางด้านบน';

    startBtn.disabled = uploadState.running || pending === 0;
    startBtn.classList.toggle('hidden', uploadState.running);
    pauseBtn.classList.toggle('hidden', !uploadState.running);

    if (total === 0) {
      listEl.innerHTML = '';
      return;
    }

    listEl.innerHTML = uploadState.items
      .map(
        (it) => `
      <div class="upload-item" id="row_${it.id}">
        <div class="upload-item-top">
          <div class="upload-item-name" title="${escHtml(it.name)}">${escHtml(it.name)}</div>
          <div class="upload-item-size">${formatBytes(it.size)}</div>
          <span class="status-pill ${it.status}" id="pill_${it.id}">${statusLabel(it.status)}</span>
        </div>
        <div class="progress-track">
          <div class="progress-fill ${it.status === 'indexing' ? 'indexing' : it.status === 'done' ? 'done' : it.status === 'error' ? 'error' : ''}" id="bar_${it.id}" style="width:${it.progress}%"></div>
        </div>
        <div class="upload-item-msg" id="msg_${it.id}">${escHtml(it.message)}</div>
      </div>`
      )
      .join('');
  }

  function patchUploadRowUI(item) {
    const pill = $(`pill_${item.id}`);
    const bar = $(`bar_${item.id}`);
    const msg = $(`msg_${item.id}`);
    if (pill) {
      pill.className = `status-pill ${item.status}`;
      pill.textContent = statusLabel(item.status);
    }
    if (bar) {
      bar.className = `progress-fill ${item.status === 'indexing' ? 'indexing' : item.status === 'done' ? 'done' : item.status === 'error' ? 'error' : ''}`;
      bar.style.width = `${item.progress}%`;
    }
    if (msg) {
      msg.textContent = item.message;
    }
  }

  // --- System Info & Storage Dashboard ---
  function parseGbNumber(str) {
    const m = String(str || '').replace(/,/g, '').match(/([\d.]+)\s*(TB|GB|MB)?/i);
    if (!m) return 0;
    let val = parseFloat(m[1]) || 0;
    const unit = (m[2] || 'GB').toUpperCase();
    if (unit === 'TB') val *= 1024;
    if (unit === 'MB') val /= 1024;
    return val;
  }

  async function loadSystemView() {
    const seq = ++loadSeq;
    showLoading('กำลังโหลดสถานะระบบ…');
    try {
      const xml = await apiFetchText('/shared/configtools.php?cmd=systeminfo&firstload=true', { method: 'POST' });
      if (seq !== loadSeq) return;
      const doc = parseXmlDoc(xml);

      const infoMap = {};
      const infoList = [];
      for (const node of doc.querySelectorAll('info')) {
        const key = node.getAttribute('key') || '';
        const display = node.getAttribute('display') || key;
        const value = node.getAttribute('value') || '';
        infoMap[key.toLowerCase()] = { key, display, value };
        infoList.push({ key, display, value });
      }

      const getVal = (...keys) => {
        for (const k of keys) {
          const hit = infoMap[k.toLowerCase()];
          if (hit && hit.value) return hit.value;
        }
        return '—';
      };

      const albums = getVal('SYSTEMINFO:Albums');
      const artists = getVal('SYSTEMINFO:Artists');
      const tracks = getVal('SYSTEMINFO:Media_Classical', 'SYSTEMINFO:Media');
      const playlists = getVal('SYSTEMINFO:Playlists');
      const catalog = getVal('SYSTEMINFO:Catalog');
      const capacity = getVal('SYSTEMINFO:Capacity');
      const free = getVal('SYSTEMINFO:Freespace');
      const dbSpace = getVal('SYSTEMINFO:OSPartitionSpaceAdequate');

      const usedGb = parseGbNumber(catalog);
      const totalGb = parseGbNumber(capacity);
      const pct = totalGb > 0 ? Math.min(100, Math.round((usedGb / totalGb) * 100)) : 0;

      const hardwareFields = [
        ['Serial / ชื่อเครื่อง', getVal('SYSTEMINFO:UnitSerialNumber')],
        ['Firmware Version', getVal('SYSTEMINFO:FirmwareVersion')],
        ['IP Address', getVal('NETWORK:IP')],
        ['MAC Address', getVal('SYSTEMINFO:MacAddress')],
        ['เปิดเครื่องล่าสุด (Start Time)', getVal('SYSTEMINFO:CurrentStartTime')],
        ['Database Available Space', dbSpace],
      ];

      el.contentRoot.innerHTML = `
        <div class="admin-stack">
          <div class="kpi-grid">
            <div class="kpi-card"><div class="kpi-label">อัลบั้ม</div><div class="kpi-value">${escHtml(albums)}</div></div>
            <div class="kpi-card"><div class="kpi-label">ศิลปิน</div><div class="kpi-value">${escHtml(artists)}</div></div>
            <div class="kpi-card"><div class="kpi-label">เพลงทั้งหมด</div><div class="kpi-value">${escHtml(tracks)}</div></div>
            <div class="kpi-card"><div class="kpi-label">เพลย์ลิสต์</div><div class="kpi-value">${escHtml(playlists)}</div></div>
          </div>

          <div class="admin-card">
            <div class="admin-card-head">
              <div>
                <h2>พื้นที่จัดเก็บคลังเพลง (Storage)</h2>
                <div class="admin-card-sub">ใช้งานไปแล้ว ${pct}% ของความจุทั้งหมด</div>
              </div>
              <button class="btn-secondary" id="btnRefreshSystem">รีเฟรชข้อมูล</button>
            </div>
            <div class="storage-bar"><div class="storage-bar-fill" style="width:${pct}%"></div></div>
            <div class="storage-meta">
              <span>ใช้งานแล้ว (Catalog): <strong>${escHtml(catalog)}</strong></span>
              <span>พื้นที่ว่าง (Free): <strong>${escHtml(free)}</strong></span>
              <span>ความจุรวม (Capacity): <strong>${escHtml(capacity)}</strong></span>
            </div>
          </div>

          <div class="admin-card">
            <div class="admin-card-head">
              <h2>ข้อมูลเครื่อง &amp; เครือข่าย</h2>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button class="btn-primary" id="btnSysGoUpload">นำเข้าเพลงใหม่</button>
                <button class="btn-secondary" id="btnSysGoTasks">เปิดจัดการงาน / สแกนคลัง</button>
              </div>
            </div>
            <div class="info-grid">
              ${hardwareFields
                .map(
                  ([k, v]) => `
                <div class="info-row">
                  <div class="info-row-key">${escHtml(k)}</div>
                  <div class="info-row-val">${escHtml(v)}</div>
                </div>`
                )
                .join('')}
            </div>
          </div>

          ${renderAudio1PowerCardHtml()}
        </div>
      `;

      $('btnRefreshSystem').onclick = () => loadSystemView();
      $('btnSysGoUpload').onclick = () => selectRootView('upload');
      $('btnSysGoTasks').onclick = () => selectRootView('tasks');
      wireAudio1PowerEvents();
    } catch (err) {
      if (seq !== loadSeq) return;
      showError(err.message);
    }
  }

  // --- Music Server (Audio1) Power Controls: Restart & Shutdown ---
  async function sendAudio1PowerCmd(cmd) {
    const isRestart = cmd === 'restart';
    const label = isRestart ? 'รีสตาร์ทเครื่อง Audio1' : 'ปิดเครื่อง Audio1';
    try {
      // Official ReQuest Audio1 / SPOS commands from /settings.js (st_rebootfinish & st_shutdownfinish)
      await apiFetchText(`/shared/taskmanager.php?task=system&cmd=${encodeURIComponent(cmd)}`, {
        method: 'POST',
      });
      if (isRestart) {
        setConnStatus('error', 'Audio1 กำลังรีสตาร์ท…');
        showToast('ส่งคำสั่งรีสตาร์ทเครื่อง Audio1 แล้ว (ใช้เวลาประมาณ 1–2 นาที)');
      } else {
        setConnStatus('error', 'Audio1 กำลังปิดเครื่อง…');
        showToast('ส่งคำสั่งปิดเครื่อง Audio1 แล้ว (ต้องกดปุ่มที่ตัวเครื่องหากต้องการเปิดใหม่)');
      }
      const outEl = $('serverOpsOutput');
      if (outEl) {
        outEl.textContent =
          `POST /shared/taskmanager.php?task=system&cmd=${cmd}\n` +
          `──────────────────────────────────────────────────────────\n` +
          (isRestart
            ? `  🔄 ส่งคำสั่งรีสตาร์ท Music Server (Audio1 · ${cfg.target}) เรียบร้อยแล้ว\n  กรุณารอประมาณ 1–2 นาที ระบบจะเชื่อมต่อกลับอัตโนมัติ`
            : `  ⏻ ส่งคำสั่งปิดเครื่อง Music Server (Audio1 · ${cfg.target}) เรียบร้อยแล้ว\n  เครื่องกำลัง Shutdown อย่างปลอดภัย`);
      }
    } catch (err) {
      showToast(`${label}ไม่สำเร็จ: ${err.message}`);
    }
  }

  function renderAudio1PowerCardHtml() {
    return `
      <div class="admin-card">
        <div class="admin-card-head">
          <div>
            <h2>ควบคุมเครื่อง Music Server (Audio1)</h2>
            <div class="admin-card-sub">สั่งรีสตาร์ทหรือปิดเครื่อง ReQuest Audio1 (${escHtml(cfg.target)}) อย่างปลอดภัยผ่านระบบภายในเครื่อง</div>
          </div>
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
          <button class="btn-secondary" id="btnAudio1Restart">🔄 รีสตาร์ท Audio1 (Restart)</button>
          <button class="btn-danger" id="btnAudio1Shutdown">⏻ ปิดเครื่อง Audio1 (Shutdown)</button>
        </div>
        <div class="admin-card-sub" style="margin-top:8px;">
          ⚠️ หมายเหตุ: หากสั่ง <strong>ปิดเครื่อง (Shutdown)</strong> จะต้องกดปุ่ม Power ที่ตัวเครื่อง Audio1 เพื่อเปิดใช้งานใหม่อีกครั้ง
        </div>
      </div>
    `;
  }

  function wireAudio1PowerEvents() {
    const btnRestart = $('btnAudio1Restart');
    if (btnRestart) {
      btnRestart.onclick = () => {
        confirmDelete(
          'ยืนยันรีสตาร์ทเครื่อง Music Server (Audio1)?',
          `เครื่อง Audio1 (${cfg.target}) จะหยุดเล่นเพลงและรีบูตระบบใหม่ทั้งหมด ใช้เวลาประมาณ 1–2 นาที — ต้องการดำเนินการต่อหรือไม่?`,
          () => sendAudio1PowerCmd('restart')
        );
      };
    }
    const btnShutdown = $('btnAudio1Shutdown');
    if (btnShutdown) {
      btnShutdown.onclick = () => {
        confirmDelete(
          'ยืนยันปิดเครื่อง Music Server (Audio1)?',
          `เครื่อง Audio1 (${cfg.target}) จะปิดระบบ (Shutdown) อย่างปลอดภัย และไม่สามารถเปิดกลับผ่านหน้าเว็บได้ (ต้องกดปุ่ม Power ที่ตัวเครื่อง) — ยืนยันการปิดเครื่องหรือไม่?`,
          () => sendAudio1PowerCmd('stop')
        );
      };
    }
  }

  // --- Task Manager & Library Rescan + Server Operations Console ---
  let serverOpsLogTimer = null;

  function stopServerOpsLogPolling() {
    if (serverOpsLogTimer) {
      clearInterval(serverOpsLogTimer);
      serverOpsLogTimer = null;
    }
  }

  async function runServerOpsAction(action, { silent = false } = {}) {
    const outEl = $('serverOpsOutput');
    const titleEl = $('serverOpsConsoleTitle');
    const liveBadge = $('serverOpsLiveBadge');
    const liveBtn = $('btnOpsToggleLive');
    if (!outEl) return;

    if (!useProxy) {
      outEl.textContent = '⚠️ ฟีเจอร์นี้ต้องรันผ่าน server.py (หรือ Docker Container บน Ubuntu Server)';
      return;
    }

    if (action !== 'logs') {
      stopServerOpsLogPolling();
      if (liveBadge) liveBadge.classList.add('hidden');
      if (liveBtn) liveBtn.classList.add('hidden');
    }

    const labels = {
      status: 'สถานะระบบ (docker compose ps)',
      logs: 'Log สด (docker compose logs -f thebeast)',
      update: 'ตรวจสอบและอัปเดตเวอร์ชันจาก GitHub',
      restart: 'รีสตาร์ทเซิร์ฟเวอร์ TheBeast',
      stop: 'หยุดระบบ (docker compose down)',
    };
    if (titleEl) titleEl.textContent = labels[action] || action;
    if (!silent) outEl.textContent = 'กำลังรันคำสั่ง…';

    try {
      let resp;
      if (action === 'status' || action === 'logs') {
        resp = await fetch(`/api/server-ops?action=${encodeURIComponent(action)}`, { cache: 'no-store' });
      } else {
        resp = await fetch('/api/server-ops', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action }),
        });
      }
      const data = await resp.json();
      if (!resp.ok) {
        outEl.textContent = `❌ เกิดข้อผิดพลาด: ${data.error || resp.status}`;
        return;
      }
      outEl.textContent = data.output || JSON.stringify(data, null, 2);
      if (action === 'logs') {
        outEl.scrollTop = outEl.scrollHeight;
        if (liveBadge) liveBadge.classList.remove('hidden');
        if (liveBtn) {
          liveBtn.classList.remove('hidden');
          liveBtn.textContent = serverOpsLogTimer ? '⏸ หยุดสด' : '▶ ดูสดอัตโนมัติ';
        }
      }
      if (action === 'restart') {
        showToast('กำลังรีสตาร์ทเซิร์ฟเวอร์… จะเชื่อมต่อใหม่ใน 3 วินาที');
        setTimeout(() => {
          if (currentRootView === 'tasks') runServerOpsAction('status');
        }, 3500);
      }
    } catch (err) {
      outEl.textContent = `❌ เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ: ${err.message}`;
    }
  }

  function renderServerOpsCardHtml() {
    const cmds = [
      {
        key: 'status',
        label: 'ดูสถานะ',
        cmd: 'cd /opt/thebeast && docker compose ps',
        btnText: '▶ ดูสถานะ',
        btnCls: 'btn-primary',
      },
      {
        key: 'logs',
        label: 'ดู Log สด',
        cmd: 'cd /opt/thebeast && docker compose logs -f thebeast',
        btnText: '▶ ดู Log สด',
        btnCls: 'btn-secondary',
      },
      {
        key: 'update',
        label: 'บังคับอัปเดตทันที',
        cmd: 'cd /opt/thebeast && docker compose pull && docker compose up -d thebeast',
        btnText: '▶ เช็ก/อัปเดต',
        btnCls: 'btn-secondary',
      },
      {
        key: 'stop',
        label: 'หยุดระบบ',
        cmd: 'cd /opt/thebeast && docker compose down',
        btnText: '⏹ หยุดระบบ',
        btnCls: 'btn-danger',
      },
    ];

    return `
      <div class="admin-card">
        <div class="admin-card-head">
          <div>
            <h2>คำสั่งดูแลระบบ (TheBeast Server / Docker)</h2>
            <div class="admin-card-sub">กดเพื่อรันดูสถานะ, ดู Log สด, เช็กอัปเดตจาก GitHub หรือคัดลอกคำสั่งไปรันบน Ubuntu Server</div>
          </div>
          <button class="btn-secondary" id="btnOpsRestartTop" title="รีสตาร์ทคอนเทนเนอร์ TheBeast">🔄 รีสตาร์ท</button>
        </div>

        <div class="ops-cmd-list">
          ${cmds.map((c) => `
            <div class="ops-cmd-row">
              <div class="ops-cmd-info">
                <div class="ops-cmd-label">${escHtml(c.label)}</div>
                <div class="ops-cmd-code">${escHtml(c.cmd)}</div>
              </div>
              <div class="ops-cmd-actions">
                <button class="${c.btnCls}" data-ops-run="${escHtml(c.key)}" style="height:32px;padding:0 12px;font-size:12.5px;">${escHtml(c.btnText)}</button>
                <button class="mini-action-btn" data-ops-copy="${escHtml(c.cmd)}" title="คัดลอกคำสั่ง">📋 คัดลอก</button>
              </div>
            </div>
          `).join('')}
        </div>

        <div class="ops-console-wrap">
          <div class="ops-console-head">
            <span class="ops-console-title">
              <span class="ops-live-dot hidden" id="serverOpsLiveBadge"></span>
              <span id="serverOpsConsoleTitle">สถานะระบบ (docker compose ps)</span>
            </span>
            <div style="display:flex;gap:6px;align-items:center;">
              <button class="mini-action-btn hidden" id="btnOpsToggleLive">⏸ หยุดสด</button>
              <button class="mini-action-btn" id="btnOpsCopyOutput">📋 คัดลอกผลลัพธ์</button>
            </div>
          </div>
          <pre class="ops-console-pre" id="serverOpsOutput">กำลังตรวจสอบสถานะเซิร์ฟเวอร์…</pre>
        </div>
      </div>
    `;
  }

  function wireServerOpsEvents() {
    document.querySelectorAll('[data-ops-copy]').forEach((btn) => {
      btn.onclick = () => copyTextToClipboard(btn.dataset.opsCopy, 'คำสั่ง');
    });

    document.querySelectorAll('[data-ops-run]').forEach((btn) => {
      btn.onclick = () => {
        const key = btn.dataset.opsRun;
        if (key === 'logs') {
          stopServerOpsLogPolling();
          serverOpsLogTimer = setInterval(() => {
            if (currentRootView !== 'tasks') {
              stopServerOpsLogPolling();
              return;
            }
            runServerOpsAction('logs', { silent: true });
          }, 3000);
          runServerOpsAction('logs');
          return;
        }
        if (key === 'stop') {
          confirmDelete(
            'ยืนยันหยุดระบบ TheBeast Server?',
            'คำสั่งหยุดระบบ (docker compose down) จะปิดหน้าเว็บ TheBeast จนกว่าจะสั่งเปิดใหม่บนเครื่อง Ubuntu — ต้องการดำเนินการต่อหรือไม่?',
            () => runServerOpsAction('stop')
          );
          return;
        }
        runServerOpsAction(key);
      };
    });

    const restartBtn = $('btnOpsRestartTop');
    if (restartBtn) {
      restartBtn.onclick = () => {
        confirmDelete(
          'รีสตาร์ท TheBeast Server?',
          'ระบบจะหยุดชั่วคราว ~2–3 วินาทีแล้วเปิดกลับมาใหม่อัตโนมัติ (ไม่กระทบเพลงที่กำลังเล่นบน Audio1)',
          () => runServerOpsAction('restart')
        );
      };
    }

    const liveBtn = $('btnOpsToggleLive');
    if (liveBtn) {
      liveBtn.onclick = () => {
        if (serverOpsLogTimer) {
          stopServerOpsLogPolling();
          liveBtn.textContent = '▶ ดูสดอัตโนมัติ';
          const badge = $('serverOpsLiveBadge');
          if (badge) badge.classList.add('hidden');
        } else {
          serverOpsLogTimer = setInterval(() => {
            if (currentRootView !== 'tasks') {
              stopServerOpsLogPolling();
              return;
            }
            runServerOpsAction('logs', { silent: true });
          }, 3000);
          liveBtn.textContent = '⏸ หยุดสด';
          const badge = $('serverOpsLiveBadge');
          if (badge) badge.classList.remove('hidden');
          runServerOpsAction('logs', { silent: true });
        }
      };
    }

    const copyOutBtn = $('btnOpsCopyOutput');
    if (copyOutBtn) {
      copyOutBtn.onclick = () => {
        const txt = $('serverOpsOutput')?.textContent || '';
        copyTextToClipboard(txt, 'ผลลัพธ์');
      };
    }
  }

  async function sendTaskCmd(taskName, cmd, label) {
    try {
      const confirmed = taskName === 'cd' ? '&confirmed=true' : '';
      await apiFetchText(`/shared/taskmanager.php?task=${encodeURIComponent(taskName)}&cmd=${encodeURIComponent(cmd)}${confirmed}`, {
        method: 'POST',
      });
      showToast(`ส่งคำสั่ง ${cmd} สำหรับ "${label || taskName}" แล้ว`);
      setTimeout(loadTasksView, 700);
    } catch (err) {
      showToast('สั่งงานระบบไม่สำเร็จ: ' + err.message);
    }
  }

  async function loadTasksView() {
    const seq = ++loadSeq;
    stopServerOpsLogPolling();
    showLoading('กำลังโหลดรายการงานระบบ…');

    let tasks = [];
    let taskErr = '';
    try {
      const xml = await apiFetchText('/shared/taskmanager.php', { method: 'POST' });
      if (seq !== loadSeq) return;
      const doc = parseXmlDoc(xml);

      tasks = Array.from(doc.querySelectorAll('task')).map((t) => {
        const attr = (n) => t.getAttribute(n) || t.querySelector(n)?.textContent?.trim() || '';
        const actions = Array.from(t.querySelectorAll('action, button, cmd')).map((a) => ({
          cmd: a.getAttribute('cmd') || a.getAttribute('name') || a.getAttribute('value') || a.textContent.trim(),
          display: a.getAttribute('display') || a.getAttribute('label') || a.getAttribute('cmd') || a.textContent.trim(),
        }));
        return {
          name: attr('name') || attr('id') || attr('task'),
          display: attr('display') || attr('title') || attr('name') || 'System Task',
          status: attr('status_display') || attr('status') || attr('state') || '',
          description: attr('status_text') || attr('description') || attr('message') || attr('help') || attr('progress') || '',
          running: (attr('running') || attr('active') || '').toLowerCase() === 'true' || (attr('status') || '').toLowerCase() === 'on' || (attr('status_display') || '').toLowerCase().includes('running'),
          actions,
        };
      });
    } catch (err) {
      if (seq !== loadSeq) return;
      taskErr = err.message;
    }

    el.contentRoot.innerHTML = `
      <div class="admin-stack">
        ${renderAudio1PowerCardHtml()}

        ${renderServerOpsCardHtml()}

        <div class="admin-card">
          <div class="admin-card-head">
            <div>
              <h2>คำสั่งด่วนสำหรับจัดการคลังเพลง</h2>
              <div class="admin-card-sub">ใช้สแกนเพลงใหม่หรืออัปเดตปกอัลบั้มบนเครื่อง Audio1</div>
            </div>
            <button class="btn-secondary" id="btnRefreshTasks">รีเฟรชสถานะ</button>
          </div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;">
            <button class="btn-primary" id="btnQuickScan">สแกนคลังเพลงใหม่ (Consistency Check)</button>
            <button class="btn-secondary" id="btnQuickArtLookup">ค้นหาปกอัลบั้มอัตโนมัติ</button>
            <button class="btn-secondary" id="btnQuickArtCache">สร้างแคชปกอัลบั้มใหม่</button>
          </div>
        </div>

        <div class="admin-card">
          <div class="admin-card-head">
            <h2>รายการงานพื้นหลัง (Task Manager)</h2>
            <span class="admin-card-sub">${tasks.length} งาน</span>
          </div>
          <div class="task-list" id="taskListRoot"></div>
        </div>
      </div>
    `;

    wireAudio1PowerEvents();
    wireServerOpsEvents();
    runServerOpsAction('status');

    $('btnRefreshTasks').onclick = () => loadTasksView();
    $('btnQuickScan').onclick = () => sendTaskCmd('consistency', 'start', 'Consistency Check');
    $('btnQuickArtLookup').onclick = () => sendTaskCmd('mediaart', 'start', 'Cover Art Lookup');
    $('btnQuickArtCache').onclick = () => sendTaskCmd('imagecache', 'start', 'Cover Art Caching');

    const root = $('taskListRoot');
    if (taskErr) {
      root.innerHTML = `<div class="state-box"><p>ไม่สามารถดึงรายการ Task จาก Audio1: ${escHtml(taskErr)}</p></div>`;
      return;
    }
    if (tasks.length === 0) {
      root.innerHTML = `<div class="state-box"><p>ไม่พบรายการ Task จากเซิร์ฟเวอร์</p></div>`;
      return;
    }

    tasks.forEach((task) => {
      const card = document.createElement('div');
      card.className = 'task-item';
      const pillClass = task.running ? 'uploading' : 'pending';
      card.innerHTML = `
        <div class="task-info">
          <div class="task-name">
            <span>${escHtml(task.display)}</span>
            ${task.status ? `<span class="status-pill ${pillClass}">${escHtml(task.status)}</span>` : ''}
          </div>
          ${task.description ? `<div class="task-desc">${escHtml(task.description)}</div>` : ''}
        </div>
        <div class="task-actions"></div>
      `;
      const actWrap = card.querySelector('.task-actions');
      const cmds = task.actions.length
        ? task.actions
        : task.name
          ? [
              { cmd: 'start', display: 'เริ่มทำงาน' },
              { cmd: 'stop', display: 'หยุด' },
            ]
          : [];
      cmds.forEach((a) => {
        if (!a.cmd) return;
        const b = document.createElement('button');
        b.className = a.cmd === 'start' ? 'btn-secondary' : 'mini-action-btn';
        b.textContent = a.display;
        b.onclick = () => sendTaskCmd(task.name, a.cmd, task.display);
        actWrap.appendChild(b);
      });
      root.appendChild(card);
    });
  }

  // --- Metadata Editing (/shared/mediaedit.php) ---
  let editingAlbum = null;

  function openEditAlbumModal(album) {
    editingAlbum = album;
    el.editAlbum.value = album.name || '';
    el.editArtist.value = album.artist || '';
    el.editGenre.value = album.genre || '';
    el.editRecordDate.value = album.recorddate || '';
    el.editDisk.value = album.disk || '';
    el.editModal.classList.remove('hidden');
  }

  function closeEditAlbumModal() {
    el.editModal.classList.add('hidden');
    editingAlbum = null;
  }

  async function saveAlbumMetadata() {
    if (!editingAlbum) return;
    const nextVals = {
      album: el.editAlbum.value.trim(),
      artist: el.editArtist.value.trim(),
      genre: el.editGenre.value.trim(),
      recorddate: el.editRecordDate.value.trim(),
      disk: el.editDisk.value.trim(),
    };
    if (!nextVals.album || !nextVals.artist || !nextVals.genre) {
      showToast('กรุณากรอก ชื่ออัลบั้ม, ศิลปิน และแนวเพลง ให้ครบ');
      return;
    }

    const oldVals = {
      album: editingAlbum.name || '',
      artist: editingAlbum.artist || '',
      genre: editingAlbum.genre || '',
      recorddate: editingAlbum.recorddate || '',
      disk: editingAlbum.disk || '',
    };

    const params = [];
    let idx = 0;
    for (const [k, v] of Object.entries(nextVals)) {
      if (v !== oldVals[k]) {
        params.push(`field${idx}=${encodeURIComponent(k)}`);
        params.push(`newvalue${idx}=${encodeURIComponent(v)}`);
        params.push(`oldvalue${idx}=${encodeURIComponent(oldVals[k])}`);
        idx++;
      }
    }

    if (idx === 0) {
      closeEditAlbumModal();
      showToast('ไม่มีข้อมูลที่เปลี่ยนแปลง');
      return;
    }

    params.push(`mixed=${encodeURIComponent('< mixed >')}`);
    params.push(`successmessage=${encodeURIComponent('Updated')}`);

    try {
      const targetStack = editingAlbum.albumlink;
      await apiFetchText(`/shared/mediaedit.php?${targetStack}&${params.join('&')}`, { method: 'POST' });
      const updatedTitle = nextVals.album;
      // Rebuild stacklink if album name changed
      const newStack = targetStack.replace(
        /value0=[^&]*/,
        `value0=${encodeURIComponent(updatedTitle)}`
      );
      closeEditAlbumModal();
      showToast('บันทึกข้อมูลอัลบั้มเรียบร้อยแล้ว');
      openStacklink(newStack, updatedTitle, { pushHistory: false });
    } catch (err) {
      showToast('บันทึกข้อมูลไม่สำเร็จ: ' + err.message);
    }
  }

  // --- Cover Art Upload (/shared/mediaart.php?cmd=upload) ---
  let artTargetAlbum = null;
  let selectedArtFile = null;

  function openArtModal(album) {
    artTargetAlbum = album;
    selectedArtFile = null;
    el.artFileInput.value = '';
    el.btnSaveArt.disabled = true;
    const currentUrl = buildArtUrl(album.artlink, 300);
    if (currentUrl) {
      el.artUploadPreview.src = currentUrl;
      el.artUploadPreview.classList.remove('hidden');
    } else {
      el.artUploadPreview.classList.add('hidden');
    }
    el.artModal.classList.remove('hidden');
  }

  function closeArtModal() {
    el.artModal.classList.add('hidden');
    artTargetAlbum = null;
    selectedArtFile = null;
  }

  function handleArtFileChosen(file) {
    if (!file || !file.type.startsWith('image/')) {
      showToast('กรุณาเลือกไฟล์รูปภาพ (.jpg / .png / .webp)');
      return;
    }
    selectedArtFile = file;
    el.btnSaveArt.disabled = false;
    const reader = new FileReader();
    reader.onload = () => {
      el.artUploadPreview.src = reader.result;
      el.artUploadPreview.classList.remove('hidden');
    };
    reader.readAsDataURL(file);
  }

  async function uploadNewCoverArt() {
    if (!artTargetAlbum || !selectedArtFile) return;
    el.btnSaveArt.disabled = true;
    try {
      const fd = new FormData();
      fd.append('file_data', selectedArtFile, selectedArtFile.name);
      const url = `/shared/mediaart.php?${artTargetAlbum.albumlink}&cmd=upload&file_name=${encodeURIComponent(selectedArtFile.name)}`;
      const resp = await fetch(apiUrl(url), {
        method: 'POST',
        headers: apiHeaders(),
        body: fd,
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const albumLink = artTargetAlbum.albumlink;
      const albumName = artTargetAlbum.name;
      closeArtModal();
      showToast('อัปโหลดรูปปกอัลบั้มเรียบร้อยแล้ว');
      // Refresh album detail with cache-busted reload
      openStacklink(albumLink, albumName, { pushHistory: false });
    } catch (err) {
      el.btnSaveArt.disabled = false;
      showToast('อัปโหลดรูปปกไม่สำเร็จ: ' + err.message);
    }
  }

  // --- Playlist Add & Remove ---
  let plTargetStack = '';
  let plTargetLabel = '';

  async function openAddToPlaylistModal(stacklink, label) {
    plTargetStack = stacklink;
    plTargetLabel = label;
    el.plModalTargetName.textContent = label;
    el.newPlaylistName.value = '';
    el.plPickList.innerHTML = `<div class="state-box" style="padding:20px;"><div class="spinner"></div></div>`;
    el.playlistModal.classList.remove('hidden');

    try {
      const xml = await apiFetchText(
        `/shared/mediabrowser.php?centerwidth=1000&type0=playlists&no_counts=true&mime=${encodeURIComponent(MIME_FILTER)}&force_list=true`
      );
      const parsed = parseBrowseXml(xml);
      if (parsed.rows.length === 0) {
        el.plPickList.innerHTML = `<div style="padding:12px;color:var(--text-2);font-size:13px;">ยังไม่มีเพลย์ลิสต์ — พิมพ์ชื่อด้านบนเพื่อสร้างใหม่ได้เลย</div>`;
        return;
      }
      el.plPickList.innerHTML = '';
      parsed.rows.forEach((row) => {
        const name = row.cols.playlist?.display || '';
        if (!name) return;
        const btn = document.createElement('button');
        btn.className = 'pl-pick-item';
        btn.innerHTML = `<span>${escHtml(name)}</span><span style="color:var(--gold);font-size:12px;">+ เพิ่ม</span>`;
        btn.onclick = () => addToPlaylist(name, false);
        el.plPickList.appendChild(btn);
      });
    } catch (err) {
      el.plPickList.innerHTML = `<div style="padding:12px;color:var(--danger);font-size:13px;">โหลดเพลย์ลิสต์ไม่สำเร็จ: ${escHtml(err.message)}</div>`;
    }
  }

  function closePlaylistModal() {
    el.playlistModal.classList.add('hidden');
  }

  async function addToPlaylist(name, isNew) {
    const trimmed = (name || '').trim();
    if (!trimmed) {
      showToast('กรุณาระบุชื่อเพลย์ลิสต์');
      return;
    }
    try {
      const param = isNew ? `newplaylist=${encodeURIComponent(trimmed)}` : `playlist=${encodeURIComponent(trimmed)}`;
      await apiFetchText(`/shared/mediaaddtoplaylist.php?${plTargetStack}&${param}`, { method: 'POST' });
      closePlaylistModal();
      showToast(`เพิ่ม "${plTargetLabel}" เข้าเพลย์ลิสต์ "${trimmed}" แล้ว`);
    } catch (err) {
      showToast('เพิ่มเข้าเพลย์ลิสต์ไม่สำเร็จ: ' + err.message);
    }
  }

  async function removeTrackFromPlaylist(playlistStacklink, position, label) {
    try {
      await apiFetchText(`/shared/mediaremovefromplaylist.php?${playlistStacklink}&position=${position}`, { method: 'POST' });
      showToast(`นำ "${label}" ออกจากเพลย์ลิสต์แล้ว`);
    } catch (err) {
      showToast('นำเพลงออกจากเพลย์ลิสต์ไม่สำเร็จ: ' + err.message);
    }
  }

  // --- Floating Row Action Popover Menu (⋮) ---
  const MORE_ICON_SVG = `<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>`;

  function closeRowActionMenu() {
    if (el.rowActionMenu) {
      el.rowActionMenu.classList.add('hidden');
      el.rowActionMenu.innerHTML = '';
    }
  }

  function openRowActionMenu(anchorEl, items) {
    if (!el.rowActionMenu || !items || !items.length) return;
    el.rowActionMenu.innerHTML = '';

    items.forEach((it) => {
      if (it === 'sep') {
        const sep = document.createElement('div');
        sep.className = 'row-menu-sep';
        el.rowActionMenu.appendChild(sep);
        return;
      }
      const btn = document.createElement('button');
      btn.className = 'row-menu-item' + (it.danger ? ' danger' : '');
      btn.type = 'button';
      btn.textContent = it.label;
      btn.onclick = (e) => {
        e.stopPropagation();
        closeRowActionMenu();
        if (typeof it.onClick === 'function') it.onClick();
      };
      el.rowActionMenu.appendChild(btn);
    });

    el.rowActionMenu.classList.remove('hidden');
    // Position smartly inside viewport
    const rect = anchorEl.getBoundingClientRect();
    const menuRect = el.rowActionMenu.getBoundingClientRect();
    let left = rect.right - menuRect.width;
    if (left < 10) left = 10;
    if (left + menuRect.width > window.innerWidth - 10) {
      left = window.innerWidth - menuRect.width - 10;
    }
    let top = rect.bottom + 6;
    if (top + menuRect.height > window.innerHeight - 12) {
      top = Math.max(10, rect.top - menuRect.height - 6);
    }
    el.rowActionMenu.style.left = `${Math.round(left)}px`;
    el.rowActionMenu.style.top = `${Math.round(top)}px`;
  }

  // --- Confirmation Modal (supports Delete & Room-Switch Confirm) ---
  let pendingConfirmFn = null;

  function confirmDelete(title, message, onConfirm, opts = {}) {
    const { confirmLabel = 'ยืนยันลบ', danger = true } = opts;
    el.confirmTitle.textContent = title;
    el.confirmMessage.textContent = message;
    if (el.btnDoConfirm) {
      el.btnDoConfirm.textContent = confirmLabel;
      el.btnDoConfirm.className = danger ? 'btn-danger' : 'btn-primary';
    }
    pendingConfirmFn = onConfirm;
    el.confirmModal.classList.remove('hidden');
  }

  function closeConfirmModal() {
    el.confirmModal.classList.add('hidden');
    pendingConfirmFn = null;
  }

  async function deleteMediaItem(stacklink, label) {
    try {
      await apiFetchText(`/shared/mediadelete.php?${stacklink}&cmd=delete`, { method: 'POST' });
      utf8TrackCache = { key: '', rows: [] };
      showToast(`ลบ "${label}" เรียบร้อยแล้ว`);
    } catch (err) {
      showToast('ลบรายการไม่สำเร็จ: ' + err.message);
    }
  }

  // --- Now Playing File Details Modal ---
  let fiCurrentMediaId = '';
  let fiLoadSeq = 0;

  function closeFileInfoModal() {
    if (el.fileInfoModal) el.fileInfoModal.classList.add('hidden');
  }

  function copyTextToClipboard(text, label = 'ข้อมูล') {
    if (!text) return;
    const onDone = () => showToast(`คัดลอก${label}แล้ว`);
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(onDone).catch(() => fallbackCopyText(text, onDone));
    } else {
      fallbackCopyText(text, onDone);
    }
  }

  function fallbackCopyText(text, onDone) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      if (onDone) onDone();
    } catch {
      showToast('ไม่สามารถคัดลอกได้');
    }
  }

  async function openNowPlayingFileInfoModal() {
    const active = getActivePlayer();
    const browserMode = isBrowserMode();
    const hasSong = Boolean(active.title && active.title !== 'End of Playlist');
    const mediaId = active.mediaId && String(active.mediaId) !== '-1' ? String(active.mediaId) : '';

    if (!hasSong && !mediaId) {
      showToast('ยังไม่มีเพลงที่กำลังเล่นอยู่');
      return;
    }

    const seq = ++fiLoadSeq;
    fiCurrentMediaId = mediaId;
    el.fiHeaderSub.textContent = mediaId
      ? `ID #${mediaId} · ${browserMode ? 'This Browser' : `Music Room (Zone ${cfg.zone})`}`
      : (browserMode ? 'This Browser' : `Music Room (Zone ${cfg.zone})`);
    el.btnFileInfoEdit.classList.toggle('hidden', !mediaId);
    el.fileInfoModal.classList.remove('hidden');

    const statusText = active.status === 'playing'
      ? 'กำลังเล่น'
      : active.status === 'paused'
        ? 'หยุดชั่วคราว'
        : 'หยุดเล่น';
    const baseSig = formatSignalPath(active.mime, active.sampleString);
    const artSrc = active.artUrl ? buildArtUrl(active.artUrl, 240) : '';

    const buildHeroHtml = (title, artist, album, signalLabel) => `
      <div class="fi-hero">
        <div class="fi-art-wrap">
          ${artSrc ? `<img class="fi-art" src="${escHtml(artSrc)}" alt="" onerror="this.style.display='none'" />` : ''}
          <div class="art-fallback" style="${artSrc ? 'z-index:-1;' : ''}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/></svg>
          </div>
        </div>
        <div class="fi-hero-meta">
          <div class="fi-title">${escHtml(title || 'ไม่ทราบชื่อเพลง')}</div>
          <div class="fi-sub">${escHtml([artist, album].filter(Boolean).join(' · ') || '—')}</div>
          <div class="fi-badges">
            <span class="fi-badge ${active.status === 'playing' ? 'live' : ''}">${escHtml(statusText)}</span>
            <span class="fi-badge">${escHtml(browserMode ? 'This Browser' : `Music Room · Zone ${cfg.zone}`)}</span>
            ${signalLabel ? `<span class="fi-badge gold">${escHtml(signalLabel)}</span>` : ''}
          </div>
        </div>
      </div>
    `;

    el.fileInfoBody.innerHTML =
      buildHeroHtml(active.title, active.artist, active.album, baseSig) +
      `<div class="fi-loading">กำลังดึงรายละเอียดไฟล์จาก Audio1…</div>`;

    if (!mediaId) {
      const basicSpecs = [
        ['รูปแบบไฟล์', active.mime || '—'],
        ['Signal Path', baseSig || '—'],
        ['เวลาปัจจุบัน / ความยาว', `${formatTime(active.elapsed)} / ${formatTime(active.total)}`],
        ['ลำดับในคิว', active.listSize > 0 ? `${(active.position || 0) + 1} / ${active.listSize}` : '—'],
      ];
      el.fileInfoBody.innerHTML =
        buildHeroHtml(active.title, active.artist, active.album, baseSig) +
        `<div class="fi-section">
          <div class="fi-section-title">ข้อมูลเสียง &amp; การเล่น</div>
          <div class="fi-spec-grid">
            ${basicSpecs.map(([k, v]) => `<div class="fi-spec-card"><span class="fi-spec-label">${escHtml(k)}</span><span class="fi-spec-val">${escHtml(v)}</span></div>`).join('')}
          </div>
        </div>`;
      return;
    }

    try {
      const [browserXml, audioMeta] = await Promise.all([
        apiFetchText(`/shared/mediabrowser.php?centerwidth=1000&type0=id&value0=${encodeURIComponent(mediaId)}&force_list=true`),
        fetchTrackAudioMeta(mediaId).catch(() => null),
      ]);
      if (seq !== fiLoadSeq) return;

      const doc = parseXmlDoc(browserXml);
      const tech = {};
      const techList = [];
      for (const a of doc.querySelectorAll('media > attributes > attribute')) {
        const name = a.getAttribute('name') || '';
        const display = a.getAttribute('display') || name;
        const value = (a.getAttribute('value') || '').trim();
        if (name) {
          tech[name] = { display, value };
          techList.push({ name, display, value });
        }
      }

      const fieldVals = {};
      for (const row of doc.querySelectorAll('media > list > data > row')) {
        for (const col of row.querySelectorAll('column')) {
          const name = col.getAttribute('name') || '';
          if (name && name !== 'attribute') {
            const raw = (col.getAttribute('display') || '').trim();
            if (raw) fieldVals[name] = fixMojibake(raw);
          }
        }
      }

      const cleanTitle = (audioMeta?.title && fixMojibake(audioMeta.title)) || fieldVals.title || active.title;
      const cleanArtist = (audioMeta?.artist && fixMojibake(audioMeta.artist)) || fieldVals.artist || active.artist;
      const cleanAlbum = (audioMeta?.album && fixMojibake(audioMeta.album)) || fieldVals.album || active.album;

      const formatVal = tech.mime_type?.value || audioMeta?.fileMime || active.mime || '—';
      const bitwidth = tech.sample_bitwidth?.value || '';
      const freq = tech.sample_frequency?.value || '';
      const resVal = (bitwidth && freq)
        ? `${bitwidth}-bit / ${freq}`
        : (freq || bitwidth || (audioMeta?.sampleString || active.sampleString || '—'));
      const bitrateVal = tech.sample_bitrate?.value || (browserMode && browserPlayer.usingFallbackMp3 ? '192 kbps (MP3 Fallback)' : '—');
      const sizeVal = tech.file_size?.value || '—';
      const durVal = tech.duration?.value || formatTime(active.total);
      const playedVal = tech.times_played?.value ? `${tech.times_played.value} ครั้ง` : '—';
      const queuePosVal = active.listSize > 0
        ? `${Math.min(active.listSize, (active.position || 0) + 1)} / ${active.listSize}`
        : '—';
      const fileUrl = tech.file_url?.value || audioMeta?.fileUrl || '';
      const fileName = fileUrl ? decodeURIComponentSafe(fileUrl.split('/').pop() || fileUrl) : '';

      const specItems = [
        ['รูปแบบไฟล์ (Format)', formatVal],
        ['ความละเอียด (Resolution)', resVal],
        ['บิตเรต (Bitrate)', bitrateVal],
        ['ขนาดไฟล์ (File Size)', sizeVal],
        ['ความยาวเพลง (Duration)', active.total > 0 ? `${durVal} (เล่นถึง ${formatTime(active.elapsed)})` : durVal],
        ['จำนวนครั้งที่เล่น', playedVal],
        ['รหัสไฟล์ (Media ID)', `#${mediaId}`],
        ['ลำดับในคิว (Queue)', queuePosVal],
      ];

      if (browserMode) {
        specItems.push([
          'โหมดสตรีมบนเบราว์เซอร์',
          browserPlayer.usingFallbackMp3 ? 'MP3 192 kbps (Auto Fallback)' : (cfg.browserQuality === 'mp3' ? 'MP3 192 kbps' : 'Lossless ต้นฉบับ'),
        ]);
      }

      const primaryTechKeys = new Set([
        'mime_type',
        'sample_bitwidth',
        'sample_frequency',
        'sample_bitrate',
        'file_size',
        'duration',
        'times_played',
        'file_url',
      ]);
      const extraTechRows = techList
        .filter((t) => !primaryTechKeys.has(t.name) && t.value)
        .map((t) => [t.display || t.name, fixMojibake(t.value)]);

      const META_LABELS = [
        ['track', 'เลขแทร็ก (Track)'],
        ['disk', 'แผ่นที่ (Disk)'],
        ['genre', 'แนวเพลง (Genre)'],
        ['recorddate', 'ปีบันทึกเสียง'],
        ['releasedate', 'วันวางจำหน่าย'],
        ['performance', 'Performance'],
        ['composer', 'นักแต่งเพลง (Composer)'],
        ['conductor', 'Conductor'],
        ['orchestra', 'Orchestra'],
        ['cd_catalog_number', 'Catalog #'],
        ['encodedby', 'Encoded By'],
        ['upc', 'UPC'],
        ['review', 'Review'],
        ['user_comment', 'หมายเหตุ (Comment)'],
      ];
      const metaRows = META_LABELS
        .filter(([k]) => fieldVals[k])
        .map(([k, label]) => [label, fieldVals[k]]);

      const allMetaRows = [...metaRows, ...extraTechRows];
      const heroSig = formatSignalPath(formatVal, audioMeta?.sampleString || active.sampleString) || baseSig;

      let html = buildHeroHtml(cleanTitle, cleanArtist, cleanAlbum, heroSig);

      html += `
        <div class="fi-section">
          <div class="fi-section-title">ข้อมูลไฟล์และสัญญาณเสียง (Audio &amp; File Info)</div>
          <div class="fi-spec-grid">
            ${specItems.map(([k, v]) => `
              <div class="fi-spec-card">
                <span class="fi-spec-label">${escHtml(k)}</span>
                <span class="fi-spec-val">${escHtml(v)}</span>
              </div>
            `).join('')}
          </div>
        </div>
      `;

      if (fileUrl) {
        html += `
          <div class="fi-section">
            <div class="fi-section-title">ที่อยู่ไฟล์ต้นฉบับ (File Path / URL)</div>
            <div class="fi-path-box">
              <div class="fi-path-text">${fileName && fileName !== fileUrl ? `<strong style="color:var(--text-0);">${escHtml(fileName)}</strong><br/>` : ''}${escHtml(fileUrl)}</div>
              <button type="button" class="fi-copy-btn" id="btnCopyFiPath">คัดลอก</button>
            </div>
          </div>
        `;
      }

      if (browserMode && browserPlayer.currentStreamUrl && browserPlayer.currentStreamUrl !== fileUrl) {
        html += `
          <div class="fi-section">
            <div class="fi-section-title">สตรีมที่กำลังเล่นบนเบราว์เซอร์ (Active Stream)</div>
            <div class="fi-path-box">
              <div class="fi-path-text">${escHtml(browserPlayer.currentStreamUrl)}</div>
              <button type="button" class="fi-copy-btn" id="btnCopyFiStream">คัดลอก</button>
            </div>
          </div>
        `;
      }

      if (allMetaRows.length > 0) {
        html += `
          <div class="fi-section">
            <div class="fi-section-title">เมตาดาต้าและรายละเอียดเพิ่มเติม (Metadata)</div>
            <div class="fi-meta-table">
              ${allMetaRows.map(([k, v]) => `
                <div class="fi-meta-row">
                  <div class="fi-meta-k">${escHtml(k)}</div>
                  <div class="fi-meta-v">${escHtml(v)}</div>
                </div>
              `).join('')}
            </div>
          </div>
        `;
      }

      el.fiHeaderSub.textContent = `ID #${mediaId}` + (cleanAlbum ? ` · ${cleanAlbum}` : '');
      el.fileInfoBody.innerHTML = html;

      const copyPathBtn = $('btnCopyFiPath');
      if (copyPathBtn) {
        copyPathBtn.onclick = () => copyTextToClipboard(fileUrl, 'ที่อยู่ไฟล์');
      }
      const copyStreamBtn = $('btnCopyFiStream');
      if (copyStreamBtn) {
        copyStreamBtn.onclick = () => copyTextToClipboard(browserPlayer.currentStreamUrl, 'ลิงก์สตรีม');
      }
    } catch (err) {
      if (seq !== fiLoadSeq) return;
      el.fileInfoBody.innerHTML =
        buildHeroHtml(active.title, active.artist, active.album, baseSig) +
        `<div class="fi-loading" style="color:var(--danger);">โหลดรายละเอียดไฟล์ไม่สำเร็จ: ${escHtml(err.message)}</div>`;
    }
  }

  function decodeURIComponentSafe(str) {
    try {
      return decodeURIComponent(str);
    } catch {
      return str;
    }
  }

  // --- Per-Track Metadata Editor (Admin View + Full Track Modal) ---
  const TRACK_EDIT_FIELDS = [
    ['title', 'teTitle'],
    ['artist', 'teArtist'],
    ['album', 'teAlbum'],
    ['genre', 'teGenre'],
    ['track', 'teTrack'],
    ['disk', 'teDisk'],
    ['recorddate', 'teRecordDate'],
    ['releasedate', 'teReleaseDate'],
    ['performance', 'tePerformance'],
    ['composer', 'teComposer'],
    ['conductor', 'teConductor'],
    ['orchestra', 'teOrchestra'],
    ['cd_catalog_number', 'teCatalog'],
    ['encodedby', 'teEncodedBy'],
    ['upc', 'teUpc'],
    ['review', 'teReview'],
    ['user_comment', 'teComment'],
  ];

  let teState = {
    mediaId: '',
    orig: {},
    prevId: '',
    nextId: '',
    onSaved: null,
  };

  function extractIdFromStack(stacklink) {
    const m = String(stacklink || '').match(/type0=id&value0=(\d+)/);
    return m ? m[1] : '';
  }

  async function openTrackEditModal(mediaId, onSaved = null) {
    if (!mediaId) return;
    teState = { mediaId: String(mediaId), orig: {}, prevId: '', nextId: '', onSaved };
    el.teHeaderSub.textContent = `กำลังโหลดข้อมูลเพลง #${mediaId}…`;
    el.teFileBar.innerHTML = `<span style="color:var(--text-2);">กำลังดึงข้อมูลจาก Audio1…</span>`;
    el.btnTePrev.classList.add('hidden');
    el.btnTeNext.classList.add('hidden');
    el.trackEditModal.classList.remove('hidden');

    try {
      const xml = await apiFetchText(
        `/shared/mediabrowser.php?centerwidth=1000&type0=id&value0=${encodeURIComponent(mediaId)}&force_list=true`
      );
      const doc = parseXmlDoc(xml);

      // Technical file info (<attributes><attribute ...>)
      const tech = {};
      for (const a of doc.querySelectorAll('media > attributes > attribute')) {
        const name = a.getAttribute('name') || '';
        tech[name] = {
          display: a.getAttribute('display') || name,
          value: a.getAttribute('value') || '',
        };
      }

      const techChips = [
        tech.mime_type?.value && `<span>รูปแบบ: <strong>${escHtml(tech.mime_type.value)}</strong></span>`,
        tech.sample_bitwidth?.value && tech.sample_frequency?.value &&
          `<span>ความละเอียด: <strong>${escHtml(tech.sample_bitwidth.value)}-bit / ${escHtml(tech.sample_frequency.value)}</strong></span>`,
        tech.sample_bitrate?.value && `<span>Bitrate: <strong>${escHtml(tech.sample_bitrate.value)}</strong></span>`,
        tech.file_size?.value && `<span>ขนาด: <strong>${escHtml(tech.file_size.value)}</strong></span>`,
        tech.duration?.value && `<span>ความยาว: <strong>${escHtml(tech.duration.value)}</strong></span>`,
        tech.times_played?.value && `<span>เล่นแล้ว: <strong>${escHtml(tech.times_played.value)} ครั้ง</strong></span>`,
        tech.file_url?.value && `<span>ไฟล์: <strong>${escHtml(tech.file_url.value)}</strong></span>`,
      ].filter(Boolean);
      el.teFileBar.innerHTML = techChips.join('') || '<span>ไม่พบข้อมูลไฟล์</span>';

      // Editable metadata rows (<list><data><row><column name="<field>" display="..."/>)
      const fieldVals = {};
      for (const row of doc.querySelectorAll('media > list > data > row')) {
        for (const col of row.querySelectorAll('column')) {
          const name = col.getAttribute('name') || '';
          if (name && name !== 'attribute') {
            fieldVals[name] = col.getAttribute('display') || '';
          }
        }
      }

      for (const [key, domId] of TRACK_EDIT_FIELDS) {
        const val = fieldVals[key] || '';
        teState.orig[key] = val;
        const inp = $(domId);
        if (inp) inp.value = val;
      }

      el.teHeaderSub.textContent = `ID #${mediaId}` + (fieldVals.album ? ` · ${fieldVals.album}` : '');

      // Prev / Next track links inside the same album
      const nt = doc.querySelector('media > next_track');
      teState.prevId = extractIdFromStack(nt?.getAttribute('prev_stacklink'));
      teState.nextId = extractIdFromStack(nt?.getAttribute('next_stacklink'));
      el.btnTePrev.classList.toggle('hidden', !teState.prevId || teState.prevId === teState.mediaId);
      el.btnTeNext.classList.toggle('hidden', !teState.nextId || teState.nextId === teState.mediaId);
    } catch (err) {
      el.teHeaderSub.textContent = 'โหลดข้อมูลไม่สำเร็จ';
      el.teFileBar.innerHTML = `<span style="color:var(--danger);">${escHtml(err.message)}</span>`;
    }
  }

  function closeTrackEditModal() {
    el.trackEditModal.classList.add('hidden');
  }

  async function saveTrackMetadata() {
    if (!teState.mediaId) return;
    const titleVal = $('teTitle').value.trim();
    if (!titleVal) {
      showToast('กรุณากรอกชื่อเพลง (Track Title)');
      return;
    }

    const params = [];
    let idx = 0;
    for (const [key, domId] of TRACK_EDIT_FIELDS) {
      const inp = $(domId);
      if (!inp) continue;
      const nextVal = inp.value.trim();
      const oldVal = teState.orig[key] || '';
      if (nextVal !== oldVal) {
        params.push(`field${idx}=${encodeURIComponent(key)}`);
        params.push(`newvalue${idx}=${encodeURIComponent(nextVal)}`);
        params.push(`oldvalue${idx}=${encodeURIComponent(oldVal)}`);
        idx++;
      }
    }

    if (idx === 0) {
      closeTrackEditModal();
      showToast('ไม่มีข้อมูลที่เปลี่ยนแปลง');
      return;
    }

    params.push(`mixed=${encodeURIComponent('< mixed >')}`);
    params.push(`successmessage=${encodeURIComponent('Updated')}`);

    try {
      const url = `/shared/mediaedit.php?type0=id&value0=${encodeURIComponent(teState.mediaId)}&${params.join('&')}`;
      await apiFetchText(url, { method: 'POST' });
      utf8TrackCache = { key: '', rows: [] };
      const cb = teState.onSaved;
      // Update orig values in case user clicks Next/Prev or keeps editing
      for (const [key, domId] of TRACK_EDIT_FIELDS) {
        const inp = $(domId);
        if (inp) teState.orig[key] = inp.value.trim();
      }
      closeTrackEditModal();
      showToast(`บันทึกรายละเอียดเพลง "${titleVal}" เรียบร้อยแล้ว`);
      if (typeof cb === 'function') cb();
    } catch (err) {
      showToast('บันทึกรายละเอียดเพลงไม่สำเร็จ: ' + err.message);
    }
  }

  // --- Playlist Create, Add Songs, Rename, Reorder ---
  let plSongsCtx = {
    mode: 'add', // 'create' | 'add'
    playlistName: '',
    playlistStacklink: '',
    addedCount: 0,
  };
  let plSongsDebounce = null;

  function openCreatePlaylistModal() {
    plSongsCtx = { mode: 'create', playlistName: '', playlistStacklink: '', addedCount: 0 };
    el.plSongsModalTitle.textContent = 'สร้างเพลย์ลิสต์ใหม่';
    el.plSongsModalSub.textContent = 'ตั้งชื่อเพลย์ลิสต์แล้วเลือกเพลง/อัลบั้มเริ่มต้นอย่างน้อย 1 รายการ';
    el.plSongsNameGroup.classList.remove('hidden');
    el.plCreateNameInput.disabled = false;
    el.plCreateNameInput.value = '';
    el.plSongsSearchInput.value = '';
    el.plSongsModal.classList.remove('hidden');
    searchSongsForPlaylistModal('');
    setTimeout(() => el.plCreateNameInput.focus(), 50);
  }

  function openAddSongsToPlaylistModal(playlistName, playlistStacklink) {
    plSongsCtx = { mode: 'add', playlistName, playlistStacklink, addedCount: 0 };
    el.plSongsModalTitle.textContent = `เพิ่มเพลงเข้า "${playlistName}"`;
    el.plSongsModalSub.textContent = 'ค้นหาและกด + เพิ่ม เพื่อใส่เพลงหรืออัลบั้มลงในเพลย์ลิสต์นี้';
    el.plSongsNameGroup.classList.add('hidden');
    el.plSongsSearchInput.value = '';
    el.plSongsModal.classList.remove('hidden');
    searchSongsForPlaylistModal('');
    setTimeout(() => el.plSongsSearchInput.focus(), 50);
  }

  function closePlSongsModal() {
    el.plSongsModal.classList.add('hidden');
    if (plSongsCtx.addedCount > 0) {
      if (plSongsCtx.mode === 'add' && plSongsCtx.playlistStacklink) {
        openStacklink(plSongsCtx.playlistStacklink, plSongsCtx.playlistName, {
          pushHistory: false,
          parentKind: 'playlist_detail',
        });
      } else if (plSongsCtx.mode === 'create') {
        selectRootView('playlists');
      }
    }
  }

  async function searchSongsForPlaylistModal(query) {
    const q = (query || '').trim();
    el.plSongsResults.innerHTML = `<div class="state-box" style="padding:20px;"><div class="spinner"></div></div>`;
    const encMime = encodeURIComponent(MIME_FILTER);

    try {
      let rows = [];
      if (q && hasNonAscii(q)) {
        rows = (await resolveUtf8Tracks(q, { maxTitles: 20, maxArtists: 4, maxAlbums: 4 })).slice(0, 40);
      } else {
        let trkUrl;
        if (q) {
          const encQ = encodeURIComponent(q);
          trkUrl = `/shared/mediabrowser.php?centerwidth=1000&type0=advancedsearch&value0=${encQ}&type1=id&category0=title.search&category1=artist.search&category2=album.search&offset=0&window=35&mime=${encMime}&force_list=true`;
        } else {
          trkUrl = `/shared/mediabrowser.php?centerwidth=1000&type0=id&sort=added_date:desc&offset=0&window=25&mime=${encMime}&force_list=true`;
        }
        const xml = await apiFetchText(trkUrl);
        rows = parseBrowseXml(xml).rows;
      }

      if (rows.length === 0) {
        el.plSongsResults.innerHTML = `<div style="padding:14px;color:var(--text-2);font-size:13px;">ไม่พบเพลงที่ตรงกับ "${escHtml(q)}"</div>`;
        return;
      }

      el.plSongsResults.innerHTML = '';
      rows.forEach((row) => {
        const title = row.cols.title?.display || 'Untitled';
        const artist = row.cols.artist?.display || '';
        const album = row.cols.album?.display || '';
        const item = document.createElement('button');
        item.className = 'pl-pick-item';
        item.innerHTML = `
          <div style="min-width:0;flex:1;padding-right:10px;">
            <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escHtml(title)}</div>
            <div style="font-size:12px;color:var(--text-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escHtml([artist, album].filter(Boolean).join(' · '))}</div>
          </div>
          <span class="add-tag" style="color:var(--gold);font-size:12px;font-weight:700;white-space:nowrap;">+ เพิ่ม</span>
        `;
        item.onclick = async () => {
          let targetPl = plSongsCtx.playlistName;
          let isNew = false;
          if (plSongsCtx.mode === 'create' && plSongsCtx.addedCount === 0) {
            targetPl = el.plCreateNameInput.value.trim();
            if (!targetPl) {
              showToast('กรุณาตั้งชื่อเพลย์ลิสต์ใหม่ก่อน');
              el.plCreateNameInput.focus();
              return;
            }
            plSongsCtx.playlistName = targetPl;
            isNew = true;
          }
          const tagEl = item.querySelector('.add-tag');
          try {
            const param = isNew
              ? `newplaylist=${encodeURIComponent(targetPl)}`
              : `playlist=${encodeURIComponent(targetPl)}`;
            await apiFetchText(`/shared/mediaaddtoplaylist.php?${row.stacklink}&${param}`, { method: 'POST' });
            plSongsCtx.addedCount += 1;
            if (isNew) {
              el.plCreateNameInput.disabled = true;
              showToast(`สร้างเพลย์ลิสต์ "${targetPl}" และเพิ่มเพลงแล้ว`);
            } else {
              showToast(`เพิ่ม "${title}" เข้า "${targetPl}" แล้ว`);
            }
            tagEl.textContent = '✓ เพิ่มแล้ว';
            tagEl.style.color = 'var(--emerald)';
          } catch (err) {
            showToast('เพิ่มเพลงไม่สำเร็จ: ' + err.message);
          }
        };
        el.plSongsResults.appendChild(item);
      });
    } catch (err) {
      el.plSongsResults.innerHTML = `<div style="padding:14px;color:var(--danger);font-size:13px;">ค้นหาไม่สำเร็จ: ${escHtml(err.message)}</div>`;
    }
  }

  let renamePlCtx = null;

  function openRenamePlaylistModal(oldName, stacklink) {
    renamePlCtx = { oldName, stacklink };
    el.renamePlInput.value = oldName || '';
    el.renamePlModal.classList.remove('hidden');
    setTimeout(() => el.renamePlInput.focus(), 50);
  }

  function closeRenamePlaylistModal() {
    el.renamePlModal.classList.add('hidden');
    renamePlCtx = null;
  }

  async function savePlaylistRename() {
    if (!renamePlCtx) return;
    const newName = el.renamePlInput.value.trim();
    if (!newName) {
      showToast('กรุณากรอกชื่อเพลย์ลิสต์');
      return;
    }
    if (newName === renamePlCtx.oldName) {
      closeRenamePlaylistModal();
      return;
    }
    try {
      const params = [
        `field0=playlist`,
        `newvalue0=${encodeURIComponent(newName)}`,
        `oldvalue0=${encodeURIComponent(renamePlCtx.oldName)}`,
        `mixed=${encodeURIComponent('< mixed >')}`,
        `successmessage=${encodeURIComponent('Updated')}`,
      ].join('&');
      await apiFetchText(`/shared/mediaedit.php?${renamePlCtx.stacklink}&${params}`, { method: 'POST' });
      const nextStack = renamePlCtx.stacklink.replace(/value0=[^&]*/, `value0=${encodeURIComponent(newName)}`);
      closeRenamePlaylistModal();
      showToast(`เปลี่ยนชื่อเพลย์ลิสต์เป็น "${newName}" แล้ว`);
      openStacklink(nextStack, newName, { pushHistory: false, parentKind: 'playlist_detail' });
    } catch (err) {
      showToast('เปลี่ยนชื่อเพลย์ลิสต์ไม่สำเร็จ: ' + err.message);
    }
  }

  async function movePlaylistTrack(trackStacklink, playlistName, position, direction) {
    try {
      const url = `/shared/mediaaddtoplaylist.php?${trackStacklink}&playlist=${encodeURIComponent(playlistName)}&position=${position}&move=${encodeURIComponent(direction)}`;
      await apiFetchText(url, { method: 'POST' });
    } catch (err) {
      showToast('ย้ายลำดับเพลงไม่สำเร็จ: ' + err.message);
    }
  }

  // Dedicated Backend View: All Tracks Table (View All + Search + Sort + Edit)
  const adminTracksState = {
    query: '',
    sortCol: 'title',
    sortDir: 'asc', // 'asc' | 'desc'
    alpha: '',
    page: 0,
    pageSize: 50,
    total: 0,
    filters: [],
  };
  let atSearchDebounce = null;

  function shortMimeLabel(mime) {
    const m = (mime || '').toLowerCase();
    if (m.includes('flac')) return 'FLAC';
    if (m.includes('wav')) return 'WAV';
    if (m.includes('dsf')) return 'DSF';
    if (m.includes('dff')) return 'DFF';
    if (m.includes('mp3') || m.includes('mpeg')) return 'MP3';
    if (m.includes('ogg')) return 'OGG';
    return m ? m.split('/').pop().toUpperCase() : 'AUDIO';
  }

  function renderAllTracksAdminView() {
    el.contentRoot.innerHTML = `
      <div class="admin-stack" style="max-width:100%;">
        <div class="admin-card" style="padding:16px 18px;">
          <div class="admin-tracks-toolbar">
            <input type="search" id="atSearchInput" class="text-input" placeholder="ค้นหาชื่อเพลง, ศิลปิน หรืออัลบั้ม…" value="${escHtml(adminTracksState.query)}" />
            <select id="atSortSelect" class="select-control" aria-label="เรียงลำดับเพลง">
              <option value="title:asc">ชื่อเพลง (A → Z)</option>
              <option value="title:desc">ชื่อเพลง (Z → A)</option>
              <option value="artist:asc">ศิลปิน (A → Z)</option>
              <option value="artist:desc">ศิลปิน (Z → A)</option>
              <option value="album:asc">อัลบั้ม (A → Z)</option>
              <option value="album:desc">อัลบั้ม (Z → A)</option>
              <option value="added_date:desc">เพิ่มเข้าคลังล่าสุด</option>
              <option value="last_played:desc">เล่นล่าสุด</option>
              <option value="duration:desc">ความยาว (มาก → น้อย)</option>
              <option value="duration:asc">ความยาว (น้อย → มาก)</option>
            </select>
            <select id="atPageSize" class="select-control" aria-label="จำนวนต่อหน้า">
              <option value="50">50 / หน้า</option>
              <option value="100">100 / หน้า</option>
            </select>
            <button class="btn-primary" id="btnAtSearch">ค้นหา</button>
          </div>
          <div class="alpha-bar hidden" id="atAlphaBar" style="margin:12px -18px -16px;border-top:1px solid var(--border);border-bottom:none;border-radius:0 0 14px 14px;"></div>
        </div>

        <div id="atTableHost"></div>
      </div>
    `;

    const inp = $('atSearchInput');
    const sortSel = $('atSortSelect');
    const sizeSel = $('atPageSize');

    const curSortVal = `${adminTracksState.sortCol}:${adminTracksState.sortDir}`;
    if (Array.from(sortSel.options).some((o) => o.value === curSortVal)) {
      sortSel.value = curSortVal;
    }
    sizeSel.value = String(adminTracksState.pageSize);

    const runSearch = () => {
      adminTracksState.query = inp.value.trim();
      adminTracksState.page = 0;
      if (adminTracksState.query) adminTracksState.alpha = '';
      loadAllTracksAdminTable();
    };

    $('btnAtSearch').onclick = runSearch;
    inp.addEventListener('input', () => {
      if (atSearchDebounce) clearTimeout(atSearchDebounce);
      atSearchDebounce = setTimeout(runSearch, 360);
    });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        if (atSearchDebounce) clearTimeout(atSearchDebounce);
        runSearch();
      }
    });

    sortSel.onchange = () => {
      const [col, dir] = sortSel.value.split(':');
      adminTracksState.sortCol = col;
      adminTracksState.sortDir = dir || 'asc';
      adminTracksState.page = 0;
      loadAllTracksAdminTable();
    };

    sizeSel.onchange = () => {
      adminTracksState.pageSize = Number(sizeSel.value) || 50;
      adminTracksState.page = 0;
      loadAllTracksAdminTable();
    };

    loadAllTracksAdminTable();
  }

  function renderAdminTracksAlpha(filters) {
    const bar = $('atAlphaBar');
    if (!bar) return;
    if ((!filters || filters.length === 0) && adminAlphaScriptMode === 'en') {
      bar.classList.add('hidden');
      return;
    }
    if (adminTracksState.query || adminTracksState.sortCol === 'added_date' || adminTracksState.sortCol === 'last_played' || adminTracksState.sortCol === 'duration') {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');

    const items =
      adminAlphaScriptMode === 'th'
        ? [{ value: '', display: 'ทั้งหมด' }, ...THAI_CONSONANTS.map((ch) => ({ value: `th:${ch}`, display: ch }))]
        : filters;

    const toggleLabel = adminAlphaScriptMode === 'th' ? 'A–Z' : 'ก–ฮ';

    bar.innerHTML =
      `<button class="alpha-mode-btn" id="btnToggleAtAlphaScript" title="สลับแถบตัวอักษร A–Z / ก–ฮ">${toggleLabel}</button><span class="alpha-sep"></span>` +
      items
        .map(
          (f) => `<button class="alpha-pill ${f.value === adminTracksState.alpha ? 'active' : ''}" data-val="${escHtml(f.value)}">${escHtml(f.display)}</button>`
        )
        .join('');

    const toggleBtn = $('btnToggleAtAlphaScript');
    if (toggleBtn) {
      toggleBtn.onclick = () => {
        adminAlphaScriptMode = adminAlphaScriptMode === 'en' ? 'th' : 'en';
        renderAdminTracksAlpha(adminTracksState.filters);
      };
    }

    bar.querySelectorAll('.alpha-pill').forEach((btn) => {
      btn.onclick = () => {
        adminTracksState.alpha = btn.dataset.val;
        adminTracksState.page = 0;
        loadAllTracksAdminTable();
      };
    });
  }

  async function loadAllTracksAdminTable() {
    const host = $('atTableHost');
    if (!host) return;
    const seq = ++loadSeq;
    host.innerHTML = `<div class="state-box"><div class="spinner"></div><div>กำลังโหลดรายชื่อเพลง…</div></div>`;

    const offset = adminTracksState.page * adminTracksState.pageSize;
    const orderBy = `${adminTracksState.sortCol}:${adminTracksState.sortDir}`;
    const encMime = encodeURIComponent(MIME_FILTER);
    const isUtf8Query = Boolean(adminTracksState.query && hasNonAscii(adminTracksState.query));
    const isThaiAlpha = Boolean(!adminTracksState.query && adminTracksState.alpha && adminTracksState.alpha.startsWith('th:'));

    try {
      let parsed;

      if (isUtf8Query || isThaiAlpha) {
        const prefixField = isThaiAlpha
          ? (['title', 'artist', 'album'].includes(adminTracksState.sortCol) ? adminTracksState.sortCol : 'title')
          : '';
        const term = isThaiAlpha ? adminTracksState.alpha.slice(3) : adminTracksState.query;
        const allMatched = await resolveUtf8Tracks(term, { prefixField });
        if (seq !== loadSeq) return;
        const sorted = sortTrackRowsLocal(allMatched, adminTracksState.sortCol, adminTracksState.sortDir);
        const slice = sorted.slice(offset, offset + adminTracksState.pageSize);
        parsed = { count: sorted.length, rows: slice, filters: adminTracksState.filters };
      } else {
        let url;
        if (adminTracksState.query) {
          const encQ = encodeURIComponent(adminTracksState.query);
          url = `/shared/mediabrowser.php?centerwidth=1000&type0=advancedsearch&value0=${encQ}&type1=id&category0=title.search&category1=artist.search&category2=album.search&order_by=${encodeURIComponent(orderBy)}&offset=${offset}&window=${adminTracksState.pageSize}&mime=${encMime}&force_list=true`;
        } else {
          const params = [
            'centerwidth=1000',
            'type0=id',
            `offset=${offset}`,
            `window=${adminTracksState.pageSize}`,
            `order_by=${encodeURIComponent(orderBy)}`,
            `mime=${encMime}`,
            'force_list=true',
          ];
          if (adminTracksState.alpha) {
            const alphaField = ['title', 'artist', 'album'].includes(adminTracksState.sortCol) ? adminTracksState.sortCol : 'title';
            params.push(`filter=${encodeURIComponent(`:${alphaField}.sort~'/${adminTracksState.alpha}.*/'`)}`);
          }
          url = `/shared/mediabrowser.php?${params.join('&')}`;
        }
        const xml = await apiFetchText(url);
        if (seq !== loadSeq) return;
        parsed = parseBrowseXml(xml);
      }

      adminTracksState.total = parsed.count;
      if (parsed.filters && parsed.filters.length) adminTracksState.filters = parsed.filters;
      renderAdminTracksAlpha(adminTracksState.filters);

      el.viewCount.textContent = `${parsed.count.toLocaleString()} เพลง`;

      if (parsed.rows.length === 0) {
        host.innerHTML = `<div class="state-box"><h3>ไม่พบเพลงที่ค้นหา</h3><p>ลองเปลี่ยนคำค้นหาหรือเลือกตัวอักษรอื่น</p></div>`;
        return;
      }

      const colHeader = (key, label, isNum = false, widthStyle = '', extraClass = '') => {
        const isSorted = adminTracksState.sortCol === key;
        const arrow = isSorted ? (adminTracksState.sortDir === 'asc' ? '▲' : '▼') : '↕';
        return `<th class="sortable ${isSorted ? 'sorted' : ''} ${extraClass}" data-sort="${key}" style="${isNum ? 'text-align:right;' : ''}${widthStyle}">${escHtml(label)}<span class="sort-arrow">${arrow}</span></th>`;
      };

      const totalPages = Math.max(1, Math.ceil(parsed.count / adminTracksState.pageSize));
      const startNum = offset + 1;
      const endNum = offset + parsed.rows.length;

      host.innerHTML = `
        <div class="tracks-table-wrap">
          <table class="tracks-table">
            <thead>
              <tr>
                <th style="width:46px;text-align:right;">#</th>
                ${colHeader('title', 'ชื่อเพลง', false, 'width:32%;')}
                ${colHeader('artist', 'ศิลปิน', false, 'width:21%;', 'col-hide-sm')}
                ${colHeader('album', 'อัลบั้ม', false, 'width:23%;', 'col-hide-sm')}
                ${colHeader('track', 'แทร็ก', true, 'width:54px;', 'col-hide-sm')}
                <th class="col-hide-sm" style="width:58px;">รูปแบบ</th>
                ${colHeader('duration', 'เวลา', true, 'width:58px;')}
                <th style="width:94px;text-align:right;">จัดการ</th>
              </tr>
            </thead>
            <tbody id="atTbody"></tbody>
          </table>
        </div>
        <div class="pagination-bar">
          <div>แสดง <strong>${startNum.toLocaleString()}–${endNum.toLocaleString()}</strong> จากทั้งหมด <strong>${parsed.count.toLocaleString()}</strong> เพลง (หน้า ${adminTracksState.page + 1} / ${totalPages.toLocaleString()})</div>
          <div class="pagination-controls">
            <button class="btn-secondary" id="btnAtPrev" ${adminTracksState.page <= 0 ? 'disabled' : ''}>◀ ก่อนหน้า</button>
            <button class="btn-secondary" id="btnAtNext" ${adminTracksState.page + 1 >= totalPages ? 'disabled' : ''}>ถัดไป ▶</button>
          </div>
        </div>
      `;

      // Clickable column header sorting
      host.querySelectorAll('thead th.sortable').forEach((th) => {
        th.onclick = () => {
          const col = th.dataset.sort;
          if (adminTracksState.sortCol === col) {
            adminTracksState.sortDir = adminTracksState.sortDir === 'asc' ? 'desc' : 'asc';
          } else {
            adminTracksState.sortCol = col;
            adminTracksState.sortDir = 'asc';
          }
          adminTracksState.page = 0;
          const sortSel = $('atSortSelect');
          const v = `${adminTracksState.sortCol}:${adminTracksState.sortDir}`;
          if (sortSel && Array.from(sortSel.options).some((o) => o.value === v)) {
            sortSel.value = v;
          }
          loadAllTracksAdminTable();
        };
      });

      const tbody = $('atTbody');
      parsed.rows.forEach((row, idx) => {
        const title = row.cols.title?.display || 'Untitled';
        const artist = row.cols.artist?.display || '—';
        const album = row.cols.album?.display || '—';
        const trackNum = row.cols.track?.display || '—';
        const dur = row.cols.duration?.display || '—';
        const fmt = shortMimeLabel(row.mime);

        const tr = document.createElement('tr');
        if (row.media_id) tr.setAttribute('data-media-id', String(row.media_id));
        tr.innerHTML = `
          <td class="cell-num cell-status">${buildStatusLedHtml((offset + idx + 1).toLocaleString())}</td>
          <td class="cell-title" title="${escHtml(title)}">
            <div>${escHtml(title)}</div>
            <div class="pl-mobile-meta">
              ${artist !== '—' ? `<span class="pl-meta-chip"><strong>ศิลปิน:</strong> ${escHtml(artist)}</span>` : ''}
              ${album !== '—' ? `<span class="pl-meta-chip"><strong>อัลบั้ม:</strong> ${escHtml(album)}</span>` : ''}
            </div>
          </td>
          <td class="cell-muted cell-ellip col-hide-sm ${row.cols.artist?.value ? 'cell-link at-artist' : ''}" title="${escHtml(artist)}">${escHtml(artist)}</td>
          <td class="cell-muted cell-ellip col-hide-sm ${row.cols.album?.value ? 'cell-link at-album' : ''}" title="${escHtml(album)}">${escHtml(album)}</td>
          <td class="cell-num col-hide-sm">${escHtml(trackNum)}</td>
          <td class="col-hide-sm"><span class="fmt-tag">${escHtml(fmt)}</span></td>
          <td class="cell-num">${escHtml(dur)}</td>
          <td style="overflow:visible;">
            <div class="row-actions" style="justify-content:flex-end;">
              <button class="mini-action-btn btn-ed" title="แก้ไขรายละเอียดเพลง">แก้ไข</button>
              <button class="btn-more-row" title="ตัวเลือกเพิ่มเติม" aria-label="ตัวเลือกเพิ่มเติม">${MORE_ICON_SVG}</button>
            </div>
          </td>
        `;

        tr.querySelector('.btn-ed').onclick = () => openTrackEditModal(row.media_id, () => loadAllTracksAdminTable());
        tr.querySelector('.btn-more-row').onclick = (e) => {
          e.stopPropagation();
          openRowActionMenu(e.currentTarget, [
            { label: '▶ เล่นเพลงนี้', onClick: () => playStack(row.stacklink, 0, title) },
            { label: '+ เพิ่มเข้าคิว', onClick: () => queueStack(row.stacklink, title) },
            { label: '♪ เพิ่มเข้าเพลย์ลิสต์', onClick: () => openAddToPlaylistModal(row.stacklink, title) },
            'sep',
            { label: '✎ แก้ไขรายละเอียดเพลง', onClick: () => openTrackEditModal(row.media_id, () => loadAllTracksAdminTable()) },
            {
              label: '🗑 ลบเพลงนี้',
              danger: true,
              onClick: () => {
                confirmDelete(
                  `ลบเพลง "${title}"?`,
                  `คำเตือน: ไฟล์เพลง "${title}" (${artist}) จะถูกลบออกจากเครื่อง Audio1 ถาวร ยืนยันหรือไม่?`,
                  async () => {
                    await deleteMediaItem(row.stacklink, title);
                    loadAllTracksAdminTable();
                  }
                );
              },
            },
          ]);
        };
        const artCell = tr.querySelector('.at-artist');
        if (artCell && row.cols.artist?.value) {
          artCell.onclick = () => openStacklink(row.cols.artist.value, artist, { parentKind: 'artist_albums' });
        }
        const albCell = tr.querySelector('.at-album');
        if (albCell && row.cols.album?.value) {
          albCell.onclick = () => openStacklink(row.cols.album.value, album);
        }

        tbody.appendChild(tr);
      });
      syncActiveTrackIndicators();

      const prevBtn = $('btnAtPrev');
      const nextBtn = $('btnAtNext');
      if (prevBtn) {
        prevBtn.onclick = () => {
          if (adminTracksState.page > 0) {
            adminTracksState.page -= 1;
            el.contentScroll.scrollTop = 0;
            loadAllTracksAdminTable();
          }
        };
      }
      if (nextBtn) {
        nextBtn.onclick = () => {
          if (adminTracksState.page + 1 < totalPages) {
            adminTracksState.page += 1;
            el.contentScroll.scrollTop = 0;
            loadAllTracksAdminTable();
          }
        };
      }
    } catch (err) {
      if (seq !== loadSeq) return;
      host.innerHTML = `<div class="state-box"><h3>โหลดรายชื่อเพลงไม่สำเร็จ</h3><p>${escHtml(err.message)}</p></div>`;
    }
  }

  // ==========================================================================
  // HOME LANDING PAGE — AI Taste Learning (For You), HIT, World Explore Top 10
  // ==========================================================================
  const TASTE_STORAGE_KEY = 'thebeast_taste_v1';
  let tasteStore = loadLocalTaste();
  let homeState = {
    forYouItems: [],
    hitItems: [],
    weSource: 'tidal', // 'tidal' | 'itunes'
    weCountry: 'us',   // 'us' | 'th'
    weCharts: {},      // cache key `${src}:${cc}` -> payload
    renderSeq: 0,
  };
  const chartMatchCache = new Map(); // normalized key -> matched local track row or null
  const tasteTrackGenreCache = new Map();
  let observeTracker = { key: '', seconds: 0, recorded: false };
  let activeDlItem = null;
  const previewAudio = new Audio();
  let activePreviewUrl = '';

  previewAudio.addEventListener('ended', () => {
    activePreviewUrl = '';
    syncPreviewButtons();
  });
  previewAudio.addEventListener('pause', () => {
    if (previewAudio.ended) return;
    activePreviewUrl = '';
    syncPreviewButtons();
  });

  function stopChartPreview() {
    if (!previewAudio.paused) previewAudio.pause();
    activePreviewUrl = '';
    syncPreviewButtons();
  }

  function toggleChartPreview(url) {
    if (!url) return;
    if (activePreviewUrl === url && !previewAudio.paused) {
      stopChartPreview();
      return;
    }
    previewAudio.src = url;
    activePreviewUrl = url;
    previewAudio.play().then(syncPreviewButtons).catch(() => {
      activePreviewUrl = '';
      syncPreviewButtons();
      showToast('ไม่สามารถเล่นตัวอย่างเพลงได้');
    });
  }

  function syncPreviewButtons() {
    document.querySelectorAll('.we-btn-prev[data-preview]').forEach((btn) => {
      const isPlaying = activePreviewUrl && btn.dataset.preview === activePreviewUrl && !previewAudio.paused;
      btn.classList.toggle('playing', isPlaying);
      btn.textContent = isPlaying ? '❚❚' : '▶';
    });
  }

  function loadLocalTaste() {
    try {
      const raw = JSON.parse(localStorage.getItem(TASTE_STORAGE_KEY) || '{}');
      return {
        tracks: raw.tracks || {},
        artists: raw.artists || {},
        genres: raw.genres || {},
        history: Array.isArray(raw.history) ? raw.history : [],
        tidalClientId: raw.tidalClientId || '',
        hasTidalCreds: Boolean(raw.hasTidalCreds),
      };
    } catch {
      return { tracks: {}, artists: {}, genres: {}, history: [], tidalClientId: '', hasTidalCreds: false };
    }
  }

  function saveLocalTaste() {
    try {
      localStorage.setItem(TASTE_STORAGE_KEY, JSON.stringify(tasteStore));
    } catch {
      // ignore storage quota errors
    }
  }

  async function loadTasteProfile() {
    if (!useProxy) return tasteStore;
    try {
      const resp = await fetch('/api/taste', { cache: 'no-store' });
      if (resp.ok) {
        const remote = await resp.json();
        tasteStore = {
          tracks: remote.tracks || {},
          artists: remote.artists || {},
          genres: remote.genres || {},
          history: Array.isArray(remote.history) ? remote.history : [],
          tidalClientId: remote.tidalClientId || '',
          hasTidalCreds: Boolean(remote.hasTidalCreds),
        };
        saveLocalTaste();
      }
    } catch {
      // keep local cache
    }
    return tasteStore;
  }

  async function resolveGenreForTrack(mediaId) {
    const idStr = String(mediaId || '').trim();
    if (!idStr || idStr === '-1') return '';
    if (tasteTrackGenreCache.has(idStr)) return tasteTrackGenreCache.get(idStr);
    try {
      const xml = await apiFetchText(
        `/shared/mediabrowser.php?centerwidth=1000&type0=id&value0=${encodeURIComponent(idStr)}&force_list=true`
      );
      const doc = parseXmlDoc(xml);
      let genre = '';
      for (const col of doc.querySelectorAll('media > list > data > row > column[name="genre"]')) {
        const d = (col.getAttribute('display') || '').trim();
        if (d) {
          genre = fixMojibake(d);
          break;
        }
      }
      tasteTrackGenreCache.set(idStr, genre);
      return genre;
    } catch {
      return '';
    }
  }

  async function recordTastePlay(trackObj) {
    if (!trackObj || (!trackObj.id && !trackObj.title)) return;
    const now = Date.now();
    const tid = String(trackObj.id || '').trim();
    const title = fixMojibake(trackObj.title || '').trim();
    const artist = fixMojibake(trackObj.artist || '').trim();
    const album = fixMojibake(trackObj.album || '').trim();
    let genre = fixMojibake(trackObj.genre || '').trim();
    const artUrl = trackObj.artUrl || (tid ? `/shared/mediaart.php?type0=id&value0=${tid}` : '');

    if (!genre && tid && tid !== '-1') {
      genre = await resolveGenreForTrack(tid);
    }

    const key = tid || `t:${artist.toLowerCase()}|${title.toLowerCase()}`;
    const prev = tasteStore.tracks[key] || {
      id: tid,
      title,
      artist,
      album,
      genre,
      artUrl,
      plays: 0,
      lastPlayed: 0,
      totalListenSec: 0,
    };
    if (now - (prev.lastPlayed || 0) < 45000) return;

    prev.id = tid || prev.id;
    prev.title = title || prev.title;
    prev.artist = artist || prev.artist;
    prev.album = album || prev.album;
    prev.genre = genre || prev.genre;
    prev.artUrl = artUrl || prev.artUrl;
    prev.plays = (Number(prev.plays) || 0) + 1;
    prev.lastPlayed = now;
    prev.totalListenSec = (Number(prev.totalListenSec) || 0) + (Number(trackObj.listenSec) || 15);
    tasteStore.tracks[key] = prev;

    if (prev.artist) {
      const a = tasteStore.artists[prev.artist] || { plays: 0, lastPlayed: 0 };
      a.plays = (Number(a.plays) || 0) + 1;
      a.lastPlayed = now;
      tasteStore.artists[prev.artist] = a;
    }
    if (prev.genre) {
      const g = tasteStore.genres[prev.genre] || { plays: 0, lastPlayed: 0 };
      g.plays = (Number(g.plays) || 0) + 1;
      g.lastPlayed = now;
      tasteStore.genres[prev.genre] = g;
    }
    tasteStore.history.unshift({
      id: prev.id,
      title: prev.title,
      artist: prev.artist,
      album: prev.album,
      genre: prev.genre,
      ts: now,
    });
    if (tasteStore.history.length > 200) tasteStore.history.length = 200;
    saveLocalTaste();

    if (useProxy) {
      fetch('/api/taste', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'record',
          track: {
            id: prev.id,
            title: prev.title,
            artist: prev.artist,
            album: prev.album,
            genre: prev.genre,
            artUrl: prev.artUrl,
            listenSec: Number(trackObj.listenSec) || 15,
          },
        }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((remote) => {
          if (remote && remote.tracks) {
            tasteStore = { ...tasteStore, ...remote };
            saveLocalTaste();
          }
        })
        .catch(() => {});
    }
  }

  function observeActivePlayback() {
    const active = getActivePlayer();
    if (active.status !== 'playing') return;
    const hasSong = Boolean(active.title && active.title !== 'End of Playlist');
    if (!hasSong) return;
    const key = (active.mediaId && active.mediaId !== '-1')
      ? `id:${active.mediaId}`
      : `name:${active.artist}|${active.title}`;

    if (observeTracker.key !== key) {
      observeTracker = { key, seconds: 1, recorded: false };
      return;
    }
    observeTracker.seconds += 1;
    // Learn once the user listens for >= 8 seconds (skips quick zapping)
    if (!observeTracker.recorded && observeTracker.seconds >= 8) {
      observeTracker.recorded = true;
      recordTastePlay({
        id: active.mediaId && active.mediaId !== '-1' ? String(active.mediaId) : '',
        title: active.title,
        artist: active.artist,
        album: active.album,
        genre: active.genre || '',
        artUrl: active.artUrl || '',
        listenSec: observeTracker.seconds,
      });
    }
  }

  function getGreetingThai() {
    const h = new Date().getHours();
    if (h >= 5 && h < 12) return 'สวัสดีตอนเช้า';
    if (h >= 12 && h < 17) return 'สวัสดีตอนบ่าย';
    if (h >= 17 && h < 21) return 'สวัสดีตอนเย็น';
    return 'สวัสดีตอนค่ำ';
  }

  function computeTasteWeights() {
    const now = Date.now();
    const decay = (ts) => {
      const days = Math.max(0, (now - (ts || now)) / 86400000);
      return Math.exp(-days / 30);
    };
    const topArtists = Object.entries(tasteStore.artists || {})
      .map(([name, d]) => ({ name, plays: Number(d.plays) || 0, score: (Number(d.plays) || 1) * (0.4 + 0.6 * decay(d.lastPlayed)) }))
      .sort((a, b) => b.score - a.score);
    const topGenres = Object.entries(tasteStore.genres || {})
      .map(([name, d]) => ({ name, plays: Number(d.plays) || 0, score: (Number(d.plays) || 1) * (0.4 + 0.6 * decay(d.lastPlayed)) }))
      .sort((a, b) => b.score - a.score);
    const totalPlays = Object.values(tasteStore.tracks || {}).reduce((acc, t) => acc + (Number(t.plays) || 0), 0);
    return { topArtists, topGenres, totalPlays };
  }

  function normalizeSongKey(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/\b(feat|ft|featuring|remastered|radio edit|version|remix|live|deluxe|explicit)\b/gi, ' ')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  }

  async function buildForYouRecommendations() {
    const { topArtists, topGenres } = computeTasteWeights();
    const encMime = encodeURIComponent(MIME_FILTER);
    const fetchParsed = (u) => apiFetchText(u).then((x) => parseBrowseXml(x)).catch(() => ({ rows: [] }));

    // Seed from Audio1's recent_played + recent_added + active track
    const [recentPlayed, recentAdded] = await Promise.all([
      fetchParsed(`/shared/mediabrowser.php?centerwidth=1000&type0=home&sort=last_played:desc&offset=0&window=18&mime=${encMime}&force_list=true`),
      fetchParsed(`/shared/mediabrowser.php?centerwidth=1000&type0=home&sort=added_date:desc&offset=0&window=14&mime=${encMime}&force_list=true`),
    ]);

    const artistSeeds = topArtists.slice(0, 3).map((a) => a.name);
    const genreSeeds = topGenres.slice(0, 3).map((g) => g.name);

    // Cold-start seeding from Audio1's own recent_played artists & current track
    if (artistSeeds.length < 3) {
      const active = getActivePlayer();
      if (active.artist && !artistSeeds.includes(active.artist)) artistSeeds.push(active.artist);
      for (const r of recentPlayed.rows) {
        const a = (r.cols.artist?.display || '').trim();
        if (a && a !== 'Various Artists' && !artistSeeds.includes(a)) {
          artistSeeds.push(a);
          if (artistSeeds.length >= 3) break;
        }
      }
    }

    // Pull candidate albums matching learned Genres & Artists from Audio1
    const extraQueries = [];
    for (const g of genreSeeds.slice(0, 2)) {
      const fExpr = `:genre~'/.*${escapeReQuestRegex(g)}.*/'`;
      extraQueries.push(
        fetchParsed(`/shared/mediabrowser.php?centerwidth=1000&type0=home&filter=${encodeURIComponent(fExpr)}&offset=0&window=24&mime=${encMime}&force_list=true`)
          .then((p) => ({ tag: 'genre', seed: g, rows: p.rows }))
      );
    }
    for (const a of artistSeeds.slice(0, 2)) {
      const fExpr = `:artist~'/.*${escapeReQuestRegex(a)}.*/'`;
      extraQueries.push(
        fetchParsed(`/shared/mediabrowser.php?centerwidth=1000&type0=home&filter=${encodeURIComponent(fExpr)}&offset=0&window=16&mime=${encMime}&force_list=true`)
          .then((p) => ({ tag: 'artist', seed: a, rows: p.rows }))
      );
    }

    // Also pull one random offset slice from the whole album library for serendipitous discovery
    const totalAlbums = Math.max(40, recentPlayed.count || 200);
    const randOffset = Math.floor(Math.random() * Math.max(1, totalAlbums - 24));
    extraQueries.push(
      fetchParsed(`/shared/mediabrowser.php?centerwidth=1000&type0=home&sort=album:asc&offset=${randOffset}&window=24&mime=${encMime}&force_list=true`)
        .then((p) => ({ tag: 'discover', seed: '', rows: p.rows }))
    );

    const extraResults = await Promise.all(extraQueries);

    const artistScoreMap = new Map(topArtists.map((a) => [a.name.toLowerCase(), a.score]));
    const activeAlbumKey = normalizeSongKey(getActivePlayer().album);
    const recentPlayedSet = new Set(recentPlayed.rows.slice(0, 4).map((r) => r.stacklink));
    const candidates = new Map();

    const addCandidate = (row, baseWeight, reason) => {
      if (!row || !row.stacklink) return;
      const albumTitle = row.cols.album?.display || row.cols.title?.display || '';
      const artistName = row.cols.artist?.display || '';
      if (!albumTitle) return;
      const key = row.stacklink;
      let score = baseWeight;
      const aScore = artistScoreMap.get(artistName.toLowerCase()) || 0;
      if (aScore > 0) score += Math.min(35, aScore * 8);
      if (normalizeSongKey(albumTitle) === activeAlbumKey) score -= 18;
      if (recentPlayedSet.has(key)) score -= 8;
      // Weighted stochastic jitter for fresh shuffle every visit
      score += Math.random() * 28;

      const existing = candidates.get(key);
      if (!existing || score > existing.score) {
        candidates.set(key, {
          title: albumTitle,
          artist: artistName || 'Various Artists',
          artUrl: row.cols.art?.value || (row.media_id ? `/shared/mediaart.php?type0=id&value0=${row.media_id}` : ''),
          stacklink: row.stacklink,
          reason,
          score,
        });
      }
    };

    for (const res of extraResults) {
      for (const r of res.rows) {
        if (res.tag === 'genre') {
          addCandidate(r, 42, `แนว ${res.seed} ที่คุณชอบ`);
        } else if (res.tag === 'artist') {
          addCandidate(r, 46, `ศิลปินโปรด · ${res.seed}`);
        } else {
          addCandidate(r, 18, 'ค้นพบใหม่ในคลังของคุณ');
        }
      }
    }
    for (const r of recentPlayed.rows) {
      addCandidate(r, 28, 'คล้ายเพลงที่คุณฟังล่าสุด');
    }
    for (const r of recentAdded.rows) {
      addCandidate(r, 22, 'เพิ่มใหม่น่าลองฟัง');
    }

    const ranked = Array.from(candidates.values()).sort((a, b) => b.score - a.score);
    const picked = [];
    const artistCount = new Map();
    for (const item of ranked) {
      const ak = item.artist.toLowerCase();
      const cnt = artistCount.get(ak) || 0;
      if (cnt >= 2 && picked.length < 10) continue;
      artistCount.set(ak, cnt + 1);
      picked.push(item);
      if (picked.length >= 10) break;
    }
    homeState.forYouItems = picked;
    return picked;
  }

  async function buildHitMostPlayed() {
    const learned = Object.values(tasteStore.tracks || {})
      .filter((t) => t && t.title && (Number(t.plays) || 0) > 0)
      .sort((a, b) => (b.plays - a.plays) || ((b.lastPlayed || 0) - (a.lastPlayed || 0)))
      .slice(0, 10)
      .map((t) => ({
        id: t.id || '',
        title: t.title,
        artist: t.artist || '',
        album: t.album || '',
        artUrl: t.artUrl || (t.id ? `/shared/mediaart.php?type0=id&value0=${t.id}` : ''),
        stacklink: t.id ? `type0=id&value0=${t.id}` : '',
        plays: Number(t.plays) || 1,
        badge: `🔥 ${Number(t.plays) || 1} ครั้ง`,
        isTrack: Boolean(t.id),
      }));

    if (learned.length < 10) {
      try {
        const encMime = encodeURIComponent(MIME_FILTER);
        const xml = await apiFetchText(
          `/shared/mediabrowser.php?centerwidth=1000&type0=id&sort=last_played:desc&offset=0&window=20&mime=${encMime}&force_list=true`
        );
        const parsed = parseBrowseXml(xml);
        const seen = new Set(learned.map((x) => x.id || normalizeSongKey(x.title)));
        for (const r of parsed.rows) {
          const id = r.media_id || '';
          const title = r.cols.title?.display || '';
          if (!title) continue;
          const k = id || normalizeSongKey(title);
          if (seen.has(k)) continue;
          seen.add(k);
          learned.push({
            id,
            title,
            artist: r.cols.artist?.display || '',
            album: r.cols.album?.display || '',
            artUrl: r.cols.art?.value || (id ? `/shared/mediaart.php?type0=id&value0=${id}` : ''),
            stacklink: r.stacklink || (id ? `type0=id&value0=${id}` : ''),
            plays: 0,
            badge: 'เล่นล่าสุดใน Audio1',
            isTrack: true,
          });
          if (learned.length >= 10) break;
        }
      } catch {
        // ignore
      }
    }

    homeState.hitItems = learned.slice(0, 10);
    return homeState.hitItems;
  }

  async function matchChartTrackInLibrary(title, artist) {
    const normTitle = normalizeSongKey(title);
    const normArtist = normalizeSongKey(artist);
    const cacheKey = `${normTitle}|${normArtist}`;
    if (chartMatchCache.has(cacheKey)) {
      return chartMatchCache.get(cacheKey);
    }
    if (!normTitle || normTitle.length < 2) {
      chartMatchCache.set(cacheKey, null);
      return null;
    }

    try {
      const encMime = encodeURIComponent(MIME_FILTER);
      const qCore = normTitle.split(' ').slice(0, 4).join(' ');
      const fExpr = `:title~'/.*${escapeReQuestRegex(qCore)}.*/'`;
      const xml = await apiFetchText(
        `/shared/mediabrowser.php?centerwidth=1000&type0=title&filter=${encodeURIComponent(fExpr)}&offset=0&window=12&mime=${encMime}&force_list=true`
      );
      const parsed = parseBrowseXml(xml);
      for (const r of parsed.rows) {
        const rTitle = normalizeSongKey(r.cols.title?.display || '');
        const rArtist = normalizeSongKey(r.cols.artist?.display || '');
        const titleOk = rTitle === normTitle || rTitle.includes(normTitle) || normTitle.includes(rTitle);
        if (!titleOk) continue;
        const artistTokens = normArtist.split(' ').filter((w) => w.length >= 2);
        if (rArtist && artistTokens.length) {
          const artistOk = artistTokens.some((tok) => rArtist.includes(tok)) || rArtist.includes(normArtist);
          if (!artistOk) continue;
        }
        const matchObj = {
          title: r.cols.title?.display || title,
          artist: r.cols.artist?.display || artist,
          stacklink: r.stacklink || r.cols.numtrack?.value || '',
          mediaId: r.media_id || '',
        };
        if (matchObj.stacklink) {
          chartMatchCache.set(cacheKey, matchObj);
          return matchObj;
        }
      }
    } catch {
      // ignore match errors
    }

    chartMatchCache.set(cacheKey, null);
    return null;
  }

  function openDownloadAdviceModal(item, chartLabel) {
    if (!item || !el.downloadAdviceModal) return;
    activeDlItem = item;
    el.dlModalSub.textContent = `ติดอันดับ #${item.rank} · ${chartLabel || 'World Explore'}`;
    const qStr = `${item.artist ? item.artist + ' - ' : ''}${item.title}`;
    const qEnc = encodeURIComponent(qStr);
    const qobuzUrl = item.qobuzSearchUrl || `https://www.qobuz.com/us-en/search?q=${qEnc}`;
    const hdtracksUrl = item.hdtracksSearchUrl || `https://www.hdtracks.com/#/search/${qEnc}`;
    const tidalUrl = item.tidalSearchUrl || `https://listen.tidal.com/search?q=${qEnc}`;
    const itunesUrl = item.url && item.url.includes('apple.com')
      ? item.url
      : (item.itunesSearchUrl || `https://music.apple.com/search?term=${qEnc}`);

    el.dlModalBody.innerHTML = `
      <div class="fi-hero">
        <div class="fi-art-wrap">
          ${item.artwork ? `<img class="fi-art" src="${escHtml(item.artwork)}" alt="" />` : ''}
          <div class="art-fallback" style="${item.artwork ? 'z-index:-1;' : ''}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/></svg>
          </div>
        </div>
        <div class="fi-hero-meta">
          <div class="fi-title">${escHtml(item.title)}</div>
          <div class="fi-sub">${escHtml([item.artist, item.album].filter(Boolean).join(' · ') || '—')}</div>
          <div class="fi-badges">
            <span class="fi-badge gold">#${item.rank} Top 10</span>
            ${item.genre ? `<span class="fi-badge">${escHtml(item.genre)}</span>` : ''}
            <span class="fi-badge">ยังไม่มีใน Audio1</span>
          </div>
        </div>
      </div>

      <div class="dl-advice-banner">
        <strong>คำแนะนำสำหรับระบบ Hi-Fi:</strong> เพลงนี้ยังไม่มีในคลังเครื่อง <strong>Audio1</strong> — แนะนำให้ดาวน์โหลดไฟล์ <strong>FLAC / WAV (Lossless / Hi-Res)</strong> จากร้านค้าด้านล่าง แล้วอัปโหลดเข้าเครื่องผ่านเมนู <strong>นำเข้าเพลง</strong> ได้ทันที
      </div>

      ${item.previewUrl ? `
        <div class="fi-section">
          <div class="fi-section-title">ฟังตัวอย่าง 30 วินาที (Preview)</div>
          <audio controls preload="none" src="${escHtml(item.previewUrl)}" style="width:100%;height:38px;"></audio>
        </div>
      ` : ''}

      <div class="fi-section">
        <div class="fi-section-title">แหล่งซื้อ / ดาวน์โหลดไฟล์ Lossless &amp; ฟังออนไลน์</div>
        <div class="dl-store-grid">
          <a class="dl-store-card" href="${escHtml(qobuzUrl)}" target="_blank" rel="noopener">
            <span class="dl-store-name">Qobuz Store ↗</span>
            <span class="dl-store-desc">ซื้อดาวน์โหลด Hi-Res FLAC / WAV 24-bit</span>
          </a>
          <a class="dl-store-card" href="${escHtml(hdtracksUrl)}" target="_blank" rel="noopener">
            <span class="dl-store-name">HDtracks ↗</span>
            <span class="dl-store-desc">ดาวน์โหลดไฟล์ Lossless FLAC / WAV / DSD</span>
          </a>
          <a class="dl-store-card" href="${escHtml(tidalUrl)}" target="_blank" rel="noopener">
            <span class="dl-store-name">Tidal ↗</span>
            <span class="dl-store-desc">เปิดดูและฟังเพลงนี้บน Tidal Hi-Res</span>
          </a>
          <a class="dl-store-card" href="${escHtml(itunesUrl)}" target="_blank" rel="noopener">
            <span class="dl-store-name">iTunes / Apple Music ↗</span>
            <span class="dl-store-desc">เปิดหน้าเพลงบน Apple Music / iTunes Store</span>
          </a>
        </div>
      </div>
    `;
    el.downloadAdviceModal.classList.remove('hidden');
  }

  function closeDownloadAdviceModal() {
    if (!el.downloadAdviceModal) return;
    el.downloadAdviceModal.querySelectorAll('audio').forEach((a) => a.pause());
    el.downloadAdviceModal.classList.add('hidden');
  }

  async function renderHomeView() {
    const seq = ++homeState.renderSeq;
    const { topArtists, topGenres, totalPlays } = computeTasteWeights();

    const tasteChipsHtml = [
      `<span class="taste-chip gold">🧠 AI เรียนรู้แล้ว <strong>${totalPlays}</strong> ครั้ง</span>`,
      ...topGenres.slice(0, 2).map((g) => `<span class="taste-chip">แนวที่ชอบ: <strong>${escHtml(g.name)}</strong></span>`),
      ...topArtists.slice(0, 2).map((a) => `<span class="taste-chip">ศิลปินโปรด: <strong>${escHtml(a.name)}</strong></span>`),
    ].join('');

    el.contentRoot.innerHTML = `
      <div class="home-page">
        <section class="home-hero">
          <div class="home-hero-text">
            <div class="home-hero-kicker">✦ THE BEAST · SMART HI-FI HOME</div>
            <h2 class="home-hero-title">${escHtml(getGreetingThai())} · พร้อมฟังเพลงคุณภาพสูงหรือยัง?</h2>
            <p class="home-hero-sub">ระบบ AI จดจำเพลง แนวเพลง และศิลปินที่คุณฟังจากทั้ง Music Room และ This Browser เพื่อคัดสรรและสุ่มแนะนำเพลงสไตล์เดียวกันจากคลังในเครื่องของคุณ</p>
            <div class="home-taste-chips" id="homeTasteChips">${tasteChipsHtml}</div>
          </div>
          <div class="home-hero-actions">
            <button class="btn-primary" id="btnHomeAiRadio">🎲 สุ่มเพลงสไตล์คุณ</button>
            <button class="btn-secondary" id="btnHomeReshuffle">↻ สุ่มแนะนำใหม่</button>
          </div>
        </section>

        <section class="home-section">
          <div class="home-sec-head">
            <div class="home-sec-title-wrap">
              <h3 class="home-sec-title">✨ For You · เพลงแนะนำสำหรับคุณ</h3>
              <p class="home-sec-sub">คัดและสุ่มจากคลังในเครื่องตามประวัติการฟังของคุณ (สไตล์ใกล้เคียง &amp; ศิลปินที่ชอบ)</p>
            </div>
            <div class="home-sec-controls">
              <button class="btn-secondary" id="btnForYouRefresh">↻ สุ่มใหม่</button>
            </div>
          </div>
          <div id="homeForYouRoot"><div class="fi-loading">กำลังวิเคราะห์รสนิยมและคัดเลือกเพลงจากคลัง Audio1…</div></div>
        </section>

        <section class="home-section">
          <div class="home-sec-head">
            <div class="home-sec-title-wrap">
              <h3 class="home-sec-title">🔥 HIT · เพลงฮิตเล่นบ่อย</h3>
              <p class="home-sec-sub">อันดับเพลงที่คุณเปิดฟังบ่อยที่สุดบนเครื่องนี้</p>
            </div>
            <div class="home-sec-controls">
              <button class="btn-secondary" id="btnHitViewRecent">ดูเล่นล่าสุดทั้งหมด</button>
            </div>
          </div>
          <div id="homeHitRoot"><div class="fi-loading">กำลังสรุปอันดับเพลงที่เล่นบ่อย…</div></div>
        </section>

        <section class="home-section">
          <div class="home-sec-head">
            <div class="home-sec-title-wrap">
              <h3 class="home-sec-title">🌍 World Explore · Top 10 ชาร์ตโลก</h3>
              <p class="home-sec-sub">เทียบเพลงฮิต Top 10 จาก Tidal &amp; iTunes กับคลังในเครื่อง — เพลงไหนยังไม่มีจะแนะนำให้ Download</p>
            </div>
            <div class="home-sec-controls">
              <div class="we-tabs" role="tablist">
                <button class="we-tab-btn ${homeState.weSource === 'tidal' ? 'active' : ''}" data-we-src="tidal">Tidal Top 10</button>
                <button class="we-tab-btn ${homeState.weSource === 'itunes' ? 'active' : ''}" data-we-src="itunes">iTunes Top 10</button>
              </div>
              <div class="we-regions" role="group">
                <button class="we-reg-btn ${homeState.weCountry === 'us' ? 'active' : ''}" data-we-cc="us">🌍 Global</button>
                <button class="we-reg-btn ${homeState.weCountry === 'th' ? 'active' : ''}" data-we-cc="th">🇹🇭 ไทย</button>
              </div>
              <button class="icon-btn" id="btnWeRefresh" title="รีเฟรชชาร์ต Top 10" aria-label="รีเฟรชชาร์ต">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
              </button>
            </div>
          </div>
          <div id="homeWorldRoot"><div class="fi-loading">กำลังโหลดชาร์ต Top 10 และตรวจสอบเทียบคลังในเครื่อง…</div></div>
        </section>
      </div>
    `;

    const reshuffle = () => loadHomeForYouSection(seq);
    const btnReshuffle = $('btnHomeReshuffle');
    if (btnReshuffle) btnReshuffle.onclick = reshuffle;
    const btnFyRef = $('btnForYouRefresh');
    if (btnFyRef) btnFyRef.onclick = reshuffle;

    const btnAiRadio = $('btnHomeAiRadio');
    if (btnAiRadio) {
      btnAiRadio.onclick = async () => {
        if (!homeState.forYouItems.length) {
          showToast('กำลังเตรียมเพลย์ลิสต์ AI…');
          await buildForYouRecommendations();
        }
        if (!homeState.forYouItems.length) {
          showToast('ยังไม่พบเพลงในคลัง Audio1');
          return;
        }
        const shuffled = [...homeState.forYouItems].sort(() => Math.random() - 0.5);
        const first = shuffled[0];
        await playStack(first.stacklink, 0, `AI Mix · ${first.title}`);
        for (const nextItem of shuffled.slice(1, 4)) {
          queueStack(nextItem.stacklink, '').catch(() => {});
        }
      };
    }

    const btnHitRecent = $('btnHitViewRecent');
    if (btnHitRecent) btnHitRecent.onclick = () => selectRootView('recent_played');

    document.querySelectorAll('.we-tab-btn[data-we-src]').forEach((btn) => {
      btn.onclick = () => {
        homeState.weSource = btn.dataset.weSrc;
        document.querySelectorAll('.we-tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
        loadHomeWorldExploreSection(seq, false);
      };
    });
    document.querySelectorAll('.we-reg-btn[data-we-cc]').forEach((btn) => {
      btn.onclick = () => {
        homeState.weCountry = btn.dataset.weCc;
        document.querySelectorAll('.we-reg-btn').forEach((b) => b.classList.toggle('active', b === btn));
        loadHomeWorldExploreSection(seq, false);
      };
    });
    const btnWeRef = $('btnWeRefresh');
    if (btnWeRef) btnWeRef.onclick = () => loadHomeWorldExploreSection(seq, true);

    Promise.all([
      loadHomeForYouSection(seq),
      loadHomeHitSection(seq),
      loadHomeWorldExploreSection(seq, false),
    ]);
  }

  async function loadHomeForYouSection(seq) {
    const root = $('homeForYouRoot');
    if (!root) return;
    root.innerHTML = `<div class="fi-loading">กำลังสุ่มแนะนำเพลงสไตล์คุณจากคลัง Audio1…</div>`;
    try {
      const items = await buildForYouRecommendations();
      if (seq !== homeState.renderSeq || currentRootView !== 'home') return;
      if (!items.length) {
        root.innerHTML = `<div class="home-empty-card">ยังไม่มีข้อมูลคลังเพลงจาก Audio1 — ลองเชื่อมต่อเครื่องเล่นเพลงแล้วกดรีเฟรชครับ</div>`;
        return;
      }
      root.innerHTML = `
        <div class="fy-grid">
          ${items.map((it, idx) => {
            const art = it.artUrl ? buildArtUrl(it.artUrl, 300) : '';
            return `
              <div class="fy-card" data-fy-idx="${idx}">
                <div class="fy-cover-wrap">
                  <div class="art-fallback">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/></svg>
                  </div>
                  ${art ? `<img class="fy-cover" loading="lazy" src="${escHtml(art)}" alt="" style="position:relative;z-index:1;" onerror="this.style.display='none'" />` : ''}
                  <button class="fy-play-fab" style="z-index:2;" data-fy-play="${idx}" title="เล่นทันที" aria-label="เล่นทันที">
                    <svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>
                  </button>
                </div>
                <div class="fy-title" title="${escHtml(it.title)}">${escHtml(it.title)}</div>
                <div class="fy-artist" title="${escHtml(it.artist)}">${escHtml(it.artist)}</div>
                <div class="fy-reason" title="${escHtml(it.reason)}">✦ ${escHtml(it.reason)}</div>
              </div>
            `;
          }).join('')}
        </div>
      `;
      root.querySelectorAll('.fy-card').forEach((card) => {
        const idx = Number(card.dataset.fyIdx);
        const item = items[idx];
        card.onclick = (e) => {
          if (e.target.closest('.fy-play-fab')) return;
          openStacklink(item.stacklink, item.title, { parentKind: 'album_detail' });
        };
      });
      root.querySelectorAll('.fy-play-fab').forEach((btn) => {
        const idx = Number(btn.dataset.fyPlay);
        const item = items[idx];
        btn.onclick = (e) => {
          e.stopPropagation();
          playStack(item.stacklink, 0, item.title);
        };
      });
    } catch (err) {
      if (seq !== homeState.renderSeq) return;
      root.innerHTML = `<div class="home-empty-card">โหลดเพลงแนะนำไม่สำเร็จ: ${escHtml(err.message)}</div>`;
    }
  }

  async function loadHomeHitSection(seq) {
    const root = $('homeHitRoot');
    if (!root) return;
    try {
      const items = await buildHitMostPlayed();
      if (seq !== homeState.renderSeq || currentRootView !== 'home') return;
      if (!items.length) {
        root.innerHTML = `<div class="home-empty-card">ยังไม่มีประวัติการเล่นเพลง — ลองเปิดฟังเพลงสัก 1 เพลง แล้วระบบจะเริ่มจัดอันดับ HIT ให้อัตโนมัติ</div>`;
        return;
      }
      root.innerHTML = `
        <div class="hit-grid">
          ${items.map((it, idx) => {
            const rank = idx + 1;
            const rankCls = rank === 1 ? 'r1' : rank === 2 ? 'r2' : rank === 3 ? 'r3' : '';
            const art = it.artUrl ? buildArtUrl(it.artUrl, 120) : '';
            return `
              <div class="hit-row" data-hit-idx="${idx}">
                <span class="hit-rank ${rankCls}">${rank}</span>
                <div class="hit-art-wrap">
                  ${art ? `<img class="hit-art" loading="lazy" src="${escHtml(art)}" alt="" onerror="this.style.display='none'" />` : ''}
                </div>
                <div class="hit-info">
                  <div class="hit-title">${escHtml(it.title)}</div>
                  <div class="hit-sub">${escHtml([it.artist, it.album].filter(Boolean).join(' · ') || 'ReQuest Audio1')}</div>
                </div>
                <div class="hit-right">
                  <span class="hit-count-pill">${escHtml(it.badge)}</span>
                  <button class="mini-action-btn icon-only" data-hit-queue="${idx}" title="เพิ่มเข้าคิว">+</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
      root.querySelectorAll('.hit-row').forEach((row) => {
        const idx = Number(row.dataset.hitIdx);
        const item = items[idx];
        row.onclick = (e) => {
          if (e.target.closest('[data-hit-queue]')) return;
          if (item.stacklink) playStack(item.stacklink, 0, item.title);
        };
      });
      root.querySelectorAll('[data-hit-queue]').forEach((btn) => {
        const idx = Number(btn.dataset.hitQueue);
        const item = items[idx];
        btn.onclick = (e) => {
          e.stopPropagation();
          if (item.stacklink) queueStack(item.stacklink, item.title);
        };
      });
    } catch (err) {
      if (seq !== homeState.renderSeq) return;
      root.innerHTML = `<div class="home-empty-card">โหลดอันดับ HIT ไม่สำเร็จ: ${escHtml(err.message)}</div>`;
    }
  }

  async function loadHomeWorldExploreSection(seq, forceRefresh = false) {
    const root = $('homeWorldRoot');
    if (!root) return;
    stopChartPreview();
    const src = homeState.weSource;
    const cc = homeState.weCountry;
    const cacheKey = `${src}:${cc}`;

    if (!forceRefresh && homeState.weCharts[cacheKey]) {
      renderWorldExploreList(root, homeState.weCharts[cacheKey], seq);
      return;
    }

    root.innerHTML = `<div class="fi-loading">กำลังดึงชาร์ต ${src === 'tidal' ? 'Tidal' : 'iTunes'} Top 10 (${cc === 'th' ? 'ไทย' : 'Global'})…</div>`;

    if (!useProxy) {
      root.innerHTML = `<div class="home-empty-card">ฟีเจอร์ World Explore ต้องรันผ่าน <code>server.py</code> เพื่อดึงชาร์ต Top 10 จากอินเทอร์เน็ต</div>`;
      return;
    }

    try {
      const resp = await fetch(`/api/charts?source=${encodeURIComponent(src)}&country=${encodeURIComponent(cc)}${forceRefresh ? '&refresh=1' : ''}`, { cache: 'no-store' });
      const data = await resp.json();
      if (seq !== homeState.renderSeq || currentRootView !== 'home') return;
      if (!resp.ok || !Array.isArray(data.items) || !data.items.length) {
        root.innerHTML = `<div class="home-empty-card">ดึงชาร์ตไม่สำเร็จ: ${escHtml(data.detail || data.error || 'ตรวจสอบการเชื่อมต่ออินเทอร์เน็ต')}</div>`;
        return;
      }
      homeState.weCharts[cacheKey] = data;
      renderWorldExploreList(root, data, seq);
    } catch (err) {
      if (seq !== homeState.renderSeq) return;
      root.innerHTML = `<div class="home-empty-card">ดึงชาร์ตไม่สำเร็จ: ${escHtml(err.message)}</div>`;
    }
  }

  async function renderWorldExploreList(root, payload, seq) {
    const items = payload.items || [];
    const noteRight = payload.needsTidalKey
      ? `<button class="mini-action-btn" id="btnWeConfigTidal">ตั้งค่า Tidal API</button>`
      : `<span>อัปเดตล่าสุด · ตรวจสอบคลังในเครื่องอัตโนมัติ</span>`;

    root.innerHTML = `
      <div class="we-source-bar">
        <span><strong>${escHtml(payload.chartTitle || 'Top 10')}</strong> · ${escHtml(payload.liveSource || '')}</span>
        ${noteRight}
      </div>
      <div class="we-list" id="weListRows">
        ${items.map((it, idx) => {
          const rankCls = it.rank === 1 ? 'r1' : it.rank === 2 ? 'r2' : it.rank === 3 ? 'r3' : '';
          return `
            <div class="we-row" data-we-idx="${idx}">
              <span class="hit-rank ${rankCls}">${it.rank}</span>
              <div class="hit-art-wrap">
                ${it.artwork ? `<img class="hit-art" loading="lazy" src="${escHtml(it.artwork)}" alt="" onerror="this.style.display='none'" />` : ''}
              </div>
              <div class="we-info">
                <div class="we-title">${escHtml(it.title)}</div>
                <div class="we-artist">${escHtml([it.artist, it.genre].filter(Boolean).join(' · '))}</div>
              </div>
              <div class="we-actions" id="weAct_${idx}">
                ${it.previewUrl ? `<button class="we-btn-prev" data-preview="${escHtml(it.previewUrl)}" title="ฟังตัวอย่าง 30 วินาที">▶</button>` : ''}
                <span class="we-badge">กำลังเช็กคลัง…</span>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;

    const cfgTidalBtn = $('btnWeConfigTidal');
    if (cfgTidalBtn) {
      cfgTidalBtn.onclick = () => openSettings();
    }

    root.querySelectorAll('.we-btn-prev[data-preview]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        toggleChartPreview(btn.dataset.preview);
      };
    });

    for (let i = 0; i < items.length; i += 4) {
      const slice = items.slice(i, i + 4);
      const matches = await Promise.all(slice.map((it) => matchChartTrackInLibrary(it.title, it.artist)));
      if (seq !== homeState.renderSeq || currentRootView !== 'home') return;

      matches.forEach((match, offset) => {
        const idx = i + offset;
        const it = items[idx];
        const actBox = $(`weAct_${idx}`);
        if (!actBox) return;
        const prevBtn = it.previewUrl
          ? `<button class="we-btn-prev" data-preview="${escHtml(it.previewUrl)}" title="ฟังตัวอย่าง 30 วินาที">▶</button>`
          : '';
        if (match) {
          actBox.innerHTML = `
            ${prevBtn}
            <span class="we-badge in-lib">✓ มีในเครื่อง</span>
            <button class="we-btn-play" data-we-play="${idx}">▶ เล่นเลย</button>
          `;
          const playBtn = actBox.querySelector(`[data-we-play="${idx}"]`);
          if (playBtn) {
            playBtn.onclick = () => playStack(match.stacklink, 0, match.title);
          }
        } else {
          actBox.innerHTML = `
            ${prevBtn}
            <span class="we-badge missing">ยังไม่มีในเครื่อง</span>
            <button class="we-btn-dl" data-we-dl="${idx}">⬇ แนะนำ Download</button>
          `;
          const dlBtn = actBox.querySelector(`[data-we-dl="${idx}"]`);
          if (dlBtn) {
            dlBtn.onclick = () => openDownloadAdviceModal(it, payload.chartTitle);
          }
        }
        const pb = actBox.querySelector('.we-btn-prev[data-preview]');
        if (pb) {
          pb.onclick = (e) => {
            e.stopPropagation();
            toggleChartPreview(pb.dataset.preview);
          };
        }
      });
    }
    syncPreviewButtons();
  }

  // --- Settings Modal ---
  function openSettings() {
    if (el.cfgPageTitle) el.cfgPageTitle.value = cfg.pageTitle;
    el.cfgTarget.value = cfg.target;
    el.cfgZone.value = cfg.zone;
    if (el.cfgBrowserQuality) el.cfgBrowserQuality.value = cfg.browserQuality;
    const targetBase = (cfg.target || DEFAULT_CFG.target).replace(/\/+$/, '');
    const m2Link = $('linkLegacyM2');
    const adminLink = $('linkLegacyAdmin');
    if (m2Link) m2Link.href = `${targetBase}/m2/index.php`;
    if (adminLink) adminLink.href = `${targetBase}/index.php`;
    if (el.cfgTidalClientId) el.cfgTidalClientId.value = tasteStore.tidalClientId || '';
    if (el.cfgTidalClientSecret) el.cfgTidalClientSecret.value = '';
    if (el.tidalCredStatus) {
      el.tidalCredStatus.textContent = tasteStore.hasTidalCreds
        ? '✓ เชื่อมต่อ Tidal API Credentials แล้ว (Client Secret ถูกเก็บอย่างปลอดภัยบนเซิร์ฟเวอร์)'
        : 'หากยังไม่ตั้งค่า ระบบจะแสดงชาร์ต Global Streaming Top 10 พร้อมลิงก์เปิดบน Tidal ให้โดยอัตโนมัติ';
    }
    if (serverInfo && serverInfo.lan_urls && serverInfo.lan_urls.length) {
      el.lanUrlsBox.innerHTML = serverInfo.lan_urls
        .map((u) => `<div><strong>${escHtml(u)}</strong></div>`)
        .join('');
    } else if (location.protocol.startsWith('http')) {
      el.lanUrlsBox.textContent = location.origin;
    } else {
      el.lanUrlsBox.textContent = 'เปิดผ่านไฟล์ตรง (หากต้องการเปิดจาก iPad ให้รัน Start-TheBeast.command บน Mac)';
    }
    el.settingsModal.classList.remove('hidden');
  }

  function closeSettings() {
    el.settingsModal.classList.add('hidden');
  }

  // --- Event Listeners ---
  function bindEvents() {
    // Sidebar & Mobile Nav
    document.querySelectorAll('.nav-item[data-view], .mnav-item[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => selectRootView(btn.dataset.view));
    });

    el.btnBack.addEventListener('click', goBack);

    // Universal Sort select (Root views & Drill-downs)
    el.sortSelect.addEventListener('change', () => {
      const val = el.sortSelect.value;
      if (navStack.length > 0 && lastBrowseRender) {
        viewSortState.drilldown = val;
        const sorted = sortGenericRows(lastBrowseRender.parsed.rows, val);
        renderBrowseResult({ ...lastBrowseRender.parsed, rows: sorted }, { ...lastBrowseRender.opts, append: false });
        return;
      }
      currentSort = val;
      viewSortState[currentRootView] = val;
      if (!val.startsWith('local:')) {
        currentAlpha = '';
        loadRootViewData(currentRootView, false);
      } else if (lastBrowseRender) {
        const sorted = sortGenericRows(lastBrowseRender.parsed.rows, val);
        renderBrowseResult({ ...lastBrowseRender.parsed, rows: sorted }, { ...lastBrowseRender.opts, append: false });
      }
    });

    // Search
    el.searchInput.addEventListener('input', () => {
      const val = el.searchInput.value;
      el.btnClearSearch.classList.toggle('hidden', !val);
      if (searchDebounce) clearTimeout(searchDebounce);
      searchDebounce = setTimeout(() => runGlobalSearch(val), 350);
    });

    el.searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        if (searchDebounce) clearTimeout(searchDebounce);
        runGlobalSearch(el.searchInput.value);
      } else if (e.key === 'Escape') {
        el.searchInput.value = '';
        el.btnClearSearch.classList.add('hidden');
        selectRootView(currentRootView);
      }
    });

    el.btnClearSearch.addEventListener('click', () => {
      el.searchInput.value = '';
      el.btnClearSearch.classList.add('hidden');
      selectRootView(currentRootView);
      el.searchInput.focus();
    });

    // Load More
    el.btnLoadMore.addEventListener('click', () => {
      if (!activePageState) return;
      if (activePageState.mode === 'root') {
        loadRootViewData(activePageState.viewName, true);
      } else if (activePageState.mode === 'stack') {
        openStacklink(activePageState.stacklink, activePageState.title, {
          pushHistory: false,
          append: true,
          parentKind: activePageState.parentKind,
        });
      }
    });

    // View Mode Switcher (Icon vs List)
    document.querySelectorAll('#viewModeSwitch .view-btn').forEach((btn) => {
      btn.addEventListener('click', () => setViewMode(btn.dataset.mode));
    });

    // Playlist Create / Add-Songs Modal
    $('btnClosePlSongs').onclick = closePlSongsModal;
    $('btnDonePlSongs').onclick = closePlSongsModal;
    el.plSongsModal.addEventListener('click', (e) => {
      if (e.target === el.plSongsModal) closePlSongsModal();
    });
    $('btnPlSongsSearch').onclick = () => searchSongsForPlaylistModal(el.plSongsSearchInput.value);
    el.plSongsSearchInput.addEventListener('input', () => {
      if (plSongsDebounce) clearTimeout(plSongsDebounce);
      plSongsDebounce = setTimeout(() => searchSongsForPlaylistModal(el.plSongsSearchInput.value), 350);
    });
    el.plSongsSearchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        if (plSongsDebounce) clearTimeout(plSongsDebounce);
        searchSongsForPlaylistModal(el.plSongsSearchInput.value);
      }
    });

    // Rename Playlist Modal
    $('btnCloseRenamePl').onclick = closeRenamePlaylistModal;
    $('btnCancelRenamePl').onclick = closeRenamePlaylistModal;
    $('btnSaveRenamePl').onclick = savePlaylistRename;
    el.renamePlModal.addEventListener('click', (e) => {
      if (e.target === el.renamePlModal) closeRenamePlaylistModal();
    });
    el.renamePlInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') savePlaylistRename();
    });

    // Output Switcher (Music Room vs This Browser) — always confirm & stop previous room
    document.querySelectorAll('#outputSwitch .out-btn').forEach((btn) => {
      btn.addEventListener('click', () => requestOutputModeSwitch(btn.dataset.output));
    });

    // Global dismissal for floating Row Action Menu
    document.addEventListener('click', (e) => {
      if (el.rowActionMenu && !el.rowActionMenu.classList.contains('hidden')) {
        if (!el.rowActionMenu.contains(e.target) && !e.target.closest('.btn-more-row')) {
          closeRowActionMenu();
        }
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeRowActionMenu();
        closeFileInfoModal();
        closeDownloadAdviceModal();
      }
    });
    el.contentScroll.addEventListener('scroll', closeRowActionMenu, { passive: true });

    // Mobile More Sheet
    const btnMobileMore = $('btnMobileMore');
    if (btnMobileMore && el.mobileMoreModal) {
      btnMobileMore.onclick = () => el.mobileMoreModal.classList.remove('hidden');
      $('btnCloseMobileMore').onclick = () => el.mobileMoreModal.classList.add('hidden');
      el.mobileMoreModal.addEventListener('click', (e) => {
        if (e.target === el.mobileMoreModal) el.mobileMoreModal.classList.add('hidden');
      });
      el.mobileMoreModal.querySelectorAll('.mobile-sheet-nav[data-view]').forEach((btn) => {
        btn.onclick = () => {
          el.mobileMoreModal.classList.add('hidden');
          selectRootView(btn.dataset.view);
        };
      });
    }

    // HTML5 <audio> Engine Events for This Browser
    const audio = el.browserAudio;
    audio.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        browserPlayer.total = audio.duration;
        if (isBrowserMode()) renderPlayerUI();
      }
    });
    audio.addEventListener('timeupdate', () => {
      if (!isSeeking) {
        browserPlayer.elapsed = audio.currentTime || 0;
        if (isBrowserMode()) renderPlayerUI();
      }
    });
    audio.addEventListener('play', () => {
      browserPlayer.status = 'playing';
      if (isBrowserMode()) renderPlayerUI();
    });
    audio.addEventListener('pause', () => {
      if (!audio.ended) {
        browserPlayer.status = 'paused';
        if (isBrowserMode()) renderPlayerUI();
      }
    });
    audio.addEventListener('ended', () => {
      browserNext(true);
    });
    audio.addEventListener('error', () => {
      if (browserPlayer.fallbackDualUrl && !browserPlayer.usingFallbackMp3) {
        browserPlayer.usingFallbackMp3 = true;
        browserPlayer.mime = 'audio/mpeg';
        browserPlayer.sampleString = 'bitrate=192';
        audio.src = apiUrl(browserPlayer.fallbackDualUrl);
        audio.play().catch(() => {});
        showToast('สลับไปสตรีม MP3 อัตโนมัติสำหรับเบราว์เซอร์นี้');
      } else if (isBrowserMode() && audio.src) {
        browserPlayer.status = 'stopped';
        renderPlayerUI();
        showToast('เบราว์เซอร์ไม่สามารถถอดรหัสไฟล์เสียงนี้ได้');
      }
    });

    // Transport Controls (Bar + Modal)
    const togglePlay = () => sendTransport(getActivePlayer().status === 'playing' ? 'pause' : 'play');
    const prevTrack = () => sendTransport('previous');
    const nextTrack = () => sendTransport('next');
    const toggleShuffle = () => sendTransport('shuffle');
    const toggleRepeat = () => sendTransport('repeat_toggle');
    const toggleMute = () => sendTransport('mute_toggle');

    el.btnPlayPause.onclick = togglePlay;
    el.mBtnPlayPause.onclick = togglePlay;
    el.btnPrev.onclick = prevTrack;
    el.mBtnPrev.onclick = prevTrack;
    el.btnNext.onclick = nextTrack;
    el.mBtnNext.onclick = nextTrack;
    el.btnShuffle.onclick = toggleShuffle;
    el.mBtnShuffle.onclick = toggleShuffle;
    el.btnRepeat.onclick = toggleRepeat;
    el.mBtnRepeat.onclick = toggleRepeat;
    el.btnMute.onclick = toggleMute;
    el.mBtnMute.onclick = toggleMute;

    // Seek sliders
    const bindSeek = (slider) => {
      slider.addEventListener('pointerdown', () => { isSeeking = true; });
      slider.addEventListener('input', () => {
        isSeeking = true;
        const active = getActivePlayer();
        if (active.total > 0) {
          const sec = Math.round((Number(slider.value) / 1000) * active.total);
          el.npElapsed.textContent = formatTime(sec);
          el.modalElapsed.textContent = formatTime(sec);
        }
      });
      slider.addEventListener('change', () => {
        const active = getActivePlayer();
        if (active.total > 0) {
          const sec = Math.min(Math.max(0, Math.floor(active.total) - 1), Math.round((Number(slider.value) / 1000) * active.total));
          active.elapsed = sec;
          sendTransport('seek', `&synchronous=true&seconds=${sec}`);
        }
        isSeeking = false;
      });
    };
    bindSeek(el.seekSlider);
    bindSeek(el.modalSeek);

    // Volume sliders
    const bindVol = (slider) => {
      slider.addEventListener('pointerdown', () => { isVolDragging = true; });
      slider.addEventListener('input', () => {
        isVolDragging = true;
        const v = Number(slider.value);
        const active = getActivePlayer();
        active.volume = v;
        el.volSlider.value = v;
        el.modalVol.value = v;
        el.volValue.textContent = v;
        el.modalVolVal.textContent = v;
        if (isBrowserMode()) {
          el.browserAudio.volume = v / 100;
          return;
        }
        if (volDebounce) clearTimeout(volDebounce);
        volDebounce = setTimeout(() => {
          sendTransport('volume', `&synchronous=true&volume=${v}`);
        }, 120);
      });
      slider.addEventListener('change', () => {
        const v = Number(slider.value);
        sendTransport('volume', `&synchronous=true&volume=${v}`);
        setTimeout(() => { isVolDragging = false; }, 250);
      });
    };
    bindVol(el.volSlider);
    bindVol(el.modalVol);

    // Queue Drawer
    $('btnOpenQueueSide').onclick = openQueueDrawer;
    $('btnOpenQueueBar').onclick = openQueueDrawer;
    $('btnCloseQueue').onclick = closeQueueDrawer;
    $('btnRefreshQueue').onclick = loadQueue;
    const clearQBtn = $('btnClearQueue');
    if (clearQBtn) {
      clearQBtn.onclick = () => {
        const modeLabel = isBrowserMode() ? 'This Browser' : 'Music Room';
        const cnt = getActivePlayer().listSize || 0;
        confirmDelete(
          `ล้างคิวเพลงทั้งหมด (${modeLabel})?`,
          cnt > 0
            ? `ยืนยันการนำเพลงทั้ง ${cnt.toLocaleString()} เพลงออกจากคิวของ ${modeLabel} หรือไม่? (ไม่ลบไฟล์เพลงในคลัง)`
            : `ยืนยันการล้างคิวเพลงของ ${modeLabel} หรือไม่?`,
          () => clearAllQueue()
        );
      };
    }
    el.queueBackdrop.onclick = closeQueueDrawer;

    // Click Now Playing bar -> jump back to song source view; Expand button -> Fullscreen modal
    $('playerExpandTrigger').onclick = () => navigateToNowPlayingSource();
    if (el.btnFileInfoBar) el.btnFileInfoBar.onclick = () => openNowPlayingFileInfoModal();
    if (el.btnFileInfoModal) el.btnFileInfoModal.onclick = () => openNowPlayingFileInfoModal();
    $('btnCloseFileInfo').onclick = closeFileInfoModal;
    $('btnDoneFileInfo').onclick = closeFileInfoModal;
    el.fileInfoModal.addEventListener('click', (e) => {
      if (e.target === el.fileInfoModal) closeFileInfoModal();
    });
    el.btnFileInfoEdit.onclick = () => {
      const id = fiCurrentMediaId;
      closeFileInfoModal();
      if (id) openTrackEditModal(id, () => forceRefreshState());
    };
    const expBtn = $('btnExpandNpBar');
    if (expBtn) expBtn.onclick = () => el.npModal.classList.remove('hidden');
    $('btnCloseNpModal').onclick = () => el.npModal.classList.add('hidden');
    el.npModal.addEventListener('click', (e) => {
      if (e.target === el.npModal) el.npModal.classList.add('hidden');
    });

    // Download Advice Modal (World Explore)
    const btnCloseDl = $('btnCloseDlModal');
    if (btnCloseDl) btnCloseDl.onclick = closeDownloadAdviceModal;
    const btnDoneDl = $('btnDoneDlModal');
    if (btnDoneDl) btnDoneDl.onclick = closeDownloadAdviceModal;
    if (el.downloadAdviceModal) {
      el.downloadAdviceModal.addEventListener('click', (e) => {
        if (e.target === el.downloadAdviceModal) closeDownloadAdviceModal();
      });
    }
    const btnDlCopy = $('btnDlCopyName');
    if (btnDlCopy) {
      btnDlCopy.onclick = () => {
        if (!activeDlItem) return;
        const qStr = `${activeDlItem.artist ? activeDlItem.artist + ' - ' : ''}${activeDlItem.title}`;
        copyTextToClipboard(qStr, 'ชื่อเพลง');
      };
    }
    const btnDlUpload = $('btnDlGoUpload');
    if (btnDlUpload) {
      btnDlUpload.onclick = () => {
        closeDownloadAdviceModal();
        selectRootView('upload');
      };
    }

    // Tidal API Credentials & AI Taste Reset in Settings
    const btnSaveTidal = $('btnSaveTidalCfg');
    if (btnSaveTidal) {
      btnSaveTidal.onclick = async () => {
        if (!useProxy) {
          showToast('ต้องรันผ่าน server.py เพื่อบันทึก Tidal API');
          return;
        }
        const cid = (el.cfgTidalClientId?.value || '').trim();
        const csec = (el.cfgTidalClientSecret?.value || '').trim();
        try {
          const resp = await fetch('/api/taste', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'set_tidal', clientId: cid, clientSecret: csec }),
          });
          if (resp.ok) {
            const updated = await resp.json();
            tasteStore = { ...tasteStore, ...updated };
            saveLocalTaste();
            homeState.weCharts = {};
            if (el.tidalCredStatus) {
              el.tidalCredStatus.textContent = tasteStore.hasTidalCreds
                ? '✓ บันทึก Tidal API Credentials เรียบร้อยแล้ว'
                : 'ล้างค่า Tidal API แล้ว (ใช้โหมด Live Streaming Top 10)';
            }
            showToast('บันทึกการตั้งค่า Tidal API แล้ว');
          }
        } catch (err) {
          showToast('บันทึก Tidal API ไม่สำเร็จ: ' + err.message);
        }
      };
    }
    const btnResetTaste = $('btnResetTaste');
    if (btnResetTaste) {
      btnResetTaste.onclick = () => {
        confirmDelete(
          'รีเซ็ตข้อมูล AI เรียนรู้การฟัง?',
          'ต้องการล้างประวัติการเล่นและโปรไฟล์รสนิยมที่ AI เรียนรู้ไว้ทั้งหมดหรือไม่? (ไม่กระทบไฟล์เพลงใน Audio1)',
          async () => {
            tasteStore = { ...tasteStore, tracks: {}, artists: {}, genres: {}, history: [] };
            saveLocalTaste();
            if (useProxy) {
              await fetch('/api/taste', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'reset' }),
              }).catch(() => {});
            }
            showToast('รีเซ็ตข้อมูล AI เรียนรู้การฟังเรียบร้อยแล้ว');
            if (currentRootView === 'home') renderHomeView();
          }
        );
      };
    }

    // Settings Modal
    $('btnOpenSettingsSide').onclick = openSettings;
    $('btnOpenSettingsTop').onclick = openSettings;
    const uploadTopBtn = $('btnOpenUploadTop');
    if (uploadTopBtn) uploadTopBtn.onclick = () => selectRootView('upload');
    $('btnCloseSettings').onclick = closeSettings;
    el.settingsModal.addEventListener('click', (e) => {
      if (e.target === el.settingsModal) closeSettings();
    });

    // Edit Album Modal
    $('btnCloseEdit').onclick = closeEditAlbumModal;
    $('btnCancelEdit').onclick = closeEditAlbumModal;
    $('btnSaveEdit').onclick = saveAlbumMetadata;
    el.editModal.addEventListener('click', (e) => {
      if (e.target === el.editModal) closeEditAlbumModal();
    });

    // Cover Art Modal
    $('btnCloseArt').onclick = closeArtModal;
    $('btnCancelArt').onclick = closeArtModal;
    el.btnSaveArt.onclick = uploadNewCoverArt;
    el.artModal.addEventListener('click', (e) => {
      if (e.target === el.artModal) closeArtModal();
    });
    el.artUploadDrop.onclick = () => el.artFileInput.click();
    el.artFileInput.onchange = () => {
      if (el.artFileInput.files && el.artFileInput.files[0]) {
        handleArtFileChosen(el.artFileInput.files[0]);
      }
    };
    el.artUploadDrop.addEventListener('dragover', (e) => {
      e.preventDefault();
      el.artUploadDrop.classList.add('dragover');
    });
    el.artUploadDrop.addEventListener('dragleave', () => el.artUploadDrop.classList.remove('dragover'));
    el.artUploadDrop.addEventListener('drop', (e) => {
      e.preventDefault();
      el.artUploadDrop.classList.remove('dragover');
      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
        handleArtFileChosen(e.dataTransfer.files[0]);
      }
    });

    // Add to Playlist Modal
    $('btnClosePlModal').onclick = closePlaylistModal;
    el.playlistModal.addEventListener('click', (e) => {
      if (e.target === el.playlistModal) closePlaylistModal();
    });
    $('btnCreateAndAddPl').onclick = () => addToPlaylist(el.newPlaylistName.value, true);
    el.newPlaylistName.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') addToPlaylist(el.newPlaylistName.value, true);
    });

    // Confirm Modal
    $('btnCloseConfirm').onclick = closeConfirmModal;
    $('btnCancelConfirm').onclick = closeConfirmModal;
    el.confirmModal.addEventListener('click', (e) => {
      if (e.target === el.confirmModal) closeConfirmModal();
    });
    $('btnDoConfirm').onclick = async () => {
      const fn = pendingConfirmFn;
      closeConfirmModal();
      if (fn) await fn();
    };
    // Track Edit Modal
    $('btnCloseTrackEdit').onclick = closeTrackEditModal;
    $('btnCancelTrackEdit').onclick = closeTrackEditModal;
    $('btnSaveTrackEdit').onclick = saveTrackMetadata;
    el.btnTePrev.onclick = () => {
      if (teState.prevId) openTrackEditModal(teState.prevId, teState.onSaved);
    };
    el.btnTeNext.onclick = () => {
      if (teState.nextId) openTrackEditModal(teState.nextId, teState.onSaved);
    };
    el.btnTePreview.onclick = () => {
      if (!teState.mediaId) return;
      const tid = teState.mediaId;
      const tname = $('teTitle').value.trim() || `Track #${tid}`;
      requestOutputModeSwitch('browser', () => {
        playStack(`type0=id&value0=${tid}`, 0, tname);
      });
    };
    el.trackEditModal.addEventListener('click', (e) => {
      if (e.target === el.trackEditModal) closeTrackEditModal();
    });

    $('btnResetCfg').onclick = () => {
      saveConfig(DEFAULT_CFG);
      if (el.cfgPageTitle) el.cfgPageTitle.value = cfg.pageTitle;
      el.cfgTarget.value = cfg.target;
      el.cfgZone.value = cfg.zone;
      if (el.cfgBrowserQuality) el.cfgBrowserQuality.value = cfg.browserQuality;
    const targetBase = (cfg.target || DEFAULT_CFG.target).replace(/\/+$/, '');
    const m2Link = $('linkLegacyM2');
    const adminLink = $('linkLegacyAdmin');
    if (m2Link) m2Link.href = `${targetBase}/m2/index.php`;
    if (adminLink) adminLink.href = `${targetBase}/index.php`;
      applyPageTitle();
      setOutputMode(cfg.outputMode, true);
      showToast('คืนค่าเริ่มต้นแล้ว');
    };
    $('btnSaveCfg').onclick = () => {
      saveConfig({
        pageTitle: el.cfgPageTitle ? el.cfgPageTitle.value : cfg.pageTitle,
        target: el.cfgTarget.value,
        zone: el.cfgZone.value,
        browserQuality: el.cfgBrowserQuality ? el.cfgBrowserQuality.value : cfg.browserQuality,
      });
      applyPageTitle();
      closeSettings();
      showToast('บันทึกการตั้งค่าแล้ว');
      forceRefreshState();
      selectRootView(currentRootView);
    };
  }

  // --- Mobile Viewport Height Sync (regular mobile browsers; standalone PWA uses CSS 100vh/100lvh) ---
  function isStandalonePwa() {
    return (
      window.navigator.standalone === true ||
      window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: fullscreen)').matches
    );
  }

  function syncViewportHeight() {
    if (isStandalonePwa()) {
      document.documentElement.classList.add('standalone-ios');
      document.documentElement.style.removeProperty('--app-h');
      return;
    }
    const h = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
    if (h && h > 0) {
      document.documentElement.style.setProperty('--app-h', `${Math.round(h)}px`);
    }
  }

  // --- Startup ---
  async function init() {
    if (isStandalonePwa()) {
      document.documentElement.classList.add('standalone-ios');
    }
    syncViewportHeight();
    window.addEventListener('resize', syncViewportHeight, { passive: true });
    window.addEventListener('orientationchange', () => setTimeout(syncViewportHeight, 120), { passive: true });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncViewportHeight, { passive: true });
    }
    bindEvents();
    applyPageTitle();
    setOutputMode(cfg.outputMode, true);
    document.querySelectorAll('#viewModeSwitch .view-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === cfg.viewMode);
    });

    // Detect if served via server.py (enables zero-CORS /proxy mode + LAN URL discovery)
    if (location.protocol === 'http:' || location.protocol === 'https:') {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 1500);
        const resp = await fetch('/api/info', { signal: ctrl.signal });
        clearTimeout(t);
        if (resp.ok) {
          serverInfo = await resp.json();
          useProxy = true;
          // If the user has not saved a custom target override in this browser, adopt server.py's configured target
          if (serverInfo.target && !localStorage.getItem(STORAGE_KEY)) {
            cfg.target = String(serverInfo.target).replace(/\/+$/, '');
          }
        }
      } catch {
        useProxy = false;
      }
    }

    // Load persistent AI Taste profile, start live player polling & open Home landing view
    await loadTasteProfile();
    pollLoop();
    selectRootView('home');
  }

  init();
})();
