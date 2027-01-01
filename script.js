(function () {
    'use strict';

    const fileListElement = document.getElementById('file-list');
    const breadcrumbListElement = document.getElementById('breadcrumb-list');
    const searchInput = document.getElementById('search-input');
    const searchButton = document.getElementById('search-button');
    const clearSearchBtn = document.getElementById('clear-search-btn');
    const fileCountElement = document.getElementById('file-count');
    const totalSizeElement = document.getElementById('total-size');
    const folderTreeElement = document.getElementById('folder-tree');
    const hotFoldersListElement = document.getElementById('hot-folders-list');
    const recentUploadsListElement = document.getElementById('recent-uploads-list');
    const refreshRecentUploadsBtn = document.getElementById('refresh-recent-uploads');

    const ITEMS_PER_PAGE = 20;
    const SORT_LABELS = {
        'name-asc': '名称 A-Z',
        'name-desc': '名称 Z-A',
        'date-desc': '最新上传',
        'date-asc': '最早上传',
        'size-desc': '大小降序',
        'size-asc': '大小升序',
        'downloads-desc': '下载量降序',
        'downloads-asc': '下载量升序'
    };

    let currentPrefix = '';
    let currentSearch = '';
    let currentFilter = 'all';
    let currentSort = localStorage.getItem('sd_sort') || 'name-asc';
    if (!SORT_LABELS[currentSort]) currentSort = 'name-asc';
    let currentPage = 1;
    let isShowingSearchResults = false;
    let isSelectionMode = false;
    const selectedItems = new Set();
    const selectedDirectoryKeys = new Set();
    let activeRequestId = 0;
    let sidebarTree = null;

    function getCurrentPath() { return currentPrefix; }
    function getFilesApi() { return window.API_ENDPOINTS.files; }

    function getPathParts(path) {
        if (!path) return [];
        const raw = path.endsWith('/') ? path.slice(0, -1) : path;
        const parts = [];
        let current = '';
        let balance = 0;
        for (const ch of raw) {
            if (ch === '(' || ch === '（') { balance++; current += ch; }
            else if (ch === ')' || ch === '）') { balance = Math.max(0, balance - 1); current += ch; }
            else if (ch === '/' && balance === 0) { parts.push(current); current = ''; }
            else { current += ch; }
        }
        parts.push(current);
        return parts;
    }

    function getParentPath(path) {
        if (!path) return '';
        const raw = path.endsWith('/') ? path.slice(0, -1) : path;
        let balance = 0;
        for (let i = raw.length - 1; i >= 0; i--) {
            const ch = raw[i];
            if (ch === ')' || ch === '）') balance++;
            else if (ch === '(' || ch === '（') balance = Math.max(0, balance - 1);
            else if (ch === '/' && balance === 0) return raw.substring(0, i + 1);
        }
        return '';
    }

    function updateUrlHash() {
        const params = new URLSearchParams();
        if (currentSearch) params.set('q', currentSearch);
        else if (currentPrefix) params.set('path', currentPrefix);
        if (currentFilter !== 'all') params.set('filter', currentFilter);
        if (currentSort !== 'name-asc') params.set('sort', currentSort);
        if (currentPage > 1) params.set('page', String(currentPage));
        const qs = params.toString();
        const nextHash = qs ? `#${qs}` : '';
        if (window.location.hash !== nextHash) {
            window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${nextHash}`);
        }
    }

    function readUrlHash() {
        const raw = window.location.hash ? window.location.hash.slice(1) : '';
        if (!raw) return;
        const params = new URLSearchParams(raw);
        if (params.has('path')) currentPrefix = params.get('path') || '';
        if (params.has('q')) {
            currentSearch = params.get('q') || '';
            if (searchInput) searchInput.value = currentSearch;
            updateClearSearchVisibility();
        }
        if (params.has('filter')) currentFilter = params.get('filter') || 'all';
        if (params.has('sort') && SORT_LABELS[params.get('sort')]) currentSort = params.get('sort');
        if (params.has('page')) currentPage = Math.max(1, parseInt(params.get('page'), 10) || 1);
    }

    function syncFilterAndSortUI() {
        document.querySelectorAll('#filter-type-tabs .filter-type-tab').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.value === currentFilter);
        });
        const sortLabel = document.getElementById('sort-label');
        if (sortLabel) sortLabel.textContent = SORT_LABELS[currentSort] || '名称 A-Z';
        document.querySelectorAll('#sort-options .dropdown-item').forEach(item => {
            item.classList.toggle('selected', item.dataset.value === currentSort);
        });
    }

    function updateClearSearchVisibility() {
        if (!clearSearchBtn || !searchInput) return;
        clearSearchBtn.style.display = searchInput.value.trim() ? 'flex' : 'none';
    }

    function updateUploadButtonLink() {
        const uploadBtn = document.getElementById('upload-btn-link');
        if (!uploadBtn) return;
        uploadBtn.href = `upload.html${currentPrefix ? '?path=' + encodeURIComponent(currentPrefix) : ''}`;
    }

    function renderAuthGate() {
        if (!fileListElement) return;
        fileListElement.innerHTML = `
            <li class="empty-state clickable auth-gate-item" data-auth-gate="true" title="点击完成口令验证">
                <div class="auth-prism-gate" role="button" tabindex="0" aria-label="请先完成验证以查看文件，点击打开验证窗口">
                    <div class="auth-gate-backdrop" aria-hidden="true">
                        <div class="auth-gate-grid"></div>
                        <div class="auth-gate-aura aura-1"></div>
                        <div class="auth-gate-aura aura-2"></div>
                    </div>
                    <div class="auth-gate-stage" aria-hidden="true">
                        <div class="auth-gate-ring ring-outer"></div>
                        <div class="auth-gate-ring ring-inner"></div>
                        <div class="auth-gate-brackets">
                            <span class="ag-tl"></span><span class="ag-tr"></span>
                            <span class="ag-bl"></span><span class="ag-br"></span>
                        </div>
                        <div class="auth-gate-vault">
                            <div class="auth-gate-layer layer-1"></div>
                            <div class="auth-gate-layer layer-2"></div>
                            <div class="auth-gate-shield">
                                <div class="auth-gate-shield-icon"><i class="fas fa-user-shield"></i></div>
                                <div class="auth-gate-keyline"><span></span><span></span><span></span></div>
                                <div class="auth-gate-scan"></div>
                            </div>
                        </div>
                        <div class="auth-gate-floaters">
                            <span class="ag-node n-1"><i class="fas fa-key"></i></span>
                            <span class="ag-node n-2"><i class="fas fa-lock"></i></span>
                            <span class="ag-node n-3"><i class="fas fa-file-alt"></i></span>
                        </div>
                    </div>
                    <div class="auth-gate-meta">
                        <div class="auth-gate-badge">
                            <span class="auth-gate-badge-dot"></span>
                            <span>访问受限 · 需口令验证</span>
                        </div>
                        <h3 class="auth-gate-title">请先完成验证以查看文件</h3>
                        <p class="auth-gate-desc">输入访问口令即可浏览全部学习资料、在线预览文档与批量打包下载</p>
                        <span class="auth-gate-cta">
                            <i class="fas fa-key"></i>
                            <span>点击验证访问口令</span>
                            <i class="fas fa-arrow-right"></i>
                        </span>
                    </div>
                </div>
            </li>
        `;
        const gate = fileListElement.querySelector('.auth-prism-gate');
        if (gate) {
            gate.addEventListener('click', () => { if (typeof window.checkAuth === 'function') window.checkAuth(); });
            gate.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (typeof window.checkAuth === 'function') window.checkAuth();
                }
            });
        }
    }

    function renderFolderTreeSkeleton() {
        if (!folderTreeElement) return;
        folderTreeElement.innerHTML = `
            <div class="sidebar-skeleton">
                <div class="sidebar-skeleton-item"><div class="skeleton-icon"></div><div class="skeleton-text"></div></div>
                <div class="sidebar-skeleton-item indent-1"><div class="skeleton-icon"></div><div class="skeleton-text medium"></div></div>
                <div class="sidebar-skeleton-item indent-1"><div class="skeleton-icon"></div><div class="skeleton-text short"></div></div>
                <div class="sidebar-skeleton-item indent-2"><div class="skeleton-icon"></div><div class="skeleton-text medium"></div></div>
                <div class="sidebar-skeleton-item indent-2"><div class="skeleton-icon"></div><div class="skeleton-text short"></div></div>
                <div class="sidebar-skeleton-item"><div class="skeleton-icon"></div><div class="skeleton-text short"></div></div>
                <div class="sidebar-skeleton-item indent-1"><div class="skeleton-icon"></div><div class="skeleton-text"></div></div>
                <div class="sidebar-skeleton-item"><div class="skeleton-icon"></div><div class="skeleton-text medium"></div></div>
            </div>
        `;
    }

    function renderHotFoldersSkeleton() {
        if (!hotFoldersListElement) return;
        hotFoldersListElement.innerHTML = `
            <div class="sidebar-skeleton-hot">
                <div class="skeleton-hot-item">
                    <div class="skeleton-hot-left"><div class="skeleton-folder-icon"></div><div class="skeleton-text medium"></div></div>
                    <div class="skeleton-hot-right"><div class="skeleton-fire-icon"></div><div class="skeleton-count"></div></div>
                </div>
                <div class="skeleton-hot-item">
                    <div class="skeleton-hot-left"><div class="skeleton-folder-icon"></div><div class="skeleton-text short"></div></div>
                    <div class="skeleton-hot-right"><div class="skeleton-fire-icon"></div><div class="skeleton-count"></div></div>
                </div>
                <div class="skeleton-hot-item">
                    <div class="skeleton-hot-left"><div class="skeleton-folder-icon"></div><div class="skeleton-text"></div></div>
                    <div class="skeleton-hot-right"><div class="skeleton-fire-icon"></div><div class="skeleton-count"></div></div>
                </div>
            </div>
        `;
    }

    function renderRecentUploadsLoader(state = 'locked', text = '请先完成验证以查看最近上传') {
        if (!recentUploadsListElement) return;
        const iconClass = state === 'locked' ? 'fa-clock-rotate-left' : 'fa-sync-alt fa-spin';
        recentUploadsListElement.innerHTML = `
            <li class="loading-item">
                <div class="recent-prism-loader" data-loader-state="${state}">
                    <div class="list-loader-backdrop" aria-hidden="true">
                        <div class="list-loader-grid"></div>
                    </div>
                    <div class="recent-loader-stage" aria-hidden="true">
                        <div class="recent-radar-ripple r-1"></div>
                        <div class="recent-radar-ripple r-2"></div>
                        <div class="recent-stream-card sc-left">
                            <i class="fas fa-file-pdf"></i>
                            <div class="sc-bars"><span></span><span></span></div>
                        </div>
                        <div class="recent-stream-card sc-right">
                            <i class="fas fa-file-code"></i>
                            <div class="sc-bars"><span></span><span></span></div>
                        </div>
                        <div class="recent-dial">
                            <div class="recent-dial-sweep"></div>
                            <div class="recent-dial-core">
                                <i class="fas ${iconClass}"></i>
                            </div>
                        </div>
                    </div>
                    <div class="recent-loader-meta">
                        <div class="recent-loader-status">
                            <span class="recent-loader-dot"></span>
                            <span class="recent-loader-text">${escapeHtml(text)}</span>
                        </div>
                    </div>
                </div>
            </li>
        `;
    }

    function renderListLoader(label, page) {
        if (!fileListElement) return;
        fileListElement.innerHTML = `
            <li class="loading-item">
                <div class="list-prism-loader" data-loader-mode="${isShowingSearchResults ? 'search' : 'directory'}">
                    <div class="list-loader-backdrop" aria-hidden="true">
                        <div class="list-loader-grid"></div>
                        <div class="list-loader-aura"></div>
                    </div>
                    <div class="list-loader-stage" aria-hidden="true">
                        <div class="list-loader-orbit-ring"></div>
                        <div class="list-loader-brackets">
                            <span class="lb-tl"></span><span class="lb-tr"></span>
                            <span class="lb-bl"></span><span class="lb-br"></span>
                        </div>
                        <div class="list-loader-vault">
                            <div class="vault-back"></div>
                            <div class="vault-tab"></div>
                            <div class="vault-cards">
                                <div class="vault-card vc-1"><span></span><span></span></div>
                                <div class="vault-card vc-2"><span></span><span></span></div>
                                <div class="vault-card vc-3"><span></span><span></span></div>
                            </div>
                            <div class="vault-front">
                                <div class="vault-emblem"><i class="fas ${isShowingSearchResults ? 'fa-search' : 'fa-folder-open'}"></i></div>
                                <div class="vault-scan-line"></div>
                            </div>
                        </div>
                        <div class="list-loader-floaters">
                            <span class="floater f-1"><i class="fas fa-file-pdf"></i></span>
                            <span class="floater f-2"><i class="fas fa-file-code"></i></span>
                            <span class="floater f-3"><i class="fas fa-file-archive"></i></span>
                        </div>
                    </div>
                    <div class="list-loader-ghost-rows" aria-hidden="true">
                        <div class="ghost-row g-1"><span class="ghost-ico"></span><span class="ghost-bar b-main"></span><span class="ghost-pill"></span></div>
                        <div class="ghost-row g-2"><span class="ghost-ico"></span><span class="ghost-bar b-sub"></span><span class="ghost-pill"></span></div>
                    </div>
                    <div class="list-loader-meta">
                        <div class="list-loader-chip">
                            <i class="fas ${isShowingSearchResults ? 'fa-magnifying-glass' : 'fa-folder-open'}"></i>
                            <span class="list-loader-target">${escapeHtml(label || '资源根目录')}</span>
                            <span class="list-loader-page">第 ${page} 页</span>
                        </div>
                        <div class="list-loader-status">
                            <span class="list-loader-dot"></span>
                            <span class="list-loader-status-text">正在加载文件列表</span>
                            <span class="creative-loader-dots"></span>
                        </div>
                    </div>
                </div>
            </li>
        `;
    }

    function updateFolderTreeScrollIndicator(scrollContainer, scrollIndicator) {
        const topNodes = scrollContainer.querySelectorAll(':scope > .folder-tree-list > .folder-tree-node');
        if (!topNodes || topNodes.length === 0 || scrollContainer.scrollTop < 10) {
            scrollIndicator.classList.remove('visible');
            scrollIndicator.dataset.currentPath = '';
            return;
        }
        const containerTop = scrollContainer.getBoundingClientRect().top;
        let currentTopFolder = null;
        for (const node of topNodes) {
            const item = node.querySelector(':scope > .folder-tree-item');
            if (!item) continue;
            if (item.getBoundingClientRect().top - containerTop > 0) break;
            const sublist = node.querySelector(':scope > .folder-tree-list');
            if (sublist && sublist.style.display !== 'none') currentTopFolder = item;
        }
        const indicatorText = scrollIndicator.querySelector('.folder-tree-scroll-indicator-text');
        if (!currentTopFolder) {
            scrollIndicator.classList.remove('visible');
            scrollIndicator.dataset.currentPath = '';
        } else {
            const folderName = currentTopFolder.querySelector('.folder-name');
            if (folderName && indicatorText) {
                indicatorText.textContent = folderName.textContent;
                scrollIndicator.classList.add('visible');
                scrollIndicator.dataset.currentPath = currentTopFolder.dataset.path || '';
            }
        }
    }
    window.updateFolderTreeScrollIndicator = updateFolderTreeScrollIndicator;

    function highlightCurrentFolder(prefix) {
        document.querySelectorAll('.folder-tree-item.active').forEach(item => item.classList.remove('active'));
        document.querySelectorAll('.folder-tree-list .folder-tree-list').forEach(ul => { ul.style.display = 'none'; });
        document.querySelectorAll('.folder-tree-item[data-expanded="true"]').forEach(item => { item.dataset.expanded = 'false'; });
        document.querySelectorAll('.folder-toggle-icon.expanded').forEach(icon => icon.classList.remove('expanded'));
        if (!prefix) return;
        if (sidebarTree) sidebarTree.expandToPath(prefix);

        const safePath = window.CSS && CSS.escape ? CSS.escape(prefix) : prefix.replace(/"/g, '\\"');
        const target = document.querySelector(`.folder-tree-item[data-path="${safePath}"]`);
        if (!target) return;
        target.classList.add('active');
        let parent = target.closest('.folder-tree-node');
        while (parent) {
            const sublist = parent.querySelector(':scope > .folder-tree-list');
            if (sublist) sublist.style.display = 'block';
            const toggle = parent.querySelector(':scope > .folder-tree-item .folder-toggle-icon');
            const item = parent.querySelector(':scope > .folder-tree-item');
            if (toggle) toggle.classList.add('expanded');
            if (item) item.dataset.expanded = 'true';
            parent = parent.parentElement ? parent.parentElement.closest('.folder-tree-node') : null;
        }
        const scrollContainer = document.querySelector('#folder-tree .folder-tree-scroll-wrapper');
        if (scrollContainer) {
            const indicator = scrollContainer.querySelector('.folder-tree-scroll-indicator');
            if (indicator) updateFolderTreeScrollIndicator(scrollContainer, indicator);
        }
    }

    async function fetchFileStats(force = false) {
        const password = getAuthPassword();
        if (!password) {
            if (fileCountElement) fileCountElement.textContent = '验证后可用';
            if (totalSizeElement) totalSizeElement.textContent = '';
            const divider = document.querySelector('.stat-divider');
            if (divider) divider.style.display = 'none';
            const bar = document.getElementById('size-progress-bar');
            const txt = document.getElementById('size-progress-text');
            if (bar) bar.style.width = '0%';
            if (txt) txt.textContent = '';
            return;
        }
        if (force) window.clearApiCache('stats');
        try {
            const result = await window.fetchCached(
                `${getFilesApi()}?action=stats`,
                'stats',
                5 * 60 * 1000,
                { headers: { 'Authorization': `Bearer ${password}` } }
            );
            if (result && result.success && result.stats) {
                const { fileCount = 0, totalSize = 0 } = result.stats;
                if (fileCountElement) fileCountElement.textContent = `${fileCount} 个文件`;
                if (totalSizeElement) {
                    totalSizeElement.textContent = formatBytes(totalSize);
                    const divider = document.querySelector('.stat-divider');
                    if (divider) divider.style.display = 'inline';
                }
                const maxSize = 10 * 1024 * 1024 * 1024;
                const pct = Math.min((totalSize / maxSize) * 100, 100);
                const bar = document.getElementById('size-progress-bar');
                const txt = document.getElementById('size-progress-text');
                if (bar) {
                    bar.style.width = `${pct}%`;
                    bar.style.background = pct > 90 ? 'var(--accent-gradient)' : pct > 70 ? 'var(--warning-gradient)' : 'var(--primary-gradient)';
                }
                if (txt) txt.textContent = `${formatBytes(totalSize)} / 10 GB`;
            }
        } catch (err) {
            console.error('获取统计失败:', err);
            if (fileCountElement) fileCountElement.textContent = '统计失败';
        }
    }

    async function fetchAndBuildFolderTree(force = false) {
        const password = getAuthPassword();
        if (!password || !folderTreeElement) return;
        renderFolderTreeSkeleton();
        if (force) window.clearApiCache('listAllDirs');
        try {
            const result = await window.fetchCached(
                `${getFilesApi()}?action=listAllDirs`,
                'listAllDirs',
                10 * 60 * 1000,
                { headers: { 'Authorization': `Bearer ${password}` } }
            );
            if (result && result.success && Array.isArray(result.directories)) {
                if (result.directories.length === 0) {
                    folderTreeElement.innerHTML = '<p class="empty-state-small">暂无文件夹</p>';
                    return;
                }
                sidebarTree = new LazyFolderTree({
                    container: folderTreeElement,
                    showGoToBtn: true,
                    scrollWrapper: true,
                    onGoTo: (fullPath) => {
                        clearSearchInputOnly();
                        fetchAndDisplayFiles(fullPath, '', 1);
                        closeMobileSidebar();
                    }
                });
                sidebarTree.render(result.directories);
                if (currentPrefix) highlightCurrentFolder(currentPrefix);
            } else {
                folderTreeElement.innerHTML = '<p class="empty-state-small">无法加载文件夹树</p>';
            }
        } catch (err) {
            console.error('加载文件夹树失败:', err);
            folderTreeElement.innerHTML = '<p class="empty-state-small">加载文件夹树出错</p>';
        }
    }

    async function fetchAndRenderHotFolders() {
        const password = getAuthPassword();
        if (!password || !hotFoldersListElement) return;
        renderHotFoldersSkeleton();
        try {
            const result = await window.fetchCached(
                `${getFilesApi()}?action=getHotFolders`,
                'hotFolders',
                5 * 60 * 1000,
                { headers: { 'Authorization': `Bearer ${password}` } }
            );
            if (result && result.success && Array.isArray(result.hotFolders)) {
                if (result.hotFolders.length === 0) {
                    hotFoldersListElement.innerHTML = '<p class="empty-state-small">暂无热门文件夹</p>';
                    return;
                }
                const ul = document.createElement('ul');
                ul.className = 'hot-folders-list';
                result.hotFolders.forEach(folder => {
                    const li = document.createElement('li');
                    li.className = 'hot-folder-item';
                    li.title = folder.path;
                    li.innerHTML = `
                        <span class="hot-folder-name"><i class="fas fa-folder"></i><span>${escapeHtml(folder.name)}</span></span>
                        <span class="hot-folder-downloads"><i class="fas fa-fire"></i> ${Number(folder.total_downloads) || 0}</span>
                    `;
                    li.addEventListener('click', () => {
                        clearSearchInputOnly();
                        fetchAndDisplayFiles(folder.path, '', 1);
                        closeMobileSidebar();
                    });
                    ul.appendChild(li);
                });
                hotFoldersListElement.innerHTML = '';
                hotFoldersListElement.appendChild(ul);
            }
        } catch (err) {
            hotFoldersListElement.innerHTML = '<p class="empty-state-small">加载热门文件夹出错</p>';
        }
    }

    async function fetchAndRenderRecentUploads(showToast = false) {
        if (!recentUploadsListElement) return;
        const password = getAuthPassword();
        if (!password) {
            renderRecentUploadsLoader('locked', '请先完成验证以查看最近上传');
            return;
        }
        renderRecentUploadsLoader('loading', '正在加载最近上传...');
        if (refreshRecentUploadsBtn) {
            refreshRecentUploadsBtn.disabled = true;
            const icon = refreshRecentUploadsBtn.querySelector('i');
            if (icon) icon.classList.add('fa-spin');
        }
        try {
            const resp = await fetch(`${getFilesApi()}?action=recentUploads&limit=6`, {
                headers: { 'Authorization': `Bearer ${password}` }
            });
            const result = await resp.json();
            if (!resp.ok || !result.success) throw new Error(result.error || `HTTP ${resp.status}`);
            const files = Array.isArray(result.files) ? result.files : [];
            if (files.length === 0) {
                recentUploadsListElement.innerHTML = '<li class="empty-state-small">近期暂无新文件上传</li>';
                return;
            }
            const frag = document.createDocumentFragment();
            files.forEach(file => {
                const li = document.createElement('li');
                li.className = 'recent-upload-item';
                const iconClass = getFileIcon(file.name, false);
                const parentPath = typeof file.parent_path === 'string' ? file.parent_path : '';
                const normalized = parentPath.endsWith('/') ? parentPath.slice(0, -1) : parentPath;
                const folderName = normalized ? normalized.split('/').filter(Boolean).pop() || '根目录' : '根目录';
                li.innerHTML = `
                    <div class="recent-upload-info">
                        <div class="recent-upload-name" title="${escapeHtml(file.name)}">
                            <i class="${iconClass}"></i>
                            <span class="recent-upload-name-text">${escapeHtml(file.name)}</span>
                        </div>
                        <div class="recent-upload-meta">
                            <span><i class="fas fa-database"></i> ${formatBytes(file.size)}</span>
                            <span><i class="fas fa-clock"></i> ${formatDate(file.uploaded)}</span>
                            <span><i class="fas fa-download"></i> ${Number(file.downloads) || 0}</span>
                        </div>
                        <div class="recent-upload-meta">
                            <span class="recent-upload-path" title="${escapeHtml(parentPath || '根目录')}">
                                <i class="fas fa-folder-open"></i> ${escapeHtml(folderName)}
                            </span>
                        </div>
                    </div>
                    <div class="recent-upload-actions">
                        <button type="button" class="recent-action-btn recent-preview-btn" title="预览"><i class="fas fa-eye"></i></button>
                        <button type="button" class="recent-action-btn recent-download-btn" title="下载"><i class="fas fa-download"></i></button>
                        <button type="button" class="recent-action-btn recent-open-btn" title="定位到所在目录"><i class="fas fa-location-arrow"></i></button>
                    </div>
                `;
                li.querySelector('.recent-preview-btn').addEventListener('click', (e) => {
                    e.stopPropagation();
                    window.previewFile(file.key, file.name, file.size);
                });
                li.querySelector('.recent-download-btn').addEventListener('click', (e) => {
                    e.stopPropagation();
                    downloadFile(file.key, e.currentTarget, file.name, file.size);
                });
                const jump = (e) => {
                    e.stopPropagation();
                    clearSearchInputOnly();
                    fetchAndDisplayFiles(parentPath, '', 1);
                };
                li.querySelector('.recent-open-btn').addEventListener('click', jump);
                li.querySelector('.recent-upload-path').addEventListener('click', jump);
                frag.appendChild(li);
            });
            recentUploadsListElement.innerHTML = '';
            recentUploadsListElement.appendChild(frag);
            if (showToast) showNotification('已刷新最近上传', 'success', 2000);
        } catch (err) {
            recentUploadsListElement.innerHTML = `<li class="empty-state-small">加载失败：${escapeHtml(err.message)}</li>`;
        } finally {
            if (refreshRecentUploadsBtn) {
                refreshRecentUploadsBtn.disabled = false;
                const icon = refreshRecentUploadsBtn.querySelector('i');
                if (icon) icon.classList.remove('fa-spin');
            }
        }
    }

    function clearSearchInputOnly() {
        currentSearch = '';
        if (searchInput) searchInput.value = '';
        updateClearSearchVisibility();
    }

    function updateBreadcrumb(prefix, isSearch = false, searchTerm = '') {
        if (!breadcrumbListElement) return;
        breadcrumbListElement.innerHTML = '';
        if (isSearch) {
            const li = document.createElement('li');
            li.className = 'breadcrumb-item';
            li.setAttribute('aria-current', 'page');
            li.innerHTML = `<i class="fas fa-search" style="margin-right: 0.5rem;"></i>搜索结果: "${escapeHtml(searchTerm)}"`;
            breadcrumbListElement.appendChild(li);
            return;
        }
        const rootLi = document.createElement('li');
        rootLi.classList.add('breadcrumb-item');
        const rootLink = document.createElement('a');
        rootLink.href = '#';
        rootLink.textContent = '根目录';
        rootLink.onclick = (e) => {
            e.preventDefault();
            clearSearchInputOnly();
            fetchAndDisplayFiles('', '', 1);
        };
        rootLi.appendChild(rootLink);
        breadcrumbListElement.appendChild(rootLi);

        if (!prefix) return;
        const parts = getPathParts(prefix);
        let acc = '';
        parts.forEach((part, idx) => {
            acc += `${part}/`;
            const pathOnClick = acc;
            const li = document.createElement('li');
            li.classList.add('breadcrumb-item');
            if (idx === parts.length - 1) {
                li.textContent = part;
                li.setAttribute('aria-current', 'page');
            } else {
                const a = document.createElement('a');
                a.href = '#';
                a.textContent = part;
                a.onclick = (e) => {
                    e.preventDefault();
                    clearSearchInputOnly();
                    fetchAndDisplayFiles(pathOnClick, '', 1);
                };
                li.appendChild(a);
            }
            breadcrumbListElement.appendChild(li);
        });
    }

    function createFileListItem(item, isDirectory, isGlobalSearch) {
        const li = document.createElement('li');
        li.className = 'file-list-item';
        li.dataset.key = item.key;
        li.dataset.itemType = isDirectory ? 'directory' : 'file';
        if (selectedItems.has(item.key)) li.classList.add('selected');

        const fileType = isDirectory ? 'folder' : getFileType(item.name);
        const iconClass = getFileIcon(item.name, isDirectory);

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.className = 'file-checkbox';
        checkbox.dataset.key = item.key;
        checkbox.checked = selectedItems.has(item.key);
        checkbox.onchange = (e) => handleItemSelection(e.target, item, isDirectory);

        const fileItemDiv = document.createElement('div');
        fileItemDiv.className = 'file-item';
        const metaContent = isDirectory
            ? '<div class="file-meta">文件夹</div>'
            : `<div class="file-meta"><span class="file-meta-stats"><span class="file-meta-seg">${formatBytes(item.size)}</span><span class="file-meta-seg">${formatDate(item.uploaded)}</span><span class="file-meta-seg"><i class="fas fa-download"></i> ${Number(item.downloads) || 0}</span></span></div>`;

        fileItemDiv.innerHTML = `
            <div class="file-icon ${fileType}">
                <i class="${iconClass}"></i>
            </div>
            <div class="file-info">
                <div class="file-name">${escapeHtml(item.name)}</div>
                ${isGlobalSearch && typeof item.parent_path === 'string' ? `<div class="file-path clickable">${escapeHtml(item.parent_path || '根目录')}</div>` : ''}
                ${metaContent}
            </div>
        `;

        const fileActionsDiv = document.createElement('div');
        fileActionsDiv.className = 'file-actions';
        const previewDisabled = !isDirectory && item.size > 300 * 1024 * 1024;
        const previewBtnHtml = !isDirectory
            ? (previewDisabled
                ? '<button type="button" class="preview-button" disabled title="超过300MB不支持预览"><i class="fas fa-eye-slash"></i></button>'
                : '<button type="button" class="preview-button" title="预览"><i class="fas fa-eye"></i></button>')
            : '';

        fileActionsDiv.innerHTML = `
            <div class="file-action-buttons">
                ${isDirectory ? `
                    <button type="button" class="enter-folder-button" title="进入文件夹"><i class="fas fa-folder-open"></i></button>
                ` : `
                    ${previewBtnHtml}
                    <button type="button" class="download-button" title="下载"><i class="fas fa-download"></i></button>
                `}
                <button type="button" class="rename-button" title="重命名"><i class="fas fa-pencil-alt"></i></button>
                <button type="button" class="move-button" title="移动到..."><i class="fas fa-folder-tree"></i></button>
                <button type="button" class="delete-button" title="删除"><i class="fas fa-trash"></i></button>
            </div>
        `;

        li.appendChild(checkbox);
        li.appendChild(fileItemDiv);
        li.appendChild(fileActionsDiv);

        // 触屏设备使用武理原版 ⋮ 按钮展开操作栏
        if (window.matchMedia('(hover: none) and (pointer: coarse)').matches) {
            const mobileToggle = document.createElement('button');
            mobileToggle.type = 'button';
            mobileToggle.className = 'mobile-actions-toggle';
            mobileToggle.title = '更多操作';
            mobileToggle.innerHTML = '<i class="fas fa-ellipsis-v"></i>';
            mobileToggle.addEventListener('click', (e) => {
                e.stopPropagation();
                document.querySelectorAll('.file-list-item.actions-visible').forEach(node => {
                    if (node !== li) node.classList.remove('actions-visible');
                });
                li.classList.toggle('actions-visible');
            });
            li.appendChild(mobileToggle);
        }

        const pathElement = li.querySelector('.file-path.clickable');
        if (pathElement) {
            pathElement.addEventListener('click', (e) => {
                e.stopPropagation();
                clearSearchInputOnly();
                fetchAndDisplayFiles(item.parent_path || '', '', 1);
            });
        }

        if (!isDirectory) {
            const previewBtn = fileActionsDiv.querySelector('.preview-button');
            if (previewBtn && !previewBtn.disabled) {
                previewBtn.onclick = (e) => { e.stopPropagation(); window.previewFile(item.key, item.name, item.size); };
            }
            const downloadBtn = fileActionsDiv.querySelector('.download-button');
            if (downloadBtn) {
                downloadBtn.onclick = (e) => { e.stopPropagation(); downloadFile(item.key, downloadBtn, item.name, item.size); };
            }
            fileItemDiv.style.cursor = 'pointer';
            fileItemDiv.onclick = () => {
                if (!isSelectionMode) window.previewFile(item.key, item.name, item.size);
            };
        } else {
            const enterBtn = fileActionsDiv.querySelector('.enter-folder-button');
            const enter = (e) => {
                e.stopPropagation();
                clearSearchInputOnly();
                fetchAndDisplayFiles(item.key, '', 1);
            };
            if (enterBtn) enterBtn.onclick = enter;
            fileItemDiv.style.cursor = 'pointer';
            fileItemDiv.onclick = () => {
                if (!isSelectionMode) {
                    clearSearchInputOnly();
                    fetchAndDisplayFiles(item.key, '', 1);
                }
            };
        }

        fileActionsDiv.querySelector('.rename-button').onclick = (e) => { e.stopPropagation(); renameFile(item.key, item.name, isDirectory); };
        fileActionsDiv.querySelector('.move-button').onclick = (e) => { e.stopPropagation(); moveItem(item.key, item.name, isDirectory); };
        fileActionsDiv.querySelector('.delete-button').onclick = (e) => { e.stopPropagation(); deleteFile(item.key, isDirectory); };

        li.onclick = (e) => {
            if (isSelectionMode && e.target.type !== 'checkbox' && !e.target.closest('button')) {
                checkbox.checked = !checkbox.checked;
                checkbox.dispatchEvent(new Event('change'));
            }
        };

        return li;
    }

    function scrollToBreadcrumb() {
        const breadcrumbNav = document.getElementById('breadcrumb-nav');
        if (!breadcrumbNav) return;
        const dockedSearch = document.querySelector('.search-container.standalone.docked');
        const headerOffset = dockedSearch ? dockedSearch.getBoundingClientRect().bottom : 80;
        const offsetPosition = breadcrumbNav.getBoundingClientRect().top + window.pageYOffset - headerOffset;
        window.scrollTo({ top: offsetPosition, behavior: 'smooth' });
    }

    function renderFileList(prefix, data, isGlobalSearch, searchTerm, pagination) {
        if (!fileListElement) return;
        const frag = document.createDocumentFragment();

        if (!isGlobalSearch && prefix !== '') {
            const parentPrefix = getParentPath(prefix);
            const backLi = document.createElement('li');
            backLi.className = 'file-list-item back-item';
            backLi.style.cursor = 'pointer';
            backLi.innerHTML = `
                <div class="file-item">
                    <div class="file-icon back-folder"><i class="fas fa-arrow-left"></i></div>
                    <div class="file-info">
                        <div class="file-name">返回上一级</div>
                        <div class="file-meta">上级目录</div>
                    </div>
                </div>
            `;
            backLi.onclick = () => {
                clearSearchInputOnly();
                fetchAndDisplayFiles(parentPrefix, '', 1);
            };
            frag.appendChild(backLi);
        }

        const dirs = Array.isArray(data.directories) ? data.directories : [];
        const files = Array.isArray(data.files) ? data.files : [];

        dirs.forEach(dir => frag.appendChild(createFileListItem(dir, true, isGlobalSearch)));
        files.forEach(file => frag.appendChild(createFileListItem(file, !!file.isDirectory, isGlobalSearch)));

        if (dirs.length === 0 && files.length === 0) {
            const emptyLi = document.createElement('li');
            emptyLi.className = 'empty-state';
            emptyLi.innerHTML = isGlobalSearch
                ? `<i class="fas fa-search u-font-large-icon"></i>找不到包含 "${escapeHtml(searchTerm)}" 的文件或文件夹`
                : `<i class="fas fa-folder-open u-font-large-icon"></i>此目录为空`;
            frag.appendChild(emptyLi);
        }

        fileListElement.innerHTML = '';
        fileListElement.appendChild(frag);
        renderPaginationControls(pagination);
        updateSelectAllButtonState();
    }

    function renderPaginationControls(paginationData) {
        const controlsContainer = document.getElementById('pagination-controls');
        if (!controlsContainer) return;
        controlsContainer.innerHTML = '';
        if (!paginationData || paginationData.totalPages <= 1) {
            controlsContainer.style.display = 'none';
            return;
        }
        controlsContainer.style.display = 'flex';
        const { currentPage: page, totalPages, totalItems } = paginationData;

        const prevButton = document.createElement('button');
        prevButton.type = 'button';
        prevButton.innerHTML = '<i class="fas fa-chevron-left"></i> <span class="pagination-btn-text">上一页</span>';
        prevButton.className = 'pagination-button';
        prevButton.disabled = page <= 1;
        prevButton.onclick = () => {
            if (page > 1) {
                scrollToBreadcrumb();
                fetchAndDisplayFiles(currentPrefix, isShowingSearchResults ? currentSearch : '', page - 1);
            }
        };
        controlsContainer.appendChild(prevButton);

        const pageInfoContainer = document.createElement('div');
        pageInfoContainer.className = 'pagination-info-container';
        pageInfoContainer.style.display = 'flex';
        pageInfoContainer.style.alignItems = 'center';

        const pageInput = document.createElement('input');
        pageInput.type = 'number';
        pageInput.min = 1;
        pageInput.max = totalPages;
        pageInput.value = page;
        pageInput.className = 'pagination-jump-input';
        pageInput.title = '输入页码跳转';
        pageInput.onchange = () => {
            let val = parseInt(pageInput.value, 10);
            if (isNaN(val) || val < 1) val = 1;
            if (val > totalPages) val = totalPages;
            if (val !== page) {
                scrollToBreadcrumb();
                fetchAndDisplayFiles(currentPrefix, isShowingSearchResults ? currentSearch : '', val);
            } else {
                pageInput.value = page;
            }
        };
        pageInput.onkeydown = (e) => { if (e.key === 'Enter') pageInput.blur(); };

        const totalPageSpan = document.createElement('span');
        totalPageSpan.textContent = ` / ${totalPages} 页(共 ${totalItems} 项)`;
        pageInfoContainer.appendChild(document.createTextNode('第 '));
        pageInfoContainer.appendChild(pageInput);
        pageInfoContainer.appendChild(totalPageSpan);
        controlsContainer.appendChild(pageInfoContainer);

        const nextButton = document.createElement('button');
        nextButton.type = 'button';
        nextButton.innerHTML = '<span class="pagination-btn-text">下一页</span> <i class="fas fa-chevron-right"></i>';
        nextButton.className = 'pagination-button';
        nextButton.disabled = page >= totalPages;
        nextButton.onclick = () => {
            if (page < totalPages) {
                scrollToBreadcrumb();
                fetchAndDisplayFiles(currentPrefix, isShowingSearchResults ? currentSearch : '', page + 1);
            }
        };
        controlsContainer.appendChild(nextButton);
    }

    async function fetchAndDisplayFiles(prefix = '', searchTerm = '', page = 1, shouldScroll = true) {
        const password = getAuthPassword();
        if (!password) {
            renderAuthGate();
            updateBreadcrumb('');
            renderPaginationControls(null);
            return;
        }

        const trimmedSearch = String(searchTerm || '').trim();
        const isGlobal = trimmedSearch !== '';
        currentSearch = trimmedSearch;
        isShowingSearchResults = isGlobal;
        if (!isGlobal) currentPrefix = prefix || '';
        currentPage = Math.max(1, page || 1);

        updateUrlHash();
        updateBreadcrumb(isGlobal ? '' : currentPrefix, isGlobal, trimmedSearch);
        highlightCurrentFolder(isGlobal ? '' : currentPrefix);
        updateUploadButtonLink();

        if (shouldScroll) {
            scrollToBreadcrumb();
        }

        renderListLoader(isGlobal ? `搜索: ${trimmedSearch}` : (currentPrefix || '资源根目录'), currentPage);
        renderPaginationControls(null);

        const requestId = ++activeRequestId;
        const params = new URLSearchParams();
        if (isGlobal) params.set('search', trimmedSearch);
        else params.set('prefix', currentPrefix);
        params.set('filter', currentFilter);
        params.set('sort', currentSort);
        params.set('page', String(currentPage));
        params.set('limit', String(ITEMS_PER_PAGE));

        try {
            const resp = await fetch(`${getFilesApi()}?${params.toString()}`, {
                headers: { 'Authorization': `Bearer ${password}` }
            });
            const result = await resp.json();
            if (requestId !== activeRequestId) return;

            if (!resp.ok || !result.success) {
                throw new Error(result.error || `HTTP ${resp.status}`);
            }

            renderFileList(
                isGlobal ? '' : currentPrefix,
                { files: result.files || [], directories: result.directories || [] },
                isGlobal,
                trimmedSearch,
                {
                    currentPage: result.currentPage || currentPage,
                    totalPages: result.totalPages || 1,
                    totalItems: result.totalItems || 0
                }
            );
        } catch (err) {
            if (requestId !== activeRequestId) return;
            fileListElement.innerHTML = `<li class="empty-state error"><i class="fas fa-exclamation-triangle u-font-large-icon"></i>获取文件列表失败: ${escapeHtml(err.message)}</li>`;
            renderPaginationControls(null);
        }
    }

    async function downloadFile(fileKey, btn, fileName, fileSize) {
        const password = getAuthPassword();
        if (!password) return showNotification('请先完成口令验证', 'error');
        const resolvedName = fileName || (fileKey.includes('/') ? fileKey.slice(fileKey.lastIndexOf('/') + 1) : fileKey);
        if (btn) btn.disabled = true;
        try {
            const url = `${window.API_ENDPOINTS.preview}?key=${encodeURIComponent(fileKey)}&expiresIn=86400`;
            const resp = await fetch(url, { headers: { 'Authorization': `Bearer ${password}` } });
            const result = await resp.json();
            if (!resp.ok || !result.success || !result.url) throw new Error(result.error || '获取下载链接失败');

            const useManager = window.DownloadManager && (!fileSize || fileSize <= 150 * 1024 * 1024);
            if (useManager) {
                window.DownloadManager.addTask([{
                    key: fileKey,
                    filename: resolvedName,
                    relativePath: resolvedName,
                    size: fileSize || 0,
                    absoluteUrl: result.url
                }], { name: resolvedName });
                showNotification(`已加入下载队列：${resolvedName}`, 'success', 2200);
            } else {
                const a = document.createElement('a');
                a.href = result.url;
                a.download = resolvedName;
                a.style.display = 'none';
                document.body.appendChild(a);
                a.click();
                a.remove();
                showNotification('已开始下载', 'success', 2500);
            }
        } catch (err) {
            showNotification(`下载失败：${err.message}`, 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    function toggleSelectionMode(forceState) {
        isSelectionMode = typeof forceState === 'boolean' ? forceState : !isSelectionMode;
        if (fileListElement) fileListElement.classList.toggle('selection-mode', isSelectionMode);
        const btn = document.getElementById('selection-mode-btn');
        const selectAllBtn = document.getElementById('select-all-btn');
        if (btn) {
            btn.classList.toggle('active', isSelectionMode);
            const span = btn.querySelector('span');
            if (span) span.textContent = isSelectionMode ? '退出选择' : '批量选择';
        }
        if (selectAllBtn) selectAllBtn.style.display = isSelectionMode ? 'inline-flex' : 'none';
        if (!isSelectionMode) {
            selectedItems.clear();
            selectedDirectoryKeys.clear();
            document.querySelectorAll('.file-checkbox').forEach(cb => { cb.checked = false; });
            document.querySelectorAll('.file-list-item.selected').forEach(el => el.classList.remove('selected'));
        }
        updateSelectionToolbar();
    }

    function handleItemSelection(checkbox, item, isDirectory) {
        const li = checkbox.closest('.file-list-item');
        if (checkbox.checked) {
            selectedItems.add(item.key);
            if (isDirectory) selectedDirectoryKeys.add(item.key);
            if (li) li.classList.add('selected');
        } else {
            selectedItems.delete(item.key);
            selectedDirectoryKeys.delete(item.key);
            if (li) li.classList.remove('selected');
        }
        updateSelectionToolbar();
    }

    function updateSelectAllButtonState() {
        const btn = document.getElementById('select-all-btn');
        if (!btn || !isSelectionMode) return;
        const cbs = Array.from(document.querySelectorAll('.file-list-item:not(.back-item) .file-checkbox'));
        const allChecked = cbs.length > 0 && cbs.every(cb => cb.checked);
        const span = btn.querySelector('span');
        if (span) span.textContent = allChecked ? '取消全选' : '全选';
    }

    function updateSelectionToolbar() {
        const toolbar = document.getElementById('selection-toolbar');
        const countEl = document.getElementById('selection-count');
        const count = selectedItems.size;
        if (toolbar) toolbar.classList.toggle('visible', isSelectionMode && count > 0);
        if (countEl) countEl.textContent = `已选择 ${count} 项`;
        updateSelectAllButtonState();
    }

    function handleSelectAll() {
        const cbs = Array.from(document.querySelectorAll('.file-list-item:not(.back-item) .file-checkbox'));
        const allChecked = cbs.length > 0 && cbs.every(cb => cb.checked);
        cbs.forEach(cb => {
            if (cb.checked === allChecked) {
                cb.checked = !allChecked;
                cb.dispatchEvent(new Event('change'));
            }
        });
    }

    async function handleBatchDownload() {
        const keys = Array.from(selectedItems);
        if (keys.length === 0) return showNotification('请先选择项目', 'info');
        const password = getAuthPassword();
        if (!password) return showNotification('请先完成口令验证', 'error');

        const btn = document.getElementById('batch-download-btn');
        if (btn) btn.disabled = true;
        try {
            const resp = await fetch(window.API_ENDPOINTS.batchDownload, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${password}` },
                body: JSON.stringify({ keys })
            });
            const result = await resp.json();
            if (!resp.ok || !result.success) throw new Error(result.error || `HTTP ${resp.status}`);
            const files = result.files || [];
            if (files.length === 0) throw new Error('所选项目中没有可下载的文件');
            if (files.length > 60) return showNotification('一次打包最多支持 60 个文件，请分批选择', 'warning');

            if (window.DownloadManager) {
                const taskName = keys.length === 1 && selectedDirectoryKeys.has(keys[0])
                    ? `${keys[0].replace(/\/+$/, '').split('/').pop()}.zip`
                    : `打包下载 (${files.length} 个文件)`;
                window.DownloadManager.addTask(files, { name: taskName, zipName: taskName.endsWith('.zip') ? taskName : undefined });
                showNotification(`已加入打包下载队列（共 ${files.length} 个文件）`, 'success');
                toggleSelectionMode(false);
            }
        } catch (err) {
            showNotification(`批量打包失败：${err.message}`, 'error');
        } finally {
            if (btn) btn.disabled = false;
        }
    }

    async function runWithAdmin(modalOptions, action) {
        const adminPass = getAdminPassword();
        if (adminPass) { await action(adminPass); return; }
        await window.createAuthModal({ ...modalOptions, action });
    }

    async function deleteFile(key, isDirectory) {
        const ok = await showConfirmation({
            title: '确认删除',
            message: `你确定要永久删除 “${escapeHtml(key)}” 吗？<br><b>此操作不可逆！</b>`,
            confirmText: '永久删除',
            confirmClass: 'confirm-btn-danger'
        });
        if (!ok) return;
        try {
            await runWithAdmin({
                title: '管理员验证',
                subtitle: `删除 "${key}" 需要管理员密码`,
                placeholder: '请输入管理员密码',
                buttonText: '确认删除',
                iconClass: 'fa-trash'
            }, async (adminPassword) => {
                const resp = await fetch(getFilesApi(), {
                    method: 'DELETE',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${getAuthPassword()}` },
                    body: JSON.stringify({ key, adminPassword })
                });
                const result = await resp.json();
                if (!resp.ok || !result.success) throw new Error(result.error || '删除失败');
                showNotification(`已删除 "${key}"`, 'success');
                refreshAfterMutation(isDirectory);
            });
        } catch (err) {
            if (err.message !== '用户取消验证') showNotification(`删除失败：${err.message}`, 'error');
        }
    }

    async function handleBatchDelete() {
        const keys = Array.from(selectedItems);
        if (keys.length === 0) return;
        const ok = await showConfirmation({
            title: '确认批量删除',
            message: `确定要永久删除选中的 <b>${keys.length}</b> 个项目吗？<br><b>此操作不可逆！</b>`,
            confirmText: '永久删除',
            confirmClass: 'confirm-btn-danger'
        });
        if (!ok) return;
        try {
            await runWithAdmin({
                title: '管理员验证',
                subtitle: `批量删除 ${keys.length} 个项目`,
                placeholder: '请输入管理员密码',
                buttonText: '确认删除',
                iconClass: 'fa-trash'
            }, async (adminPassword) => {
                const resp = await fetch(getFilesApi(), {
                    method: 'DELETE',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${getAuthPassword()}` },
                    body: JSON.stringify({ keys, adminPassword })
                });
                const result = await resp.json();
                if (!resp.ok || !result.success) throw new Error(result.error || '批量删除失败');
                showNotification(`已删除 ${keys.length} 个项目`, 'success');
                toggleSelectionMode(false);
                refreshAfterMutation(true);
            });
        } catch (err) {
            if (err.message !== '用户取消验证') showNotification(`批量删除失败：${err.message}`, 'error');
        }
    }

    async function renameFile(key, currentName, isDirectory) {
        let newName;
        try {
            newName = await showPrompt({
                title: '重命名',
                message: `为 "${currentName}" 输入新名称:`,
                initialValue: currentName,
                confirmText: '重命名'
            });
        } catch (_) { return; }
        newName = (newName || '').trim();
        if (!newName || newName === currentName) return;
        if (newName.includes('/')) return showNotification('名称不能包含斜杠 /', 'warning');

        try {
            await runWithAdmin({
                title: '管理员验证',
                subtitle: `将 "${currentName}" 重命名为 "${newName}"`,
                placeholder: '请输入管理员密码',
                buttonText: '确认重命名',
                iconClass: 'fa-pencil-alt'
            }, async (adminPassword) => {
                const resp = await fetch(getFilesApi(), {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${getAuthPassword()}` },
                    body: JSON.stringify({ key, newName, adminPassword })
                });
                const result = await resp.json();
                if (!resp.ok || !result.success) throw new Error(result.error || '重命名失败');
                showNotification(`已重命名为 "${newName}"`, 'success');
                refreshAfterMutation(isDirectory);
            });
        } catch (err) {
            if (err.message !== '用户取消验证') showNotification(`重命名失败：${err.message}`, 'error');
        }
    }

    async function moveItem(key, currentName, isDirectory) {
        let dest;
        try { dest = await showDirectoryPicker([key]); } catch (_) { return; }
        try {
            await runWithAdmin({
                title: '管理员验证',
                subtitle: `将 "${currentName}" 移动到 "${dest || '根目录'}"`,
                placeholder: '请输入管理员密码',
                buttonText: '确认移动',
                iconClass: 'fa-folder-tree'
            }, async (adminPassword) => {
                const resp = await fetch(getFilesApi(), {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${getAuthPassword()}` },
                    body: JSON.stringify({ sourceKey: key, destinationPath: dest, adminPassword })
                });
                const result = await resp.json();
                if (!resp.ok || !result.success) throw new Error(result.error || '移动失败');
                showNotification(`已移动到 "${dest || '根目录'}"`, 'success');
                refreshAfterMutation(isDirectory);
            });
        } catch (err) {
            if (err.message !== '用户取消验证') showNotification(`移动失败：${err.message}`, 'error');
        }
    }

    async function handleBatchMove() {
        const keysToMove = Array.from(selectedItems);
        if (keysToMove.length === 0) return;
        let dest;
        try { dest = await showDirectoryPicker(keysToMove); } catch (_) { return; }
        try {
            await runWithAdmin({
                title: '管理员验证',
                subtitle: `将 ${keysToMove.length} 个项目移动到 "${dest || '根目录'}"`,
                placeholder: '请输入管理员密码',
                buttonText: '确认移动',
                iconClass: 'fa-folder-tree'
            }, async (adminPassword) => {
                const resp = await fetch(getFilesApi(), {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${getAuthPassword()}` },
                    body: JSON.stringify({ sourceKeys: keysToMove, destinationPath: dest, adminPassword })
                });
                const result = await resp.json();
                if (!Array.isArray(result.results) && (!resp.ok || !result.success)) {
                    throw new Error(result.error || '批量移动失败');
                }
                const itemResults = Array.isArray(result.results) ? result.results : [];
                let okCount = 0;
                const errors = [];
                for (const r of itemResults) {
                    if (r && r.success) okCount++;
                    else {
                        const raw = r?.sourceKey || '';
                        const name = (raw.endsWith('/') ? raw.slice(0, -1) : raw).split('/').pop() || raw;
                        errors.push(`- ${escapeHtml(name)}: ${escapeHtml(r?.error || '未知错误')}`);
                    }
                }
                if (errors.length > 0) {
                    showNotification(`移动完成：${okCount} 个成功，${errors.length} 个失败<br>${errors.join('<br>')}`, 'error', 6000);
                } else {
                    showNotification(`成功移动了 ${okCount || keysToMove.length} 个项目`, 'success');
                }
                toggleSelectionMode(false);
                refreshAfterMutation(true);
            });
        } catch (err) {
            if (err.message !== '用户取消验证') showNotification(`批量移动失败：${err.message}`, 'error');
        }
    }

    function showDirectoryPicker(itemsToMove = []) {
        return new Promise(async (resolve, reject) => {
            const password = getAuthPassword();
            if (!password) return reject(new Error('需要验证'));

            const modalOverlay = document.createElement('div');
            modalOverlay.className = 'confirmation-modal-overlay';
            const loaderHtml = typeof window.renderPrismLoaderMarkup === 'function'
                ? window.renderPrismLoaderMarkup({ icon: 'fas fa-folder-tree', text: '正在加载目录树', size: 'inline' })
                : '<div class="loading-spinner"></div>';

            const pathSelectorHtml = `
                <div class="picker-path-selector">
                    <label class="resolve-label"><i class="fas fa-folder-open"></i> 目标目录</label>
                    <div class="path-dropdown-wrapper">
                        <button type="button" id="picker-path-btn" class="path-dropdown-btn">
                            <span class="selected-path">点击选择目录</span>
                            <i class="fas fa-chevron-down"></i>
                        </button>
                        <div id="picker-path-dropdown" class="path-dropdown-menu">
                            <div class="path-dropdown-header">
                                <span>选择目标目录</span>
                                <button type="button" id="picker-clear-path-btn" class="clear-path-btn" title="清空已选目录"><i class="fas fa-trash-can"></i><span>清空</span></button>
                            </div>
                            <div class="path-search-wrapper">
                                <input type="text" id="picker-path-search" class="path-search-input" placeholder="搜索目录...">
                            </div>
                            <div id="picker-path-tree-container" class="path-tree-container">
                                ${loaderHtml}
                            </div>
                        </div>
                    </div>
                </div>
            `;

            modalOverlay.innerHTML = `
                <div class="confirmation-modal directory-picker-modal">
                    <div class="modal-header">
                        <h3 class="modal-title">选择目标文件夹</h3>
                        <button type="button" class="close-btn" aria-label="关闭">&times;</button>
                    </div>
                    <p class="modal-subtitle">将 ${itemsToMove.length} 个项目移动到:</p>
                    ${pathSelectorHtml}
                    <div class="confirmation-buttons">
                        <button type="button" class="confirm-btn-cancel">取消</button>
                        <button type="button" class="confirm-btn" disabled>移动</button>
                    </div>
                </div>
            `;
            document.body.appendChild(modalOverlay);

            const treeContainer = modalOverlay.querySelector('#picker-path-tree-container');
            const confirmBtn = modalOverlay.querySelector('.confirm-btn');
            const pathBtn = modalOverlay.querySelector('#picker-path-btn');
            const pathDropdown = modalOverlay.querySelector('#picker-path-dropdown');
            const clearPathBtn = modalOverlay.querySelector('#picker-clear-path-btn');
            const searchInput = modalOverlay.querySelector('#picker-path-search');

            const updatePathBtnLabel = () => {
                const labelEl = pathBtn?.querySelector('.selected-path');
                if (!labelEl) return;
                labelEl.textContent = selectedPath !== null ? (selectedPath || '根目录') : '点击选择目录';
            };

            let selectedPath = null;
            let pickerTree = null;
            let closed = false;

            const closeModal = (value) => {
                if (closed) return;
                closed = true;
                if (window.AccessibleModal) {
                    window.AccessibleModal.close(modalOverlay);
                }
                modalOverlay.classList.add('closing');
                let finalized = false;
                const finalize = () => {
                    if (finalized) return;
                    finalized = true;
                    if (modalOverlay.parentNode) document.body.removeChild(modalOverlay);
                    if (value !== null) resolve(value);
                    else reject(new Error('User cancelled'));
                };
                modalOverlay.addEventListener('animationend', finalize, { once: true });
                setTimeout(finalize, 400);
            };

            if (window.AccessibleModal) {
                window.AccessibleModal.open(modalOverlay, {
                    onClose: () => closeModal(null)
                });
            }

            confirmBtn.addEventListener('click', () => closeModal(selectedPath));
            modalOverlay.querySelector('.confirm-btn-cancel').addEventListener('click', () => closeModal(null));
            modalOverlay.querySelector('.close-btn').addEventListener('click', () => closeModal(null));
            modalOverlay.addEventListener('mousedown', (e) => {
                if (e.target === modalOverlay) closeModal(null);
            });

            if (pathBtn && pathDropdown) {
                pathBtn.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    pathDropdown.classList.toggle('open');
                    pathBtn.classList.toggle('open');
                    if (pathDropdown.classList.contains('open') && searchInput) {
                        setTimeout(() => searchInput.focus(), 100);
                    }
                });
            }

            if (searchInput) {
                searchInput.addEventListener('click', (e) => e.stopPropagation());
                searchInput.addEventListener('input', (e) => {
                    try {
                        if (pickerTree) pickerTree.ensureAllRendered();
                        if (typeof window.filterTreeByKeyword === 'function') {
                            window.filterTreeByKeyword(treeContainer, e.target.value, {
                                nodeSelector: '.path-tree-node',
                                itemSelector: '.path-tree-item',
                                nameSelector: '.path-folder-name',
                                listSelector: '.path-tree-list',
                                toggleSelector: '.path-toggle-icon',
                                useTransform: true
                            });
                        }
                    } catch (_) { }
                });
            }

            if (clearPathBtn) {
                clearPathBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    selectedPath = null;
                    updatePathBtnLabel();
                    treeContainer?.querySelectorAll('.path-tree-item').forEach(item => {
                        item.classList.remove('selected');
                    });
                    pathDropdown?.classList.remove('open');
                    pathBtn?.classList.remove('open');
                    confirmBtn.disabled = true;
                });
            }

            modalOverlay.addEventListener('click', (e) => {
                if (pathDropdown && !pathDropdown.contains(e.target) && !pathBtn?.contains(e.target)) {
                    pathDropdown.classList.remove('open');
                    pathBtn?.classList.remove('open');
                }
            });

            try {
                const res = await window.fetchCached(
                    `${getFilesApi()}?action=listAllDirs`,
                    'listAllDirs',
                    60 * 60 * 1000,
                    { headers: { 'Authorization': `Bearer ${password}` } }
                );
                if (!res || !res.success) throw new Error(res?.error || '无法加载文件夹列表');

                pickerTree = new LazyFolderTree({
                    container: treeContainer,
                    rootLabel: '根目录',
                    rootIconClass: 'fas fa-home path-folder-icon',
                    folderIconClass: 'fas fa-folder path-folder-icon',
                    toggleClassName: 'path-toggle-icon',
                    nameClassName: 'path-folder-name',
                    nodeClassName: 'path-tree-node',
                    itemClassName: 'path-tree-item',
                    listClassName: 'path-tree-list',
                    selectionMode: true,
                    useTransformToggle: true,
                    onSelect: function (nodeContent, path) {
                        const isInvalidMove = itemsToMove.some(itemKey => {
                            if (!itemKey || !itemKey.endsWith('/')) return false;
                            return path.startsWith(itemKey);
                        });
                        if (isInvalidMove) {
                            showNotification('不能将文件夹移动到其自身或其子文件夹中。', 'error');
                            return;
                        }
                        if (selectedPath !== null) {
                            const prevSelected = treeContainer.querySelector('.path-tree-item.selected');
                            if (prevSelected) prevSelected.classList.remove('selected');
                        }
                        nodeContent.classList.add('selected');
                        selectedPath = path;
                        confirmBtn.disabled = false;
                        updatePathBtnLabel();
                    }
                });
                pickerTree.render(res.directories || []);
            } catch (err) {
                if (treeContainer) {
                    treeContainer.innerHTML = `<p class="u-text-secondary-small">${escapeHtml(err.message)}</p>`;
                }
            }
        });
    }

    function refreshAfterMutation(refreshTree = false) {
        window.clearApiCache('stats');
        window.clearApiCache('hotFolders');
        fetchAndDisplayFiles(currentPrefix, isShowingSearchResults ? currentSearch : '', currentPage, false);
        fetchFileStats(true);
        fetchAndRenderRecentUploads();
        if (refreshTree) {
            window.clearApiCache('listAllDirs');
            fetchAndBuildFolderTree(true);
        }
    }

    function closeMobileSidebar() {
        document.body.classList.remove('mobile-sidebar-visible');
        const toggle = document.getElementById('mobile-sidebar-toggle');
        const icon = toggle && toggle.querySelector('i');
        if (icon) { icon.classList.remove('fa-times'); icon.classList.add('fa-bars'); }
    }

    function loadAllAfterAuth() {
        readUrlHash();
        syncFilterAndSortUI();
        const hasInitialTarget = !!(currentPrefix || currentSearch || currentPage > 1);
        fetchAndDisplayFiles(currentPrefix, currentSearch, currentPage, hasInitialTarget);
        fetchFileStats();
        fetchAndBuildFolderTree();
        fetchAndRenderHotFolders();
        fetchAndRenderRecentUploads();
    }

    document.addEventListener('authSuccess', loadAllAfterAuth);
    document.addEventListener('authRestored', loadAllAfterAuth);
    document.addEventListener('authLogout', () => {
        sidebarTree = null;
        currentPrefix = '';
        currentSearch = '';
        currentPage = 1;
        isShowingSearchResults = false;
        if (isSelectionMode) toggleSelectionMode(false);
        if (searchInput) searchInput.value = '';
        updateClearSearchVisibility();
        renderFolderTreeSkeleton();
        renderHotFoldersSkeleton();
        renderRecentUploadsLoader('locked', '请先完成验证以查看最近上传');
        fetchFileStats();
        renderAuthGate();
        updateBreadcrumb('');
        renderPaginationControls(null);
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    });

    document.addEventListener('DOMContentLoaded', () => {
        initThemeSwitcher();
        createParticleBackground();
        readUrlHash();
        syncFilterAndSortUI();

        if (!isUserAuthenticated()) {
            renderAuthGate();
            updateBreadcrumb('');
        }

        async function launchTutorialLazy() {
            if (typeof Shepherd !== 'undefined' && typeof window.startTutorial === 'function') {
                return window.startTutorial();
            }
            const btn = document.getElementById('tutorial-btn');
            if (btn) {
                btn.disabled = true;
                btn.classList.add('tutorial-loading');
            }
            try {
                if (window.LazyLoader) await window.LazyLoader.loadShepherd();
                if (typeof window.startTutorial === 'function') {
                    return window.startTutorial();
                }
                throw new Error('教程函数未找到');
            } catch (_) {
                showNotification('无法加载教程，请刷新页面重试。', 'error');
            } finally {
                if (btn) {
                    btn.disabled = false;
                    btn.classList.remove('tutorial-loading');
                }
            }
        }

        const tutorialBtn = document.getElementById('tutorial-btn');
        if (tutorialBtn) {
            tutorialBtn.addEventListener('click', launchTutorialLazy);
        }

        // 首次访问自动提示开启新手教程（100% 复刻 whut-resource）
        if (!localStorage.getItem('hasSeenTutorial')) {
            setTimeout(async () => {
                if (typeof showConfirmation === 'function') {
                    const shouldStart = await showConfirmation({
                        title: '👋 欢迎来到生科树洞',
                        message: '检测到你可能是初次访问，建议查看新手教程以了解如何快速搜索、预览、打包下载与上传资料。<br><br>是否立即开启教程？',
                        confirmText: '🚀 开启教程',
                        cancelText: '暂不需要'
                    });
                    localStorage.setItem('hasSeenTutorial', 'true');
                    if (shouldStart) {
                        launchTutorialLazy();
                    }
                }
            }, 1500);
        }

        if (refreshRecentUploadsBtn) {
            refreshRecentUploadsBtn.addEventListener('click', () => fetchAndRenderRecentUploads(true));
        }

        const breadcrumbHome = document.querySelector('.breadcrumb-home');
        if (breadcrumbHome) {
            breadcrumbHome.style.cursor = 'pointer';
            breadcrumbHome.title = '返回根目录';
            breadcrumbHome.addEventListener('click', () => {
                clearSearchInputOnly();
                fetchAndDisplayFiles('', '', 1);
            });
        }

        // 点击空白处收起触屏端文件操作菜单
        document.addEventListener('click', (e) => {
            if (!e.target.closest('.file-actions') && !e.target.closest('.mobile-actions-toggle')) {
                document.querySelectorAll('.file-list-item.actions-visible').forEach(el => {
                    el.classList.remove('actions-visible');
                });
            }
        });

        document.querySelectorAll('#filter-type-tabs .filter-type-tab').forEach(btn => {
            btn.addEventListener('click', () => {
                const nextFilter = btn.dataset.value || 'all';
                if (nextFilter === currentFilter) return;
                currentFilter = nextFilter;
                syncFilterAndSortUI();
                fetchAndDisplayFiles(currentPrefix, isShowingSearchResults ? currentSearch : '', 1);
            });
        });

        const sortTrigger = document.getElementById('sort-trigger');
        const sortOptions = document.getElementById('sort-options');
        if (sortTrigger && sortOptions) {
            sortTrigger.addEventListener('click', (e) => {
                e.stopPropagation();
                sortOptions.classList.toggle('show');
                sortTrigger.classList.toggle('active');
            });
            sortOptions.addEventListener('click', (e) => {
                const item = e.target.closest('.dropdown-item');
                if (!item) return;
                const nextSort = item.dataset.value;
                if (SORT_LABELS[nextSort]) {
                    currentSort = nextSort;
                    localStorage.setItem('sd_sort', currentSort);
                    syncFilterAndSortUI();
                    fetchAndDisplayFiles(currentPrefix, isShowingSearchResults ? currentSearch : '', 1);
                }
                sortOptions.classList.remove('show');
                sortTrigger.classList.remove('active');
            });
            document.addEventListener('click', (e) => {
                if (!sortTrigger.contains(e.target) && !sortOptions.contains(e.target)) {
                    sortOptions.classList.remove('show');
                    sortTrigger.classList.remove('active');
                }
            });
        }

        const performSearch = () => {
            const term = searchInput ? searchInput.value.trim() : '';
            updateClearSearchVisibility();
            fetchAndDisplayFiles(term ? '' : currentPrefix, term, 1);
        };
        if (searchButton) searchButton.addEventListener('click', performSearch);
        if (searchInput) {
            searchInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') performSearch(); });
            searchInput.addEventListener('input', () => {
                updateClearSearchVisibility();
                if (!searchInput.value.trim() && isShowingSearchResults) fetchAndDisplayFiles(currentPrefix, '', 1);
            });
        }
        if (clearSearchBtn && searchInput) {
            clearSearchBtn.addEventListener('click', () => {
                searchInput.value = '';
                updateClearSearchVisibility();
                if (isShowingSearchResults) fetchAndDisplayFiles(currentPrefix, '', 1);
                searchInput.focus();
            });
        }

        const selectionBtn = document.getElementById('selection-mode-btn');
        if (selectionBtn) selectionBtn.addEventListener('click', () => toggleSelectionMode());
        const selectAllBtn = document.getElementById('select-all-btn');
        if (selectAllBtn) selectAllBtn.addEventListener('click', handleSelectAll);
        const batchDownloadBtn = document.getElementById('batch-download-btn');
        if (batchDownloadBtn) batchDownloadBtn.addEventListener('click', handleBatchDownload);
        const batchMoveBtn = document.getElementById('batch-move-btn');
        if (batchMoveBtn) batchMoveBtn.addEventListener('click', handleBatchMove);
        const batchDeleteBtn = document.getElementById('batch-delete-btn');
        if (batchDeleteBtn) batchDeleteBtn.addEventListener('click', handleBatchDelete);

        const mobileSidebarToggle = document.getElementById('mobile-sidebar-toggle');
        const sidebar = document.getElementById('folder-tree-container');
        if (mobileSidebarToggle && sidebar) {
            const overlay = document.createElement('div');
            overlay.className = 'mobile-sidebar-overlay';
            document.body.appendChild(overlay);
            mobileSidebarToggle.addEventListener('click', (e) => {
                e.stopPropagation();
                const open = document.body.classList.toggle('mobile-sidebar-visible');
                const icon = mobileSidebarToggle.querySelector('i');
                if (icon) { icon.classList.toggle('fa-times', open); icon.classList.toggle('fa-bars', !open); }
            });
            overlay.addEventListener('click', closeMobileSidebar);
        }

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

    window.fetchAndDisplayFiles = fetchAndDisplayFiles;
    window.downloadFile = downloadFile;
    window.getCurrentPath = getCurrentPath;
})();
