# PrintQR — Smart Xerox & Print App (React + JavaScript + Android)

**No WhatsApp needed! No same Wi-Fi needed!** Customers scan the shopkeeper's QR code from **any network (4G, 5G, or Wi-Fi)**, scan documents or signatures (background removed!), pick **B&W / Color**, **Single-Sided / Back-to-Back (Duplex)**, **Paper Size**, **Quantity**, **Page Range**, **Binding**, and **File Visibility Timer (auto-delete)**, and send directly to the shopkeeper's queue with a **Token Number**.

---

## Project Structure

```text
AI/
├── frontend/               # React + Vite + Capacitor Android app (White • Cream • Brown)
│   ├── android/            # Native Android Capacitor project (CAMERA + HTTP/HTTPS enabled)
│   ├── public/             # PWA manifest & favicon
│   ├── src/                # React components, i18n (EN/MR), auth, scanner, pricing & sync
│   ├── capacitor.config.json
│   ├── index.html
│   ├── package.json
│   └── vite.config.js
├── backend/                # Zero-dependency Node.js server (persists data to data/db.json)
│   ├── index.js            # Auth, orders, file upload & 15s auto-expiry cleanup API
│   ├── uploads/            # Auto-created uploaded documents (auto-deleted on expiry)
│   ├── data/               # Auto-created persisted db.json
│   └── package.json
├── render.yaml             # One-click free HTTPS deploy blueprint for Render
├── package.json            # Root shortcut scripts
└── README.md
```

---

## 1. Run Frontend Locally

```bash
npm run dev:frontend
```
*(Or `cd frontend && npm run dev`)*

---

## 2. Works on ANY Network (4G / 5G / Home Wi-Fi — NO Same Wi-Fi Needed!)

Because customers use their own mobile data, host `backend/` on a public HTTPS URL:

### Option A: Deploy `backend/` Online on Render (Free HTTPS — Recommended)
1. Push this repo to GitHub.
2. Go to [Render](https://render.com) → **New → Blueprint** (it automatically detects `render.yaml`!).
3. Copy your public HTTPS URL (e.g. `https://printqr-backend.onrender.com`).
4. In the app: **☰ Menu → Shopkeeper (Register/Login) → Settings → Online Server URL** → paste that URL → click **Test Connection** → **Save Settings**.
5. Your **Shop QR Standee** now automatically embeds that online URL! Customers on **4G / 5G / any Wi-Fi** can scan and send prints from anywhere.

### Option B: Instant Testing Without Same Wi-Fi (Cloudflare Quick Tunnel)
```bash
# Terminal 1: start backend
npm run start:backend

# Terminal 2: expose backend with a temporary public HTTPS URL
cloudflared tunnel --url http://localhost:4100
```
Paste the `https://xxxx.trycloudflare.com` URL into **Shopkeeper → Settings → Online Server URL**!

---

## 3. Build the Android APK (Capacitor)

```bash
# Build React app & sync into frontend/android
npm run cap:sync

# Open frontend/android in Android Studio
npm run cap:open
```

In Android Studio: **Build → Build Bundle(s) / APK(s) → Build APK(s)**.
