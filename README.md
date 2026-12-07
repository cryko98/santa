# Santa Hats ($SANTA)

> It's Christmas. Everyone wears Santa hats.

Website for $SANTA, a Solana charity coin whose creator rewards go to Toys for Tots.

- CA: `EPrpCi38iLYSp85LwcTdjRNs9TgjrfmzTyoGAAnDpump`
- Static site: `index.html`, `styles.css`, `app.js`, `assets/`
- PFP generator: `api/santa-hat.js` (Vercel serverless function, fal.ai `fal-ai/flux-2/edit`)

## Deploy (Vercel)

Import the repo in Vercel. No build step is needed. Set these environment variables:

| Variable | Required | What it does |
| --- | --- | --- |
| `FAL_KEY` | yes | fal.ai API key |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` (or `KV_REST_API_URL` / `KV_REST_API_TOKEN`) | recommended | Reliable per-IP limit of 3 generations. Add an Upstash Redis store from the Vercel Marketplace and these get set automatically. |
| `FAL_MODEL` | no | Override the model (default `fal-ai/flux-2/edit`) |
| `LIMIT_SECRET` | no | Secret for signing the limit cookie (defaults to `FAL_KEY`) |

Each visitor can generate **3 images**. The limit is checked on the server by IP (Redis) and by a signed cookie. Without Redis the IP count only lives in memory per server instance, so add Redis before launch.

## Local dev

```powershell
$env:FAL_KEY="your-key"; npm run dev
```

Then open http://localhost:3000.
