#!/usr/bin/env bash
# =============================================================================
# TheBeast Web — Ubuntu Server Preflight Check & Auto-Update Docker Installer
# =============================================================================
# ตรวจสอบความพร้อมเครื่อง + ติดตั้ง Docker + ดึง Image จาก GitHub Container Registry
# (ghcr.io/joesk121/thebeast:latest) + เปิด Watchtower อัปเดตอัตโนมัติทุก 5 นาที
# (หากเครื่องนี้มี Watchtower รุ่นใหม่รันอยู่แล้ว จะแชร์ Watchtower ตัวเดิมอัตโนมัติ)
#
# วิธีรัน:
#   sudo bash scripts/setup-ubuntu-server.sh
# กำหนดพอร์ตหรือ IP Music Server เองได้ (ไม่บังคับ):
#   sudo THEBEAST_PORT=8080 THEBEAST_TARGET=http://10.116.1.200 bash scripts/setup-ubuntu-server.sh
# =============================================================================

set -euo pipefail

REPO_SLUG="${REPO_SLUG:-joesk121/thebeast}"
IMAGE_NAME="ghcr.io/${REPO_SLUG}:latest"
THEBEAST_PORT="${THEBEAST_PORT:-8080}"
THEBEAST_TARGET="${THEBEAST_TARGET:-http://10.116.1.200}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
COMPOSE_FILE="${PROJECT_DIR}/docker-compose.yml"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m'

ok()   { echo -e "  ${GREEN}✅ $*${NC}"; }
warn() { echo -e "  ${YELLOW}⚠️  $*${NC}"; }
err()  { echo -e "  ${RED}❌ $*${NC}"; }
step() { echo -e "\n${CYAN}${BOLD}==> $*${NC}"; }

if [[ "${EUID}" -ne 0 ]]; then
  echo -e "${YELLOW}กรุณารันด้วย sudo เช่น: sudo bash $0${NC}"
  exit 1
fi

REAL_USER="${SUDO_USER:-$USER}"
REAL_HOME="$(eval echo "~${REAL_USER}")"

echo -e "${BOLD}"
echo "================================================================="
echo "  TheBeast Web — Ubuntu Server Preflight & Docker Auto-Update"
echo "  Image : ${IMAGE_NAME}"
echo "  Target: ${THEBEAST_TARGET} | Port: ${THEBEAST_PORT}"
echo "================================================================="
echo -e "${NC}"

# 1. OS & Hardware Preflight
step "1/6 ตรวจสอบระบบปฏิบัติการและทรัพยากรเครื่อง"
if [[ "$(uname -s)" != "Linux" ]]; then
  err "สคริปต์นี้สำหรับ Ubuntu / Linux เท่านั้น (เครื่องนี้คือ $(uname -s))"
  exit 1
fi
OS_NAME="$(grep -E '^PRETTY_NAME=' /etc/os-release 2>/dev/null | cut -d= -f2- | tr -d '"' || uname -a)"
ok "OS: ${OS_NAME} ($(uname -m))"
ok "โฟลเดอร์ติดตั้ง: ${PROJECT_DIR}"

# 2. Network check to ReQuest Audio1 Music Server
step "2/6 ทดสอบการเชื่อมต่อเครือข่ายไปยัง Music Server (${THEBEAST_TARGET})"
TARGET_HOST="$(echo "$THEBEAST_TARGET" | sed -E 's|^https?://||; s|[:/].*$||')"
if ping -c 1 -W 2 "$TARGET_HOST" >/dev/null 2>&1; then
  ok "Ping ไปยัง ${TARGET_HOST} สำเร็จ"
else
  warn "Ping ไปยัง ${TARGET_HOST} ไม่ตอบกลับ (อาจบล็อก ICMP หรืออยู่คนละวง LAN)"
fi
if timeout 3 bash -c "</dev/tcp/${TARGET_HOST}/80" >/dev/null 2>&1; then
  ok "เชื่อมต่อ TCP ${TARGET_HOST}:80 ได้ปกติ"
