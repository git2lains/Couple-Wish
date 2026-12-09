# Couple Wish

[查看中文版本](README.CN.md)

A tool built purely on a single person's beautiful fantasy of love. The goal is to help couples develop their relationship more naturally and equally. I hope everyone can have a sweet and healthy intimate relationship.

![demo-en](https://drive.msbank.icu/webdav/couple-wish/demo-en.webp?t=132sc-tfqpm0)

## Features

- **User Registration & Partner Pairing**: Create an account and securely pair with your partner using a unique code.
- **Wishes & Wishlist**: Write down your wishes, setting estimated time, cost, category, and priority.
- **Fulfillment & Records**: Fulfill wishes for your partner and leave pictures, videos, or text as logs to save precious romantic memories. Unfulfilled wishes hide their details by default to keep a sense of mystery.
- **Memory Wall**: View all videos and photos left during the process of fulfilling wishes. Supports hiding specific videos and photos so that only the most beautiful moments remain on the memory wall.
- **Secret Messages**: An exclusive secret messages section for couples. Send a text, picture, or video to your partner, setting a condition that they must fulfill enough wishes for you (time requirement) before it unlocks.
- **Statistics**: View statistics of both sides' devotion. By default, your own devotion section is hidden and requires manual confirmation to view, encouraging everyone to focus more on how much their partner has devoted to them.
- **Backup & Import**: Easily export and import wishes, memory logs, media files, and secret records. Exported backups are encrypted with a password, and before importing, the system verifies whether both parties' email addresses exist in the current database to ensure data security.
- **Password Recovery**: Ask your partner for assistance or use the recovery key.
- **Security Design**: The system has no admin panel or administrator, meaning there is a high technical barrier to accessing user information.
- **Multilingual Support**: Fully supports switching between English and Chinese.
- **Mobile-Responsive UI & Android APK**: Optimized touch interactions and bottom navigation bar for mobile screens, with native Android APK packaging powered by Capacitor, built either by GitHub Actions or locally with one command.

## Serverless Architecture

This branch (`serverless`) adopts a 100% Serverless cloud-native architecture, eliminating the need to provision or maintain traditional servers:

- **Frontend & Edge Runtime**: **Cloudflare Pages + Cloudflare Pages Functions** (static assets served globally on Cloudflare's edge network; backend API routes powered by `functions/api/[[route]].ts`).
- **Database**: **Supabase (PostgreSQL)** (managed PostgreSQL database accessed via the Supabase HTTP API or direct PostgreSQL connection string).
- **Object Storage**: **Cloudflare R2** (stores uploaded photos, videos, and media files via either a native `R2_BUCKET` binding or the S3-compatible HTTP API).
- **Bot Protection**: **Cloudflare Turnstile** (enabled when accessed via a Web browser to protect against brute-force attacks; automatically bypassed/disabled on the Android Mobile App).
- **Mobile App**: **Capacitor (Android)** (packages the web application into a standalone Android APK, built by GitHub Actions or locally via `npm run build:apk`).

## Deployment Guide (Cloudflare Pages + Supabase + R2)

### Step 1: Initialize the Supabase Database

1. Sign in to [Supabase](https://supabase.com/) and create a new project.
2. Open the **SQL Editor** from the left sidebar in your Supabase Dashboard and create a new query.
3. Copy the entire contents of `supabase/schema.sql` from this repository into the SQL Editor and click **Run**. This creates the required PostgreSQL tables (`users`, `wishes`, `fulfillment_logs`, `secrets`, `password_reset_requests`), foreign-key indexes, and the `updatedAt` auto-update trigger.
4. Navigate to **Project Settings -> API** and copy:
   - **Project URL** (`SUPABASE_URL`)
   - **Project API keys -> `Secret key`** (`sb_secret_...`, for `SUPABASE_SECRET_KEY`). Newer Supabase projects replaced the legacy `service_role` JWT with the `sb_secret_` key �?either value can be pasted into `SUPABASE_SECRET_KEY`, and the legacy JWT can still be supplied via `SUPABASE_SERVICE_ROLE_KEY`.
   - *(Optional)* If you prefer direct PostgreSQL connections, copy your connection string from **Project Settings -> Database** (`DATABASE_URL`).

### Step 2: Configure Cloudflare R2 Object Storage

1. Sign in to the [Cloudflare Dashboard](https://dash.cloudflare.com/), go to **R2 Object Storage**, and create a bucket (choose any name, e.g. `couple-wish`).
2. Connect R2 using either of the following methods (**both are configured in the Cloudflare Pages dashboard**):
   - **Option A (Recommended - Native R2 Binding)**: In your Cloudflare Pages project under **Settings -> Functions -> R2 bucket bindings**, add a binding with variable name `R2_BUCKET` and pick your bucket.
   - **Option B (S3 API Credentials)**: Click **Manage R2 API Tokens** in the R2 dashboard, create a token with **Object Read & Write** permissions, then set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and `R2_BUCKET_NAME` under **Settings -> Environment variables**.
3. *(Optional)* **Bucket path**: to store media inside a sub-directory of the bucket (e.g. `media/`), set `R2_BUCKET_PATH=media` under **Settings -> Environment variables**; leave it empty to store objects at the bucket root.
4. *(Optional)* If your R2 bucket has a custom domain or public bucket URL enabled, set it as `R2_PUBLIC_URL`. If left empty, media files are served automatically via the built-in `/uploads/*` Cloudflare Pages Function.

> **Note**: this repository ships **without a `wrangler.toml`**. As soon as Cloudflare Pages detects that file, the "Variables and secrets" page is locked into read-only mode (only secrets remain editable), which prevents users from configuring their own Supabase credentials, R2 bucket name and bucket path. With the file removed, every setting can be added, edited and removed freely from the dashboard.

### Step 3: Deploy to Cloudflare Pages

1. In the Cloudflare Dashboard, go to **Workers & Pages -> Create application -> Pages -> Connect to Git** and select your repository.
2. **Make sure the production branch is set to `serverless`** �?this branch contains the `functions/` directory. Deploying `main` means there are no Pages Functions, so every `/api/*` request falls through to the static assets and returns `405 Method Not Allowed`.
3. Configure the build settings:
   - **Framework preset**: `Vite`
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
4. Add the required environment variables under **Settings -> Environment variables** (see the table below) and deploy.

> `wrangler.toml` intentionally contains no `[vars]` section and no `[[r2_buckets]]` binding, so that the dashboard stays fully editable for every user of this project.

## Environment Variables on Cloudflare Pages

Configure the following variables in your Cloudflare Pages project under **Settings -> Environment variables**:

| Variable | Required | Description |
| :--- | :---: | :--- |
| `SUPABASE_URL` | Yes | Supabase project URL (e.g., `https://xyzcompany.supabase.co`) |
| `SUPABASE_SECRET_KEY` | Yes | Supabase Secret Key (`sb_secret_...`, the new name for `service_role`; a legacy `service_role` JWT also works here) |
| `SUPABASE_SERVICE_ROLE_KEY` | Optional | Variable name for the legacy `service_role` JWT (use either this or the row above) |
| `DATABASE_URL` | Optional | Direct PostgreSQL connection string if not using the Supabase HTTP API |
| `R2_ACCOUNT_ID` | Yes* | Cloudflare Account ID (required if not using native `R2_BUCKET` binding) |
| `R2_ACCESS_KEY_ID` | Yes* | Cloudflare R2 S3 API Access Key ID |
| `R2_SECRET_ACCESS_KEY` | Yes* | Cloudflare R2 S3 API Secret Access Key |
| `R2_BUCKET_NAME` | Yes* | Cloudflare R2 bucket name (choose your own) |
| `R2_BUCKET_PATH` | Optional | Path (object prefix) inside the bucket, e.g. `media` stores objects under `media/<file>`; empty means the bucket root |
| `R2_PUBLIC_URL` | Optional | Public access URL for the R2 bucket (if left empty, media is served via the built-in `/uploads/*` Cloudflare Function) |
| `JWT_SECRET` | Yes | Secret key for signing and verifying JWT authentication tokens (at least 32 characters, e.g. `openssl rand -base64 48`). The server refuses to start without a real value |
| `BACKUP_PASSWORD` | Yes | Password for encrypting and decrypting data backup ZIP archives. Mandatory �?the export/import endpoints fail closed without it |
| `ALLOWED_ORIGINS` | Optional | Comma separated list of browser origins allowed to call the API (the native app origins `capacitor://localhost` / `https://localhost` are always allowed). Empty means same-origin only |
| `JWT_TTL_SECONDS` | Optional | Lifetime of the issued JWT in seconds (default `604800` = 7 days) |
| `RATE_LIMIT_WINDOW_MS` | Optional | Global rate limit window in milliseconds (per-endpoint defaults exist) |
| `RATE_LIMIT_MAX` | Optional | Global rate limit request budget per window (per-endpoint defaults exist) |
| `BACKUP_KDF_ITERATIONS` | Optional | PBKDF2 iteration count used for backup encryption (default `600000`, minimum `210000`) |
| `ALLOW_REGISTRATION` | Optional | `true` (default) allows new account sign-ups; set to `false` (e.g. after registering both partners) to disable the registration system and protect R2 storage/bandwidth costs on public deployments |
| `ALLOW_NATIVE_CAPTCHA_EXEMPTION` | Optional | `true` (default) exempts requests coming from the native app origins from the Turnstile CAPTCHA; `false` requires the CAPTCHA everywhere |
| `ALLOW_LEGACY_BACKUP_IMPORT` | Optional | `false` (default) rejects backup archives without an authenticated manifest; `true` re-enables the legacy import path |
| `TRUST_PROXY` | Optional | `false` (default). Set to `true` ONLY when the app runs behind a reverse proxy that overwrites `X-Forwarded-For` / `CF-Connecting-IP` |
| `VITE_TURNSTILE_SITE_KEY` | Optional | Cloudflare Turnstile Site Key (enabled on Web browser access; automatically disabled on Mobile) |
| `TURNSTILE_SECRET_KEY` | Optional | Cloudflare Turnstile Secret Key (verified by backend for Web requests) |
| `VITE_API_BASE_URL` | Optional | Backend API domain for standalone mobile APK builds (e.g., `https://couple-wish.pages.dev`) |

> **Note**: If you bind your R2 bucket directly as `R2_BUCKET` under **Settings -> Functions -> R2 bucket bindings** in Cloudflare Pages, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY` are optional.

## Android Mobile App Build (Capacitor)

This project is configured with [Capacitor](https://capacitorjs.com/) (`capacitor.config.ts`) to package the web application into a native Android APK. When running inside the mobile app, Cloudflare Turnstile is automatically disabled and API requests are routed to `VITE_API_BASE_URL`.

> This repository ships **without a `.gitlab-ci.yml`**. GitLab.com requires a **non-USD credit card** to verify an account before CI/CD can be used (UnionPay cards are rejected), and every failed pipeline triggers an email notification, so no GitLab pipeline is provided. Use one of the two options below.

### Option 1: Automated APK Build via GitHub Actions (recommended �?no card required)

GitHub Actions are free for public repositories and **never require a payment method**.

The repository ships `.github/workflows/android-apk.yml`, which runs automatically on pushes to `serverless` (or `main`):

1. Create a repository on GitHub (you can push the code later).
2. Under **Settings -> Secrets and variables -> Actions -> Variables**, add:
   - `VITE_API_BASE_URL`: your deployed Cloudflare Pages URL, e.g. `https://couple-wish.pages.dev`
   - `VITE_TURNSTILE_SITE_KEY`: your Cloudflare Turnstile site key
3. Push this repository to the GitHub one (`git remote add github <your-repo-url>` then `git push github serverless`).
4. Once the workflow finishes, open **Actions -> the run -> Artifacts -> couple-wish-apk-xxx** and download `couple-wish.apk` (artifacts are kept for 90 days).

### Option 2: Build the APK Locally

No CI platform required �?ideal for quick iterations (verified working on a real machine, 4.1 MB artifact):

1. Install the Android SDK (the script can do it for you) plus JDK 17/21:
   ```bash
   npm run setup:android
   ```
   The script downloads the Android command line tools into `%LOCALAPPDATA%\Android\Sdk`
   (`~/Library/Android/sdk` on macOS), accepts the SDK licences automatically and installs
   `platform-tools`, `platforms;android-36` and `build-tools;36.0.0`.
   Skip this step if Android Studio is already installed �?just set `ANDROID_HOME`.
2. Configure the backend URL and Turnstile site key in `.env`:
   ```env
   VITE_API_BASE_URL="https://cp.msbank.icu"
   VITE_TURNSTILE_SITE_KEY="0x4AAAAAADTaKVyGeQQTjZwh"
   ```
3. Build:
   ```bash
   npm run build:apk
   ```
   The script performs the full flow (toolchain check -> web build -> `cap sync android` -> Gradle)
   and writes the artifact to `apk-output/couple-wish.apk`, which you can install with
   `adb install -r apk-output/couple-wish.apk`.

> The first build downloads Gradle 8.14.3 and all dependencies (~15 minutes); subsequent builds
> are much faster thanks to the Gradle cache.

### Manual APK Build (advanced)

```bash
npm install
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
# artifact: android/app/build/outputs/apk/debug/app-debug.apk
```

## Security

### Mandatory secrets

| Variable | Rule |
| :--- | :--- |
| `JWT_SECRET` | **Mandatory**, at least 32 characters. Generate one with `openssl rand -base64 48`. The server refuses to run with the legacy built-in default (`supersecret_jwt_key_here`) �?a known signing key would let anybody forge a token for any account. |
| `BACKUP_PASSWORD` | **Mandatory.** The backup export/import endpoints fail closed (HTTP 500) when it is missing, so an archive can never be "encrypted" with a publicly known password. |

### Optional tuning

| Variable | Default | Description |
| :--- | :--- | :--- |
| `ALLOWED_ORIGINS` | *(empty)* | Comma separated list of browser origins allowed to call the API, e.g. `https://couple-wish.pages.dev`. The native app origins (`capacitor://localhost`, `https://localhost`) are always allowed. Leave empty to allow same-origin requests only. |
| `JWT_TTL_SECONDS` | `604800` | Lifetime of the issued tokens (7 days). |
| `RATE_LIMIT_WINDOW_MS` / `RATE_LIMIT_MAX` | per endpoint | Global overrides for the rate limiter. Per-endpoint defaults already exist (login/register 10 per 15 min, reset codes 5 per 15 min, pairing 20 per 15 min, uploads 30 per min, generic API traffic 120 per min). |
| `BACKUP_KDF_ITERATIONS` | `600000` | PBKDF2-HMAC-SHA256 iteration count for the backup key (minimum `210000`). |
| `ALLOW_REGISTRATION` | `true` | When `false`, disables new account sign-ups (`POST /api/auth/register` returns HTTP 403 and the UI hides the registration form) to prevent unauthorized usage and protect R2 costs on public deployments. |
| `ALLOW_NATIVE_CAPTCHA_EXEMPTION` | `true` | When `true`, requests coming from the native app origins skip the Turnstile CAPTCHA. Set to `false` to require the CAPTCHA everywhere. |
| `ALLOW_LEGACY_BACKUP_IMPORT` | `false` | When `true`, legacy backup archives (no manifest, or a manifest without a MAC) may be imported. Leave `false` so only authenticated archives are accepted. |
| `TRUST_PROXY` | `false` | Enable only when the app runs behind a reverse proxy that overwrites the forwarded-for headers - otherwise a client could spoof its IP to escape the rate limiter. |

### Transport, backups & abuse protection

- The Android build disables cleartext traffic (`android:usesCleartextTraffic="false"`, `res/xml/network_security_config.xml`, Capacitor `server.cleartext: false` and `android.allowMixedContent: false`) and blocks app data extraction via `adb backup` (`android:allowBackup="false"`). **The backend must therefore be served over HTTPS.**
- Exported backups are encrypted with AES-256-GCM; the key is derived from `BACKUP_PASSWORD` with PBKDF2-HMAC-SHA256 (600,000 iterations by default). The archive manifest (KDF parameters and per-entry IVs) is authenticated with an HMAC-SHA256 tag, so a tampered archive is rejected on import instead of being trusted.
- A rate limiter is enforced on the authentication endpoints (login, register, password reset) to slow down credential stuffing and brute-force attacks.
- Coupling two accounts requires an explicit **consent handshake**: a user generates a short-lived (15 minutes) pairing code and shares it out-of-band; only the holder of that code can accept it. The old `POST /api/users/pair` (which accepted a raw user id) has been removed - it allowed anybody who learned a user id to hijack that account.
- Every issued JWT carries a token-version nonce. Changing the password (or rotating the recovery key) rotates the nonce, which invalidates all tokens that were issued before the change.
- The API only answers with an `Access-Control-Allow-Origin` header for allow-listed origins (`ALLOWED_ORIGINS` plus the native app origins). It never answers with `*`, because the API uses the `Authorization: Bearer` scheme.
- Uploads are restricted to an allow-list of image/video types, are limited to 25 MB and are stored under a random key; the file extension and the served content type are derived from the MIME allow-list, never from the client supplied file name.

## Local Development

1. Copy `.env.example` to `.env` and fill in your Supabase and Cloudflare R2 credentials.
2. Run `npm install` to install all dependencies.
3. Run `npm run dev` to start the local development server (Express + Vite middleware).

To fully simulate Cloudflare Pages Functions locally (including the `functions/` directory and the edge runtime), use:

```bash
npm run build      # produces dist/ first
npm run dev:cf     # starts Pages via wrangler on http://localhost:8788
```

## Deployment Self-Check

After deploying, visit `https://<your-domain>/api/health` for a configuration report. It only reports whether each setting is present �?never the secret values:

```json
{
  "ok": true,
  "database": { "ok": true, "detail": "schema reachable" },
  "storage": { "ok": true, "mode": "r2-binding", "detail": "Using the R2_BUCKET binding" },
  "checks": { "SUPABASE_URL": { "ok": true }, "...": {} }
}
```

- When `ok` is `false` the endpoint responds with `503` and lists the missing entries.
- A `storage.mode` of `memory-fallback` means neither an `R2_BUCKET` binding nor S3 credentials are configured, so uploads only live in memory and are lost on redeploy.
- Variable names are case-sensitive and must use underscores �?`SUPABASE_URL`, not `SUPABASE URL`. Names written with spaces are reported as not configured.

## License

This project is open-sourced under the Apache License 2.0.

### Acknowledgements

Part of the code in this project was assisted by `Gemini 3.1 Pro Preview`.

## Author

- Personal Site: [https://git2lains.github.io/personal-site](https://git2lains.github.io/personal-site)
