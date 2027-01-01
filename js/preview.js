(function () {
    'use strict';

    const PREVIEW_OFFICE_EXTS = ['doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx'];
    const PREVIEW_PDF_EXTS = ['pdf'];
    const PREVIEW_IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp'];
    const PREVIEW_VIDEO_EXTS = ['mp4', 'webm', 'mov', 'avi', 'mkv'];
    const PREVIEW_AUDIO_EXTS = ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'];
    const PREVIEW_MD_EXTS = ['md', 'markdown'];
    const PREVIEW_TEXT_EXTS = ['txt', 'log', 'ini', 'conf', 'csv'];
    const PREVIEW_CODE_EXTS = [
        'js', 'mjs', 'cjs', 'ts', 'jsx', 'tsx', 'css', 'scss', 'less',
        'html', 'htm', 'xml', 'json', 'yaml', 'yml', 'toml',
        'py', 'java', 'c', 'cpp', 'h', 'hpp', 'cs', 'go', 'rs', 'php', 'rb', 'r',
        'sh', 'bash', 'bat', 'cmd', 'ps1', 'sql', 'gitignore', 'env'
    ];
    const PREVIEW_ARCHIVE_EXTS = ['zip'];

    let previewSessionCounter = 0;

    function getExt(fileName) {
        if (!fileName) return '';
        const idx = fileName.lastIndexOf('.');
        return idx >= 0 ? fileName.slice(idx + 1).toLowerCase() : '';
    }

    function getPreviewKind(ext) {
        if (PREVIEW_PDF_EXTS.includes(ext)) return 'pdf';
        if (['doc', 'docx'].includes(ext)) return 'word';
        if (['xls', 'xlsx'].includes(ext)) return 'excel';
        if (['ppt', 'pptx'].includes(ext)) return 'ppt';
        if (PREVIEW_IMAGE_EXTS.includes(ext)) return 'image';
        if (PREVIEW_VIDEO_EXTS.includes(ext)) return 'video';
        if (PREVIEW_AUDIO_EXTS.includes(ext)) return 'audio';
        if (PREVIEW_ARCHIVE_EXTS.includes(ext)) return 'archive';
        if (PREVIEW_MD_EXTS.includes(ext) || PREVIEW_TEXT_EXTS.includes(ext)) return 'text';
        if (PREVIEW_CODE_EXTS.includes(ext)) return 'code';
        return 'default';
    }

    function ensurePreviewElements() {
        const modal = document.getElementById('preview-modal');
        if (!modal) return null;
        return {
            modal,
            title: document.getElementById('preview-title'),
            body: modal.querySelector('.modal-body'),
            loader: modal.querySelector('.preview-loader'),
            iframe: document.getElementById('preview-iframe'),
            closeBtn: document.getElementById('close-preview'),
            downloadBtn: document.getElementById('preview-download-btn'),
            newTabBtn: document.getElementById('preview-newtab-btn')
        };
    }

    function clearPreviewContent(els) {
        if (!els || !els.body) return;
        const selectors = [
            '.preview-image-wrapper',
            '.preview-video-wrapper',
            '.preview-audio-wrapper',
            '.preview-text-wrapper',
            '.preview-markdown-wrapper',
            '.preview-code-wrapper',
            '.preview-pdf-wrapper',
            '.preview-archive-wrapper',
            '.preview-error-state'
        ];
        selectors.forEach(sel => {
            els.body.querySelectorAll(sel).forEach(node => {
                const media = node.querySelector('video, audio');
                if (media) {
                    media.onerror = null;
                    media.pause();
                    media.src = '';
                }
                node.remove();
            });
        });
        if (els.iframe) {
            els.iframe.onload = null;
            els.iframe.onerror = null;
            els.iframe.src = '';
            els.iframe.style.display = 'none';
            els.iframe.setAttribute('sandbox', '');
        }
    }

    function showLoader(els, { fileName, fileSize, ext, kind, text }) {
        if (!els || !els.loader) return;
        els.loader.style.display = 'flex';
        els.loader.style.pointerEvents = '';
        els.loader.classList.remove('is-hiding');
        els.loader.setAttribute('data-preview-kind', kind || 'default');
        els.loader.style.setProperty('--loader-progress', '26%');

        const extEl = els.loader.querySelector('.preview-loader-ext');
        if (extEl) extEl.textContent = (ext || 'FILE').toUpperCase();
        const iconEl = els.loader.querySelector('.preview-loader-emblem i');
        if (iconEl) iconEl.className = window.getFileIcon ? window.getFileIcon(fileName) : 'fas fa-eye';
        const nameEl = els.loader.querySelector('.preview-loader-filename');
        if (nameEl) { nameEl.textContent = fileName; nameEl.title = fileName; }
        const sizeEl = els.loader.querySelector('.preview-loader-filesize');
        if (sizeEl) {
            if (fileSize > 0 && window.formatBytes) {
                sizeEl.textContent = window.formatBytes(fileSize, 1);
                sizeEl.style.display = 'inline-block';
            } else {
                sizeEl.style.display = 'none';
            }
        }
        const statusEl = els.loader.querySelector('.preview-loader-status-text');
        if (statusEl) statusEl.textContent = text || '正在建立预览通道';
    }

    function updateLoader(els, sessionId, text, progress) {
        if (!els || !els.loader || sessionId !== previewSessionCounter) return;
        const statusEl = els.loader.querySelector('.preview-loader-status-text');
        if (statusEl && text) statusEl.textContent = text;
        if (typeof progress === 'number') {
            els.loader.style.setProperty('--loader-progress', `${Math.max(0, Math.min(100, progress))}%`);
        }
    }

    function hideLoader(els, sessionId) {
        if (!els || !els.loader) return;
        if (sessionId !== undefined && sessionId !== previewSessionCounter) return;
        els.loader.style.setProperty('--loader-progress', '100%');
        els.loader.classList.add('is-hiding');
        els.loader.style.pointerEvents = 'none';
        setTimeout(() => {
            if (sessionId !== undefined && sessionId !== previewSessionCounter) return;
            els.loader.style.display = 'none';
            els.loader.classList.remove('is-hiding');
        }, 220);
    }

    function showError(els, title, reason, fileKey, fallbackUrl) {
        clearPreviewContent(els);
        const wrapper = document.createElement('div');
        wrapper.className = 'preview-error-state';
        wrapper.innerHTML = `
            <div class="preview-error-card">
                <div class="preview-error-icon"><i class="fas fa-exclamation-triangle"></i></div>
                <div class="preview-error-title">${escapeHtml(title || '预览失败')}</div>
                <div class="preview-error-reason">${escapeHtml(reason || '请稍后重试或直接下载查看')}</div>
                <div class="preview-error-actions" style="display:flex;gap:0.75rem;justify-content:center;flex-wrap:wrap;margin-top:1rem;">
                    ${fileKey ? '<button type="button" class="primary-btn preview-err-dl"><i class="fas fa-download"></i> 直接下载</button>' : ''}
                    ${fallbackUrl ? `<a class="secondary-btn" href="${escapeHtml(fallbackUrl)}" target="_blank" rel="noopener noreferrer"><i class="fas fa-external-link-alt"></i> 新窗口打开</a>` : ''}
                </div>
            </div>
        `;
        els.body.appendChild(wrapper);
        const dlBtn = wrapper.querySelector('.preview-err-dl');
        if (dlBtn && typeof window.downloadFile === 'function') {
            dlBtn.addEventListener('click', () => window.downloadFile(fileKey, dlBtn));
        }
    }

    async function fetchPreviewMeta(fileKey, params, password) {
        const apiUrl = new URL(window.API_ENDPOINTS.preview);
        apiUrl.searchParams.set('key', fileKey);
        Object.entries(params || {}).forEach(([k, v]) => apiUrl.searchParams.set(k, v));

        const resp = await fetch(apiUrl.toString(), {
            headers: { 'Authorization': `Bearer ${password}` }
        });
        let data = null;
        try {
            data = await resp.json();
        } catch (_) { }
        if (!resp.ok || !data || !data.success) {
            throw new Error((data && data.error) || `预览请求失败 (HTTP ${resp.status})`);
        }
        return data;
    }

    async function renderPdfPreview(els, sessionId, previewUrl, fileName) {
        updateLoader(els, sessionId, '正在加载 PDF 阅读器...', 42);
        const pdfjsLib = await window.LazyLoader.loadPDFJS();
        if (sessionId !== previewSessionCounter) return;

        updateLoader(els, sessionId, '正在拉取 PDF 文档...', 58);
        const resp = await fetch(previewUrl);
        if (!resp.ok) throw new Error(`拉取 PDF 失败 (HTTP ${resp.status})`);
        const buffer = await resp.arrayBuffer();
        if (sessionId !== previewSessionCounter) return;

        updateLoader(els, sessionId, '正在解析页面...', 78);
        const pdfDoc = await pdfjsLib.getDocument({ data: buffer }).promise;
        if (sessionId !== previewSessionCounter) return;

        const wrapper = document.createElement('div');
        wrapper.className = 'preview-pdf-wrapper';
        wrapper.style.cssText = 'position:absolute;inset:0;display:flex;flex-direction:column;overflow:hidden;background:var(--background-alt);';

        const toolbar = document.createElement('div');
        toolbar.style.cssText = 'display:flex;align-items:center;justify-content:center;gap:0.65rem;flex-wrap:wrap;padding:0.55rem 0.9rem;background:var(--card-bg,var(--background));border-bottom:1px solid var(--border-color);font-size:0.88rem;z-index:2;';
        toolbar.innerHTML = `
            <button type="button" class="icon-btn pdf-prev" title="上一页"><i class="fas fa-chevron-left"></i></button>
            <span style="display:inline-flex;align-items:center;gap:0.35rem;color:var(--text-primary);">
                <input type="number" class="pdf-page-input" min="1" max="${pdfDoc.numPages}" value="1" style="width:52px;text-align:center;padding:0.2rem 0.35rem;border:1px solid var(--border-color);border-radius:6px;background:var(--background-alt);color:var(--text-primary);">
                <span>/ ${pdfDoc.numPages}</span>
            </span>
            <button type="button" class="icon-btn pdf-next" title="下一页"><i class="fas fa-chevron-right"></i></button>
            <span style="width:1px;height:18px;background:var(--border-color);margin:0 0.2rem;"></span>
            <button type="button" class="icon-btn pdf-zoom-out" title="缩小"><i class="fas fa-search-minus"></i></button>
            <span class="pdf-zoom-label" style="min-width:46px;text-align:center;color:var(--text-secondary);">100%</span>
            <button type="button" class="icon-btn pdf-zoom-in" title="放大"><i class="fas fa-search-plus"></i></button>
            <button type="button" class="icon-btn pdf-fit" title="适应宽度"><i class="fas fa-expand-arrows-alt"></i></button>
        `;

        const stage = document.createElement('div');
        stage.style.cssText = 'flex:1;overflow:auto;display:flex;justify-content:center;align-items:flex-start;padding:1rem;';
        const canvas = document.createElement('canvas');
        canvas.style.cssText = 'box-shadow:0 6px 24px rgba(0,0,0,0.16);background:#fff;border-radius:4px;max-width:none;';
        stage.appendChild(canvas);

        wrapper.appendChild(toolbar);
        wrapper.appendChild(stage);
        els.body.appendChild(wrapper);

        let pageNum = 1;
        let scale = 1;
        let renderTask = null;
        let autoFitScale = 1;

        const pageInput = toolbar.querySelector('.pdf-page-input');
        const zoomLabel = toolbar.querySelector('.pdf-zoom-label');
        const prevBtn = toolbar.querySelector('.pdf-prev');
        const nextBtn = toolbar.querySelector('.pdf-next');

        const renderPage = async (num) => {
            if (sessionId !== previewSessionCounter) return;
            pageNum = Math.max(1, Math.min(pdfDoc.numPages, num));
            pageInput.value = String(pageNum);
            prevBtn.disabled = pageNum <= 1;
            nextBtn.disabled = pageNum >= pdfDoc.numPages;

            const page = await pdfDoc.getPage(pageNum);
            if (sessionId !== previewSessionCounter) return;

            const baseViewport = page.getViewport({ scale: 1 });
            const availableWidth = Math.max(280, stage.clientWidth - 32);
            autoFitScale = availableWidth / baseViewport.width;
            const effectiveScale = scale * autoFitScale;
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const viewport = page.getViewport({ scale: effectiveScale });

            canvas.width = Math.floor(viewport.width * dpr);
            canvas.height = Math.floor(viewport.height * dpr);
            canvas.style.width = `${Math.floor(viewport.width)}px`;
            canvas.style.height = `${Math.floor(viewport.height)}px`;

            const ctx = canvas.getContext('2d');
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

            if (renderTask) {
                try { renderTask.cancel(); } catch (_) { }
            }
            renderTask = page.render({ canvasContext: ctx, viewport });
            try {
                await renderTask.promise;
            } catch (e) {
                if (e && e.name !== 'RenderingCancelledException') throw e;
            }
            zoomLabel.textContent = `${Math.round(scale * 100)}%`;
            stage.scrollTop = 0;
        };

        prevBtn.addEventListener('click', () => renderPage(pageNum - 1));
        nextBtn.addEventListener('click', () => renderPage(pageNum + 1));
        pageInput.addEventListener('change', () => renderPage(parseInt(pageInput.value, 10) || 1));
        toolbar.querySelector('.pdf-zoom-in').addEventListener('click', () => {
            scale = Math.min(3, +(scale + 0.25).toFixed(2));
            renderPage(pageNum);
        });
        toolbar.querySelector('.pdf-zoom-out').addEventListener('click', () => {
            scale = Math.max(0.5, +(scale - 0.25).toFixed(2));
            renderPage(pageNum);
        });
        toolbar.querySelector('.pdf-fit').addEventListener('click', () => {
            scale = 1;
            renderPage(pageNum);
        });

        await renderPage(1);
        hideLoader(els, sessionId);
    }

    async function renderMarkdownPreview(els, sessionId, content) {
        updateLoader(els, sessionId, '正在渲染 Markdown 与公式...', 70);
        await window.LazyLoader.loadMarkdownBase();
        await Promise.allSettled([
            window.LazyLoader.loadHighlight(),
            window.LazyLoader.loadKatex()
        ]);
        if (sessionId !== previewSessionCounter) return;

        let html = '';
        try {
            if (typeof marked !== 'undefined') {
                if (!marked.__treeholeConfigured) {
                    if (window.markedFootnote) marked.use(window.markedFootnote());
                    if (window.markedKatexExtension) marked.use(window.markedKatexExtension({ throwOnError: false }));
                    if (window.markedHighlight && typeof hljs !== 'undefined') {
                        marked.use(window.markedHighlight.markedHighlight({
                            langPrefix: 'hljs language-',
                            highlight(code, lang) {
                                const language = hljs.getLanguage(lang) ? lang : 'plaintext';
                                return hljs.highlight(code, { language }).value;
                            }
                        }));
                    }
                    marked.__treeholeConfigured = true;
                }
                html = marked.parse(content);
            } else {
                html = `<pre>${escapeHtml(content)}</pre>`;
            }
            if (typeof DOMPurify !== 'undefined') {
                html = DOMPurify.sanitize(html);
            }
        } catch (err) {
            console.warn('Markdown render fallback:', err);
            html = `<pre>${escapeHtml(content)}</pre>`;
        }

        const wrapper = document.createElement('div');
        wrapper.className = 'preview-markdown-wrapper';
        const body = document.createElement('div');
        body.className = 'preview-markdown-body';
        body.innerHTML = html;
        wrapper.appendChild(body);
        els.body.appendChild(wrapper);
        hideLoader(els, sessionId);
    }

    async function renderCodePreview(els, sessionId, content, ext) {
        updateLoader(els, sessionId, '正在进行语法高亮...', 72);
        const wrapper = document.createElement('div');
        wrapper.className = 'preview-code-wrapper';
        const pre = document.createElement('pre');
        const code = document.createElement('code');

        try {
            await window.LazyLoader.loadHighlight();
            if (sessionId !== previewSessionCounter) return;
            if (typeof hljs !== 'undefined') {
                const lang = hljs.getLanguage(ext) ? ext : null;
                const result = lang ? hljs.highlight(content, { language: lang }) : hljs.highlightAuto(content);
                code.className = `hljs ${lang ? 'language-' + lang : ''}`;
                code.innerHTML = result.value;
            } else {
                code.textContent = content;
            }
        } catch (_) {
            code.textContent = content;
        }

        pre.appendChild(code);
        wrapper.appendChild(pre);
        els.body.appendChild(wrapper);
        hideLoader(els, sessionId);
    }

    async function renderArchivePreview(els, sessionId, previewUrl, fileKey) {
        updateLoader(els, sessionId, '正在加载压缩包解析器...', 45);
        await window.LazyLoader.loadJSZip();
        if (sessionId !== previewSessionCounter) return;

        updateLoader(els, sessionId, '正在读取压缩包目录...', 68);
        const resp = await fetch(previewUrl);
        if (!resp.ok) throw new Error(`拉取压缩包失败 (HTTP ${resp.status})`);
        const buf = await resp.arrayBuffer();
        if (sessionId !== previewSessionCounter) return;

        const zip = await JSZip.loadAsync(buf);
        if (sessionId !== previewSessionCounter) return;

        const entries = Object.values(zip.files).sort((a, b) => {
            if (a.dir !== b.dir) return a.dir ? -1 : 1;
            return a.name.localeCompare(b.name, 'zh-CN');
        });

        const wrapper = document.createElement('div');
        wrapper.className = 'preview-archive-wrapper';
        wrapper.style.cssText = 'position:absolute;inset:0;overflow-y:auto;padding:1.25rem;background:var(--background);';

        let html = `<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:0.9rem;padding-bottom:0.65rem;border-bottom:1px solid var(--border-color);">
            <span style="font-weight:600;color:var(--text-primary);"><i class="fas fa-file-archive" style="color:var(--primary-color);margin-right:0.4rem;"></i>共 ${entries.length} 个条目</span>
            <span style="font-size:0.82rem;color:var(--text-secondary);">点击单个文件可提取下载</span>
        </div><ul style="list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:0.35rem;">`;

        entries.forEach((entry, idx) => {
            const size = entry._data && entry._data.uncompressedSize ? formatBytes(entry._data.uncompressedSize, 1) : '';
            const icon = entry.dir ? 'fas fa-folder' : (window.getFileIcon ? window.getFileIcon(entry.name) : 'fas fa-file');
            html += `<li style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;padding:0.5rem 0.75rem;border-radius:8px;background:var(--background-alt);font-size:0.88rem;">
                <span style="display:flex;align-items:center;gap:0.55rem;min-width:0;color:var(--text-primary);">
                    <i class="${icon}" style="color:${entry.dir ? 'var(--warning-color)' : 'var(--primary-color)'};flex-shrink:0;"></i>
                    <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(entry.name)}">${escapeHtml(entry.name)}</span>
                </span>
                <span style="display:flex;align-items:center;gap:0.65rem;flex-shrink:0;">
                    ${size && !entry.dir ? `<span style="color:var(--text-secondary);font-size:0.78rem;">${size}</span>` : ''}
                    ${!entry.dir ? `<button type="button" class="icon-btn zip-extract-btn" data-idx="${idx}" title="提取下载"><i class="fas fa-download"></i></button>` : ''}
                </span>
            </li>`;
        });
        html += '</ul>';
        wrapper.innerHTML = html;

        wrapper.querySelectorAll('.zip-extract-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                const entry = entries[Number(btn.dataset.idx)];
                if (!entry) return;
                btn.disabled = true;
                try {
                    const blob = await entry.async('blob');
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = entry.name.split('/').pop();
                    document.body.appendChild(a);
                    a.click();
                    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
                } catch (err) {
                    showNotification(`提取失败: ${err.message}`, 'error');
                } finally {
                    btn.disabled = false;
                }
            });
        });

        els.body.appendChild(wrapper);
        hideLoader(els, sessionId);
    }

    function closePreviewModal() {
        const els = ensurePreviewElements();
        if (!els) return;
        previewSessionCounter++;
        els.modal.classList.remove('visible');
        document.body.style.overflow = '';
        clearPreviewContent(els);
        if (els.loader) {
            els.loader.style.display = 'none';
            els.loader.classList.remove('is-hiding');
        }
    }

    async function previewFile(fileKey, fileName, fileSize = 0) {
        const els = ensurePreviewElements();
        if (!els) return;

        const password = typeof getAuthPassword === 'function' ? getAuthPassword() : null;
        if (!password) {
            showNotification('无法预览：请先完成口令验证', 'error');
            return;
        }

        const ext = getExt(fileName);
        const isPdf = PREVIEW_PDF_EXTS.includes(ext);
        const isOffice = PREVIEW_OFFICE_EXTS.includes(ext);
        const isImage = PREVIEW_IMAGE_EXTS.includes(ext);
        const isVideo = PREVIEW_VIDEO_EXTS.includes(ext);
        const isAudio = PREVIEW_AUDIO_EXTS.includes(ext);
        const isMd = PREVIEW_MD_EXTS.includes(ext);
        const isText = PREVIEW_TEXT_EXTS.includes(ext);
        const isCode = PREVIEW_CODE_EXTS.includes(ext);
        const isArchive = PREVIEW_ARCHIVE_EXTS.includes(ext);

        if (!isPdf && !isOffice && !isImage && !isVideo && !isAudio && !isMd && !isText && !isCode && !isArchive) {
            showNotification('暂不支持在线预览该格式，请直接下载查看', 'info');
            return;
        }

        if (isArchive && fileSize > 80 * 1024 * 1024) {
            showNotification('压缩包超过 80MB，请直接下载查看', 'info');
            return;
        }
        if ((isMd || isText || isCode) && fileSize > 5 * 1024 * 1024) {
            showNotification('文本/代码文件超过 5MB，请直接下载查看', 'info');
            return;
        }
        if (fileSize > 300 * 1024 * 1024) {
            showNotification('文件超过 300MB，不支持在线预览', 'info');
            return;
        }

        const sessionId = ++previewSessionCounter;
        clearPreviewContent(els);
        els.title.textContent = fileName;
        els.modal.classList.add('visible');
        document.body.style.overflow = 'hidden';

        if (els.downloadBtn) {
            els.downloadBtn.onclick = () => {
                if (typeof window.downloadFile === 'function') {
                    window.downloadFile(fileKey, els.downloadBtn, fileName, fileSize);
                }
            };
        }
        if (els.newTabBtn) {
            els.newTabBtn.removeAttribute('href');
            if (isMd || isText || isCode) {
                els.newTabBtn.style.display = 'none';
                els.newTabBtn.classList.remove('is-pending');
                els.newTabBtn.removeAttribute('aria-disabled');
            } else {
                els.newTabBtn.style.display = 'inline-flex';
                els.newTabBtn.classList.add('is-pending');
                els.newTabBtn.setAttribute('aria-disabled', 'true');
            }
        }

        showLoader(els, {
            fileName,
            fileSize,
            ext,
            kind: getPreviewKind(ext),
            text: '正在建立安全预览通道'
        });

        try {
            if (isMd || isText || isCode) {
                const data = await fetchPreviewMeta(fileKey, { type: 'text' }, password);
                if (sessionId !== previewSessionCounter) return;
                if (isMd) {
                    await renderMarkdownPreview(els, sessionId, data.content || '');
                } else if (isCode) {
                    await renderCodePreview(els, sessionId, data.content || '', ext);
                } else {
                    const wrapper = document.createElement('div');
                    wrapper.className = 'preview-text-wrapper';
                    wrapper.style.cssText = 'position:absolute;inset:0;overflow:auto;background:var(--background);color:var(--text-primary);';
                    const pre = document.createElement('pre');
                    pre.style.cssText = 'white-space:pre-wrap;word-break:break-word;padding:1.5rem;margin:0;font-family:var(--font-mono);font-size:0.9rem;line-height:1.65;';
                    pre.textContent = data.content || '';
                    wrapper.appendChild(pre);
                    els.body.appendChild(wrapper);
                    hideLoader(els, sessionId);
                }
                return;
            }

            const params = isOffice ? { office: 'true' } : { inline: 'true' };
            const data = await fetchPreviewMeta(fileKey, params, password);
            if (sessionId !== previewSessionCounter) return;
            const previewUrl = data.url;

            if (els.newTabBtn) {
                els.newTabBtn.href = isOffice
                    ? `https://view.officeapps.live.com/op/view.aspx?src=${encodeURIComponent(previewUrl)}`
                    : previewUrl;
                els.newTabBtn.style.display = 'inline-flex';
                els.newTabBtn.classList.remove('is-pending');
                els.newTabBtn.removeAttribute('aria-disabled');
            }

            if (isPdf) {
                await renderPdfPreview(els, sessionId, previewUrl, fileName);
                return;
            }

            if (isArchive) {
                await renderArchivePreview(els, sessionId, previewUrl, fileKey);
                return;
            }

            if (isImage) {
                const wrapper = document.createElement('div');
                wrapper.className = 'preview-image-wrapper';
                wrapper.style.cssText = 'position:absolute;inset:0;display:flex;justify-content:center;align-items:center;background:var(--background-alt);overflow:auto;padding:1rem;';
                const img = document.createElement('img');
                img.src = previewUrl;
                img.alt = fileName;
                img.style.cssText = 'max-width:100%;max-height:100%;object-fit:contain;border-radius:6px;transition:transform 0.2s ease;cursor:zoom-in;display:none;';
                let zoomed = false;
                img.addEventListener('click', () => {
                    zoomed = !zoomed;
                    img.style.maxWidth = zoomed ? 'none' : '100%';
                    img.style.maxHeight = zoomed ? 'none' : '100%';
                    img.style.cursor = zoomed ? 'zoom-out' : 'zoom-in';
                });
                img.onload = () => {
                    if (sessionId !== previewSessionCounter) return;
                    img.style.display = 'block';
                    hideLoader(els, sessionId);
                };
                img.onerror = () => {
                    if (sessionId !== previewSessionCounter) return;
                    hideLoader(els, sessionId);
                    showError(els, '图片加载失败', '图片可能已损坏或当前网络无法访问', fileKey, previewUrl);
                };
                wrapper.appendChild(img);
                els.body.appendChild(wrapper);
                return;
            }

            if (isVideo) {
                const wrapper = document.createElement('div');
                wrapper.className = 'preview-video-wrapper';
                wrapper.style.cssText = 'position:absolute;inset:0;display:flex;justify-content:center;align-items:center;background:#000;';
                const video = document.createElement('video');
                video.src = previewUrl;
                video.controls = true;
                video.preload = 'metadata';
                video.playsInline = true;
                video.style.cssText = 'max-width:100%;max-height:100%;outline:none;';
                video.onloadedmetadata = () => hideLoader(els, sessionId);
                video.onerror = () => {
                    if (sessionId !== previewSessionCounter) return;
                    hideLoader(els, sessionId);
                    showError(els, '视频播放失败', '浏览器可能不支持此视频编码（如部分 AVI/MKV），建议下载后观看', fileKey, previewUrl);
                };
                wrapper.appendChild(video);
                els.body.appendChild(wrapper);
                return;
            }

            if (isAudio) {
                updateLoader(els, sessionId, '正在解析音频轨道信息', 66);
                const wrapper = document.createElement('div');
                wrapper.className = 'preview-audio-wrapper';
                wrapper.style.opacity = '0';
                wrapper.style.transition = 'opacity 0.3s ease';
                const card = document.createElement('div');
                card.className = 'preview-audio-card';
                card.innerHTML = `
                    <div class="preview-audio-icon"><i class="fas fa-music"></i></div>
                    <div class="preview-audio-info">
                        <div class="preview-audio-title" title="${escapeHtml(fileName)}">${escapeHtml(fileName)}</div>
                        <div class="preview-audio-hint">正在播放音频文件</div>
                    </div>
                `;
                const audio = document.createElement('audio');
                audio.src = previewUrl;
                audio.className = 'preview-audio';
                audio.controls = true;
                const showAudio = () => {
                    if (showAudio._done || sessionId !== previewSessionCounter) return;
                    showAudio._done = true;
                    clearTimeout(showAudio._timer);
                    hideLoader(els, sessionId);
                    wrapper.style.opacity = '1';
                };
                audio.onloadedmetadata = showAudio;
                audio.onerror = () => {
                    if (showAudio._done || sessionId !== previewSessionCounter) return;
                    clearTimeout(showAudio._timer);
                    hideLoader(els, sessionId);
                    wrapper.remove();
                    showError(els, '音频加载失败', '无法解码该音频文件，请下载播放', fileKey, previewUrl);
                };
                showAudio._timer = setTimeout(showAudio, 2000);
                card.appendChild(audio);
                wrapper.appendChild(card);
                els.body.appendChild(wrapper);
                return;
            }

            if (isOffice) {
                updateLoader(els, sessionId, '正在连接 Office 在线渲染引擎', 66);
                const officeEmbedUrl = `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(previewUrl)}`;
                els.iframe.style.opacity = '0';
                els.iframe.style.transition = 'opacity 0.3s ease';
                const showIframe = () => {
                    if (showIframe._done || sessionId !== previewSessionCounter) return;
                    showIframe._done = true;
                    clearTimeout(showIframe._timer);
                    hideLoader(els, sessionId);
                    els.iframe.style.opacity = '1';
                };
                els.iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups');
                els.iframe.onload = showIframe;
                els.iframe.onerror = () => {
                    if (showIframe._done || sessionId !== previewSessionCounter) return;
                    clearTimeout(showIframe._timer);
                    hideLoader(els, sessionId);
                    showError(els, 'Office 文档预览失败', '无法连接 Office 在线预览服务或文件地址不可访问，请尝试新窗口打开或直接下载', fileKey, officeEmbedUrl);
                };
                els.iframe.src = officeEmbedUrl;
                els.iframe.style.display = 'block';
                showIframe._timer = setTimeout(showIframe, 5000);
            }
        } catch (err) {
            if (sessionId !== previewSessionCounter) return;
            console.error('预览文件出错:', err);
            if (els.newTabBtn && els.newTabBtn.classList.contains('is-pending')) {
                els.newTabBtn.style.display = 'none';
                els.newTabBtn.classList.remove('is-pending');
                els.newTabBtn.removeAttribute('aria-disabled');
            }
            hideLoader(els, sessionId);
            showError(els, '预览失败', err.message || '网络或文件异常', fileKey);
        }
    }

    // 绑定关闭事件
    document.addEventListener('DOMContentLoaded', () => {
        const els = ensurePreviewElements();
        if (!els) return;
        if (els.closeBtn) els.closeBtn.addEventListener('click', closePreviewModal);
        els.modal.addEventListener('click', (e) => {
            if (e.target === els.modal) closePreviewModal();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && els.modal.classList.contains('visible')) {
                closePreviewModal();
            }
        });
    });

    window.previewFile = previewFile;
    window.closePreviewModal = closePreviewModal;
})();
