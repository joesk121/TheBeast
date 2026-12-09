# TheBeast Web — Modern Hi-Fi Controller

หน้าเว็บสำหรับเลือกและสั่งเล่นเพลงบนเครื่อง **ReQuest Audio (Audio1 / SPOS)** ที่ `http://10.116.1.200` โดย **ไม่แก้ไขหรือติดตั้งไฟล์ใดๆ บนเครื่อง Music Server เดิม**

## วิธีใช้งาน

### 1. บน macOS
* ดับเบิลคลิกไฟล์ **`Start-TheBeast.command`**
* หน้าเว็บจะเปิดขึ้นมาอัตโนมัติที่ `http://localhost:8080`
* ในหน้าต่าง Terminal จะแสดง **LAN URL** เช่น `http://10.116.1.xxx:8080` สำหรับเปิดจากอุปกรณ์อื่นในวง LAN

### 2. บน Windows
* ดับเบิลคลิกไฟล์ **`Start-TheBeast.bat`** (ต้องมี Python 3 ติดตั้งไว้ในเครื่อง)

### 3. บน iPad / iPhone / มือถือในวง LAN เดียวกัน
1. เปิด Safari / Chrome แล้วพิมพ์ **LAN URL** ที่แสดงในหน้าต่าง Terminal (หรือกดดูในเมนู **ตั้งค่า & LAN** มุมซ้ายล่างของหน้าเว็บ) เช่น `http://10.116.1.xxx:8080`
2. *(แนะนำสำหรับ iPad / iPhone)* กดปุ่ม **Share** → **Add to Home Screen** เพื่อเปิดแบบเต็มจอเหมือนแอป Roon / Tidal

### 4. บน Ubuntu Linux Server — แบบ Docker + อัปเดตอัตโนมัติจาก GitHub (แนะนำสำหรับเปิด 24 ชม.)
ทุกครั้งที่มีการ `git push origin main` ระบบ **GitHub Actions** จะบิลด์ Docker Image (`ghcr.io/joesk121/thebeast:latest` รองรับทั้ง `amd64` และ `arm64`, ขนาดเล็ก ~50 MB) ให้อัตโนมัติ และ **Watchtower** (`nickfedor/watchtower`) บนเครื่อง Ubuntu จะคอยโหลดเวอร์ชันใหม่มารีสตาร์ทให้เองทุก 5 นาที

#### ติดตั้งครั้งเดียวจบด้วยสคริปต์อัตโนมัติ
```bash
sudo mkdir -p /opt/thebeast && sudo chown "$USER:$USER" /opt/thebeast
git clone https://github.com/joesk121/TheBeast.git /opt/thebeast
cd /opt/thebeast
# ระบุ IP เครื่อง ReQuest Audio ของคุณใน THEBEAST_TARGET
sudo THEBEAST_TARGET=http://192.168.1.200 bash scripts/setup-ubuntu-server.sh
```

สคริปต์จะตรวจสอบและติดตั้งให้ครบอัตโนมัติ:
1. ตรวจระบบปฏิบัติการ + ทดสอบการเชื่อมต่อไปยัง Music Server (`THEBEAST_TARGET`)
2. ติดตั้ง Docker (หากยังไม่มี) และเปิดพอร์ต `8080/tcp` บน UFW (หากเปิดใช้งานอยู่)
3. สร้างโฟลเดอร์ `data/` เพื่อเก็บข้อมูล AI Taste Learning (`.thebeast_taste.json`) ไว้ไม่ให้หายเมื่ออัปเดตคอนเทนเนอร์
4. ดึง Image ล่าสุดจาก `ghcr.io/joesk121/thebeast:latest`
5. เปิดใช้งาน `thebeast` และเช็กอัตโนมัติว่ามี `Watchtower` รุ่นใหม่รันอยู่แล้วหรือไม่ (หากมีอยู่แล้วจะแชร์ตัวเดิม ไม่รันซ้ำ)

