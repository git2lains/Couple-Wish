# Couple Wish

[查看中文版本](README.CN.md)

A tool built purely on a single person's beautiful fantasy of love. The goal is to help couples develop their relationship more naturally and equally. I hope everyone can have a sweet and healthy intimate relationship.

![demo-en](https://drive.msbank.icu/webdav/couple-wish/demo-en.webp?t=132sc-tfqpm0)

## Features

- **User Registration & Partner Pairing**: Create an account and securely pair with your partner using a unique code.
- **Wishes & Wishlist**: Write down your wishes, setting estimated time, cost, category, and priority.
- **Fulfillment & Records**: Fulfill wishes for your partner and leave pictures, videos, or text as logs to save precious romantic memories. Unfulfilled wishes hide their details by default to keep a sense of mystery.
- **Memory Wall**: You can view all videos and photos left during the process of fulfilling wishes. It supports hiding some videos and photos so that only the most beautiful moments remain on the memory wall.
- **Secret Messages**: An exclusive secret messages section for couples. You can send a text, picture, or video to your partner, setting a condition that they must fulfill enough wishes for you (time requirement) before it unlocks.
- **Statistics**: View statistics of both sides' devotion. By default, your own devotion section is hidden and requires manual confirmation to view, encouraging everyone to focus more on how much their partner has devoted to them.
- **Backup & Import**: Easily export and import wishes, memory logs, media files, and secret records. The exported content is encrypted with a password, and before importing, the system will verify whether both parties' email addresses exist in the current database to ensure data security.
- **Password Recovery**: Ask your partner for assistance or use the recovery key.
- **Security Design**: The system has no admin panel or administrator, meaning there is a high technical barrier to accessing user information.
- **Multilingual Support**: Fully supports switching between English and Chinese.

## Quick Experience

If you are using a 64-bit operating system, you can visit the [releases page](https://gitlab.com/lains-public/couple-wish/-/releases) to directly download the executable and give it a quick try.

## Quick Deployment (Docker Compose)

The easiest way to deploy the application is using Docker Compose.

1. Clone the repository.
2. (Optional but recommended) Rename `.env.example` to `.env` and fill in your configuration.
3. Run `docker-compose up -d`.
4. The server will start on port `80`. You can access the system at `http://localhost` in your browser.
5. The MySQL database will run on `localhost:3306`.

## Security Reminders

Although a very convenient deployment method is provided, when deploying to a public server, I still strongly recommend that you take some security measures:

1. Configure strong passwords in `.env`, especially the database password and Token key, and spend 5 minutes configuring [Cloudflare Turnstile's free CAPTCHA](https://developers.cloudflare.com/turnstile/get-started/#implementation) to prevent the system from being brute-forced.
2. It is recommended to host the domain name on Cloudflare and turn on the traffic proxy to get free HTTPS encryption and global CDN services.

## Local Development (Without Docker)

1. Ensure Node.js and a running MySQL instance are installed.
2. Make a copy of `.env.example`, rename it to `.env`, and modify the configuration according to your needs.
   ```text
   DB_HOST="your_db_address"                     # Database address
   DB_USER="your_db_user"                        # Database user
   DB_PASSWORD="your_db_password"                # Database password
   DB_NAME="your_db_name"                        # Database name
   JWT_SECRET="your_jwt_key"                     # Secret key for authentication encryption
   BACKUP_PASSWORD="your_secure_backup_password" # Password for extracting the backup package

   VITE_TURNSTILE_SITE_KEY="your_cloudflare_turnstile_sitekey"  # (Optional) Cloudflare Turnstile Site Key
   TURNSTILE_SECRET_KEY="your_cloudflare_turnstile_secret_key"  # (Optional) Cloudflare Turnstile Secret Key
   ```
3. Run `npm install` to install all dependencies.
4. Run `npm run dev` to start the development server. The database and related tables will be automatically created upon startup.

## License

This project is open-sourced under the Apache License 2.0.

### Acknowledgements

Part of the code in this project was assisted by `Gemini 3.1 Pro Preview`.

## Author

- Personal Site: [https://git2lains.github.io/personal-site](https://git2lains.github.io/personal-site)
