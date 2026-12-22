(() => {
  "use strict";

  const STORAGE_KEY = "drivedrop_bridge_settings_v2";
  const FOLDER_MIME = "application/vnd.google-apps.folder";

  const bridge = new window.DriveBridgeClient();

  // ==================== State ====================
  const state = {
    settings: loadSettings(),
    connectionStatus: "idle", // idle | connecting | connected | error
    connectionError: "",
    // Breadcrumb stack: [{ id, name, webViewLink }]
    folderStack: [],
    driveItems: [],
    isLoadingDrive: false,
    // Upload queue items
    queue: [],
    isUploading: false,
    cancelBatchRequested: false,
    nextQueueId: 1,
  };

  // ==================== DOM References ====================
  const el = {
    statusPill: document.getElementById("statusPill"),
    statusText: document.getElementById("statusText"),
    reconnectBtn: document.getElementById("reconnectBtn"),
    openConfigBtn: document.getElementById("openConfigBtn"),

    setupBanner: document.getElementById("setupBanner"),
    setupBannerText: document.getElementById("setupBannerText"),
    bannerOpenConfigBtn: document.getElementById("bannerOpenConfigBtn"),
    bannerOpenUrlBtn: document.getElementById("bannerOpenUrlBtn"),

    breadcrumbs: document.getElementById("breadcrumbs"),
    targetFolderIdDisplay: document.getElementById("targetFolderIdDisplay"),
    newFolderBtn: document.getElementById("newFolderBtn"),
    openInDriveLink: document.getElementById("openInDriveLink"),

    dropZone: document.getElementById("dropZone"),
    selectFilesBtn: document.getElementById("selectFilesBtn"),
    selectFolderBtn: document.getElementById("selectFolderBtn"),
    fileInput: document.getElementById("fileInput"),
    folderInput: document.getElementById("folderInput"),

    queueControls: document.getElementById("queueControls"),
    queueCountText: document.getElementById("queueCountText"),
    queueSizeText: document.getElementById("queueSizeText"),
    queueFoldersBadge: document.getElementById("queueFoldersBadge"),
    uploadAllBtn: document.getElementById("uploadAllBtn"),
    cancelUploadBtn: document.getElementById("cancelUploadBtn"),
    retryFailedBtn: document.getElementById("retryFailedBtn"),
    clearQueueBtn: document.getElementById("clearQueueBtn"),

    overallProgressWrap: document.getElementById("overallProgressWrap"),
    overallStatusText: document.getElementById("overallStatusText"),
    overallPercentText: document.getElementById("overallPercentText"),
    overallProgressBar: document.getElementById("overallProgressBar"),
    queueList: document.getElementById("queueList"),

    explorerCountText: document.getElementById("explorerCountText"),
    refreshDriveBtn: document.getElementById("refreshDriveBtn"),
    explorerSearchInput: document.getElementById("explorerSearchInput"),
    driveFileList: document.getElementById("driveFileList"),

    configModal: document.getElementById("configModal"),
    closeConfigBtn: document.getElementById("closeConfigBtn"),
    cancelConfigBtn: document.getElementById("cancelConfigBtn"),
    configForm: document.getElementById("configForm"),
    scriptUrlInput: document.getElementById("scriptUrlInput"),
    uploadKeyInput: document.getElementById("uploadKeyInput"),
    concurrencyInput: document.getElementById("concurrencyInput"),

    // Tab navigation
    tabBtnGenerator: document.getElementById("tabBtnGenerator"),
    tabBtnConnection: document.getElementById("tabBtnConnection"),
    tabBtnShare: document.getElementById("tabBtnShare"),
    tabContentGenerator: document.getElementById("tabContentGenerator"),
    tabContentConnection: document.getElementById("tabContentConnection"),
    tabContentShare: document.getElementById("tabContentShare"),

    // Share link elements
    importShareLinkInput: document.getElementById("importShareLinkInput"),
    importShareLinkBtn: document.getElementById("importShareLinkBtn"),
    exportShareLinkInput: document.getElementById("exportShareLinkInput"),
    copyShareLinkBtn: document.getElementById("copyShareLinkBtn"),
    shareIncludeKeyCheckbox: document.getElementById("shareIncludeKeyCheckbox"),
    shareLinkReadyWrap: document.getElementById("shareLinkReadyWrap"),
    shareLinkEmptyHint: document.getElementById("shareLinkEmptyHint"),

    // Generator elements
    genFolderUrlInput: document.getElementById("genFolderUrlInput"),
    genUploadKeyInput: document.getElementById("genUploadKeyInput"),
    genGenerateBtn: document.getElementById("genGenerateBtn"),
    genOutputSection: document.getElementById("genOutputSection"),
    genDetectedFolderId: document.getElementById("genDetectedFolderId"),
    genOpenScriptLink: document.getElementById("genOpenScriptLink"),
    genCopyScriptBtn: document.getElementById("genCopyScriptBtn"),
    genDownloadScriptBtn: document.getElementById("genDownloadScriptBtn"),
    genGoToConnectBtn: document.getElementById("genGoToConnectBtn"),
    genScriptCodePreview: document.getElementById("genScriptCodePreview"),
    genReadmePreview: document.getElementById("genReadmePreview"),

    newFolderModal: document.getElementById("newFolderModal"),
    closeNewFolderBtn: document.getElementById("closeNewFolderBtn"),
    cancelNewFolderBtn: document.getElementById("cancelNewFolderBtn"),
    newFolderForm: document.getElementById("newFolderForm"),
    newFolderParentHint: document.getElementById("newFolderParentHint"),
    newFolderNameInput: document.getElementById("newFolderNameInput"),
    submitNewFolderBtn: document.getElementById("submitNewFolderBtn"),

    toastContainer: document.getElementById("toastContainer"),
  };

  // ==================== Settings ====================
  function loadSettings() {
    let saved = {};
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) saved = JSON.parse(raw);
    } catch {
      // Ignore invalid localStorage data
    }

    const scriptUrl = window.DriveBridgeClient.sanitizeUrl(saved.scriptUrl || "");
    const uploadKey = String(saved.uploadKey || "").trim();
    const maxConcurrent = Math.min(
      3,
      Math.max(1, Number(saved.maxConcurrent) || 2)
    );

    return { scriptUrl, uploadKey, maxConcurrent };
  }

  function saveSettings(next) {
    state.settings = {
      scriptUrl: window.DriveBridgeClient.sanitizeUrl(next.scriptUrl || ""),
      uploadKey: String(next.uploadKey || "").trim(),
      maxConcurrent: Math.min(3, Math.max(1, Number(next.maxConcurrent) || 2)),
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.settings));
    } catch {
      // Ignore storage quota errors
    }
    bridge.configure(state.settings);
  }

  function isConfigured() {
    return bridge.isConfigured();
  }

  function getActiveFolder() {
    return state.folderStack[state.folderStack.length - 1] || null;
  }

  // ==================== Utilities ====================
  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatBytes(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
    const val = n / Math.pow(1024, i);
    return `${val >= 10 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
  }

  function formatDate(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }

  function getFileCategory(name, mimeType = "") {
    if (mimeType === FOLDER_MIME) return "folder";
    const lower = (name || "").toLowerCase();
    if (mimeType.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg|bmp|ico|heic)$/.test(lower)) {
      return "image";
    }
    if (
      mimeType.startsWith("video/") ||
      mimeType.startsWith("audio/") ||
      /\.(mp4|mov|mkv|avi|webm|mp3|wav|flac|ogg)$/.test(lower)
    ) {
      return "media";
    }
    if (/\.(zip|rar|7z|tar|gz|bz2)$/.test(lower)) {
      return "archive";
    }
    if (
      mimeType.includes("pdf") ||
      mimeType.includes("document") ||
      mimeType.includes("spreadsheet") ||
      mimeType.includes("presentation") ||
      /\.(pdf|docx?|xlsx?|pptx?|txt|md|csv|json|html|css|js|ts|py)$/.test(lower)
    ) {
      return "doc";
    }
    return "other";
  }

  function getCategoryIconSvg(category) {
    switch (category) {
      case "folder":
        return `<svg class="icon" viewBox="0 0 24 24" fill="currentColor"><path d="M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2z"/></svg>`;
      case "image":
        return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`;
      case "media":
        return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"/></svg>`;
      case "archive":
        return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/></svg>`;
      case "doc":
        return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>`;
      default:
        return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/></svg>`;
    }
  }

  function showToast(message, type = "info", durationMs = 4200) {
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.textContent = message;
    el.toastContainer.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transform = "translateY(8px)";
      toast.style.transition = "opacity 0.2s ease, transform 0.2s ease";
      setTimeout(() => toast.remove(), 220);
    }, durationMs);
  }

  // ==================== Bridge Connection ====================
  async function connectToDrive({ silentSuccess = false } = {}) {
    if (!isConfigured()) {
      state.connectionStatus = "idle";
      state.connectionError = "";
      state.folderStack = [];
      state.driveItems = [];
      renderConnectionUi();
      renderTargetBar();
      renderDriveExplorer();
      return false;
    }

    state.connectionStatus = "connecting";
    state.connectionError = "";
    state.isLoadingDrive = true;
    renderConnectionUi();
    renderTargetBar();
    renderDriveExplorer();

    try {
      const { folder, files } = await bridge.listFolderContents();
      state.folderStack = [
        {
          id: folder.id,
          name: folder.name,
          webViewLink: folder.webViewLink || `https://drive.google.com/drive/folders/${folder.id}`,
        },
      ];
      state.driveItems = files;
      state.connectionStatus = "connected";
      state.connectionError = "";

      if (!silentSuccess) {
        showToast(`Connected to "${folder.name}" (no sign-in required).`, "success");
      }
      return true;
    } catch (err) {
      console.error(err);
      state.connectionStatus = "error";
      state.connectionError = err.message || "Could not connect to Apps Script Web App.";
      state.folderStack = [];
      state.driveItems = [];
      showToast(state.connectionError, "error", 6500);
      return false;
    } finally {
      state.isLoadingDrive = false;
      renderConnectionUi();
      renderTargetBar();
      renderDriveExplorer();
    }
  }

  async function loadCurrentDriveFolder() {
    const active = getActiveFolder();
    if (!active || state.connectionStatus !== "connected") {
      renderDriveExplorer();
      return;
    }

    state.isLoadingDrive = true;
    renderDriveExplorer();

    try {
      const { files } = await bridge.listFolderContents(active.id);
      state.driveItems = files;
    } catch (err) {
      console.error(err);
      showToast(err.message || "Failed to load folder contents.", "error", 5000);
      state.driveItems = [];
    } finally {
      state.isLoadingDrive = false;
      renderDriveExplorer();
    }
  }

  // ==================== File & Folder Selection / Drop ====================
  function readAllDirectoryEntries(directoryReader) {
    return new Promise((resolve, reject) => {
      const entries = [];
      const readBatch = () => {
        directoryReader.readEntries(
          (batch) => {
            if (!batch || batch.length === 0) {
              resolve(entries);
            } else {
              entries.push(...batch);
              readBatch();
            }
          },
          (err) => reject(err)
        );
      };
      readBatch();
    });
  }

  function readFileFromEntry(fileEntry) {
    return new Promise((resolve, reject) => {
      fileEntry.file(resolve, reject);
    });
  }

  async function traverseEntry(entry, parentSegments = []) {
    if (!entry) return [];

    if (entry.isFile) {
      const file = await readFileFromEntry(entry);
      return [
        {
          kind: "file",
          file,
          name: file.name,
          size: file.size,
          folderSegments: parentSegments,
          relativePath: [...parentSegments, file.name].join("/"),
        },
      ];
    }

    if (entry.isDirectory) {
      const nextSegments = [...parentSegments, entry.name];
      const reader = entry.createReader();
      const children = await readAllDirectoryEntries(reader);

      if (children.length === 0) {
        return [
          {
            kind: "empty-folder",
            file: null,
            name: entry.name,
            size: 0,
            folderSegments: nextSegments,
            relativePath: nextSegments.join("/"),
          },
        ];
      }

      const collected = [];
      for (const child of children) {
        const subItems = await traverseEntry(child, nextSegments);
        collected.push(...subItems);
      }
      return collected;
    }

    return [];
  }

  async function handleDrop(event) {
    event.preventDefault();
    el.dropZone.classList.remove("drag-over");

    const dt = event.dataTransfer;
    if (!dt) return;

    // Synchronously capture FileSystemEntry objects before any await
    const rawItems = Array.from(dt.items || []);
    const entries = rawItems
      .map((item) => (typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null))
      .filter(Boolean);

    try {
      let discovered = [];

      if (entries.length > 0) {
        for (const entry of entries) {
          const items = await traverseEntry(entry, []);
          discovered.push(...items);
        }
      } else if (dt.files && dt.files.length > 0) {
        discovered = Array.from(dt.files).map((file) => ({
          kind: "file",
          file,
          name: file.name,
          size: file.size,
          folderSegments: [],
          relativePath: file.name,
        }));
      }

      if (discovered.length === 0) {
        showToast("No readable files or folders found in drop.", "info");
        return;
      }

      enqueueItems(discovered);
    } catch (err) {
      console.error(err);
      showToast("Error reading dropped files/folders.", "error");
    }
  }

  function handleFileListSelection(fileList, preserveFolderPath) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    const discovered = files.map((file) => {
      let folderSegments = [];
      let relativePath = file.name;

      if (preserveFolderPath && file.webkitRelativePath) {
        const parts = file.webkitRelativePath.split("/").filter(Boolean);
        if (parts.length > 1) {
          folderSegments = parts.slice(0, -1);
          relativePath = parts.join("/");
        }
      }

      return {
        kind: "file",
        file,
        name: file.name,
        size: file.size,
        folderSegments,
        relativePath,
      };
    });

    enqueueItems(discovered);
  }

  function enqueueItems(items) {
    const newEntries = items.map((item) => ({
      id: state.nextQueueId++,
      kind: item.kind,
      file: item.file,
      name: item.name,
      size: item.size || 0,
      folderSegments: item.folderSegments || [],
      relativePath: item.relativePath || item.name,
      status: "queued", // queued | uploading | done | error | cancelled
      progress: 0,
      error: null,
      driveLink: null,
      abortController: null,
    }));

    state.queue.push(...newEntries);
    renderQueue();
    showToast(
      `Added ${newEntries.length} ${newEntries.length === 1 ? "item" : "items"} to upload queue.`,
      "info",
      2400
    );
  }

  function removeQueueItem(id) {
    const idx = state.queue.findIndex((item) => item.id === id);
    if (idx === -1) return;

    const item = state.queue[idx];
    if (item.abortController) {
      item.abortController.abort();
    }
    state.queue.splice(idx, 1);
    renderQueue();
  }

  // ==================== Upload Engine ====================
  async function startUploadBatch() {
    if (state.isUploading) return;

    const pendingItems = state.queue.filter((item) => item.status === "queued");
    if (pendingItems.length === 0) {
      showToast("All queued items have already been processed.", "info");
      return;
    }

    if (!isConfigured()) {
      openConfigModal("generator");
      showToast("Connect your Google Drive folder in Configuration first.", "info");
      return;
    }

    if (state.connectionStatus !== "connected" || !getActiveFolder()) {
      const ok = await connectToDrive({ silentSuccess: true });
      if (!ok || !getActiveFolder()) return;
    }

    const activeFolder = getActiveFolder();
    state.isUploading = true;
    state.cancelBatchRequested = false;
    renderQueueControls();

    const concurrency = state.settings.maxConcurrent || 2;
    let cursor = 0;

    const worker = async () => {
      while (!state.cancelBatchRequested) {
        const index = cursor++;
        if (index >= pendingItems.length) break;

        const item = pendingItems[index];
        if (!state.queue.includes(item) || item.status !== "queued") continue;

        await uploadSingleQueueItem(item, activeFolder.id);
      }
    };

    const workerCount = Math.min(concurrency, pendingItems.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    state.isUploading = false;
    renderQueue();

    const doneCount = pendingItems.filter((i) => i.status === "done").length;
    const errorCount = pendingItems.filter((i) => i.status === "error").length;

    if (state.cancelBatchRequested) {
      showToast(`Upload cancelled. ${doneCount} completed.`, "info");
    } else if (errorCount > 0) {
      showToast(`Upload finished: ${doneCount} succeeded, ${errorCount} failed.`, "error", 5500);
    } else if (doneCount > 0) {
      showToast(`Uploaded ${doneCount} ${doneCount === 1 ? "item" : "items"} to Google Drive!`, "success");
    }

    if (doneCount > 0) {
      await loadCurrentDriveFolder();
    }
  }

  async function uploadSingleQueueItem(item, destinationRootId) {
    const controller = new AbortController();
    item.abortController = controller;
    item.error = null;
    item.status = "uploading";
    item.progress = 2;
    updateQueueItemRow(item);

    try {
      if (item.kind === "empty-folder") {
        const folder = await bridge.ensureFolderPath(destinationRootId, item.folderSegments);
        item.progress = 100;
        item.status = "done";
        item.driveLink = folder?.webViewLink || null;
      } else {
        const uploaded = await bridge.uploadFile(
          item.file,
          destinationRootId,
          item.folderSegments,
          {
            signal: controller.signal,
            onProgress: (percent) => {
              item.progress = percent;
              updateQueueItemRow(item);
              updateOverallProgress();
            },
          }
        );

        item.progress = 100;
        item.status = "done";
        item.driveLink =
          uploaded?.webViewLink ||
          (uploaded?.id ? `https://drive.google.com/file/d/${uploaded.id}/view` : null);
      }
    } catch (err) {
      if (err?.name === "AbortError") {
        item.status = "cancelled";
        item.error = null;
      } else {
        item.status = "error";
        item.error = err?.message || "Upload failed";
      }
    } finally {
      item.abortController = null;
      updateQueueItemRow(item);
      updateOverallProgress();
    }
  }

  function cancelAllUploads() {
    state.cancelBatchRequested = true;
    state.queue.forEach((item) => {
      if (item.abortController) {
        item.abortController.abort();
      }
    });
  }

  function retryFailedItems() {
    let count = 0;
    state.queue.forEach((item) => {
      if (item.status === "error" || item.status === "cancelled") {
        item.status = "queued";
        item.progress = 0;
        item.error = null;
        count++;
      }
    });
    if (count > 0) {
      renderQueue();
      startUploadBatch();
    }
  }

  function clearQueue() {
    if (state.isUploading) {
      state.queue = state.queue.filter((item) => item.status !== "done");
    } else {
      state.queue = [];
    }
    renderQueue();
  }

  // ==================== Rendering ====================
  function renderConnectionUi() {
    el.statusPill.className = "status-pill";

    if (state.connectionStatus === "connected") {
      el.statusPill.classList.add("status-connected");
      el.statusText.textContent = "Connected · No Sign-In";
      el.reconnectBtn.classList.add("hidden");
      el.setupBanner.classList.add("hidden");
    } else if (state.connectionStatus === "connecting") {
      el.statusPill.classList.add("status-connecting");
      el.statusText.textContent = "Connecting…";
      el.reconnectBtn.classList.add("hidden");
      el.setupBanner.classList.add("hidden");
    } else if (state.connectionStatus === "error") {
      el.statusPill.classList.add("status-error");
      el.statusText.textContent = "Connection Error";
      el.reconnectBtn.classList.remove("hidden");
      el.setupBanner.classList.remove("hidden");
      el.setupBannerText.textContent =
        state.connectionError ||
        "Could not reach the Apps Script Web App URL. Check Configuration.";
    } else {
      el.statusPill.classList.add("status-idle");
      el.statusText.textContent = "Not configured";
      el.reconnectBtn.classList.add("hidden");
      el.setupBanner.classList.remove("hidden");
      el.setupBannerText.innerHTML =
        "Deploy <code>google-apps-script.gs</code>, paste your Web App URL, or open a 1-click share link in Configuration.";
    }
  }

  function renderTargetBar() {
    const active = getActiveFolder();

    if (!active) {
      el.breadcrumbs.innerHTML = `<span class="breadcrumb-current">${
        state.connectionStatus === "connecting"
          ? "Connecting to shared Drive folder…"
          : "Not connected"
      }</span>`;

      el.targetFolderIdDisplay.classList.add("hidden");
      el.newFolderBtn.disabled = true;
      el.openInDriveLink.classList.add("hidden");
      el.refreshDriveBtn.disabled = true;
      el.explorerSearchInput.disabled = true;
      return;
    }

    el.breadcrumbs.innerHTML = state.folderStack
      .map((crumb, index) => {
        const isLast = index === state.folderStack.length - 1;
        if (isLast) {
          return `<span class="breadcrumb-current">${escapeHtml(crumb.name)}</span>`;
        }
        return `
          <button type="button" class="breadcrumb-btn" data-crumb-index="${index}">
            ${escapeHtml(crumb.name)}
          </button>
          <span class="breadcrumb-sep">/</span>
        `;
      })
      .join("");

    el.targetFolderIdDisplay.textContent = active.id;
    el.targetFolderIdDisplay.title = `Drive Folder ID: ${active.id}`;
    el.targetFolderIdDisplay.classList.remove("hidden");

    el.newFolderBtn.disabled = false;
    el.openInDriveLink.href = active.webViewLink;
    el.openInDriveLink.classList.remove("hidden");
    el.refreshDriveBtn.disabled = false;
    el.explorerSearchInput.disabled = false;
  }

  function renderQueue() {
    renderQueueControls();

    if (state.queue.length === 0) {
      el.queueList.innerHTML = `
        <div class="empty-state">
          <p>No files queued yet.</p>
          <span>Choose files or a folder above, or drag them anywhere into the upload zone.</span>
        </div>
      `;
      return;
    }

    el.queueList.innerHTML = state.queue.map(buildQueueItemHtml).join("");
  }

  function renderQueueControls() {
    if (state.queue.length === 0) {
      el.queueControls.classList.add("hidden");
      return;
    }

    el.queueControls.classList.remove("hidden");

    const totalFiles = state.queue.length;
    const totalBytes = state.queue.reduce((sum, i) => sum + (i.size || 0), 0);
    const topFolders = new Set(
      state.queue.filter((i) => i.folderSegments.length > 0).map((i) => i.folderSegments[0])
    );

    el.queueCountText.textContent = `${totalFiles} ${totalFiles === 1 ? "item" : "items"}`;
    el.queueSizeText.textContent = formatBytes(totalBytes);

    if (topFolders.size > 0) {
      el.queueFoldersBadge.textContent = `${topFolders.size} ${topFolders.size === 1 ? "folder" : "folders"}`;
      el.queueFoldersBadge.classList.remove("hidden");
    } else {
      el.queueFoldersBadge.classList.add("hidden");
    }

    const queuedCount = state.queue.filter((i) => i.status === "queued").length;
    const failedCount = state.queue.filter((i) => i.status === "error" || i.status === "cancelled").length;

    el.uploadAllBtn.disabled = state.isUploading || queuedCount === 0;
    el.uploadAllBtn.querySelector("span").textContent = state.isUploading
      ? "Uploading…"
      : queuedCount > 0
      ? `Upload ${queuedCount} to Drive`
      : "All Uploaded";

    el.cancelUploadBtn.classList.toggle("hidden", !state.isUploading);
    el.retryFailedBtn.classList.toggle("hidden", state.isUploading || failedCount === 0);
    el.clearQueueBtn.textContent = state.isUploading ? "Clear Done" : "Clear";

    updateOverallProgress();
  }

  function updateOverallProgress() {
    if (state.queue.length === 0) {
      el.overallProgressWrap.classList.add("hidden");
      return;
    }

    const hasActivity = state.isUploading || state.queue.some((i) => i.status !== "queued");
    el.overallProgressWrap.classList.toggle("hidden", !hasActivity);
    if (!hasActivity) return;

    const total = state.queue.length;
    const done = state.queue.filter((i) => i.status === "done").length;
    const failed = state.queue.filter((i) => i.status === "error").length;

    const totalWeight = state.queue.reduce((sum, i) => sum + Math.max(i.size, 1), 0);
    const completedWeight = state.queue.reduce((sum, i) => {
      if (i.status === "done") return sum + Math.max(i.size, 1);
      if (i.status === "uploading") return sum + (Math.max(i.size, 1) * i.progress) / 100;
      return sum;
    }, 0);

    const pct = totalWeight > 0 ? Math.min(100, Math.round((completedWeight / totalWeight) * 100)) : 0;

    el.overallPercentText.textContent = `${pct}%`;
    el.overallProgressBar.style.width = `${pct}%`;
    el.overallProgressBar.className = "progress-fill";

    if (!state.isUploading && done === total) {
      el.overallStatusText.textContent = `Completed ${done} of ${total}`;
      el.overallProgressBar.classList.add("done");
    } else if (!state.isUploading && failed > 0) {
      el.overallStatusText.textContent = `Completed ${done} of ${total} (${failed} failed)`;
      el.overallProgressBar.classList.add("error");
    } else {
      el.overallStatusText.textContent = `Uploading ${done} of ${total} completed…`;
    }
  }

  function getStatusBadgeHtml(item) {
    switch (item.status) {
      case "queued":
        return `<span class="badge badge-queued">Queued</span>`;
      case "uploading":
        return `<span class="badge badge-uploading">${item.progress >= 99 ? "Saving…" : `${item.progress}%`}</span>`;
      case "done":
        return `<span class="badge badge-done">Uploaded</span>`;
      case "error":
        return `<span class="badge badge-error">Failed</span>`;
      case "cancelled":
        return `<span class="badge badge-cancelled">Cancelled</span>`;
      default:
        return "";
    }
  }

  function buildQueueItemHtml(item) {
    const category = item.kind === "empty-folder" ? "folder" : getFileCategory(item.name, item.file?.type);
    const folderPath = item.folderSegments.length > 0 ? item.folderSegments.join("/") : "";
    const showProgress = item.status === "uploading" || item.status === "done";
    const fillClass = item.status === "done" ? "done" : item.status === "error" ? "error" : "";

    return `
      <div class="queue-item" data-queue-id="${item.id}">
        <div class="file-type-icon ${category}" aria-hidden="true">
          ${getCategoryIconSvg(category)}
        </div>
        <div class="queue-item-body">
          <div class="queue-item-top">
            <span class="queue-file-name" title="${escapeHtml(item.relativePath)}">${escapeHtml(item.name)}</span>
          </div>
          <div class="queue-item-meta">
            <span>${item.kind === "empty-folder" ? "Empty folder" : formatBytes(item.size)}</span>
            ${
              folderPath
                ? `<span class="path-chip" title="Target subfolder: ${escapeHtml(folderPath)}">📁 ${escapeHtml(folderPath)}</span>`
                : ""
            }
          </div>
          ${
            showProgress
              ? `
                <div class="queue-item-progress">
                  <div class="progress-track">
                    <div class="progress-fill ${fillClass}" style="width: ${item.progress}%"></div>
                  </div>
                </div>
              `
              : ""
          }
          ${item.error ? `<div class="queue-error-text">${escapeHtml(item.error)}</div>` : ""}
        </div>
        <div class="queue-item-actions">
          ${getStatusBadgeHtml(item)}
          ${
            item.driveLink
              ? `<a class="drive-row-link" href="${escapeHtml(item.driveLink)}" target="_blank" rel="noopener noreferrer" title="Open in Google Drive">
                  <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                    <polyline points="15 3 21 3 21 9"></polyline>
                    <line x1="10" y1="14" x2="21" y2="3"></line>
                  </svg>
                </a>`
              : ""
          }
          <button
            type="button"
            class="btn btn-ghost btn-icon"
            data-remove-id="${item.id}"
            title="${item.status === "uploading" ? "Cancel upload" : "Remove from queue"}"
          >
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
      </div>
    `;
  }

  function updateQueueItemRow(item) {
    const existing = el.queueList.querySelector(`[data-queue-id="${item.id}"]`);
    if (!existing) return;
    const temp = document.createElement("div");
    temp.innerHTML = buildQueueItemHtml(item).trim();
    existing.replaceWith(temp.firstElementChild);
  }

  function renderDriveExplorer() {
    const active = getActiveFolder();

    if (state.isLoadingDrive) {
      el.explorerCountText.textContent = "Loading folder contents…";
      el.driveFileList.innerHTML = `
        <div class="empty-state">
          <div class="spinner"></div>
          <p>Loading from Google Drive…</p>
        </div>
      `;
      return;
    }

    if (state.connectionStatus !== "connected" || !active) {
      el.explorerCountText.textContent =
        state.connectionStatus === "error"
          ? "Could not connect to Drive bridge"
          : "Configure Web App URL to view files";

      el.driveFileList.innerHTML = `
        <div class="empty-state">
          <p>${state.connectionStatus === "error" ? "Connection failed" : "Drive bridge not configured"}</p>
          <span>${
            state.connectionStatus === "error"
              ? escapeHtml(state.connectionError)
              : "Click <strong>Configuration</strong> to generate a script, paste a Web App URL, or import a share link."
          }</span>
        </div>
      `;
      return;
    }

    const query = (el.explorerSearchInput.value || "").trim().toLowerCase();
    const filtered = query
      ? state.driveItems.filter((item) => item.name.toLowerCase().includes(query))
      : state.driveItems;

    const folderCount = state.driveItems.filter((i) => i.mimeType === FOLDER_MIME).length;
    const fileCount = state.driveItems.length - folderCount;
    el.explorerCountText.textContent = `${folderCount} ${folderCount === 1 ? "folder" : "folders"}, ${fileCount} ${
      fileCount === 1 ? "file" : "files"
    }`;

    if (filtered.length === 0) {
      el.driveFileList.innerHTML = `
        <div class="empty-state">
          <p>${query ? "No matching items" : "This Drive folder is empty"}</p>
          <span>${
            query
              ? "Try a different search term."
              : "Drop files or folders on the left to upload them right here."
          }</span>
        </div>
      `;
      return;
    }

    el.driveFileList.innerHTML = filtered
      .map((item) => {
        const isFolder = item.mimeType === FOLDER_MIME;
        const category = getFileCategory(item.name, item.mimeType);
        const metaParts = [];
        if (isFolder) {
          metaParts.push("Folder — click to open");
        } else if (item.size) {
          metaParts.push(formatBytes(item.size));
        }
        const dateStr = formatDate(item.modifiedTime);
        if (dateStr) metaParts.push(dateStr);

        return `
          <div
            class="drive-row ${isFolder ? "is-folder" : ""}"
            ${isFolder ? `data-open-folder-id="${escapeHtml(item.id)}"` : ""}
          >
            <div class="file-type-icon ${category}" aria-hidden="true">
              ${getCategoryIconSvg(category)}
            </div>
            <div class="drive-row-info">
              <div class="drive-row-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</div>
              <div class="drive-row-meta">${escapeHtml(metaParts.join(" · "))}</div>
            </div>
            ${
              item.webViewLink
                ? `<a
                    class="drive-row-link"
                    href="${escapeHtml(item.webViewLink)}"
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Open in Google Drive"
                    data-stop-prop="true"
                  >
                    <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                      <polyline points="15 3 21 3 21 9"></polyline>
                      <line x1="10" y1="14" x2="21" y2="3"></line>
                    </svg>
                  </a>`
                : ""
            }
          </div>
        `;
      })
      .join("");
  }

  // ==================== Script & Guide Generator ====================
  let generatedData = {
    folderId: "",
    uploadKey: "",
    scriptCode: "",
    readmeText: "",
  };

  function copyToClipboard(text, successMsg) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(
        () => showToast(successMsg, "success", 3000),
        () => fallbackCopy(text, successMsg)
      );
    } else {
      fallbackCopy(text, successMsg);
    }
  }

  function fallbackCopy(text, successMsg) {
    try {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.left = "-9999px";
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
      showToast(successMsg, "success", 3000);
    } catch {
      showToast("Could not copy automatically. Please copy manually.", "error");
    }
  }

  function downloadTextFile(filename, content, mimeType = "text/plain") {
    try {
      const blob = new Blob([content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast(`Downloaded ${filename}`, "success", 3000);
    } catch {
      showToast("Download failed. Please copy the text instead.", "error");
    }
  }

  function buildAppsScriptSource(folderId, uploadKey = "") {
    return `/**
 * =====================================================================
 * DriveDrop — Google Drive Upload Bridge (Google Apps Script)
 * Target Folder ID: ${folderId}
 * =====================================================================
 * Supports files of ANY size (including multi-GB files!) via Google
 * Drive Resumable Uploads with automatic chunked fallback.
 */

// Your target Google Drive Folder ID:
const ROOT_FOLDER_ID = "${folderId}";

// Optional upload passcode:
const UPLOAD_KEY = "${uploadKey.replace(/"/g, '\\"')}";

/**
 * STEP 1: Click "Run" on this function once in the Apps Script editor
 * to grant the required Google Drive & network permissions!
 */
function setupAndAuthorize() {
  const root = DriveApp.getFolderById(getRootFolderId_());
  UrlFetchApp.fetch("https://www.googleapis.com/drive/v3/about?fields=user", {
    headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true,
  });
  Logger.log("✅ Success! Target folder: " + root.getName());
}

// Alias for backwards compatibility
function authorizeScript() {
  setupAndAuthorize();
}

function getRootFolderId_() {
  const raw = String(ROOT_FOLDER_ID || "").trim();
  const match = raw.match(/\\/folders\\/([a-zA-Z0-9_-]+)/) || raw.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return match ? match[1] : raw;
}

function verifyKey_(providedKey) {
  if (UPLOAD_KEY && String(providedKey || "") !== UPLOAD_KEY) {
    throw new Error("Invalid upload passcode.");
  }
}

function jsonResponse_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function getHeaderCaseInsensitive_(headers, targetName) {
  if (!headers) return "";
  const lower = targetName.toLowerCase();
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === lower) {
      const val = headers[keys[i]];
      return Array.isArray(val) ? String(val[0] || "") : String(val || "");
    }
  }
  return "";
}

function getAuthorizedFolder_(folderId) {
  const rootId = getRootFolderId_();
  const targetId = folderId ? String(folderId).trim() : rootId;
  const target = DriveApp.getFolderById(targetId);

  if (target.getId() === rootId) return target;

  const visited = {};
  const queue = [target];
  while (queue.length > 0) {
    const current = queue.shift();
    const id = current.getId();
    if (visited[id]) continue;
    visited[id] = true;
    const parents = current.getParents();
    while (parents.hasNext()) {
      const parent = parents.next();
      if (parent.getId() === rootId) return target;
      queue.push(parent);
    }
  }
  throw new Error("Access denied: folder outside destination.");
}

function ensureFolderPath_(parentFolder, segments) {
  if (!segments || segments.length === 0) return parentFolder;
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    let current = parentFolder;
    for (let i = 0; i < segments.length; i++) {
      const name = String(segments[i] || "").trim();
      if (!name) continue;
      const existing = current.getFoldersByName(name);
      if (existing.hasNext()) {
        current = existing.next();
      } else {
        current = current.createFolder(name);
      }
    }
    return current;
  } finally {
    lock.releaseLock();
  }
}

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    verifyKey_(params.key);
    const action = params.action || "info";

    if (action === "info") {
      const root = DriveApp.getFolderById(getRootFolderId_());
      return jsonResponse_({
        ok: true,
        folder: { id: root.getId(), name: root.getName(), webViewLink: root.getUrl() },
      });
    }

    if (action === "list") {
      const folder = getAuthorizedFolder_(params.folderId);
      const items = [];
      const subFolders = folder.getFolders();
      while (subFolders.hasNext()) {
        const sub = subFolders.next();
        items.push({
          id: sub.getId(),
          name: sub.getName(),
          mimeType: "application/vnd.google-apps.folder",
          size: 0,
          modifiedTime: sub.getLastUpdated().toISOString(),
          webViewLink: sub.getUrl(),
        });
      }
      const files = folder.getFiles();
      while (files.hasNext()) {
        const f = files.next();
        items.push({
          id: f.getId(),
          name: f.getName(),
          mimeType: f.getMimeType() || "application/octet-stream",
          size: f.getSize(),
          modifiedTime: f.getLastUpdated().toISOString(),
          webViewLink: f.getUrl(),
        });
      }
      items.sort(function (a, b) {
        const aFold = a.mimeType === "application/vnd.google-apps.folder";
        const bFold = b.mimeType === "application/vnd.google-apps.folder";
        if (aFold !== bFold) return aFold ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      return jsonResponse_({
        ok: true,
        folder: { id: folder.getId(), name: folder.getName(), webViewLink: folder.getUrl() },
        files: items,
      });
    }
    throw new Error("Unknown action: " + action);
  } catch (err) {
    return jsonResponse_({ ok: false, error: err && err.message ? err.message : String(err) });
  }
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) throw new Error("Empty body.");
    const data = JSON.parse(e.postData.contents);
    verifyKey_(data.key);
    const action = data.action || "upload";

    if (action === "uploadChunk") {
      const uploadUrl = String(data.uploadUrl || "").trim();
      const mimeType = data.mimeType || "application/octet-stream";
      const start = Number(data.start);
      const end = Number(data.end);
      const totalSize = Number(data.totalSize);
      const bytes = data.base64Data ? Utilities.base64Decode(data.base64Data) : [];

      const res = UrlFetchApp.fetch(uploadUrl, {
        method: "put",
        contentType: mimeType,
        headers: { "Content-Range": "bytes " + start + "-" + end + "/" + totalSize },
        payload: bytes,
        muteHttpExceptions: true,
      });

      const code = res.getResponseCode();
      if (code === 308) {
        return jsonResponse_({
          ok: true,
          done: false,
          status: 308,
          range: getHeaderCaseInsensitive_(res.getAllHeaders(), "Range"),
        });
      }
      if (code === 200 || code === 201) {
        const created = JSON.parse(res.getContentText() || "{}");
        return jsonResponse_({
          ok: true,
          done: true,
          id: created.id || "",
          name: created.name || "",
          size: Number(created.size || totalSize),
          webViewLink: created.webViewLink || (created.id ? "https://drive.google.com/file/d/" + created.id + "/view" : ""),
        });
      }
      throw new Error("Chunk failed (" + code + "): " + res.getContentText().slice(0, 200));
    }

    const parentFolder = getAuthorizedFolder_(data.parentId);

    if (action === "createFolder") {
      const name = String(data.name || "").trim();
      if (!name) throw new Error("Folder name is required.");
      const created = ensureFolderPath_(parentFolder, [name]);
      return jsonResponse_({
        ok: true,
        folder: { id: created.getId(), name: created.getName(), mimeType: "application/vnd.google-apps.folder", webViewLink: created.getUrl() },
      });
    }

    if (action === "ensureFolder") {
      const segments = Array.isArray(data.folderSegments) ? data.folderSegments : [];
      const target = ensureFolderPath_(parentFolder, segments);
      return jsonResponse_({
        ok: true,
        folder: { id: target.getId(), name: target.getName(), webViewLink: target.getUrl() },
      });
    }

    if (action === "initResumableUpload") {
      const fileName = String(data.fileName || "").trim();
      const mimeType = data.mimeType || "application/octet-stream";
      const fileSize = Number(data.fileSize || 0);
      const segments = Array.isArray(data.folderSegments) ? data.folderSegments : [];
      const targetFolder = ensureFolderPath_(parentFolder, segments);

      const headers = {
        Authorization: "Bearer " + ScriptApp.getOAuthToken(),
        "X-Upload-Content-Type": mimeType,
        "X-Upload-Content-Length": String(fileSize),
      };
      if (data.origin) headers.Origin = String(data.origin).trim();

      const initRes = UrlFetchApp.fetch(
        "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,size,webViewLink",
        {
          method: "post",
          contentType: "application/json; charset=UTF-8",
          headers: headers,
          payload: JSON.stringify({ name: fileName, parents: [targetFolder.getId()] }),
          muteHttpExceptions: true,
        }
      );

      const code = initRes.getResponseCode();
      if (code < 200 || code >= 300) {
        throw new Error("Resumable init failed (" + code + "): " + initRes.getContentText().slice(0, 200));
      }
      const uploadUrl = getHeaderCaseInsensitive_(initRes.getAllHeaders(), "Location");
      return jsonResponse_({ ok: true, uploadUrl: uploadUrl, folderId: targetFolder.getId() });
    }

    if (action === "upload") {
      const fileName = String(data.fileName || "").trim();
      const mimeType = data.mimeType || "application/octet-stream";
      const segments = Array.isArray(data.folderSegments) ? data.folderSegments : [];
      const targetFolder = ensureFolderPath_(parentFolder, segments);

      const bytes = data.base64Data ? Utilities.base64Decode(data.base64Data) : [];
      const blob = Utilities.newBlob(bytes, mimeType, fileName);
      const createdFile = targetFolder.createFile(blob);

      return jsonResponse_({
        ok: true,
        id: createdFile.getId(),
        name: createdFile.getName(),
        size: createdFile.getSize(),
        webViewLink: createdFile.getUrl(),
      });
    }

    throw new Error("Unknown action: " + action);
  } catch (err) {
    return jsonResponse_({ ok: false, error: err && err.message ? err.message : String(err) });
  }
}`;
  }

  function buildSetupGuideHtml(folderId, uploadKey = "") {
    const safeFolderId = escapeHtml(folderId);
    const safeFolderUrl = `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`;
    const safeKeyHtml = uploadKey
      ? `Active (<code>${escapeHtml(uploadKey)}</code>)`
      : "None (Public uploads)";

    return `
      <h1>DriveDrop Setup Guide for Google Drive</h1>
      <p>
        This setup connects your Google Drive folder directly to DriveDrop so anyone can upload
        files and nested folders <strong>without signing in to Google/Gmail</strong>.
      </p>
      <ul>
        <li><strong>Destination Folder ID:</strong> <code>${safeFolderId}</code></li>
        <li><strong>Destination Folder URL:</strong> <a href="${safeFolderUrl}" target="_blank" rel="noopener noreferrer">${safeFolderUrl}</a></li>
        <li><strong>Passcode Protection:</strong> ${safeKeyHtml}</li>
      </ul>
      <hr />
      <h2>4-Step Quick Deployment (Takes 1 Minute)</h2>
      <h3>Step 1: Open Google Apps Script</h3>
      <p>
        Open a fresh project in your browser:
        <a href="https://script.google.com/create" target="_blank" rel="noopener noreferrer">https://script.google.com/create</a>
        <em>(Make sure you are signed into the Google account that owns or can edit this Drive folder.)</em>
      </p>
      <h3>Step 2: Paste the Generated Code</h3>
      <ol>
        <li>Select all default code in the editor and delete it.</li>
        <li>Paste the contents of <code>google-apps-script.gs</code> (or click <strong>Copy Script Code</strong> from DriveDrop).</li>
        <li>Press <strong>Ctrl+S</strong> (or click the disk icon) to save.</li>
      </ol>
      <h3>Step 3: Deploy as a Web App</h3>
      <ol>
        <li>Click <strong>Deploy → New deployment</strong>.</li>
        <li>Click the gear icon ⚙️ next to <em>Select type</em> → choose <strong>Web app</strong>.</li>
        <li>Fill in the deployment details:
          <ul>
            <li><strong>Execute as:</strong> <code>Me</code></li>
            <li><strong>Who has access:</strong> <code>Anyone</code></li>
          </ul>
        </li>
        <li>Click <strong>Deploy</strong>.</li>
      </ol>
      <h3>Step 4: Authorize &amp; Copy Web App URL</h3>
      <ol>
        <li>Click <strong>Authorize access</strong> when prompted.</li>
        <li>Choose your Google account → click <strong>Advanced</strong> → <strong>Go to project (unsafe)</strong> → <strong>Allow</strong>.</li>
        <li>Copy the generated <strong>Web app URL</strong> (<code>.../exec</code> URL).</li>
      </ol>
      <hr />
      <h2>Step 5: Connect in DriveDrop</h2>
      <ol>
        <li>Return to your DriveDrop website.</li>
        <li>Go to <strong>Configuration</strong> → <strong>2. Web App URL</strong>.</li>
        <li>Paste your Web App URL and click <strong>Save &amp; Connect</strong>.</li>
      </ol>
      <p>
        You are all set! Visitors can now drag &amp; drop files and nested folders (including multi-GB files)
        directly into your Google Drive folder with no Google sign-in.
      </p>
    `;
  }

  function handleGenerateClick() {
    const rawInput = (el.genFolderUrlInput.value || "").trim();
    if (!rawInput) {
      showToast("Please enter your Google Drive folder URL or Folder ID.", "error", 4000);
      el.genFolderUrlInput.focus();
      return;
    }

    const folderId = window.DriveBridgeClient.extractFolderId(rawInput);
    if (!folderId || folderId.length < 5) {
      showToast("Could not extract a valid Google Drive Folder ID from that input.", "error", 5000);
      el.genFolderUrlInput.focus();
      return;
    }

    const uploadKey = (el.genUploadKeyInput.value || "").trim();
    const scriptCode = buildAppsScriptSource(folderId, uploadKey);
    const readmeHtml = buildSetupGuideHtml(folderId, uploadKey);

    generatedData = {
      folderId,
      uploadKey,
      scriptCode,
    };

    el.genDetectedFolderId.textContent = folderId;
    el.genScriptCodePreview.textContent = scriptCode;
    el.genReadmePreview.innerHTML = readmeHtml;
    el.genOutputSection.classList.remove("hidden");

    showToast(`Generated script and guide for folder: ${folderId}`, "success", 3500);
  }

  // ==================== Shareable Config Links ====================
  function encodeConfigToken(config) {
    const payload = {
      scriptUrl: window.DriveBridgeClient.sanitizeUrl(config.scriptUrl || ""),
      maxConcurrent: Math.min(3, Math.max(1, Number(config.maxConcurrent) || 2)),
    };
    const key = String(config.uploadKey || "").trim();
    if (key) payload.uploadKey = key;

    const json = JSON.stringify(payload);
    const bytes = new TextEncoder().encode(json);
    let binary = "";
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function decodeConfigToken(rawInput) {
    const trimmed = String(rawInput || "").trim();
    if (!trimmed) {
      return { valid: false, message: "Please paste a shareable configuration link or token." };
    }

    let token = trimmed;
    try {
      if (/^https?:\/\//i.test(trimmed) || trimmed.includes("config=")) {
        const url = new URL(trimmed, window.location.href);
        const queryToken = url.searchParams.get("config");
        const hashParams = new URLSearchParams(url.hash.replace(/^#/, ""));
        const hashToken = hashParams.get("config");
        token = queryToken || hashToken || "";
      }
    } catch {
      const match = trimmed.match(/[?&#]config=([^&#]+)/i);
      if (match) token = decodeURIComponent(match[1]);
    }

    if (!token) {
      return { valid: false, message: "No configuration token found in that link." };
    }

    try {
      let base64 = token.replace(/-/g, "+").replace(/_/g, "/");
      while (base64.length % 4 !== 0) base64 += "=";
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const json = new TextDecoder().decode(bytes);
      const parsed = JSON.parse(json);

      const urlCheck = window.DriveBridgeClient.validateScriptUrl(parsed?.scriptUrl || "");
      if (!urlCheck.valid) {
        return { valid: false, message: urlCheck.message };
      }

      return {
        valid: true,
        config: {
          scriptUrl: urlCheck.value,
          uploadKey: String(parsed?.uploadKey || "").trim(),
          maxConcurrent: Math.min(3, Math.max(1, Number(parsed?.maxConcurrent) || 2)),
        },
      };
    } catch {
      return { valid: false, message: "Invalid or corrupted configuration link." };
    }
  }

  function buildShareableConfigUrl(includePasscode = false) {
    const token = encodeConfigToken({
      scriptUrl: state.settings.scriptUrl,
      uploadKey: includePasscode ? state.settings.uploadKey : "",
      maxConcurrent: state.settings.maxConcurrent,
    });
    const baseUrl = new URL(window.location.href);
    baseUrl.search = "";
    baseUrl.hash = "";
    baseUrl.searchParams.set("config", token);
    return baseUrl.toString();
  }

  function renderShareTabState() {
    if (!isConfigured()) {
      el.shareLinkReadyWrap.classList.add("hidden");
      el.shareLinkEmptyHint.classList.remove("hidden");
      el.exportShareLinkInput.value = "";
      return;
    }

    el.shareLinkReadyWrap.classList.remove("hidden");
    el.shareLinkEmptyHint.classList.add("hidden");
    const hasKey = Boolean(state.settings.uploadKey);
    el.shareIncludeKeyCheckbox.disabled = !hasKey;
    if (!hasKey) el.shareIncludeKeyCheckbox.checked = false;

    el.exportShareLinkInput.value = buildShareableConfigUrl(
      hasKey && el.shareIncludeKeyCheckbox.checked
    );
  }

  async function handleImportShareLink() {
    const decoded = decodeConfigToken(el.importShareLinkInput.value);
    if (!decoded.valid) {
      showToast(decoded.message, "error", 5000);
      el.importShareLinkInput.focus();
      return;
    }

    saveSettings(decoded.config);
    el.importShareLinkInput.value = "";
    closeConfigModal();
    showToast("Configuration imported! Connecting to Google Drive…", "success");
    await connectToDrive();
  }

  function importConfigFromUrlOnLoad() {
    const searchParams = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const rawToken = searchParams.get("config") || hashParams.get("config");
    if (!rawToken) return false;

    const decoded = decodeConfigToken(rawToken);
    if (decoded.valid) {
      saveSettings(decoded.config);
      showToast("Configuration loaded from link! Connecting…", "info", 3500);
    } else {
      showToast(decoded.message || "Invalid configuration link.", "error", 5000);
    }

    // Clean the ?config= parameter from the address bar
    try {
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete("config");
      if (hashParams.has("config")) {
        hashParams.delete("config");
        const nextHash = hashParams.toString();
        cleanUrl.hash = nextHash ? `#${nextHash}` : "";
      }
      window.history.replaceState({}, document.title, cleanUrl.toString());
    } catch {
      // Ignore history errors on file:// or restricted origins
    }

    return decoded.valid;
  }

  function switchConfigTab(tabName) {
    const tabs = [
      { key: "generator", btn: el.tabBtnGenerator, panel: el.tabContentGenerator, focusEl: el.genFolderUrlInput },
      { key: "connection", btn: el.tabBtnConnection, panel: el.tabContentConnection, focusEl: el.scriptUrlInput },
      { key: "share", btn: el.tabBtnShare, panel: el.tabContentShare, focusEl: el.importShareLinkInput },
    ];

    tabs.forEach(({ key, btn, panel }) => {
      const isActive = key === tabName;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-selected", String(isActive));
      panel.classList.toggle("hidden", !isActive);
    });

    if (tabName === "share") {
      renderShareTabState();
    }

    const activeTab = tabs.find((t) => t.key === tabName);
    if (activeTab && activeTab.focusEl) {
      activeTab.focusEl.focus();
    }
  }

  // ==================== Modals ====================
  function openConfigModal(preferredTab = "generator") {
    el.scriptUrlInput.value = state.settings.scriptUrl;
    el.uploadKeyInput.value = state.settings.uploadKey;
    el.concurrencyInput.value = String(state.settings.maxConcurrent);
    renderShareTabState();

    switchConfigTab(preferredTab);
    el.configModal.classList.remove("hidden");
  }

  function closeConfigModal() {
    el.configModal.classList.add("hidden");
  }

  async function handleConfigSubmit(event) {
    event.preventDefault();
    const check = window.DriveBridgeClient.validateScriptUrl(el.scriptUrlInput.value);
    if (!check.valid) {
      showToast(check.message, "error", 6500);
      el.scriptUrlInput.focus();
      return;
    }

    const uploadKey = el.uploadKeyInput.value.trim();
    const maxConcurrent = Number(el.concurrencyInput.value) || 2;

    saveSettings({
      scriptUrl: check.value,
      uploadKey,
      maxConcurrent,
    });

    closeConfigModal();
    await connectToDrive();
  }

  function openNewFolderModal() {
    const active = getActiveFolder();
    if (!active || state.connectionStatus !== "connected") return;
    el.newFolderParentHint.textContent = `Inside "${active.name}"`;
    el.newFolderNameInput.value = "";
    el.newFolderModal.classList.remove("hidden");
    el.newFolderNameInput.focus();
  }

  function closeNewFolderModal() {
    el.newFolderModal.classList.add("hidden");
  }

  async function handleNewFolderSubmit(event) {
    event.preventDefault();
    const active = getActiveFolder();
    const name = el.newFolderNameInput.value.trim();
    if (!active || !name) return;

    try {
      el.submitNewFolderBtn.disabled = true;
      el.submitNewFolderBtn.textContent = "Creating…";
      await bridge.createFolder(name, active.id);
      closeNewFolderModal();
      showToast(`Created folder "${name}"`, "success");
      await loadCurrentDriveFolder();
    } catch (err) {
      console.error(err);
      showToast(err.message || "Could not create folder.", "error");
    } finally {
      el.submitNewFolderBtn.disabled = false;
      el.submitNewFolderBtn.textContent = "Create Folder";
    }
  }

  // ==================== Event Bindings ====================
  function bindEvents() {
    el.reconnectBtn.addEventListener("click", () => connectToDrive());
    el.openConfigBtn.addEventListener("click", () =>
      openConfigModal(isConfigured() ? "connection" : "generator")
    );
    el.bannerOpenConfigBtn.addEventListener("click", () =>
      openConfigModal(state.connectionStatus === "error" ? "connection" : "generator")
    );
    el.bannerOpenUrlBtn.addEventListener("click", () => openConfigModal("connection"));

    // Tab switcher
    el.tabBtnGenerator.addEventListener("click", () => switchConfigTab("generator"));
    el.tabBtnConnection.addEventListener("click", () => switchConfigTab("connection"));
    el.tabBtnShare.addEventListener("click", () => switchConfigTab("share"));

    // Share link actions
    el.importShareLinkBtn.addEventListener("click", handleImportShareLink);
    el.importShareLinkInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        handleImportShareLink();
      }
    });
    el.shareIncludeKeyCheckbox.addEventListener("change", renderShareTabState);
    el.copyShareLinkBtn.addEventListener("click", () => {
      if (el.exportShareLinkInput.value) {
        copyToClipboard(el.exportShareLinkInput.value, "Shareable configuration link copied!");
      }
    });

    // Generator actions
    el.genGenerateBtn.addEventListener("click", handleGenerateClick);
    el.genFolderUrlInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        handleGenerateClick();
      }
    });

    el.genCopyScriptBtn.addEventListener("click", () => {
      if (!generatedData.scriptCode) handleGenerateClick();
      if (generatedData.scriptCode) {
        copyToClipboard(generatedData.scriptCode, "Script code copied to clipboard!");
      }
    });

    el.genDownloadScriptBtn.addEventListener("click", () => {
      if (!generatedData.scriptCode) handleGenerateClick();
      if (generatedData.scriptCode) {
        downloadTextFile("google-apps-script.gs", generatedData.scriptCode, "application/javascript");
      }
    });

    el.genGoToConnectBtn.addEventListener("click", () => switchConfigTab("connection"));

    // Configuration modal
    el.closeConfigBtn.addEventListener("click", closeConfigModal);
    el.cancelConfigBtn.addEventListener("click", closeConfigModal);
    el.configForm.addEventListener("submit", handleConfigSubmit);
    el.configModal.addEventListener("click", (e) => {
      if (e.target === el.configModal) closeConfigModal();
    });

    // New folder modal
    el.newFolderBtn.addEventListener("click", openNewFolderModal);
    el.closeNewFolderBtn.addEventListener("click", closeNewFolderModal);
    el.cancelNewFolderBtn.addEventListener("click", closeNewFolderModal);
    el.newFolderForm.addEventListener("submit", handleNewFolderSubmit);
    el.newFolderModal.addEventListener("click", (e) => {
      if (e.target === el.newFolderModal) closeNewFolderModal();
    });

    // Escape key closes modals
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeConfigModal();
        closeNewFolderModal();
      }
    });

    // File & Folder pickers
    el.selectFilesBtn.addEventListener("click", () => el.fileInput.click());
    el.selectFolderBtn.addEventListener("click", () => el.folderInput.click());

    // Clicking anywhere in the drop zone (outside child buttons/links) triggers file picker
    el.dropZone.addEventListener("click", (e) => {
      if (e.target.closest("button") || e.target.closest("input") || e.target.closest("a")) return;
      el.fileInput.click();
    });

    el.dropZone.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        if (e.target === el.dropZone) {
          e.preventDefault();
          el.fileInput.click();
        }
      }
    });

    el.fileInput.addEventListener("change", (e) => {
      handleFileListSelection(e.target.files, false);
      e.target.value = "";
    });

    el.folderInput.addEventListener("change", (e) => {
      handleFileListSelection(e.target.files, true);
      e.target.value = "";
    });

    // Drag and Drop
    let dragCounter = 0;

    el.dropZone.addEventListener("dragenter", (e) => {
      e.preventDefault();
      dragCounter++;
      el.dropZone.classList.add("drag-over");
    });

    el.dropZone.addEventListener("dragover", (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    });

    el.dropZone.addEventListener("dragleave", (e) => {
      e.preventDefault();
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0) {
        el.dropZone.classList.remove("drag-over");
      }
    });

    el.dropZone.addEventListener("drop", (e) => {
      dragCounter = 0;
      handleDrop(e);
    });

    window.addEventListener("dragover", (e) => e.preventDefault());
    window.addEventListener("drop", (e) => {
      if (!el.dropZone.contains(e.target)) {
        e.preventDefault();
      }
    });

    // Queue actions
    el.uploadAllBtn.addEventListener("click", startUploadBatch);
    el.cancelUploadBtn.addEventListener("click", cancelAllUploads);
    el.retryFailedBtn.addEventListener("click", retryFailedItems);
    el.clearQueueBtn.addEventListener("click", clearQueue);

    el.queueList.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-remove-id]");
      if (!btn) return;
      const id = Number(btn.dataset.removeId);
      removeQueueItem(id);
    });

    // Breadcrumb navigation
    el.breadcrumbs.addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-crumb-index]");
      if (!btn) return;
      const idx = Number(btn.dataset.crumbIndex);
      if (Number.isInteger(idx) && idx >= 0 && idx < state.folderStack.length - 1) {
        state.folderStack = state.folderStack.slice(0, idx + 1);
        el.explorerSearchInput.value = "";
        renderTargetBar();
        await loadCurrentDriveFolder();
      }
    });

    // Drive explorer interactions
    el.refreshDriveBtn.addEventListener("click", loadCurrentDriveFolder);
    el.explorerSearchInput.addEventListener("input", renderDriveExplorer);

    el.driveFileList.addEventListener("click", async (e) => {
      if (e.target.closest("[data-stop-prop]")) return;
      const row = e.target.closest("[data-open-folder-id]");
      if (!row) return;

      const folderId = row.dataset.openFolderId;
      const folder = state.driveItems.find((i) => i.id === folderId);
      if (!folder) return;

      state.folderStack.push({
        id: folder.id,
        name: folder.name,
        webViewLink: folder.webViewLink || `https://drive.google.com/drive/folders/${folder.id}`,
      });
      el.explorerSearchInput.value = "";
      renderTargetBar();
      await loadCurrentDriveFolder();
    });
  }

  // ==================== Init ====================
  function init() {
    bridge.configure(state.settings);
    bindEvents();
    importConfigFromUrlOnLoad();
    renderConnectionUi();
    renderTargetBar();
    renderQueue();
    renderDriveExplorer();

    if (isConfigured()) {
      connectToDrive({ silentSuccess: true });
    }
  }

  init();
})();
