# Coolify Deployment Guide — Enikk Chibi Rig Studio

## Overview

Enikk Chibi Rig Studio is a **100% static client-side SPA** (React 19 + Vite + Three.js) built with Bun and served via `nginx:1.27-alpine` on port **80**. All NKAS chibi packs, thumbnails, gallery stages, and Jukebox audio stream directly from NKAS into the user's browser — **no backend database, proxy, or environment variables are required.**

- **GitHub Repo:** `https://github.com/FutureDeveloperZ/Chibi-Studio`
- **GHCR Image:** `ghcr.io/futuredeveloperz/chibi-studio:latest`

---

## Option A: Deploy Directly from Git (Recommended)

1. In Coolify, click **+ New Resource → Public Repository** (or GitHub App → `FutureDeveloperZ/Chibi-Studio`).
2. Configure:
   - **Branch:** `main`
   - **Build Pack:** `Dockerfile`
   - **Dockerfile Location:** `/Dockerfile`
   - **Ports Exposes:** `80`
   - **Domains:** e.g. `https://chibi.enikk.wolfies.org` (or your preferred subdomain)
3. *(Optional)* Enable **Healthcheck**:
   - **Path:** `/health`
   - **Port:** `80`
   - **Method:** `GET` (returns `200 ok`)
4. **Environment Variables:** None needed.
5. Click **Deploy** (auto-deploy triggers on every push to `main`).

## Option B: Deploy from Prebuilt GHCR Image

Every push to `main` automatically builds and publishes a multi-arch (`amd64` + `arm64`) image via GitHub Actions:

- **Image:** `ghcr.io/futuredeveloperz/chibi-studio:latest`
- **Ports Exposes:** `80`
- **Healthcheck Path:** `/health`

---

## Local Docker Test

```bash
docker build -t chibi-studio:local .
docker run --rm -p 4173:80 chibi-studio:local
# Open http://localhost:4173 and verify http://localhost:4173/health
```
