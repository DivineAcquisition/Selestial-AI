# Selestial's ad renderer

Puts an approved ad together: pictures, clips, words, logo, narration and captions into finished PNG and MP4 files. Selestial's
backend calls it (`convex/lib/ai/renderWorker.ts`). Nothing else can, and it calls nobody. It makes no AI requests and holds no
provider key.

## Run it on your machine

```sh
sudo apt-get install ffmpeg fonts-inter        # macOS: brew install ffmpeg, and install Inter
cd scripts/render-worker && npm install
RENDER_TOKEN=$(openssl rand -hex 32) PORT=8080 npm start
curl localhost:8080/healthz
```

Its tests draw real files with real FFmpeg: `npx vitest run scripts/render-worker` from the repository root.

## Run it for a backend

`docker compose up --build` starts one container with a read-only system, a scratch disk that is lost when it stops, no Linux
capabilities and **no route out**. Put a proxy you already run in front of it for TLS, on the `inside` network. Then on the
Convex deployment:

| Variable | Value |
| --- | --- |
| `RENDER_WORKER` | `on`. Anything else stops new renders. |
| `RENDER_WORKER_URL` | The `https://` address of the proxy. Plain `http` is accepted only for this machine. |
| `RENDER_WORKER_TOKEN` | The same value as the container's `RENDER_TOKEN`, 32 characters or more. |
| `RENDER_MICROS_PER_SECOND` | Optional. What a second of finished video costs you to make, in millionths of a dollar. Unset, renders count as an unknown cost, never as free. |

Then switch on **ad_render** in Staff › AI models.

The container's own settings: `PORT` (8080), `JOBS` (2 at a time), `MAX_FILE_BYTES` (200 MiB), `KEEP_MINUTES` (30).

## What it promises

- **One render, one folder.** Made for it, deleted after it. There is no shared cache, so one company's files can't reach another's ad.
- **The same render is found again.** A render is opened under a key. Asking twice doesn't draw twice.
- **It loses everything when it stops.** Selestial notices, hands the pieces over again and gives up after three tries. No picture, clip
  or voice is bought again.
- **Logs carry a key and a result.** Never words, names, files or addresses.

## Size

The test reel (a clip, a picture, captions and a voice at 1080×1920) takes about 6 seconds on a shared 4-core development machine. That is one
measurement, not a service level. Start with 4 cores and 4 GB for two renders at a time. `JOBS` sets how many run at once; the rest wait in line.

## Licenses to settle before you distribute it

- **FFmpeg.** Debian's build is GPL (it includes x264). Running it on your own server is fine. Handing the container image to someone else
  carries the GPL's terms.
- **H.264 and AAC.** The formats are patented in some countries. Ask counsel whether your use needs a license.
- **sharp** is Apache-2.0 and carries libvips under the LGPL. **Inter** is under the SIL Open Font License.
- **Why not Remotion.** Companies need a paid license for it past a small headcount (check its current terms), and it runs a full browser for every render. These layouts are a few
  pictures, words and fades, which FFmpeg draws directly. The composition manifest (`convex/lib/creative/scene.ts`) doesn't depend on either,
  so a different renderer can take its place.