#### วิธีติดตั้งแบบไม่ `git clone` (ใช้เฉพาะ `docker-compose.yml`)
```bash
mkdir -p ~/thebeast && cd ~/thebeast
curl -fsSL https://raw.githubusercontent.com/joesk121/TheBeast/main/docker-compose.yml -o docker-compose.yml
# แก้ THEBEAST_TARGET ใน docker-compose.yml ให้ตรงกับ IP เครื่อง ReQuest Audio ของคุณ
docker compose up -d
```

#### คำสั่งดูแล Docker บน Ubuntu
```bash
cd /opt/thebeast
docker compose ps                                 # ดูสถานะคอนเทนเนอร์
docker compose logs -f thebeast                   # ดู Log สด
docker compose pull && docker compose up -d       # บังคับอัปเดตเวอร์ชันล่าสุดทันที (ไม่ต้องรอ Watchtower)
docker compose down                               # หยุดระบบ (ข้อมูล AI Taste ใน data/ ยังอยู่ครบ)
```

> **ข้อควรตรวจสอบ:** เครื่อง Ubuntu ที่รัน TheBeast ต้องสามารถเข้าถึง IP ของ Music Server (`http://10.116.1.200`) ได้ในวง LAN/Route เดียวกัน และหากต้องการปรับ IP/Port สามารถรัน `sudo THEBEAST_PORT=8080 THEBEAST_TARGET=http://10.116.1.200 bash scripts/setup-ubuntu-server.sh` ได้ทันที

## ฟีเจอร์หลัก
### หน้าบ้าน (Home AI, ฟังเพลง & ค้นหา)
* **หน้าหลัก (Home Landing):**
  * **For You (AI เรียนรู้การฟัง):** จดจำเพลง แนวเพลง และศิลปินที่เปิดฟังจากทั้ง Music Room และ This Browser แล้วสุ่มแนะนำเพลงสไตล์ใกล้เคียงจากคลังในเครื่อง พร้อมปุ่ม **สุ่มเพลงสไตล์คุณ (AI Radio)**
  * **HIT (เล่นบ่อย):** จัดอันดับ Top 10 เพลงที่คุณเปิดฟังบ่อยที่สุดบนเครื่องนี้
  * **World Explore (Top 10 Tidal & iTunes):** ดึงชาร์ต Top 10 โลก/ไทย เทียบคลังในเครื่องอัตโนมัติ — เพลงที่มีแล้วกดเล่นได้ทันที เพลงที่ยังไม่มีจะแนะนำให้ Download ไฟล์ Lossless (Qobuz, HDtracks, Tidal, iTunes) พร้อมฟังตัวอย่าง 30 วินาที
* **ดูรายละเอียดไฟล์เพลงที่กำลังเล่น (`ⓘ` บนแถบด้านล่าง):** แสดงรูปแบบไฟล์, Bit-depth/Sample Rate, Bitrate, ขนาดไฟล์, ที่อยู่ไฟล์ (คัดลอกได้) และ Metadata ครบถ้วน
* **เลือกปลายทางเสียงได้ทันที (`Music Room` / `This Browser`):** สลับได้จากปุ่มมุมขวาบนว่าจะสั่งเล่นออกเครื่องเสียงในห้องเพลง (`Music Room`) หรือสตรีมเพลงมาฟังบนคอม/iPad/มือถือเครื่องที่เปิดเว็บนี้อยู่ (`This Browser` รองรับทั้ง Lossless WAV/FLAC และ MP3 192 kbps โดยไม่รบกวนห้องเพลง)
* **เลือกดูคลังเพลง:** อัลบั้ม (พร้อมปก), เพิ่มล่าสุด, เล่นล่าสุด, ศิลปิน, เพลงทั้งหมด, เพลย์ลิสต์, แนวเพลง
* **ค้นหาพร้อมกันทุกหมวด:** พิมพ์ชื่ออัลบั้ม ศิลปิน ชื่อเพลง หรือเพลย์ลิสต์ได้ทั้งไทยและอังกฤษ
* **ตัวกรอง A–Z:** กระโดดไปยังตัวอักษรที่ต้องการได้ทันที
* **แถบ Now Playing แบบ Real-time:** แสดงปกเพลง, Signal Path (เช่น `WAV · 16-bit · 44.1 kHz`), ควบคุม Play/Pause, ก่อนหน้า/ถัดไป, Seek, Shuffle, Repeat, Volume และจัดการคิวเพลง (Queue)