else
  warn "ยังไม่สามารถเชื่อมต่อ ${TARGET_HOST}:80 ได้ — ตรวจสอบว่าเครื่อง Ubuntu อยู่ในวง LAN/Route เดียวกับ ${TARGET_HOST}"
fi

# 3. Docker & Docker Compose
step "3/6 ตรวจสอบและติดตั้ง Docker"
if ! command -v docker >/dev/null 2>&1; then
  warn "ไม่พบ Docker — กำลังติดตั้ง Docker อัตโนมัติ..."
  curl -fsSL https://get.docker.com | sh
  usermod -aG docker "$REAL_USER" || true
  systemctl enable --now docker
fi
ok "Docker: $(docker --version)"

if ! docker compose version >/dev/null 2>&1; then
  err "ไม่พบ Docker Compose plugin (docker compose) — กรุณาติดตั้ง docker-compose-plugin"
  exit 1
fi
ok "Compose: $(docker compose version --short 2>/dev/null || docker compose version)"

# 4. Firewall (UFW)
step "4/6 ตรวจสอบ Firewall (พอร์ต ${THEBEAST_PORT}/tcp)"
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
  ufw allow "${THEBEAST_PORT}/tcp" >/dev/null 2>&1 || true
  ok "เปิดพอร์ต ${THEBEAST_PORT}/tcp บน UFW เรียบร้อยแล้ว"
else
  ok "UFW ไม่ได้เปิดใช้งาน (ไม่ต้องเปิดพอร์ตเพิ่ม)"
fi

# 5. Prepare data dir, GHCR auth & Pull latest image
step "5/6 เตรียมโฟลเดอร์ข้อมูล AI Taste และดึง Image จาก GHCR"
mkdir -p "${PROJECT_DIR}/data"
chown -R "${REAL_USER}:${REAL_USER}" "${PROJECT_DIR}/data" 2>/dev/null || true

# Copy existing local .thebeast_taste.json into ./data if migrating
if [[ -f "${PROJECT_DIR}/.thebeast_taste.json" && ! -f "${PROJECT_DIR}/data/.thebeast_taste.json" ]]; then
  cp "${PROJECT_DIR}/.thebeast_taste.json" "${PROJECT_DIR}/data/.thebeast_taste.json"
  ok "ย้ายไฟล์ประวัติ AI เดิม (.thebeast_taste.json) เข้าสู่ data/ เรียบร้อย"
fi

# Update port/target in docker-compose.yml if customized via env
if [[ -f "$COMPOSE_FILE" ]]; then
  sed -i -E "s|^(\s*-\s*THEBEAST_PORT=).*|\1${THEBEAST_PORT}|" "$COMPOSE_FILE"
  sed -i -E "s|^(\s*-\s*THEBEAST_TARGET=).*|\1${THEBEAST_TARGET}|" "$COMPOSE_FILE"
fi

# Reuse existing Docker login config if present
AUTH_SRC=""
if [[ -f "${REAL_HOME}/.docker/config.json" ]] && grep -q "ghcr.io" "${REAL_HOME}/.docker/config.json" 2>/dev/null; then
  AUTH_SRC="${REAL_HOME}/.docker/config.json"
elif [[ -f "/root/.docker/config.json" ]] && grep -q "ghcr.io" "/root/.docker/config.json" 2>/dev/null; then
  AUTH_SRC="/root/.docker/config.json"
fi

