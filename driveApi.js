/**
 * No-Login Google Drive Client backed by Google Apps Script Web App.
 *
 * - Small files (<= 15 MB): single-request upload via Apps Script.
 * - Large files (> 15 MB, including multi-GB files): initiates a Google Drive
 *   Resumable Upload session via Apps Script, streams directly from browser to
 *   Google Drive (full speed, no size limit), and automatically falls back to
 *   4 MB chunked uploads through Apps Script if direct browser PUT is blocked.
 */
class DriveBridgeClient {
  static SMALL_FILE_THRESHOLD = 15 * 1024 * 1024; // 15 MB
  // Must be a multiple of 256 KB (262,144 bytes) for Google Drive Resumable Uploads
  static CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB per chunk (~5.3 MB base64)

  constructor() {
    this.scriptUrl = "";
    this.uploadKey = "";
  }

  static sanitizeUrl(input) {
    if (!input) return "";
    return input.trim().replace(/^["'`]+|["'`]+$/g, "");
  }

  static extractFolderId(input) {
    if (!input) return "";
    const trimmed = input.trim().replace(/^["'`]+|["'`]+$/g, "");
    const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
    if (folderMatch) return folderMatch[1];
    const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
    if (idParamMatch) return idParamMatch[1];
    return trimmed;
  }

  static validateScriptUrl(input) {
    const url = DriveBridgeClient.sanitizeUrl(input);
    if (!url) {
      return { valid: false, message: "Please paste your Google Apps Script Web App URL." };
    }
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec(\?.*)?$/i.test(url)) {
      if (url.includes("/dev")) {
        return {
          valid: false,
          message:
            "That is a test (/dev) URL. Please deploy as a Web App and copy the production URL ending in /exec.",
        };
      }
      if (url.includes("drive.google.com")) {
        return {
          valid: false,
          message:
            "That is a Google Drive URL. Put your Drive Folder URL inside google-apps-script.gs (ROOT_FOLDER_ID), then paste the deployed Apps Script /exec URL here.",
        };
      }
      return {
        valid: false,
        message:
          "Invalid Apps Script URL. It should look like: https://script.google.com/macros/s/.../exec",
      };
    }
    return { valid: true, value: url.split("?")[0] };
  }

  configure({ scriptUrl, uploadKey = "" }) {
    this.scriptUrl = DriveBridgeClient.sanitizeUrl(scriptUrl);
    this.uploadKey = (uploadKey || "").trim();
  }

  isConfigured() {
    return DriveBridgeClient.validateScriptUrl(this.scriptUrl).valid;
  }

  _parseBridgeResponse(text, status) {
    const trimmed = (text || "").trim();

    if (trimmed.startsWith("<!DOCTYPE") || trimmed.startsWith("<html") || trimmed.startsWith("<HTML")) {
      throw new Error(
        'Google Apps Script returned an HTML page instead of JSON. Re-deploy your Web App with "Execute as: Me" and "Who has access: Anyone".'
      );
    }

    let data;
    try {
      data = JSON.parse(trimmed);
    } catch {
      throw new Error(`Unexpected response from Apps Script (HTTP ${status}).`);
    }

    if (!data || data.ok === false) {
      throw new Error(data?.error || `Apps Script returned an error (HTTP ${status}).`);
    }

    return data;
  }

  async _get(params = {}) {
    if (!this.isConfigured()) {
      throw new Error("Apps Script Web App URL is not configured.");
    }

    const qs = new URLSearchParams(params);
    if (this.uploadKey) qs.set("key", this.uploadKey);

    const url = `${this.scriptUrl}?${qs.toString()}`;
    let res;
    try {
      res = await fetch(url, {
        method: "GET",
        redirect: "follow",
      });
    } catch {
      throw new Error(
        'CORS / Network error calling Apps Script. Your deployment is likely redirecting to Google Sign-In — re-deploy the Web App with "Execute as: Me" and "Who has access: Anyone" (not "Only myself" or "Anyone with Google account").'
      );
    }

    const text = await res.text();
    return this._parseBridgeResponse(text, res.status);
  }

  /**
   * Sends a CORS-simple POST request to Google Apps Script.
   * Uses fetch() (NOT XMLHttpRequest with upload.onprogress, which forces a
   * CORS preflight OPTIONS request that Google Apps Script rejects).
   */
  async _postJson(payload, { onProgress, signal } = {}) {
    if (!this.isConfigured()) {
      throw new Error("Apps Script Web App URL is not configured.");
    }

    const bodyObj = this.uploadKey ? { ...payload, key: this.uploadKey } : payload;
    const bodyText = JSON.stringify(bodyObj);

    if (onProgress) onProgress(30);

    let res;
    try {
      res = await fetch(this.scriptUrl, {
        method: "POST",
        redirect: "follow",
        headers: {
          "Content-Type": "text/plain;charset=utf-8",
        },
        body: bodyText,
        signal,
      });
    } catch (err) {
      if (err?.name === "AbortError") throw err;
      throw new Error(
        'Network or CORS error calling Apps Script POST. Ensure you ran authorizeScript once and deployed a New version with "Who has access: Anyone".'
      );
    }

    const text = await res.text();
    const data = this._parseBridgeResponse(text, res.status);
    if (onProgress) onProgress(100);
    return data;
  }

  /**
   * Read a Blob or File slice into a raw base64 string (without data URL prefix).
   */
  _readBlobAsBase64(blob, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException("Upload cancelled", "AbortError"));
        return;
      }

      if (blob.size === 0) {
        resolve("");
        return;
      }

      const reader = new FileReader();

      const onAbort = () => reader.abort();
      if (signal) signal.addEventListener("abort", onAbort, { once: true });

      const cleanup = () => {
        if (signal) signal.removeEventListener("abort", onAbort);
      };

      reader.onload = () => {
        cleanup();
        const result = String(reader.result || "");
        const commaIdx = result.indexOf(",");
        resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
      };

      reader.onerror = () => {
        cleanup();
        reject(new Error("Could not read file data."));
      };

      reader.onabort = () => {
        cleanup();
        reject(new DOMException("Upload cancelled", "AbortError"));
      };

      reader.readAsDataURL(blob);
    });
  }

  /**
   * Direct browser-to-Google-Drive PUT to a resumable session URI.
   * Streams raw bytes directly at full connection speed with no size cap.
   */
  _directResumablePut(uploadUrl, file, { onProgress, signal } = {}) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", uploadUrl, true);
      xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");

      let uploadedBytes = 0;

      const onAbort = () => xhr.abort();
      if (signal) {
        if (signal.aborted) {
          reject(new DOMException("Upload cancelled", "AbortError"));
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      }

      const cleanup = () => {
        if (signal) signal.removeEventListener("abort", onAbort);
      };

      xhr.upload.onprogress = (event) => {
        uploadedBytes = event.loaded || 0;
        if (!onProgress) return;
        const total = event.lengthComputable && event.total > 0 ? event.total : file.size;
        const pct = total > 0 ? Math.min(99, Math.round((event.loaded / total) * 99)) : 99;
        onProgress(pct);
      };

      xhr.onload = () => {
        cleanup();
        if (xhr.status >= 200 && xhr.status < 300) {
          if (onProgress) onProgress(100);
          try {
            const created = JSON.parse(xhr.responseText || "{}");
            resolve({
              ok: true,
              id: created.id || "",
              name: created.name || file.name,
              size: Number(created.size || file.size),
              webViewLink:
                created.webViewLink ||
                (created.id ? `https://drive.google.com/file/d/${created.id}/view` : ""),
            });
          } catch {
            resolve({ ok: true, name: file.name, size: file.size });
          }
        } else {
          const err = new Error(`Direct Drive upload failed (HTTP ${xhr.status}).`);
          err.canFallback = uploadedBytes === 0;
          reject(err);
        }
      };

      xhr.onerror = () => {
        cleanup();
        const err = new Error("Direct browser-to-Drive PUT blocked (CORS or network).");
        err.canFallback = uploadedBytes === 0;
        reject(err);
      };

      xhr.onabort = () => {
        cleanup();
        reject(new DOMException("Upload cancelled", "AbortError"));
      };

      xhr.send(file);
    });
  }

  /**
   * Chunked fallback: sends 8 MB slices through Apps Script -> Google Drive resumable session.
   * Works for multi-GB files even when direct browser CORS PUT is blocked.
   */
  async _chunkedResumableUpload(uploadUrl, file, { onProgress, signal } = {}) {
    const chunkSize = DriveBridgeClient.CHUNK_SIZE;
    const totalSize = file.size;
    const mimeType = file.type || "application/octet-stream";

    let offset = 0;
    let finalResponse = null;

    while (offset < totalSize) {
      if (signal?.aborted) {
        throw new DOMException("Upload cancelled", "AbortError");
      }

      const endExclusive = Math.min(offset + chunkSize, totalSize);
      const slice = file.slice(offset, endExclusive);
      const base64Data = await this._readBlobAsBase64(slice, signal);

      const chunkStart = offset;
      const chunkEnd = endExclusive - 1;
      const chunkBytes = endExclusive - offset;

      let res = null;
      let lastErr = null;

      // Retry transient chunk failures up to 3 times
      for (let attempt = 1; attempt <= 3; attempt++) {
        if (signal?.aborted) {
          throw new DOMException("Upload cancelled", "AbortError");
        }
        try {
          res = await this._postJson(
            {
              action: "uploadChunk",
              uploadUrl,
              mimeType,
              start: chunkStart,
              end: chunkEnd,
              totalSize,
              base64Data,
            },
            {
              signal,
              onProgress: (chunkPct) => {
                if (!onProgress) return;
                const overallBytes = chunkStart + (chunkBytes * chunkPct) / 100;
                const pct = Math.min(99, Math.round((overallBytes / totalSize) * 99));
                onProgress(pct);
              },
            }
          );
          lastErr = null;
          break;
        } catch (err) {
          if (err?.name === "AbortError") throw err;
          lastErr = err;
          if (attempt < 3) {
            await new Promise((r) => setTimeout(r, 1000 * attempt));
          }
        }
      }

      if (lastErr) throw lastErr;

      offset = endExclusive;
      if (res?.done) {
        finalResponse = res;
        break;
      }
    }

    if (onProgress) onProgress(100);
    return finalResponse || { ok: true, name: file.name, size: totalSize };
  }

  async listFolderContents(folderId) {
    const params = { action: "list" };
    if (folderId) params.folderId = folderId;
    const data = await this._get(params);
    return {
      folder: data.folder,
      files: data.files || [],
    };
  }

  async createFolder(name, parentId) {
    const data = await this._postJson({
      action: "createFolder",
      parentId,
      name,
    });
    return data.folder;
  }

  async ensureFolderPath(parentId, folderSegments) {
    const data = await this._postJson({
      action: "ensureFolder",
      parentId,
      folderSegments,
    });
    return data.folder;
  }

  async initResumableUpload(file, parentId, folderSegments = [], { signal } = {}) {
    const origin =
      window.location.protocol === "http:" || window.location.protocol === "https:"
        ? window.location.origin
        : "";

    return this._postJson(
      {
        action: "initResumableUpload",
        parentId,
        folderSegments,
        fileName: file.name,
        mimeType: file.type || "application/octet-stream",
        fileSize: file.size,
        origin,
      },
      { signal }
    );
  }

  async uploadFile(file, parentId, folderSegments = [], { onProgress, signal } = {}) {
    // Small files (<= 15 MB): fast single POST through Apps Script
    if (file.size <= DriveBridgeClient.SMALL_FILE_THRESHOLD) {
      if (onProgress) onProgress(5);
      const base64Data = await this._readBlobAsBase64(file, signal);

      if (signal?.aborted) {
        throw new DOMException("Upload cancelled", "AbortError");
      }

      return this._postJson(
        {
          action: "upload",
          parentId,
          folderSegments,
          fileName: file.name,
          mimeType: file.type || "application/octet-stream",
          base64Data,
        },
        {
          signal,
          onProgress: (transferPct) => {
            const scaled = transferPct >= 100 ? 100 : Math.max(10, Math.round(10 + transferPct * 0.88));
            if (onProgress) onProgress(scaled);
          },
        }
      );
    }

    // Large files (> 15 MB, including multi-GB files): Google Drive Resumable Upload
    if (onProgress) onProgress(1);
    const session = await this.initResumableUpload(file, parentId, folderSegments, { signal });
    const uploadUrl = session.uploadUrl;

    const canTryDirect =
      window.location.protocol === "http:" || window.location.protocol === "https:";

    if (canTryDirect) {
      try {
        return await this._directResumablePut(uploadUrl, file, { onProgress, signal });
      } catch (err) {
        if (err?.name === "AbortError") throw err;
        if (!err?.canFallback) throw err;
        // Direct browser PUT was blocked before bytes were sent — fall back to 8 MB chunks via Apps Script
        console.warn("Direct Drive PUT blocked; falling back to chunked upload:", err.message);
      }
    }

    // Fresh resumable session for clean byte-0 chunked upload
    const fallbackSession = await this.initResumableUpload(file, parentId, folderSegments, { signal });
    return this._chunkedResumableUpload(fallbackSession.uploadUrl, file, { onProgress, signal });
  }
}

window.DriveBridgeClient = DriveBridgeClient;