### หลังบ้าน (Admin — ทดแทนระบบ Flash เดิม)
* **นำเข้าเพลงแบบ HTML5 (แทน Flash เดิม):** ลากไฟล์เพลงหรือโฟลเดอร์ทั้งอัลบั้มมาวาง (`.flac`, `.wav`, `.dsf`, `.dff`, `.mp3`, `.ogg`, `.m3u` สูงสุด 1,000 MB/ไฟล์) พร้อมแถบเปอร์เซ็นต์อัปโหลดและความเร็วแบบ Real-time และนำเข้าคลังเพลงอัตโนมัติ (Pass 1 + Pass 2)
* **แก้ไขรายละเอียดเพลงรายเพลง (`หลังบ้าน → แก้ไขข้อมูลเพลง` หรือปุ่มดินสอบนแต่ละเพลง):** ดูข้อมูลไฟล์จริง (รูปแบบ, Bitrate, Sample Rate, ขนาดไฟล์) และแก้ไขชื่อเพลง, ศิลปิน, อัลบั้ม, แนวเพลง, เลขแทร็ก, แผ่นที่, ปีบันทึกเสียง, Composer, Conductor, Orchestra, Catalog #, หมายเหตุ พร้อมปุ่มเลื่อน **ก่อนหน้า / ถัดไป** ในอัลบั้ม และปุ่มฟังตัวอย่างใน **This Browser**
* **สถานะระบบ & พื้นที่จัดเก็บ:** ดูจำนวนอัลบั้ม/ศิลปิน/เพลง/เพลย์ลิสต์, พื้นที่ดิสก์ (Catalog / Free / Capacity), Database space, IP, Firmware และ Serial
* **สแกนคลังเพลง & งานระบบ (Task Manager):** สั่งสแกนคลังเพลงใหม่ (Consistency Check), ค้นหาปกอัลบั้ม และดูงานพื้นหลังทั้งหมด
* **จัดการอัลบั้ม/เพลง/เพลย์ลิสต์:** แก้ไขข้อมูลอัลบั้ม, อัปโหลดเปลี่ยนรูปปกอัลบั้ม (ลากวางรูปได้เลย), เพิ่ม/ลบเพลงในเพลย์ลิสต์, สร้างเพลย์ลิสต์ใหม่ และลบอัลบั้ม/เพลง (พร้อมหน้าต่างยืนยัน)

## ปรับแต่งพอร์ตหรือ IP (ถ้าจำเป็น)
สามารถรันผ่าน Terminal ด้วยพารามิเตอร์เพิ่มเติมได้:
```bash
python3 server.py --port 8080 --target http://<IP-ของเครื่อง-ReQuest-Audio>
```
หรือเปลี่ยน IP / Zone ได้โดยตรงในเมนู **ตั้งค่า & LAN** บนหน้าเว็บ

## ข้อควรระวังด้านความปลอดภัย (Security Notice)
* แอปนี้ออกแบบมาสำหรับใช้งานใน **วง LAN ส่วนตัวภายในบ้าน** จึงไม่มีระบบล็อกอิน และมีเครื่องมือหลังบ้านที่สามารถอัปโหลด/ลบเพลง และสั่งรีสตาร์ท/ปิดเครื่อง ReQuest Audio ได้
* **ห้าม Port Forward พอร์ต `8080` ออกสู่อินเทอร์เน็ตโดยตรง** หากต้องการควบคุมจากนอกบ้านแนะนำให้ใช้งานผ่าน VPN ส่วนตัว เช่น **Tailscale** หรือ **WireGuard**
* Proxy (`X-Target-Host`) ใน `server.py` ถูกจำกัดให้เชื่อมต่อเฉพาะ Private LAN IP เท่านั้นเพื่อป้องกัน SSRF

## License
เผยแพร่ภายใต้ [MIT License](LICENSE) — ใช้งานได้ฟรีตามสภาพ (AS-IS) โดยไม่แก้ไขไฟล์ระบบใดๆ บนเครื่อง ReQuest Audio เดิม
