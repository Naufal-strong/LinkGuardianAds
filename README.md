# LinkGuardian

Ekstensi browser **Anti-Safelink, Ad-Detector, dan Pop-up Blocker** untuk browser berbasis Chromium: Brave, Chrome, dan Edge.

> Proyek personal, non-komersial. Tidak untuk dijual atau dipasarkan.

LinkGuardian melindungi kamu dari situs unduhan penuh jebakan: menghapus *click-trap* transparan, mem-blur tombol iklan palsu, menyorot tombol unduhan asli dengan kotak hijau neon, memblokir *pop-up*, men-*decode* link tersembunyi (Base64, hex, percent, ROT13, reversed) di halaman, dan melewati hitungan mundur (*timer*) safelink.

---

## ✨ Fitur

| Fitur | Deskripsi |
| --- | --- |
| 🛡️ **Blokir Jaringan (DNR)** | Blokir *request* ke jaringan iklan/tracker/popunder **sebelum dimuat** lewat `declarativeNetRequest`. |
| 🧹 **Click-Trap Remover** | Menghapus `<div>` transparan full-screen ber-z-index tinggi yang mencegat klik. |
| 📌 **Ad Layout Remover** | Menyembunyikan banner atas/bawah, iklan rail kiri/kanan, overlay fixed, iframe iklan, dan container iklan yang muncul dinamis. |
| 🎯 **Fake Button Blur** | Meredupkan & menonaktifkan tombol yang berkedok "Download" tapi mengarah ke iklan/safelink. |
| **Real Download Highlight** | Menebalkan teks link/tombol unduhan asli tanpa border, warna, atau animasi yang mengganggu. |
| 🚫 **Pop-up Blocker** | Menimpa `window.open` di MAIN world untuk memblokir *pop-up* / *pop-under* iklan. |
| 🔓 **Hidden Link Decoder** | Menemukan URL tersembunyi (Base64, hex, percent-encoded, ROT13, reversed) lalu menampilkannya di panel melayang. |
| ⏩ **Auto-Bypass Timer** | Mendeteksi hitungan mundur safelink, mempercepat *timer*, lalu memunculkan & mengaktifkan tombol "Get Link"/unduhan. |
| 📊 **Counter & Popup UI** | Menampilkan jumlah ancaman yang diblokir dan tombol *on/off*. |
| 🌐 **Per-Site Allowlist** | Matikan ekstensi hanya di situs tertentu lewat tombol di popup. |
| 🎛️ **Custom Filter List** | Tambah domain/kata kunci sendiri yang dianggap iklan (dikelola di Halaman Pengaturan). |
| ⚙️ **Halaman Pengaturan** | Kelola allowlist + filter kustom secara massal + tombol on/off global di tab penuh. |
| 🔘 **Ikon Dinamis** | Ikon toolbar berubah abu-abu saat situs sedang di-allowlist. |

---

## 🗂️ Struktur Folder

```text
linkguardian/
├── manifest.json                  # Manifest V3 (permissions, content scripts, action, DNR)
├── rules/
│   └── ad_blocklist.json          # Ruleset DNR statis (di-generate dari ad_domains.txt)
├── src/
│   ├── background/
│   │   └── service_worker.js      # Event latar belakang + badge counter
│   ├── content/
│   │   ├── content_script.js      # Mesin utama (ISOLATED world)
│   │   └── inject_script.js       # Bypass window.open (MAIN world)
│   ├── options/
│   │   ├── options.html           # Halaman pengaturan (allowlist, on/off)
│   │   ├── options.css            # Styling pengaturan
│   │   └── options.js             # Logika pengaturan
│   ├── popup/
│   │   ├── index.html             # UI menu ekstensi
│   │   ├── style.css              # Styling UI
│   │   └── popup.js               # Logika UI (toggle, statistik)
│   └── utils/
│       └── helpers.js             # Fungsi bantuan (regex, decode Base64)
├── assets/
│   ├── icon-16.png  icon-48.png  icon-128.png
│   └── icon-16-gray.png  icon-48-gray.png  icon-128-gray.png
├── .gitignore
└── README.md
```

> Skrip bantuan (di luar folder ekstensi, tidak ikut di-bundle):
> ```text
> No Ads/
> └── execution/
>     ├── generate_icons.py      # regenerasi ikon PNG (stdlib murni)
>     ├── generate_rules.py      # generate ruleset DNR dari ad_domains.txt
>     ├── ad_domains.txt         # daftar domain iklan/tracker/popunder (curated)
>     └── package_extension.py   # backup .zip proyek (opsional)
> ```

---

## 🚀 Instalasi

### Download dari GitHub

1. Buka halaman **Releases** repository.
2. Download `linkguardian-v1.0.0.zip` jika tersedia.
3. Extract ZIP ke folder lokal.

### Load unpacked di Brave, Chrome, atau Edge

1. Buka halaman ekstensi:
   - Brave: `brave://extensions`
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
2. Aktifkan **Developer mode**.
3. Klik **Load unpacked**.
4. Pilih folder `linkguardian/` yang berisi `manifest.json`.
5. Pin LinkGuardian ke toolbar bila diperlukan.

> Ekstensi ini belum dipublikasikan ke Web Store. Instalasi dilakukan melalui mode developer.

## 🚀 Cara Instal (Mode Developer)

1. Buka `chrome://extensions` (atau `edge://extensions` di Edge).
2. Aktifkan **Developer mode** (pojok kanan atas).
3. Klik **Load unpacked** lalu pilih folder `linkguardian/`.
4. Ikon perisai 🛡️ muncul di toolbar. Selesai!

> Ikon berubah menjadi hijau dengan angka saat LinkGuardian memblokir ancaman.

