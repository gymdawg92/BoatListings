# Cloud deployment

The project ships ready to run on any Docker-capable host. Default target is
Railway because it's the fastest path.

## Endpoints

Once deployed, your service exposes:

| Path              | Auth   | Purpose                                    |
|-------------------|--------|--------------------------------------------|
| `/health`         | none   | JSON health check (use for uptime monitors)|
| `/status`         | none   | Plain-text last-tick summary               |
| `/` or `/dashboard` | basic| Full dashboard                             |
| `/matches.log`    | basic  | Persistent match history                   |
| `/api/listings`   | basic  | JSON of all current matches                |
| `/results.csv`    | basic  | Spreadsheet export                         |
| `POST /trigger`   | basic  | Manually kick off a scrape tick            |

## Required environment variables

| Var                  | Required | Purpose                                             |
|----------------------|----------|-----------------------------------------------------|
| `AUTH_USER`          | no       | Basic-auth username (default: `admin`)              |
| `AUTH_PASS`          | **yes**  | Basic-auth password. If unset, dashboard is PUBLIC. |
| `WATCH_INTERVAL_MIN` | no       | Scrape cadence in minutes (default: `45`)           |
| `SMTP_HOST`          | no       | Email digest SMTP host                              |
| `SMTP_PORT`          | no       | Default `465`                                       |
| `SMTP_USER`          | no       | SMTP username                                       |
| `SMTP_PASS`          | no       | SMTP password / app password                        |
| `DIGEST_TO`          | no       | Where to send match emails                          |
| `DIGEST_FROM`        | no       | Display From (defaults to `SMTP_USER`)              |
| `PUBLIC_URL`         | no       | Used in the "watcher active" email                  |
| `DATA_DIR`           | no       | Where to persist state (Dockerfile sets `/data`)    |

## Railway deploy (recommended)

Railway's hobby plan is ~$5/month + usage; the Playwright image fits fine.

```bash
# First time only — install Railway CLI
npm install -g @railway/cli
railway login
```

Then from the project directory:

```bash
railway init                # creates a new project
railway volume new --mount /data   # persistent storage
railway variables set \
  AUTH_USER=admin \
  AUTH_PASS='<pick a strong password>' \
  SMTP_HOST=smtp.gmail.com \
  SMTP_PORT=465 \
  SMTP_USER=you@gmail.com \
  SMTP_PASS='<gmail app password>' \
  DIGEST_TO=you@gmail.com
railway up                  # builds Dockerfile, deploys
railway domain              # allocates a public https URL
```

Visit the URL, enter your basic-auth credentials, bookmark it.

## Fly.io alternative

Free tier works for this workload.

```bash
fly launch --dockerfile Dockerfile --no-deploy
fly volumes create data --size 1
fly secrets set AUTH_PASS='...' SMTP_USER='...' SMTP_PASS='...' DIGEST_TO='...'
fly deploy
```

## Self-host alternative (DigitalOcean, etc.)

```bash
docker build -t boatlistings .
docker run -d --name boatlistings \
  -p 8080:8080 \
  -v boatlistings_data:/data \
  -e AUTH_PASS='...' \
  -e SMTP_USER='...' -e SMTP_PASS='...' -e DIGEST_TO='...' \
  boatlistings
```

Put it behind Caddy or Nginx with a TLS cert for HTTPS.

## Facebook Marketplace on cloud

The cloud deploy skips Facebook scraping automatically if no
`state/fb-auth.json` exists. If you want FB coverage, the workflow is:

1. Run `npm run fb:login` locally on your Mac (opens a browser, you log in).
2. Copy `state/fb-auth.json` to the cloud data volume:
   - Railway: `railway run bash -c 'cat > /data/state/fb-auth.json' < state/fb-auth.json`
   - Fly: `fly ssh console -C "mkdir -p /data/state"` then `fly sftp shell` and `put state/fb-auth.json /data/state/fb-auth.json`
3. Restart the service.

FB cookies expire every few weeks; re-run the flow when FB scraping
starts returning `BLOCKED` in the logs.

## Shut off the local launchd agent once cloud is up

Don't run both — they'd duplicate emails.

```bash
npm run service:uninstall
```