if ! docker pull "$IMAGE_NAME" 2>/dev/null; then
  if [[ -n "$AUTH_SRC" ]]; then
    ok "พบสิทธิ์ล็อกอิน ghcr.io เดิม — กำลังลองดึง Image..."
    mkdir -p /root/.docker
    cp "$AUTH_SRC" /root/.docker/config.json
  fi
  if ! docker pull "$IMAGE_NAME"; then
    warn "ดึง ${IMAGE_NAME} ยังไม่ได้ (อาจเป็น Private Package หรือ GitHub Actions ยังบิลด์ไม่เสร็จ)"
    read -r -p "  กรอก GitHub Username [joesk121]: " GH_USER
    GH_USER="${GH_USER:-joesk121}"
    read -r -s -p "  กรอก GitHub PAT (สิทธิ์ read:packages): " GH_PAT
    echo ""
    if [[ -n "$GH_PAT" ]]; then
      echo "$GH_PAT" | docker login ghcr.io -u "$GH_USER" --password-stdin
      cp /root/.docker/config.json "${PROJECT_DIR}/docker-auth.json"
      chmod 600 "${PROJECT_DIR}/docker-auth.json"
      sed -i 's|# - ./docker-auth.json:/config.json:ro|- ./docker-auth.json:/config.json:ro|' "$COMPOSE_FILE"
      docker pull "$IMAGE_NAME"
    else
      err "ข้ามการล็อกอิน GHCR — กรุณารอ GitHub Actions บิลด์เสร็จหรือตั้งสิทธิ์ Package แล้วรันสคริปต์นี้ซ้ำ"
      exit 1
    fi
  fi
fi
ok "ดึง Image ${IMAGE_NAME} ล่าสุดเรียบร้อยแล้ว"

# 6. Start container (+ Watchtower if no compatible Watchtower is already running)
step "6/6 เปิดใช้งาน TheBeast และระบบอัปเดตอัตโนมัติ (Watchtower)"
cd "$PROJECT_DIR"

EXISTING_WT="$(docker ps --format '{{.Names}}\t{{.Image}}' | grep -i 'watchtower' | grep -v '^thebeast-watchtower' | head -n 1 || true)"
if [[ -n "$EXISTING_WT" ]]; then
  WT_NAME="$(echo "$EXISTING_WT" | awk '{print $1}')"
  WT_IMG="$(echo "$EXISTING_WT" | awk '{print $2}')"
  if [[ "$WT_IMG" == *"containrrr/watchtower"* ]]; then
    warn "พบ Watchtower รุ่นเก่า (${WT_NAME} · ${WT_IMG}) ซึ่งไม่รองรับ Docker 29+ (API 1.44)"
    warn "กำลังเปิด thebeast-watchtower (nickfedor/watchtower) เพื่อให้อัปเดตอัตโนมัติได้ปกติ"
    docker compose up -d
  else
    ok "พบ Watchtower ที่รองรับอยู่แล้ว (${WT_NAME}) — จะแชร์ Watchtower ตัวเดิม (ไม่รันซ้ำ)"
    docker compose up -d thebeast
  fi
else
  docker compose up -d
  ok "เปิดทั้ง thebeast และ thebeast-watchtower (nickfedor/watchtower) เรียบร้อยแล้ว (เช็กอัปเดตทุก 5 นาที)"
fi

# Health verification
sleep 2
if curl -fsS "http://127.0.0.1:${THEBEAST_PORT}/api/info" >/dev/null 2>&1; then
  ok "TheBeast Web ตอบกลับปกติที่ http://127.0.0.1:${THEBEAST_PORT}/api/info"
else
  warn "รอเซิร์ฟเวอร์เริ่มทำงานสักครู่ ตรวจสอบด้วย: docker compose logs -f thebeast"
fi

LAN_IPS="$(hostname -I 2>/dev/null || echo '127.0.0.1')"
echo ""
echo -e "${GREEN}${BOLD}================================================================="
echo "  ✓ ติดตั้ง TheBeast Web บน Ubuntu Server เรียบร้อยแล้ว!"
echo "=================================================================${NC}"
for ip in $LAN_IPS; do
  if [[ "$ip" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ && "$ip" != 127.* && "$ip" != 172.17.* ]]; then
    echo "  LAN URL : http://${ip}:${THEBEAST_PORT}"
  fi
done
echo ""
echo "คำสั่งดูแลระบบ:"
echo "  ดูสถานะ         : cd ${PROJECT_DIR} && docker compose ps"
echo "  ดู Log สด       : cd ${PROJECT_DIR} && docker compose logs -f thebeast"
echo "  บังคับอัปเดตทันที : cd ${PROJECT_DIR} && docker compose pull && docker compose up -d thebeast"
echo "  หยุดระบบ        : cd ${PROJECT_DIR} && docker compose down"
echo "================================================================="