### Nonaktifkan di situs tertentu

Buka popup LinkGuardian, lalu klik **"⏸ Nonaktifkan di situs ini"** untuk menambahkan situs ke *allowlist* (ekstensi tetap mati di situs tersebut meski tombol utama menyala). Klik **"▶ Aktifkan di situs ini"** untuk mengaktifkannya kembali.

Saat situs berada di *allowlist*, ikon toolbar otomatis berubah **abu-abu**. Untuk mengelola daftar situs secara massal, buka **Halaman Pengaturan** (klik ikon ⚙️ di popup, atau klik kanan ikon LinkGuardian → *Options*).

---

## 🧑‍💻 Pengembangan

### Prasyarat

- Brave, Chrome, atau Edge berbasis Chromium.
- Python 3 untuk packaging dan generator ruleset.
- Node.js hanya diperlukan untuk pemeriksaan sintaks JavaScript.

### Validasi lokal

```powershell
node --check src/content/content_script.js
node --check src/content/inject_script.js
node --check src/utils/helpers.js
python -c "import json; json.load(open('manifest.json', encoding='utf-8')); print('manifest OK')"
```

### Menambah domain iklan

```powershell
# Edit daftar domain
notepad execution/ad_domains.txt

# Generate ulang ruleset DNR
python execution/generate_rules.py
```

## 📦 Packaging (Backup)

Untuk membuat salinan `.zip` dari proyek (misalnya untuk *backup* atau dibagikan antar perangkat):

```bash
python execution/package_extension.py
```

Hasilnya tersimpan di `dist/linkguardian-v1.0.0.zip` (nama mengikuti `version` di `manifest.json`). `manifest.json` otomatis berada di *root* arsip.

---

## ⚙️ Cara Kerja (3 Lapisan Proteksi)

1. **Layer 1 — Keamanan:** `content_script.js` menyuntikkan `inject_script.js` ke MAIN world sedini mungkin untuk menimpa `window.open`. `MutationObserver` memantau DOM dan langsung menghapus *click-trap* transparan.
2. **Layer 2 — Pemindaian Visual:** Mendeteksi `<iframe>` jaringan iklan via regex lalu menerapkan `filter: blur(...); pointer-events: none;`. Tombol unduhan asli dibuat tebal. Banner atas/bawah, iklan kiri/kanan, overlay fixed, iframe, dan container iklan dengan sinyal kuat disembunyikan dengan `display: none`.
3. **Layer 3 — Bypass:** Memindai teks halaman untuk URL tersembunyi — Base64 (standar & URL-safe), hex, percent-encoded, ROT13, dan string terbalik — lalu menampilkannya di panel "Decoded Links". Pada situs safelink, ia juga mendeteksi hitungan mundur (`countdown`), mempercepat `setTimeout`/`setInterval` di MAIN world, lalu menampilkan/mengaktifkan tombol unduhan yang tadinya disembunyikan atau dinonaktifkan.

---

## 🛡️ Blokir Jaringan (declarativeNetRequest)

Selain menyembunyikan iklan di level DOM, LinkGuardian memblokir *request* ke jaringan iklan/tracker/popunder **sebelum dimuat** memakai `declarativeNetRequest` (DNR). Iklan yang terblokir tidak pernah ter-load, sehingga situs streaming yang agresif (IDLIX dkk.) terasa jauh lebih bersih.

- Ruleset statis: `rules/ad_blocklist.json` (1 domain = 1 aturan `||domain^`, memblokir domain + seluruh subdomain).
- Sumber daftar (curated): `execution/ad_domains.txt`.

**Menambah domain blokir baru:**
```bash
# 1. Tambahkan domain ke execution/ad_domains.txt
# 2. Regenerasi ruleset
python execution/generate_rules.py
# 3. Reload ekstensi di chrome://extensions
```

> SAFELINK (ouo.io, adf.ly, linkvertise, dll.) sengaja TIDAK diblokir di lapisan jaringan — itu perlu *dilewati/decode* oleh fitur bypass, bukan diblokir.

---

## 🧪 Roadmap Pengembangan

- **Fase 1** ✅ Persiapan & pondasi (manifest, boilerplate).
- **Fase 2** ✅ Mesin inti (ad-detector, click-trap remover, highlighter).
- **Fase 3** ✅ Lapisan lanjutan (inject MAIN world, Base64 decoder).
- **Fase 4** ✅ Popup UI + `chrome.storage` + `chrome.runtime.sendMessage`.
- **Fase 5** ⏳ QA & polish (uji lintas browser, aset visual, *false-positive* test).
- **Fase 6** ✅ Auto-bypass timer (lewati hitungan mundur safelink).

---

## 📂 Lisensi dan penggunaan

LinkGuardian dibuat untuk penggunaan pribadi dan non-komersial. Jangan menjual, memasarkan, atau mendistribusikan ulang sebagai produk berbayar tanpa izin pemilik proyek.

## ⚠️ Catatan & Batasan

- Heuristik deteksi bersifat probabilistik; mungkin ada *false positive* pada situs normal. Gunakan tombol **on/off** di popup atau *allowlist* bila perlu.
- *Auto-bypass timer* bekerja paling baik untuk hitungan mundur berbasis `setTimeout`/`setInterval` dan tombol yang disembunyikan/dinonaktifkan. Hitungan mundur berbasis waktu nyata (`Date.now()`) mungkin tidak dapat dilewati sepenuhnya.
- *Custom filter list* dapat ditambahkan di masa depan bila dibutuhkan.
- Jangan gunakan ekstensi ini untuk aktivitas melanggar hukum. Gunakan sesuai ketentuan situs yang dikunjungi.
