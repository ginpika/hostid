# Docker deployment

[Documentation](./README.md) · **English** · [简体中文](./zh-CN/docker.md)

[Quick start](#quick-start) · [Ports](#ports) · [Backups](#backup-and-restore) · [Upgrading](#upgrading) · [Maintainer notes](#maintainers)

<a id="quick-start"></a>
<a id="single-container"></a>

## Quick start

Use **Docker Compose 2.24+**; the Compose files use optional `env_file` entries. The `ghcr.io/ginpika/hostid` image serves the frontend, API, SSO/OAuth routes and SMTP from one Node.js service. Images support `linux/amd64` and `linux/arm64`.

Run in a new deployment directory:

~~~sh
mkdir hostid
cd hostid
curl -fsSL https://raw.githubusercontent.com/ginpika/hostid/refs/heads/main/docs/docker-compose.yaml -o docker-compose.yaml
docker compose up -d --wait
docker compose ps
~~~

Open [http://localhost:3000](http://localhost:3000), replacing `localhost` with your server address if needed. The `/setup` wizard asks for the public site URL, mail domain and first administrator; the password must contain at least 12 characters. There is no default administrator password.

For public access, put HTTP behind an HTTPS reverse proxy. Point the mail domain's MX record at a hostname with an A/AAAA record for your server, and allow inbound TCP 25. An HTTP proxy does not forward SMTP. Incoming recipients must already exist as HostID users. External sending can use an SMTP relay; configure SPF, DKIM and DMARC for the actual sending service. The receiver currently lacks STARTTLS and the app does not sign DKIM.

<a id="configuration"></a>

## Configure the running instance

Use **Settings → System Settings** for the site URL, mail domain, SMTP relay, Turnstile and SSO cookies. Values live in the database; most changes apply immediately. Updating the SMTP greeting after changing the mail domain requires a restart. Manage external OAuth providers and client apps in their respective admin pages.

No environment file is required. Optional infrastructure and key overrides are described in [`backend/.env.example`](../backend/.env.example):

| Deployment | Optional application environment file |
| --- | --- |
| Published image | `hostid.env` beside the Compose file |
| Source build | `backend/.env` in the checkout |

Compose explicitly sets its internal ports, database URL, web root and production mode, overriding conflicting application environment entries. Host port and image selection belong in the Compose `.env`, described below.

The browser receives only the public Turnstile site key and site branding through `/config.js`. No frontend environment file, build secret or rebuild is needed. Use the public site URL consistently for OAuth callbacks.

Check `docker compose logs --tail=100 hostid` when startup fails. Startup applies Prisma migrations automatically. The container health check requests `/health` and `/login`; it does not test external mail delivery.

<a id="ports"></a>

## Ports and image selection

Set these in the deployment directory's `.env` or shell, then recreate containers with `up -d --wait`:

| Variable | Default | Purpose |
| --- | --- | --- |
| `FRONTEND_PORT` | `3000` | Published HTTP port |
| `SMTP_PORT` | `25` | Published incoming SMTP port |
| `IMAGE_TAG` | `latest` | Published image tag |

Internally, HTTP uses `3000` and SMTP uses `2525`. For a plain `docker run`, publish `-p 3000:3000 -p 25:2525`. Internet mail senders still expect TCP 25 on the receiving server. The old Compose `PORT` variable no longer selects host ports.

<a id="source-build"></a>

## Build from source

From the repository root:

~~~sh
docker compose up -d --build --wait
~~~

The [published Compose file](./docker-compose.yaml) pulls `ghcr.io/ginpika/hostid` from GHCR. The repository-root [source Compose file](../docker-compose.yaml) builds local source using [`Dockerfile`](../Dockerfile); `IMAGE_TAG` does not select a source revision.

<a id="backup-and-restore"></a>

## Back up and restore

`backend_data` holds SQLite and automatically generated `/app/data/secrets.json` (mode `0600`). **Restore the database and its keys together.** Losing a required key prevents encrypted settings and OAuth secrets from being decrypted. Preserve explicitly supplied `JWT_SECRET` / `DATA_ENCRYPTION_KEY` too: environment values take precedence and may differ from those already stored in `secrets.json`. New explicit keys should contain at least 32 characters.

1. Record the running image tag/digest (and checkout revision for source builds) and Compose project name. Stop the instance with `docker compose stop`.
2. With the service stopped, archive all four project volumes, preserving ownership and permissions: `backend_data`, `backend_uploads` (attachments), `backend_avatars` and `backend_logs`. Their Docker names normally include the project prefix. Also copy the Compose file, Compose `.env`, optional application environment file and any separately supplied keys.
3. Restart the existing instance with `docker compose up -d --wait`.

For recovery, restore deployment files and secrets first, retaining the original project name (including `-p` or `COMPOSE_PROJECT_NAME`). Use the recorded image version; for source builds, restore the recorded checkout revision and run `docker compose build` first. Run `docker compose create` to create the stopped container and volumes, restore the archives into those volumes, then run `docker compose up -d --wait`. Restore into an empty recovery deployment; do not overwrite a running instance.

The application uses UID/GID `1001` for container files. Preserve their ownership and `secrets.json` permissions. SSO sessions are held in memory, so users sign in again after a server restart.

<a id="upgrading"></a>

## Upgrade and pin versions

Back up first, then run from the original deployment directory:

~~~sh
docker compose pull
docker compose up -d --wait
~~~

For source builds, update the checkout to the desired revision and use `docker compose up -d --build --wait`. Keep the same project and volume names. **Do not use `down -v` to upgrade: it removes the data volumes.** Cross-version rollback requires checking migration compatibility; a backup is the recovery point.

To select a published revision, put `IMAGE_TAG=sha-<full-commit-sha>` in the Compose `.env`, using a successful publication's commit SHA. For immutable deployment, use a published `ghcr.io/ginpika/hostid@sha256:...` reference in Compose.

`latest` and the default-branch tag follow the default branch. `v*` tags publish version tags; valid semantic versions also publish version and major/minor aliases. Tagging an older release does not move `latest`. Avoid candidate `build-...` tags: publication has not completed for those tags.

<a id="legacy-configuration"></a>

### Migrating from older layouts

HostID now publishes a single unified `ghcr.io/ginpika/hostid` image (replacing the former `hostid-full`, `hostid-frontend` and `hostid-backend` images). The unified `docker-compose.yaml` keeps the same four volume names (`backend_data`, `backend_uploads`, `backend_logs`, `backend_avatars`), so existing data carries over when you stay in the **same deployment directory and Compose project**:

1. Back up the four volumes and any environment files first.
2. Stop the old containers (`docker compose -f docker-compose.full.yaml stop` for `hostid-full`, or `docker compose stop frontend backend` for the old two-container setup).
3. Replace your Compose file with the new [`docs/docker-compose.yaml`](./docker-compose.yaml) (or pull the updated repository root `docker-compose.yaml` for source builds). If you previously used `backend.env`, rename or copy your overrides into `hostid.env`.
4. Start the unified service:

~~~sh
docker compose pull
docker compose up -d --wait
~~~

Also note for older configurations:

- Existing users keep their accounts and skip `/setup`. If an old `logs/admin-credentials.log` exists, change that administrator password and delete the plaintext file.
- Previously configured site, mail, SMTP, Turnstile and SSO environment values initialize missing database settings on startup. Thereafter, edit them in System Settings and remove obsolete environment entries.
- On first migration, an environment JWT key is preserved for compatible decryption; a weak legacy JWT key is retained only to decrypt old data, while a strong signing key is generated and old sessions require login. A data encryption key is generated if absent. Keep explicit key overrides backed up, including any changed after initial migration.
- Legacy `GITHUB_CLIENT_ID` and related OAuth variables are no longer read. Manage providers in the OAuth configuration page; configurations already migrated to the database remain there.
- Legacy `frontend.env` is no longer used. Enter your Turnstile site key in System Settings if it was only configured there.

<a id="admin-password"></a>

## Reset an administrator password

Replace `your_username` with an existing administrator username:

~~~sh
docker compose exec hostid node reset-admin.cjs your_username
~~~

The generated password appears once in the terminal and is not written to a log. Use the service name `hostid` rather than assuming a fixed container name.

<a id="maintainers"></a>

## Build and publication notes

- Build context: the repository root with [`Dockerfile`](../Dockerfile) and [`.dockerignore`](../.dockerignore). Dependencies, environment files, databases and uploaded data are excluded by `.dockerignore`.
- Dependencies install from lockfiles, including platform-specific frontend packages. Backend builds generate Prisma and check types before pruning development dependencies; runtime retains pinned Prisma and `tsx` to run TypeScript source.
- The image runs as a non-root user (`appuser`, UID/GID `1001`). The entrypoint uses LF and strips CRLF during builds. Base images use multi-architecture digest pins; Actions use commit pins. Dependabot checks base images and Actions weekly.
- No Nginx is needed: HTML uses `no-cache`, hashed assets use long-lived immutable caching and `/config.js` uses `no-store`. Put TLS and HTTP compression at the deployment's reverse proxy.

The [Docker workflow](../.github/workflows/docker-build.yml) first checks workflows, shell scripts, Compose, types and tests. It builds `ghcr.io/ginpika/hostid` for AMD64 and ARM64, then tests migrations, HTTP/API/SMTP, SPA routes, caching, missing-resource/API responses, runtime configuration and restart persistence. PRs stop here without registry login or publication.

Other workflow events push run-specific candidates. After both architectures pass, a serialized publication job assembles `sha-<commit>` from both architecture manifests, then updates release aliases. Stale branch builds cannot move the branch tag or `latest`. Candidate retention can be managed separately.

Run the same container checks locally with a POSIX shell and Docker:

~~~sh
docker build --platform linux/amd64 -t hostid:smoke .
sh scripts/smoke.sh hostid:smoke linux/amd64
~~~

For ARM64, replace `linux/amd64` throughout with `linux/arm64`. Checks create and remove isolated `hostid-smoke-` containers and volumes; they do not read deployment configuration, mount existing volumes or publish host ports.
