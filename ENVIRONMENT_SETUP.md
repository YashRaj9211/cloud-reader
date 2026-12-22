# Environment Setup Guide (Dev & Prod)

This guide explains how to switch between local development and production environments for Cloud PDF Reader.

## Backend Configuration

The backend uses `python-dotenv` to load environment variables and has been configured to support multiple environments via the `APP_ENV` variable.

1. **Base Secrets (`.env`)**: Contains shared secrets like database passwords, API keys, etc. Also contains `APP_ENV` which determines which specific environment file to load next.
2. **Development (`.env.development`)**: Contains local configuration overrides (e.g., `FRONTEND_URL="http://localhost:3000"`, `GOOGLE_REDIRECT_URI="http://localhost:8000/api/auth/callback"`).
3. **Production (`.env.production`)**: Contains production configuration overrides (e.g., `FRONTEND_URL="https://readkar.prjly.org"`, `GOOGLE_REDIRECT_URI="https://api-readkar.prjly.org/api/auth/callback"`).

### Running in Development
1. Open `backend/.env` and ensure `APP_ENV="development"` is set.
2. Start the backend:
   ```bash
   cd backend
   uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
   ```

### Running in Production
1. Ensure your production environment variables (or `backend/.env.production`) contain the production URLs.
2. When deploying (or testing production locally), set the `APP_ENV` variable to `production`:
   ```bash
   cd backend
   APP_ENV=production uvicorn app.main:app --host 0.0.0.0 --port 8000
   ```
   *(Alternatively, just change `APP_ENV="production"` in `backend/.env`)*

## Frontend Configuration

The frontend uses Vite, which natively supports `.env.development` and `.env.production`.

1. **Development (`.env.development`)**: Loaded automatically when running `npm run dev`. Points `APP_URL` to `http://localhost:3000`.
2. **Production (`.env.production`)**: Loaded automatically when building the app (`npm run build`). Points `APP_URL` to `https://readkar.prjly.org` and configures production API keys.

### Running in Development
Vite will automatically proxy `/api` requests to the backend (defaults to `http://localhost:8000`).
```bash
cd frontend
npm run dev
```

### Google Drive without the backend
The browser can sign in to Google and use Drive by itself while the backend is off. This needs:

1. `VITE_GOOGLE_CLIENT_ID` in `frontend/.env.development` and `.env.production`: the **same** client id as the backend's `GOOGLE_CLIENT_ID`. With another client the user's files are not visible, because the `drive.file` scope is tied to the app. The id is public; never put the client *secret* here.
2. In the [Google Cloud console](https://console.cloud.google.com/apis/credentials), under that OAuth client, these **Authorized JavaScript origins** (no path, no trailing slash):
   - `http://localhost:3000`
   - `https://readkar.prjly.org`

Without the client id the app still opens the stored library when the backend is off, but cannot connect to Drive.

### Installable app (PWA)
The service worker exists only in production builds and needs HTTPS (or `localhost`). To try it: `npm run build`, then `npm run preview`.

### Running in Production
1. Build the frontend assets for production:
   ```bash
   cd frontend
   npm run build
   ```
2. The generated static files in `frontend/dist` can be served using any static hosting provider (e.g., Vercel, Netlify, Cloudflare Pages).
3. Make sure the backend CORS and redirects are set appropriately (by running backend in `production` mode as described above).
