# Oracle Cloud Free Tier deploy

End state: `https://your-subdomain.duckdns.org` → your dashboard, running 24/7
for $0/month on an Oracle Ampere A1 Arm VM.

## Step 1 — Create the VM

1. Log into https://cloud.oracle.com → **Compute** → **Instances** → **Create instance**
2. Name it anything (e.g. `boatlistings`)
3. **Image & shape → Change shape:**
   - Shape series: **Ampere**
   - Shape: **VM.Standard.A1.Flex**
   - OCPUs: **2** (leave 2 for future expansion, or go to 4 if you want)
   - Memory: **12 GB** (plenty — or 24 GB)
   - _If you get "Out of capacity", try a different Availability Domain in the top-right dropdown, or retry in an hour._
4. **Image:** Canonical Ubuntu 22.04 (minimal is fine)
5. **Networking:** Default VCN, assign public IPv4 address
6. **SSH keys:** Upload your public key (`~/.ssh/id_ed25519.pub` or `~/.ssh/id_rsa.pub`). If you don't have one:
   ```bash
   ssh-keygen -t ed25519 -C "$(whoami)@$(hostname)"
   ```
7. Click **Create**. Wait ~2 min for status to flip to `Running`. Note the **Public IP address**.

## Step 2 — Open ports 80 and 443

Oracle's firewall blocks everything except port 22 by default.

1. In the instance details page → scroll to **Primary VNIC** → click the **Subnet** link
2. Under the subnet, find **Security Lists** → click the default one
3. **Add Ingress Rules**:
   - Source: `0.0.0.0/0`, IP Protocol: TCP, Destination Port: `80`
   - Source: `0.0.0.0/0`, IP Protocol: TCP, Destination Port: `443`
4. Save

_(The bootstrap script handles the VM's internal iptables rules too.)_

## Step 3 — Point a domain at the VM

Caddy needs a domain to fetch an HTTPS certificate. Fastest free option: DuckDNS.

1. Go to https://www.duckdns.org → sign in with Google/GitHub
2. Pick a subdomain, e.g. `hatcher-boats`
3. In the "current ip" field, paste your Oracle VM's public IP → click **update ip**
4. Your domain is now `hatcher-boats.duckdns.org`

_(If you already own a domain, just create an A record pointing `boats.yourdomain.com` → your Oracle IP.)_

## Step 4 — Copy the project to the VM

From your Mac (in the project directory):

```bash
cd /Users/williamhatcher/Documents/BoatListings

# Replace <VM_IP> with your Oracle public IP
scp -r \
  --exclude node_modules \
  --exclude state \
  --exclude matches.log \
  --exclude launchd.out.log \
  --exclude launchd.err.log \
  --exclude dashboard.html \
  --exclude .env \
  . ubuntu@<VM_IP>:~/boatlistings/
```

(macOS `scp` doesn't support `--exclude`; use `rsync` instead:)

```bash
rsync -avz --progress \
  --exclude node_modules --exclude state --exclude .env \
  --exclude 'matches.log' --exclude 'launchd.*.log' --exclude 'dashboard.html' \
  --exclude 'sailboat_results.*' --exclude 'scrape_log.txt' \
  ./ ubuntu@<VM_IP>:~/boatlistings/
```

## Step 5 — Configure and bootstrap

```bash
ssh ubuntu@<VM_IP>
cd ~/boatlistings/deploy/oracle

# First run creates .env from template and exits
bash bootstrap.sh

# Edit .env with your real values — at minimum:
#   AUTH_PASS=<a strong password you'll remember>
#   DOMAIN=yoursubdomain.duckdns.org
#   CADDY_EMAIL=you@example.com
#   SMTP_USER / SMTP_PASS / DIGEST_TO (copy from your local .env)
nano .env

# Run it again to actually deploy
bash bootstrap.sh
```

First Docker build takes 5–10 minutes (Playwright image is large). When it
finishes, Caddy will fetch a Let's Encrypt cert (~1 min), then you can hit:

```
https://hatcher-boats.duckdns.org
```

Browser prompts for the Basic Auth password you set. Bookmark it.

## Daily operations

SSH in (or run these via `ssh ubuntu@<VM_IP> 'cd boatlistings/deploy/oracle && <command>'`):

```bash
cd ~/boatlistings/deploy/oracle

# Check status
sudo docker compose ps

# Follow logs (Ctrl-C to exit)
sudo docker compose logs -f app
sudo docker compose logs -f caddy

# Restart after config change
sudo docker compose restart

# Manually kick off a scrape tick
curl -u admin:<your-pass> -X POST https://hatcher-boats.duckdns.org/trigger

# Stop everything
sudo docker compose down

# Update code: scp new files from your Mac, then:
sudo docker compose up -d --build
```

## Optional: Facebook Marketplace on cloud

The cloud deploy skips Facebook unless `/data/state/fb-auth.json` exists.
To enable it:

```bash
# On your Mac:
npm run fb:login          # opens Chromium, you log in
scp state/fb-auth.json ubuntu@<VM_IP>:/tmp/fb-auth.json

# On the VM:
sudo docker compose cp /tmp/fb-auth.json app:/data/state/fb-auth.json
sudo docker compose restart app
```

Re-run if FB scraping starts blocking (cookies expire every few weeks).

## Shut off the local Mac launchd agent

You don't want both running — they'd double up on emails.

```bash
# On your Mac:
cd /Users/williamhatcher/Documents/BoatListings
npm run service:uninstall
```
