# DriveDrop — Direct Google Drive Uploader (No Sign-In Required)

A pure **HTML, CSS, and JavaScript** web app that uploads files and entire nested folders directly into your Google Drive folder **as your shared Google account** — visitors **never need to sign in to Google/Gmail**, and no Google Cloud Console or OAuth Client ID is required.

## How It Works

A tiny **Google Apps Script Web App** (`google-apps-script.gs`) runs under your shared Google account (`Execute as: Me`, `Who has access: Anyone`). Your HTML/CSS/JS frontend sends uploaded files and folder paths to that Web App URL, and the script writes them straight into your chosen Google Drive folder.

## Features

- **⚡ Built-In Script & Guide Generator**: Paste any Google Drive shared folder URL directly into the web app to instantly generate the customized `google-apps-script.gs` file and step-by-step setup guide (`SETUP_GUIDE.md`) with 1-click copy and download buttons!
- **Zero Sign-In for Uploaders**: Open the page and upload immediately — no Gmail/Google login popup.
- **Files & Nested Folders**: Drag and drop or select individual files or entire folders (nested subfolder hierarchies and empty folders are recreated automatically without duplicates).
- **Large Files (Multi-GB Supported)**: Supports multi-GB files via Google Drive Resumable Uploads with automatic chunked fallback.
- **Live Progress & Controls**: Per-file and overall progress bars, concurrent uploads, cancel, and retry failed items.
- **Live Drive Folder Explorer**: Browse existing files/subfolders inside the shared Drive folder, click into subfolders to upload directly there, search, and create new folders.
- **📱 100% Mobile Responsive**: Seamless experience on smartphones, tablets, and desktops with touch-optimized tap targets, safe-area inset support, and iOS zoom prevention.
- **Works Anywhere**: Works by opening `index.html` locally, over `localhost`, or hosted on Vercel / GitHub Pages / Netlify.

---

## 1-Minute Setup

### Step 1: Deploy the Google Apps Script Bridge (One Time)
1. Sign in to [script.google.com](https://script.google.com/) with the **shared Google account** that owns (or has edit access to) your target Google Drive folder.
2. Click **New project**, delete the default code, and paste everything from [`google-apps-script.gs`](google-apps-script.gs).
3. Near the top of the script, replace `ROOT_FOLDER_ID` with your Google Drive folder's **URL** or **Folder ID**:
   ```javascript
   const ROOT_FOLDER_ID = "https://drive.google.com/drive/folders/1A2B3C4D5E6F7G8H9I0J";
   ```
4. Click **Save** (Ctrl+S).
5. In the top toolbar, select **`authorizeScript`** from the function dropdown and click **Run** once — approve the permission prompt on your shared account *(grants Google Drive + external request access for multi-GB resumable uploads)*.
6. Click **Deploy → New deployment** *(or **Manage deployments → Edit → Version: New version** if updating)*:
   - Click the gear icon next to *Select type* and choose **Web app**.
   - **Execute as:** `Me`
   - **Who has access:** `Anyone`
   - Click **Deploy**.
7. Copy the **Web app URL** (it looks like `https://script.google.com/macros/s/AKfycb.../exec`).

### Step 2: Connect the Web App
Open the web app, click **Configuration** (or the **Setup Required** banner), and either paste the Web App URL or share a 1-click `?config=...` link.

### Step 3: Upload!
Open `index.html` in your browser (or deploy to Vercel / GitHub Pages / Netlify). It automatically connects to your Drive folder — drag and drop any files or folders (including multi-GB files) to upload with no sign-in!

---

## Notes & Limits
- **Large files (multi-GB supported!)**: Files `<= 15 MB` upload in a single request; files `> 15 MB` (e.g. 1 GB, 5 GB+) use **Google Drive Resumable Uploads** (streams directly from browser to Google Drive at full speed, with automatic 4 MB chunked fallback if direct browser PUT is blocked). Only limited by your Google Drive account's available storage quota.
- **Updating the script later**: If you edit `google-apps-script.gs` in Apps Script later, click **Deploy → Manage deployments → Edit (pencil icon) → Version: New version → Deploy** so your changes go live.
- **Optional passcode**: If you want to restrict who can upload, set `UPLOAD_KEY = "your-secret"` in `google-apps-script.gs` and enter the same passcode in **Configuration**.
