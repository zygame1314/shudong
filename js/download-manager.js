(function () {
    'use strict';

    const TaskStatus = {
        PENDING: 'pending',
        DOWNLOADING: 'downloading',
        PAUSED: 'paused',
        PACKING: 'packing',
        COMPLETED: 'completed',
        ERROR: 'error',
        CANCELLED: 'cancelled'
    };

    const CONFIG = {
        MAX_CONCURRENT: 3,
        SPEED_UPDATE_INTERVAL: 450
    };

    class DownloadTask {
        constructor(id, files, options = {}) {
            this.id = id;
            this.files = files;
            this.options = options;
            this.status = TaskStatus.PENDING;
            this.progress = 0;
            this.downloadedBytes = 0;
            this.totalBytes = files.reduce((sum, f) => sum + (f.size || 0), 0);
            this.speed = 0;
            this.error = null;
            this.abortController = null;
            this.fileData = new Map();
            this.createdAt = Date.now();
            this.name = options.name || this._generateName();
        }
        _generateName() {
            if (this.files.length === 1) {
                return this.files[0].filename;
            }
            return `批量打包 (${this.files.length} 个文件)`;
        }
    }

    class DownloadManager {
        constructor() {
            this.tasks = new Map();
            this.taskIdCounter = 0;
            this.activeDownloads = 0;
            this.eventListeners = new Map();
        }

        addTask(files, options = {}) {
            const taskId = `task_${++this.taskIdCounter}_${Date.now()}`;
            const task = new DownloadTask(taskId, files, options);
            this.tasks.set(taskId, task);
            this._emit('taskAdded', { task });
            if (options.autoStart !== false) {
                this._processQueue();
            }
            return taskId;
        }

        pauseTask(taskId) {
            const task = this.tasks.get(taskId);
            if (!task) return false;
            if (task.status === TaskStatus.DOWNLOADING) {
                if (task.abortController) task.abortController.abort();
                task.status = TaskStatus.PAUSED;
                this.activeDownloads = Math.max(0, this.activeDownloads - 1);
                this._emit('taskPaused', { task });
                this._processQueue();
                return true;
            }
            return false;
        }

        resumeTask(taskId) {
            const task = this.tasks.get(taskId);
            if (!task) return false;
            if (task.status === TaskStatus.PAUSED) {
                task.status = TaskStatus.PENDING;
                this._emit('taskResumed', { task });
                this._processQueue();
                return true;
            }
            return false;
        }

        cancelTask(taskId) {
            const task = this.tasks.get(taskId);
            if (!task) return false;
            if (task.abortController) task.abortController.abort();
            if (task.status === TaskStatus.DOWNLOADING) {
                this.activeDownloads = Math.max(0, this.activeDownloads - 1);
            }
            task.status = TaskStatus.CANCELLED;
            task.fileData.clear();
            this._emit('taskCancelled', { task });
            setTimeout(() => {
                this.tasks.delete(taskId);
                this._emit('taskRemoved', { taskId });
            }, 300);
            this._processQueue();
            return true;
        }

        getTasks() {
            return Array.from(this.tasks.values());
        }

        getActiveCount() {
            return Array.from(this.tasks.values()).filter(
                t => t.status === TaskStatus.DOWNLOADING ||
                    t.status === TaskStatus.PENDING ||
                    t.status === TaskStatus.PACKING
            ).length;
        }

        on(event, callback) {
            if (!this.eventListeners.has(event)) this.eventListeners.set(event, []);
            this.eventListeners.get(event).push(callback);
        }

        off(event, callback) {
            const listeners = this.eventListeners.get(event);
            if (!listeners) return;
            const idx = listeners.indexOf(callback);
            if (idx > -1) listeners.splice(idx, 1);
        }

        _emit(event, data) {
            const listeners = this.eventListeners.get(event);
            if (!listeners) return;
            listeners.forEach(cb => {
                try { cb(data); } catch (e) { console.error('DownloadManager listener error:', e); }
            });
        }

        _processQueue() {
            while (this.activeDownloads < CONFIG.MAX_CONCURRENT) {
                const pending = Array.from(this.tasks.values()).find(t => t.status === TaskStatus.PENDING);
                if (!pending) break;
                this.activeDownloads++;
                this._startDownload(pending);
            }
        }

        async _startDownload(task) {
            task.status = TaskStatus.DOWNLOADING;
            task.abortController = new AbortController();
            this._emit('taskStarted', { task });

            try {
                const isSingle = task.files.length === 1;
                const downloadedFiles = [];
                task._lastSpeedTime = Date.now();
                task._lastSpeedBytes = this._calcTotalDownloaded(task);

                for (let i = 0; i < task.files.length; i++) {
                    if (task.status === TaskStatus.PAUSED || task.status === TaskStatus.CANCELLED) return;
                    const file = task.files[i];
                    const blob = await this._downloadFile(task, file, i);
                    if (blob) {
                        downloadedFiles.push({
                            filename: file.filename,
                            relativePath: file.relativePath || file.filename,
                            data: blob
                        });
                    }
                }

                if (task.status === TaskStatus.PAUSED || task.status === TaskStatus.CANCELLED) return;

                if (isSingle && downloadedFiles.length === 1) {
                    this._triggerBrowserDownload(downloadedFiles[0].data, downloadedFiles[0].filename);
                } else if (downloadedFiles.length > 0) {
                    task.status = TaskStatus.PACKING;
                    task.progress = 90;
                    task.speed = 0;
                    this._emit('taskProgress', { task });
                    const zipBlob = await this._createZip(downloadedFiles, task);
                    const zipName = task.options.zipName || `生科树洞打包_${this._formatDate()}.zip`;
                    this._triggerBrowserDownload(zipBlob, zipName);
                }

                task.status = TaskStatus.COMPLETED;
                task.progress = 100;
                task.speed = 0;
                task.fileData.clear();
                this.activeDownloads = Math.max(0, this.activeDownloads - 1);
                this._emit('taskCompleted', { task });
                if (typeof showNotification === 'function') {
                    showNotification(`"${task.name}" 下载完成`, 'success', 2800);
                }
                setTimeout(() => {
                    if (this.tasks.has(task.id)) {
                        this.tasks.delete(task.id);
                        this._emit('taskRemoved', { taskId: task.id });
                    }
                }, 3500);
                this._processQueue();
            } catch (error) {
                if (error && error.name === 'AbortError') return;
                console.error('Download task failed:', error);
                task.status = TaskStatus.ERROR;
                task.error = error?.message || '下载失败';
                this.activeDownloads = Math.max(0, this.activeDownloads - 1);
                this._emit('taskError', { task });
                if (typeof showNotification === 'function') {
                    showNotification(`下载失败: ${task.error}`, 'error');
                }
                this._processQueue();
            }
        }

        async _downloadFile(task, file, index) {
            let fileInfo = task.fileData.get(file.key);
            if (!fileInfo) {
                fileInfo = { chunks: [], savedSize: 0, totalSize: file.size || 0, completed: false };
                task.fileData.set(file.key, fileInfo);
            }
            if (fileInfo.completed) {
                return new Blob(fileInfo.chunks);
            }

            const base = window.API_BASE_URL || window.location.origin;
            const downloadUrl = file.absoluteUrl || `${base}${file.urlPath}`;
            const headers = {};
            if (fileInfo.savedSize > 0) {
                headers['Range'] = `bytes=${fileInfo.savedSize}-`;
            }

            const response = await fetch(downloadUrl, {
                headers,
                signal: task.abortController.signal
            });

            if (!response.ok) {
                let errMsg = `HTTP ${response.status}`;
                try {
                    const errData = await response.json();
                    if (errData && errData.error) errMsg = errData.error;
                } catch (_) { }
                throw new Error(errMsg);
            }

            if (response.status === 200 && fileInfo.savedSize > 0) {
                fileInfo.chunks = [];
                fileInfo.savedSize = 0;
            }

            const cl = response.headers.get('content-length');
            const parsedLen = cl ? parseInt(cl, 10) : 0;
            if (response.status === 206) {
                const cr = response.headers.get('content-range');
                const m = cr && cr.match(/\/(\d+)$/);
                if (m) fileInfo.totalSize = parseInt(m[1], 10);
                else if (parsedLen) fileInfo.totalSize = fileInfo.savedSize + parsedLen;
            } else if (parsedLen) {
                fileInfo.totalSize = parsedLen;
            }

            if (!response.body || !response.body.getReader) {
                const blob = await response.blob();
                fileInfo.chunks = [blob];
                fileInfo.savedSize = blob.size;
                fileInfo.completed = true;
                return blob;
            }

            const reader = response.body.getReader();
            let lastEmitted = task.progress;
            const weight = task.files.length > 1 ? 90 : 100;

            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                fileInfo.chunks.push(value);
                fileInfo.savedSize += value.length;

                const totalDownloaded = this._calcTotalDownloaded(task);
                task.downloadedBytes = totalDownloaded;

                const fileProgress = fileInfo.totalSize > 0
                    ? Math.min(1, fileInfo.savedSize / fileInfo.totalSize)
                    : 0;
                const overall = ((index + fileProgress) / task.files.length) * weight;
                task.progress = Math.min(weight - 1, Math.floor(overall));

                const now = Date.now();
                const dt = now - task._lastSpeedTime;
                if (dt >= CONFIG.SPEED_UPDATE_INTERVAL) {
                    const db = totalDownloaded - task._lastSpeedBytes;
                    const instant = (db / dt) * 1000;
                    task.speed = task.speed === 0 ? instant : instant * 0.25 + task.speed * 0.75;
                    task._lastSpeedTime = now;
                    task._lastSpeedBytes = totalDownloaded;
                    this._emit('taskProgress', { task });
                    lastEmitted = task.progress;
                } else if (task.progress !== lastEmitted) {
                    lastEmitted = task.progress;
                    this._emit('taskProgress', { task });
                }
            }

            fileInfo.completed = true;
            return new Blob(fileInfo.chunks);
        }

        _calcTotalDownloaded(task) {
            let total = 0;
            for (const info of task.fileData.values()) total += info.savedSize;
            return total;
        }

        async _createZip(files, task) {
            await window.LazyLoader.loadJSZip();
            const zip = new JSZip();
            const usedNames = new Set();

            for (const file of files) {
                let entryName = (file.relativePath || file.filename || 'file').replace(/^\/+/, '');
                if (usedNames.has(entryName)) {
                    const dot = entryName.lastIndexOf('.');
                    let i = 1;
                    let candidate = entryName;
                    while (usedNames.has(candidate)) {
                        candidate = dot > 0
                            ? `${entryName.slice(0, dot)} (${i})${entryName.slice(dot)}`
                            : `${entryName} (${i})`;
                        i++;
                    }
                    entryName = candidate;
                }
                usedNames.add(entryName);
                zip.file(entryName, file.data);
            }

            return zip.generateAsync(
                {
                    type: 'blob',
                    compression: 'DEFLATE',
                    compressionOptions: { level: 6 }
                },
                (metadata) => {
                    task.progress = 90 + Math.round(metadata.percent * 0.1);
                    this._emit('taskProgress', { task });
                }
            );
        }

        _triggerBrowserDownload(blob, filename) {
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            a.style.display = 'none';
            document.body.appendChild(a);
            a.click();
            setTimeout(() => {
                URL.revokeObjectURL(url);
                a.remove();
            }, 1500);
        }

        _formatDate() {
            const now = new Date();
            const pad = (n) => String(n).padStart(2, '0');
            return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;
        }
    }

    window.DownloadManager = new DownloadManager();
    window.DownloadTaskStatus = TaskStatus;
})();
