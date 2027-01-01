(function () {
    'use strict';

    let selectedFiles = [];
    let currentUploadPath = '';
    let uploadTree = null;
    let isDragging = false;
    let activeUploadSession = null;

    const uploadForm = document.getElementById('upload-form');
    const fileInput = document.getElementById('file-input');
    const passwordInput = document.getElementById('password-input');
    const passwordToggle = document.getElementById('password-toggle');
    const uploadStatus = document.getElementById('upload-status');
    const fileDropZone = document.getElementById('file-drop-zone');
    const selectedFileInfo = document.getElementById('selected-file-info');
    const removeFileBtn = document.getElementById('remove-file-btn');
    const uploadSubmitBtn = document.getElementById('upload-submit-btn');
    const uploadProgress = document.getElementById('upload-progress');
    const progressFill = document.getElementById('progress-fill');
    const progressPercentage = document.getElementById('progress-percentage');
    const progressStatus = document.getElementById('progress-status');
    const compressToggle = document.getElementById('compress-images-toggle');

    const uploadPathBtn = document.getElementById('upload-path-btn');
    const uploadPathDropdown = document.getElementById('upload-path-dropdown');
    const pathTreeContainer = document.getElementById('path-tree-container');

    const MAX_FILE_SIZE = 300 * 1024 * 1024;
    const CONCURRENT_UPLOADS = 4;
    const VIRTUAL_DIRS_KEY = 'uploadVirtualDirs';

    function animateShow(el, displayValue) {
        if (!el) return;
        el.style.display = displayValue || 'block';
        el.classList.remove('leaving');
        el.classList.add('entering');
        el.addEventListener('animationend', () => el.classList.remove('entering'), { once: true });
    }

    function animateHide(el, callback) {
        if (!el || el.style.display === 'none') {
            if (callback) callback();
            return;
        }
        el.classList.remove('entering');
        el.classList.add('leaving');
        el.addEventListener('animationend', () => {
            el.style.display = 'none';
            el.classList.remove('leaving');
            if (callback) callback();
        }, { once: true });
    }

    function updateSelectedPathDisplay() {
        if (!uploadPathBtn) return;
        const displayPath = currentUploadPath
            ? '/' + (currentUploadPath.endsWith('/') ? currentUploadPath.slice(0, -1) : currentUploadPath)
            : '根目录';
        const span = uploadPathBtn.querySelector('.selected-path');
        if (span) span.textContent = displayPath;
    }

    function updateUrlPath() {
        const newUrl = new URL(window.location.href);
        if (currentUploadPath) newUrl.searchParams.set('path', currentUploadPath);
        else newUrl.searchParams.delete('path');
        window.history.replaceState({}, '', newUrl);
    }

    function getVirtualDirs() {
        try {
            const raw = sessionStorage.getItem(VIRTUAL_DIRS_KEY);
            return raw ? JSON.parse(raw) : [];
        } catch (_) { return []; }
    }

    function saveVirtualDirs(dirs) {
        try { sessionStorage.setItem(VIRTUAL_DIRS_KEY, JSON.stringify(dirs)); } catch (_) { }
    }

    function addVirtualDir(parentPath, folderName) {
        const normalizedParent = (parentPath || '').replace(/^\/+|\/+$/g, '');
        const trimmedName = (folderName || '').trim().replace(/[\/\\<>:"|?*]/g, '').trim();
        if (!trimmedName) return null;
        const newKey = normalizedParent ? `${normalizedParent}/${trimmedName}/` : `${trimmedName}/`;
        const dirs = getVirtualDirs();
        if (dirs.includes(newKey)) return { error: 'exists' };
        dirs.push(newKey);
        saveVirtualDirs(dirs);
        return { key: newKey };
    }

    function mergeVirtualDirs(realDirs) {
        const virtual = getVirtualDirs();
        if (!virtual.length) return realDirs;
        return Array.from(new Set([...realDirs, ...virtual]));
    }

    async function fetchDirectories() {
        const password = (typeof getAuthPassword === 'function' && getAuthPassword())
            || (passwordInput && passwordInput.value.trim());
        if (!password) return [];
        try {
            const res = await window.fetchCached(
                `${window.API_ENDPOINTS.files}?action=listAllDirs`,
                'listAllDirs',
                10 * 60 * 1000,
                { headers: { 'Authorization': `Bearer ${password}` } }
            );
            if (res && res.success && Array.isArray(res.directories)) return res.directories;
        } catch (e) {
            console.error('获取目录列表失败:', e);
        }
        return [];
    }

    function prefersReducedMotion() {
        return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    function playCreateFolderFormEnter(form) {
        if (prefersReducedMotion()) return;
        form.style.setProperty('--create-folder-form-height', form.getBoundingClientRect().height + 'px');
        form.classList.add('is-entering');
        form.addEventListener('animationend', function onEnd(e) {
            if (e.target !== form || e.animationName !== 'createFolderFormIn') return;
            form.removeEventListener('animationend', onEnd);
            form.classList.remove('is-entering');
            form.style.removeProperty('--create-folder-form-height');
        });
    }

    function collapseCreateFolderForm(form) {
        if (!form || form.classList.contains('is-leaving')) return;
        if (prefersReducedMotion()) { form.remove(); return; }
        form.style.setProperty('--create-folder-form-height', form.getBoundingClientRect().height + 'px');
        form.classList.remove('is-entering');
        void form.offsetHeight;
        form.classList.add('is-leaving');
        const finish = () => { if (form.parentNode) form.remove(); };
        form.addEventListener('animationend', (e) => {
            if (e.target === form && e.animationName === 'createFolderFormOut') finish();
        }, { once: true });
        setTimeout(finish, 400);
    }

    function showCreateFolderForm(parentPath) {
        if (!uploadPathDropdown) return;
        const existing = uploadPathDropdown.querySelector('.create-folder-form');
        if (existing) { collapseCreateFolderForm(existing); return; }

        const form = document.createElement('div');
        form.className = 'create-folder-form';
        const parentLabel = parentPath ? parentPath.replace(/\/$/, '') : '根目录';
        form.innerHTML = `
            <div class="create-folder-header">
                <div class="create-folder-label"><i class="fas fa-folder-plus"></i><span>在「${escapeHtml(parentLabel || '根目录')}」下新建</span></div>
            </div>
            <div class="create-folder-input-row">
                <input type="text" class="create-folder-input" placeholder="文件夹名称（如：细胞生物学）" maxlength="255" autocomplete="off">
                <button type="button" class="create-folder-confirm" title="确认"><i class="fas fa-check"></i></button>
                <button type="button" class="create-folder-cancel" title="取消"><i class="fas fa-times"></i></button>
            </div>
            <div class="create-folder-hint"><i class="fas fa-info-circle"></i><span>仅在当前页面保留，上传文件后生效</span></div>
        `;
        form.dataset.parentPath = parentPath || '';

        const header = uploadPathDropdown.querySelector('.path-dropdown-header');
        if (header) header.insertAdjacentElement('afterend', form);
        else uploadPathDropdown.insertBefore(form, uploadPathDropdown.firstChild);

        playCreateFolderFormEnter(form);

        const input = form.querySelector('.create-folder-input');
        const confirmBtn = form.querySelector('.create-folder-confirm');
        const cancelBtn = form.querySelector('.create-folder-cancel');
        setTimeout(() => input.focus(), 50);

        const submit = () => {
            const trimmed = (input.value || '').trim();
            if (!trimmed) return showNotification('请输入文件夹名称', 'error');
            if (/[\/\\<>:"|?*]/.test(trimmed)) return showNotification('文件夹名称包含非法字符', 'error');
            const result = addVirtualDir(form.dataset.parentPath || parentPath || '', trimmed);
            if (!result) return showNotification('文件夹名称无效', 'error');
            if (result.error === 'exists') return showNotification('该文件夹已存在', 'error');
            collapseCreateFolderForm(form);
            showNotification(`文件夹「${trimmed}」已添加，上传后将正式创建`, 'success', 3500);
            refreshUploadTree(result.key);
        };

        confirmBtn.addEventListener('click', (e) => { e.stopPropagation(); submit(); });
        cancelBtn.addEventListener('click', (e) => { e.stopPropagation(); collapseCreateFolderForm(form); });
        input.addEventListener('click', (e) => e.stopPropagation());
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); submit(); }
            else if (e.key === 'Escape') { e.stopPropagation(); collapseCreateFolderForm(form); }
        });
    }

    async function refreshUploadTree(selectKey) {
        if (!pathTreeContainer) return;
        const dirs = await fetchDirectories();
        const allDirs = mergeVirtualDirs(dirs);
        if (!uploadTree) {
            uploadTree = new LazyFolderTree({
                container: pathTreeContainer,
                rootLabel: '根目录',
                rootIconClass: 'fas fa-home path-folder-icon',
                folderIconClass: 'fas fa-folder path-folder-icon',
                toggleClassName: 'path-toggle-icon',
                nameClassName: 'path-folder-name',
                nodeClassName: 'path-tree-node',
                itemClassName: 'path-tree-item',
                listClassName: 'path-tree-list',
                useTransformToggle: true,
                selectionMode: true,
                onSelect: (nodeContent, path) => {
                    pathTreeContainer.querySelectorAll('.path-tree-item').forEach(item => item.classList.remove('selected'));
                    nodeContent.classList.add('selected');
                    currentUploadPath = path;
                    updateSelectedPathDisplay();
                    updateUrlPath();
                    const form = uploadPathDropdown && uploadPathDropdown.querySelector('.create-folder-form');
                    if (form) {
                        const labelSpan = form.querySelector('.create-folder-label span');
                        if (labelSpan) labelSpan.textContent = `在「${(path || '').replace(/\/$/, '') || '根目录'}」下新建`;
                        form.dataset.parentPath = path || '';
                    }
                }
            });
        }
        uploadTree.render(allDirs);
        const keyToSelect = selectKey || currentUploadPath;
        if (keyToSelect) {
            if (uploadTree.expandToPath) uploadTree.expandToPath(keyToSelect);
            const safe = window.CSS && CSS.escape ? CSS.escape(keyToSelect) : keyToSelect;
            const treeItem = pathTreeContainer.querySelector(`.path-tree-item[data-path="${safe}"]`);
            if (treeItem) {
                pathTreeContainer.querySelectorAll('.path-tree-item').forEach(item => item.classList.remove('selected'));
                treeItem.classList.add('selected');
                currentUploadPath = keyToSelect;
                updateSelectedPathDisplay();
                updateUrlPath();
                setTimeout(() => treeItem.scrollIntoView({ behavior: 'smooth', block: 'center' }), 200);
            }
        }
    }

    function initUploadPathSelector() {
        if (!uploadPathBtn || !uploadPathDropdown) return;
        const dropdownHeader = uploadPathDropdown.querySelector('.path-dropdown-header');
        if (dropdownHeader && !dropdownHeader.querySelector('.path-new-folder-btn')) {
            const newFolderBtn = document.createElement('button');
            newFolderBtn.type = 'button';
            newFolderBtn.className = 'path-new-folder-btn';
            newFolderBtn.title = '在当前选中目录下新建文件夹';
            newFolderBtn.innerHTML = '<i class="fas fa-folder-plus"></i><span>新建文件夹</span>';
            dropdownHeader.appendChild(newFolderBtn);
            newFolderBtn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                showCreateFolderForm(currentUploadPath || '');
            });

            const searchContainer = document.createElement('div');
            searchContainer.className = 'path-search-wrapper';
            searchContainer.innerHTML = '<input type="text" class="path-search-input" placeholder="搜索目录...">';
            dropdownHeader.insertAdjacentElement('afterend', searchContainer);
            const sInput = searchContainer.querySelector('input');
            sInput.addEventListener('click', (e) => e.stopPropagation());
            sInput.addEventListener('input', (e) => {
                if (typeof filterTreeByKeyword === 'function') {
                    if (uploadTree) uploadTree.ensureAllRendered();
                    filterTreeByKeyword(pathTreeContainer, e.target.value, {
                        nodeSelector: '.path-tree-node',
                        itemSelector: '.path-tree-item',
                        nameSelector: '.path-folder-name',
                        listSelector: '.path-tree-list',
                        toggleSelector: '.path-toggle-icon',
                        useTransform: true
                    });
                }
            });
        }

        let treeLoaded = false;
        uploadPathBtn.addEventListener('click', async (e) => {
            e.preventDefault();
            e.stopPropagation();
            const isOpen = uploadPathDropdown.classList.contains('open');
            uploadPathDropdown.classList.toggle('open');
            uploadPathBtn.classList.toggle('open');
            if (!isOpen) {
                if (!treeLoaded) {
                    await refreshUploadTree();
                    treeLoaded = true;
                }
                const sInput = uploadPathDropdown.querySelector('.path-search-input');
                if (sInput) setTimeout(() => sInput.focus(), 100);
            }
        });

        document.addEventListener('click', (e) => {
            if (!uploadPathDropdown.contains(e.target) && !uploadPathBtn.contains(e.target)) {
                uploadPathDropdown.classList.remove('open');
                uploadPathBtn.classList.remove('open');
            }
        });
    }

    function compressImage(file, quality = 0.82) {
        return new Promise((resolve) => {
            if (!compressToggle || !compressToggle.checked) return resolve(file);
            if (!['image/jpeg', 'image/png'].includes(file.type)) return resolve(file);
            const img = new Image();
            const url = URL.createObjectURL(file);
            img.onload = () => {
                URL.revokeObjectURL(url);
                try {
                    const canvas = document.createElement('canvas');
                    canvas.width = img.width;
                    canvas.height = img.height;
                    canvas.getContext('2d').drawImage(img, 0, 0);
                    canvas.toBlob((blob) => {
                        if (!blob || blob.size >= file.size) return resolve(file);
                        const newFileName = file.name.replace(/\.[^/.]+$/, '') + '.webp';
                        const compressedFile = new File([blob], newFileName, { type: 'image/webp', lastModified: Date.now() });
                        const originalPath = file.webkitRelativePath || file._webkitRelativePath || file.originalRelativePath;
                        if (originalPath) {
                            const pathOnly = originalPath.includes('/') ? originalPath.substring(0, originalPath.lastIndexOf('/') + 1) : '';
                            compressedFile._webkitRelativePath = pathOnly + newFileName;
                            compressedFile.originalRelativePath = pathOnly + newFileName;
                        }
                        resolve(compressedFile);
                    }, 'image/webp', quality);
                } catch (_) { resolve(file); }
            };
            img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
            img.src = url;
        });
    }

    function appendSelectedFiles(files) {
        const existingKeys = new Set(
            selectedFiles.map(f => `${f.size}|${f._webkitRelativePath || f.webkitRelativePath || f.originalRelativePath || f.name}`)
        );
        let added = 0;
        for (const f of files) {
            const k = `${f.size}|${f._webkitRelativePath || f.webkitRelativePath || f.originalRelativePath || f.name}`;
            if (!existingKeys.has(k)) {
                selectedFiles.push(f);
                existingKeys.add(k);
                added++;
            }
        }
        return added;
    }

    function showSelectedFile(files, append) {
        if (append) appendSelectedFiles(files);
        else selectedFiles = Array.from(files);
        if (selectedFiles.length === 0) return;

        let totalSize = 0;
        selectedFiles.forEach(f => { totalSize += f.size; });
        const getRel = f => f._webkitRelativePath || f.webkitRelativePath || f.originalRelativePath || '';
        const hasFolder = selectedFiles.some(f => getRel(f).includes('/'));
        let displayName = '';
        let countText = '';
        if (hasFolder) {
            displayName = getRel(selectedFiles[0]).split('/')[0];
            countText = `(${selectedFiles.length}个文件)`;
        } else if (selectedFiles.length > 1) {
            displayName = `${selectedFiles.length} 个文件`;
        } else {
            displayName = selectedFiles[0].name;
        }

        const iconClass = hasFolder ? 'fas fa-folder' : (selectedFiles.length > 1 ? 'fas fa-copy' : getFileIcon(selectedFiles[0].name));
        const iconEl = selectedFileInfo.querySelector('.file-icon-preview i');
        if (iconEl) iconEl.className = iconClass;
        selectedFileInfo.querySelector('.file-name').textContent = `${displayName} ${countText}`.trim();
        selectedFileInfo.querySelector('.file-size').textContent = formatBytes(totalSize);

        if (fileDropZone) {
            fileDropZone.classList.add('compact');
            const hintText = fileDropZone.querySelector('.drop-zone-text');
            if (hintText) {
                if (!hintText.querySelector('.drop-zone-append-hint')) {
                    const hint = document.createElement('span');
                    hint.className = 'drop-zone-append-hint';
                    hint.textContent = '（继续添加可追加文件）';
                    const h3 = hintText.querySelector('h3');
                    if (h3) h3.parentNode.insertBefore(hint, h3.nextSibling);
                }
                const h3 = hintText.querySelector('h3');
                if (h3) h3.textContent = '继续添加文件或文件夹';
                const p = hintText.querySelector('p');
                if (p) p.innerHTML = '拖拽或 <span class="browse-text">点击选择</span> 可追加更多文件';
            }
        }
        animateShow(selectedFileInfo, 'block');
    }

    function clearSelectedFile() {
        if (activeUploadSession && !activeUploadSession.cancelled) {
            activeUploadSession.cancelled = true;
            activeUploadSession.xhrs.forEach(x => { try { x.abort(); } catch (_) { } });
            activeUploadSession.xhrs.clear();
        }
        selectedFiles = [];
        if (fileInput) fileInput.value = '';
        if (selectedFileInfo) {
            selectedFileInfo.style.display = 'none';
            selectedFileInfo.classList.remove('entering', 'leaving');
        }
        if (fileDropZone) {
            fileDropZone.classList.remove('compact');
            const h3 = fileDropZone.querySelector('.drop-zone-text h3');
            if (h3) h3.textContent = '拖拽文件或文件夹到此处';
            const p = fileDropZone.querySelector('.drop-zone-text p');
            if (p) p.innerHTML = '或者 <span class="browse-text">点击选择文件</span>';
            const hint = fileDropZone.querySelector('.drop-zone-append-hint');
            if (hint) hint.remove();
        }
        resetProgress();
    }

    function resetProgress() {
        if (uploadProgress) {
            uploadProgress.style.display = 'none';
            uploadProgress.classList.remove('stage-processing', 'stage-baking', 'stage-uploading', 'stage-done');
        }
        if (progressFill) progressFill.style.width = '0%';
        if (progressPercentage) progressPercentage.textContent = '0%';
        if (progressStatus) progressStatus.textContent = '准备上传...';
        const speedEl = document.getElementById('progress-speed');
        if (speedEl) speedEl.remove();
        const detailEl = document.getElementById('progress-detail');
        if (detailEl) detailEl.remove();
        const stageBox = document.getElementById('progress-stage-box');
        if (stageBox) stageBox.remove();
    }

    function updateProgress(percentage, status) {
        if (uploadProgress) uploadProgress.style.display = 'block';
        if (progressFill) progressFill.style.width = `${percentage}%`;
        if (progressPercentage) progressPercentage.textContent = `${Math.round(percentage)}%`;
        if (progressStatus) progressStatus.textContent = status;
    }

    function getProgressRightGroup() {
        if (!progressStatus || !progressStatus.parentNode) return null;
        let group = progressStatus.closest('.progress-text-right');
        if (!group) {
            const parent = progressStatus.parentNode;
            group = document.createElement('div');
            group.className = 'progress-text-right';
            parent.insertBefore(group, progressStatus);
            group.appendChild(progressStatus);
        }
        return group;
    }

    function setProgressStage(stage, detail) {
        const map = {
            idle: { icon: 'fas fa-hourglass-half', label: '准备中', cls: '' },
            compress: { icon: 'fas fa-images', label: '处理图片', cls: 'stage-processing' },
            upload: { icon: 'fas fa-cloud-upload-alt', label: '上传中', cls: 'stage-uploading' },
            done: { icon: 'fas fa-check-circle', label: '完成', cls: 'stage-done' }
        };
        const meta = map[stage] || map.idle;
        if (uploadProgress) {
            uploadProgress.dataset.stage = stage;
            uploadProgress.classList.remove('stage-processing', 'stage-uploading', 'stage-done');
            if (meta.cls) uploadProgress.classList.add(meta.cls);
        }
        let iconEl = document.getElementById('progress-stage-icon');
        let labelEl = document.getElementById('progress-stage-label');
        let stageBox = document.getElementById('progress-stage-box');
        if (!stageBox) {
            const group = getProgressRightGroup();
            if (group) {
                stageBox = document.createElement('span');
                stageBox.id = 'progress-stage-box';
                stageBox.className = 'progress-stage';
                stageBox.innerHTML = `<i class="${meta.icon}" id="progress-stage-icon"></i><span id="progress-stage-label"></span>`;
                group.insertBefore(stageBox, group.firstChild);
                iconEl = document.getElementById('progress-stage-icon');
                labelEl = document.getElementById('progress-stage-label');
            }
        }
        if (iconEl) iconEl.className = meta.icon;
        if (labelEl) labelEl.textContent = meta.label;
        if (detail) {
            let detailEl = document.getElementById('progress-detail');
            if (!detailEl && uploadProgress) {
                const bar = uploadProgress.querySelector('.progress-bar');
                if (bar) {
                    detailEl = document.createElement('div');
                    detailEl.id = 'progress-detail';
                    detailEl.className = 'progress-detail';
                    bar.parentNode.insertBefore(detailEl, bar);
                }
            }
            if (detailEl) detailEl.textContent = detail;
        } else {
            const detailEl = document.getElementById('progress-detail');
            if (detailEl) detailEl.remove();
        }
    }

    function setProgressUploadSpeed(bytesPerSec, etaText) {
        const group = getProgressRightGroup();
        if (!group) return;
        let speedEl = document.getElementById('progress-speed');
        if (!bytesPerSec) {
            if (speedEl) speedEl.remove();
            return;
        }
        if (!speedEl || !speedEl.parentNode) {
            speedEl = document.createElement('span');
            speedEl.id = 'progress-speed';
            speedEl.className = 'progress-speed';
            group.appendChild(speedEl);
        }
        const speedText = `${formatBytes(bytesPerSec)}/s`;
        speedEl.textContent = etaText ? `${speedText} · 剩余约 ${etaText}` : speedText;
    }

    function showUploadStatus(message, type = 'info') {
        if (!uploadStatus) return;
        const icon = type === 'success' ? 'fa-check-circle' : (type === 'error' ? 'fa-exclamation-circle' : 'fa-info-circle');
        uploadStatus.innerHTML = `<div class="status-message status-${type}"><i class="fas ${icon}"></i><span>${escapeHtml(message)}</span></div>`;
        if (type === 'success') {
            setTimeout(() => {
                const msgEl = uploadStatus.querySelector('.status-message');
                if (msgEl) {
                    msgEl.classList.add('fade-out');
                    msgEl.addEventListener('transitionend', () => { uploadStatus.innerHTML = ''; }, { once: true });
                }
            }, 5000);
        }
    }

    function showUploadResultsPanel(successList, failedList) {
        const panel = document.getElementById('upload-results-panel');
        if (!panel) return;
        document.getElementById('success-count').textContent = successList.length;
        document.getElementById('failed-count').textContent = failedList.length;
        document.getElementById('results-summary-text').textContent =
            `共 ${successList.length + failedList.length} 个文件：成功 ${successList.length} 个，失败 ${failedList.length} 个`;

        const sUl = document.getElementById('success-list');
        sUl.innerHTML = successList.length === 0
            ? '<li class="empty-list">暂无成功文件</li>'
            : successList.map(item => `<li><i class="fas fa-check-circle"></i><span class="file-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</span></li>`).join('');

        const fUl = document.getElementById('failed-list');
        fUl.innerHTML = '';
        if (failedList.length === 0) {
            fUl.innerHTML = '<li class="empty-list">全部成功，无失败项目</li>';
        } else {
            failedList.forEach(item => {
                const li = document.createElement('li');
                li.innerHTML = `
                    <i class="fas fa-times-circle"></i>
                    <div class="failed-item-info">
                        <span class="file-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</span>
                        <span class="error-reason">${escapeHtml(item.error || '上传失败')}</span>
                    </div>
                `;
                if (item.file) {
                    const retryBtn = document.createElement('button');
                    retryBtn.type = 'button';
                    retryBtn.className = 'retry-btn';
                    retryBtn.title = '重试上传';
                    retryBtn.innerHTML = '<i class="fas fa-redo"></i>';
                    retryBtn.onclick = async () => {
                        const pwd = passwordInput.value.trim();
                        if (!pwd) return showNotification('请输入验证口令', 'error');
                        retryBtn.disabled = true;
                        retryBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
                        try {
                            await uploadSingleFile(item.file, pwd, null);
                            li.classList.add('retry-success');
                            li.innerHTML = `<i class="fas fa-check-circle"></i><span class="file-name">${escapeHtml(item.name)}</span><span class="retry-success-label">重试成功</span>`;
                            showNotification(`"${item.name}" 重试上传成功`, 'success');
                        } catch (err) {
                            retryBtn.disabled = false;
                            retryBtn.innerHTML = '<i class="fas fa-redo"></i>';
                            showNotification(`重试失败：${err.message}`, 'error');
                        }
                    };
                    li.appendChild(retryBtn);
                }
                fUl.appendChild(li);
            });
        }
        animateShow(panel, 'block');
    }

    async function handleFileSelect(files, isAppend = false) {
        const raw = Array.from(files || []);
        if (raw.length === 0) return;

        const hasImageToCompress = compressToggle && compressToggle.checked && raw.some(f => ['image/jpeg', 'image/png'].includes(f.type));
        if (hasImageToCompress) showNotification('正在处理文件并优化图片...', 'info', 2000);

        const processed = await Promise.all(raw.map(f => compressImage(f)));
        const valid = [];
        for (const f of processed) {
            if (f.size > MAX_FILE_SIZE) {
                showNotification(`"${f.name}" 超过 300MB 限制，已跳过`, 'error');
                continue;
            }
            valid.push(f);
        }
        if (valid.length === 0) return;

        const beforeCount = selectedFiles.length;
        showSelectedFile(valid, isAppend && beforeCount > 0);
        const origSize = raw.reduce((s, f) => s + f.size, 0);
        const compSize = valid.reduce((s, f) => s + f.size, 0);
        if (origSize - compSize > 4096) {
            showNotification(`已准备 ${valid.length} 个文件，图片压缩节省 ${formatBytes(origSize - compSize)}`, 'success');
        } else {
            showNotification(`已${isAppend && beforeCount > 0 ? '追加' : '选择'} ${valid.length} 个文件`, 'success', 2000);
        }
    }

    function uploadSingleFile(file, password, onProgress, session) {
        return new Promise((resolve, reject) => {
            const formData = new FormData();
            const rel = file._webkitRelativePath || file.webkitRelativePath || file.originalRelativePath || file.name;
            let fullPath = rel;
            if (currentUploadPath) {
                const prefix = currentUploadPath.endsWith('/') ? currentUploadPath : currentUploadPath + '/';
                if (!rel.startsWith(prefix)) fullPath = prefix + rel;
            }
            formData.append('file', file, fullPath);
            formData.append('password', password);

            const xhr = new XMLHttpRequest();
            if (session) session.xhrs.add(xhr);
            xhr.upload.addEventListener('progress', (e) => {
                if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total);
            });
            xhr.addEventListener('load', () => {
                if (session) session.xhrs.delete(xhr);
                try {
                    const result = JSON.parse(xhr.responseText);
                    if (xhr.status === 200 && result.success) resolve(result);
                    else reject(new Error(result.error || `HTTP ${xhr.status}`));
                } catch (_) {
                    reject(new Error(`HTTP ${xhr.status}`));
                }
            });
            xhr.addEventListener('error', () => {
                if (session) session.xhrs.delete(xhr);
                reject(new Error('网络错误'));
            });
            xhr.addEventListener('abort', () => {
                if (session) session.xhrs.delete(xhr);
                reject(new Error('上传已取消'));
            });
            xhr.open('POST', window.API_ENDPOINTS.upload);
            xhr.send(formData);
        });
    }

    async function handleUpload(e) {
        e.preventDefault();
        if (selectedFiles.length === 0) return showNotification('请选择要上传的文件或文件夹', 'error');
        const password = passwordInput.value.trim();
        if (!password) {
            passwordInput.focus();
            return showNotification('请输入验证口令', 'error');
        }

        const filesSnapshot = [...selectedFiles];
        const totalFiles = filesSnapshot.length;
        const totalSize = filesSnapshot.reduce((s, f) => s + f.size, 0);
        const fileProgress = new Map();
        const session = { cancelled: false, xhrs: new Set() };
        activeUploadSession = session;

        uploadSubmitBtn.disabled = true;
        uploadSubmitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i><span>上传中...</span>';

        let uploadedCount = 0;
        let lastSpeedSample = { ts: performance.now(), loaded: 0 };
        const results = { success: [], failed: [] };

        const updateTotal = () => {
            let loaded = 0;
            filesSnapshot.forEach(f => { loaded += (fileProgress.get(f) || 0) * f.size; });
            const pct = totalSize > 0 ? (loaded / totalSize) * 100 : 0;
            const now = performance.now();
            if (now - lastSpeedSample.ts > 400) {
                const dLoaded = loaded - lastSpeedSample.loaded;
                const dTs = (now - lastSpeedSample.ts) / 1000;
                if (dTs > 0 && dLoaded >= 0) {
                    const speed = dLoaded / dTs;
                    const remaining = Math.max(0, totalSize - loaded);
                    let etaText = '';
                    if (speed > 0 && remaining > 0) {
                        const etaSec = Math.round(remaining / speed);
                        etaText = etaSec >= 60 ? `${Math.floor(etaSec / 60)}分${etaSec % 60}秒` : `${etaSec}秒`;
                    }
                    setProgressUploadSpeed(speed, etaText);
                }
                lastSpeedSample = { ts: now, loaded };
            }
            const statusText = uploadedCount === totalFiles
                ? '所有文件上传完成！'
                : `${formatBytes(loaded)} / ${formatBytes(totalSize)} (${uploadedCount}/${totalFiles})`;
            updateProgress(pct, statusText);
        };

        setProgressStage('upload', `共 ${totalFiles} 个文件 · ${formatBytes(totalSize)}`);
        updateProgress(0, `准备上传 ${totalFiles} 个文件...`);

        const queue = [...filesSnapshot];
        const worker = async () => {
            while (queue.length > 0) {
                if (session.cancelled) return;
                const file = queue.shift();
                if (!file) continue;
                const displayName = file._webkitRelativePath || file.webkitRelativePath || file.name;
                try {
                    await uploadSingleFile(file, password, (p) => {
                        fileProgress.set(file, p);
                        updateTotal();
                    }, session);
                    uploadedCount++;
                    fileProgress.set(file, 1);
                    updateTotal();
                    results.success.push({ name: displayName });
                } catch (err) {
                    if (session.cancelled) return;
                    results.failed.push({ name: displayName, error: err.message, file });
                }
            }
        };

        await Promise.all(Array.from({ length: Math.min(CONCURRENT_UPLOADS, queue.length) }, worker));

        if (!session.cancelled) {
            setProgressUploadSpeed(0);
            setProgressStage('done');
            updateProgress(100, '所有文件上传完成！');
            const statusType = results.failed.length === 0 ? 'success' : (uploadedCount > 0 ? 'warning' : 'error');
            showUploadStatus(`${uploadedCount} / ${totalFiles} 个文件上传成功！`, statusType);
            showUploadResultsPanel(results.success, results.failed);
            if (uploadedCount > 0) {
                sessionStorage.removeItem(VIRTUAL_DIRS_KEY);
                window.clearApiCache('listAllDirs');
                window.clearApiCache('stats');
            }
            setTimeout(() => { clearSelectedFile(); }, 2500);
        }

        activeUploadSession = null;
        uploadSubmitBtn.disabled = false;
        uploadSubmitBtn.innerHTML = '<i class="fas fa-upload"></i><span>开始上传</span>';
    }

    function fillPasswordIfAuthenticated() {
        if (typeof isUserAuthenticated === 'function' && isUserAuthenticated()) {
            const pwd = getAuthPassword();
            if (pwd && passwordInput && !passwordInput.value) passwordInput.value = pwd;
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        initThemeSwitcher();
        createParticleBackground();

        const params = new URLSearchParams(window.location.search);
        const initPath = params.get('path') || '';
        if (initPath) currentUploadPath = initPath.endsWith('/') ? initPath : `${initPath}/`;
        updateSelectedPathDisplay();
        fillPasswordIfAuthenticated();
        initUploadPathSelector();

        const closeResultsBtn = document.getElementById('close-results-btn');
        const resultsPanel = document.getElementById('upload-results-panel');
        if (closeResultsBtn && resultsPanel) {
            closeResultsBtn.addEventListener('click', () => animateHide(resultsPanel));
        }

        if (passwordToggle && passwordInput) {
            passwordToggle.addEventListener('click', () => {
                const isPwd = passwordInput.type === 'password';
                passwordInput.type = isPwd ? 'text' : 'password';
                passwordToggle.querySelector('i').className = isPwd ? 'fas fa-eye-slash' : 'fas fa-eye';
            });
        }

        if (fileDropZone) {
            fileDropZone.addEventListener('click', () => { if (fileInput) fileInput.click(); });
            fileDropZone.addEventListener('dragover', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!isDragging) {
                    isDragging = true;
                    fileDropZone.style.borderColor = 'var(--primary-color)';
                    fileDropZone.style.backgroundColor = 'rgba(var(--primary-rgb), 0.08)';
                }
            });
            fileDropZone.addEventListener('dragleave', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!fileDropZone.contains(e.relatedTarget)) {
                    isDragging = false;
                    fileDropZone.style.borderColor = '';
                    fileDropZone.style.backgroundColor = '';
                }
            });
            fileDropZone.addEventListener('drop', async (e) => {
                e.preventDefault();
                e.stopPropagation();
                isDragging = false;
                fileDropZone.style.borderColor = '';
                fileDropZone.style.backgroundColor = '';

                const items = e.dataTransfer.items;
                if (items && items.length > 0 && items[0].webkitGetAsEntry) {
                    const allFiles = [];
                    const readAll = async (dirReader) => {
                        const batch = [];
                        while (true) {
                            const entries = await new Promise((res, rej) => dirReader.readEntries(res, rej));
                            if (!entries || entries.length === 0) break;
                            batch.push(...entries);
                        }
                        return batch;
                    };
                    const traverse = async (entry, path = '') => {
                        if (entry.isFile) {
                            await new Promise((res) => {
                                entry.file((f) => {
                                    f._webkitRelativePath = path + f.name;
                                    f.originalRelativePath = path + f.name;
                                    allFiles.push(f);
                                    res();
                                });
                            });
                        } else if (entry.isDirectory) {
                            const entries = await readAll(entry.createReader());
                            for (const child of entries) await traverse(child, `${path}${entry.name}/`);
                        }
                    };
                    for (let i = 0; i < items.length; i++) {
                        const entry = items[i].webkitGetAsEntry();
                        if (entry) await traverse(entry);
                    }
                    handleFileSelect(allFiles.length > 0 ? allFiles : e.dataTransfer.files, selectedFiles.length > 0);
                } else {
                    handleFileSelect(e.dataTransfer.files, selectedFiles.length > 0);
                }
            });
        }

        if (fileInput) {
            fileInput.addEventListener('change', (e) => {
                if (e.target.files.length > 0) handleFileSelect(e.target.files, selectedFiles.length > 0);
                fileInput.value = '';
            });
        }
        if (removeFileBtn) removeFileBtn.addEventListener('click', () => { clearSelectedFile(); showNotification('已清除选中文件', 'info'); });
        if (uploadForm) uploadForm.addEventListener('submit', handleUpload);

        // 移动端菜单按钮（与武理 upload.html 保持一致）
        const mobileMenuToggle = document.getElementById('mobile-menu-toggle');
        const navActions = document.querySelector('.nav-actions');
        if (mobileMenuToggle && navActions) {
            mobileMenuToggle.addEventListener('click', (e) => {
                e.stopPropagation();
                const open = navActions.classList.toggle('active');
                mobileMenuToggle.classList.toggle('menu-open', open);
            });
            document.addEventListener('click', (e) => {
                if (navActions.classList.contains('active') && !navActions.contains(e.target) && !mobileMenuToggle.contains(e.target)) {
                    navActions.classList.remove('active');
                    mobileMenuToggle.classList.remove('menu-open');
                }
            });
        }
    });

    document.addEventListener('authSuccess', fillPasswordIfAuthenticated);
    document.addEventListener('authRestored', fillPasswordIfAuthenticated);
})();
