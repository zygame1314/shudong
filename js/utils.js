(function () {
    'use strict';

    function escapeHtml(text) {
        if (text === null || text === undefined) return '';
        return String(text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function formatBytes(bytes, decimals = 2) {
        if (!bytes || bytes <= 0 || isNaN(bytes)) return '0 B';
        const k = 1024;
        const dm = decimals < 0 ? 0 : decimals;
        const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
        const i = Math.min(sizes.length - 1, Math.max(0, Math.floor(Math.log(bytes) / Math.log(k))));
        return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
    }

    function formatDate(dateString) {
        if (!dateString) return '';
        if (typeof formatServerRelativeTime === 'function') {
            return formatServerRelativeTime(dateString, { showMonthsYears: true });
        }
        const d = new Date(dateString);
        return isNaN(d.getTime()) ? '' : d.toLocaleDateString('zh-CN');
    }

    function getFileExtension(fileName) {
        if (!fileName || typeof fileName !== 'string') return '';
        const idx = fileName.lastIndexOf('.');
        return idx >= 0 ? fileName.slice(idx + 1).toLowerCase() : '';
    }

    function getFileIcon(fileName, isDirectory = false) {
        if (isDirectory) return 'fas fa-folder';
        const ext = getFileExtension(fileName);
        const iconMap = {
            pdf: 'fas fa-file-pdf',
            doc: 'fas fa-file-word',
            docx: 'fas fa-file-word',
            rtf: 'fas fa-file-word',
            odt: 'fas fa-file-word',
            xls: 'fas fa-file-excel',
            xlsx: 'fas fa-file-excel',
            csv: 'fas fa-file-csv',
            ods: 'fas fa-file-excel',
            ppt: 'fas fa-file-powerpoint',
            pptx: 'fas fa-file-powerpoint',
            odp: 'fas fa-file-powerpoint',
            txt: 'fas fa-file-alt',
            log: 'fas fa-file-alt',
            md: 'fas fa-file-code',
            json: 'fas fa-file-code',
            xml: 'fas fa-file-code',
            html: 'fas fa-file-code',
            htm: 'fas fa-file-code',
            css: 'fas fa-file-code',
            js: 'fas fa-file-code',
            ts: 'fas fa-file-code',
            py: 'fas fa-file-code',
            java: 'fas fa-file-code',
            c: 'fas fa-file-code',
            cpp: 'fas fa-file-code',
            h: 'fas fa-file-code',
            go: 'fas fa-file-code',
            rs: 'fas fa-file-code',
            sql: 'fas fa-file-code',
            sh: 'fas fa-file-code',
            yaml: 'fas fa-file-code',
            yml: 'fas fa-file-code',
            jpg: 'fas fa-file-image',
            jpeg: 'fas fa-file-image',
            png: 'fas fa-file-image',
            gif: 'fas fa-file-image',
            webp: 'fas fa-file-image',
            bmp: 'fas fa-file-image',
            svg: 'fas fa-file-image',
            mp4: 'fas fa-file-video',
            avi: 'fas fa-file-video',
            mov: 'fas fa-file-video',
            mkv: 'fas fa-file-video',
            webm: 'fas fa-file-video',
            mp3: 'fas fa-file-audio',
            wav: 'fas fa-file-audio',
            ogg: 'fas fa-file-audio',
            m4a: 'fas fa-file-audio',
            flac: 'fas fa-file-audio',
            aac: 'fas fa-file-audio',
            zip: 'fas fa-file-archive',
            rar: 'fas fa-file-archive',
            '7z': 'fas fa-file-archive',
            tar: 'fas fa-file-archive',
            gz: 'fas fa-file-archive'
        };
        return iconMap[ext] || 'fas fa-file';
    }

    function getFileType(fileName) {
        const ext = getFileExtension(fileName);
        if (ext === 'pdf') return 'pdf';
        if (['doc', 'docx', 'rtf', 'odt'].includes(ext)) return 'doc';
        if (['xls', 'xlsx', 'csv', 'ods'].includes(ext)) return 'excel';
        if (['ppt', 'pptx', 'odp'].includes(ext)) return 'ppt';
        if (['txt', 'md', 'log', 'json', 'xml', 'html', 'htm', 'css', 'js', 'ts', 'py', 'java', 'c', 'cpp', 'h', 'go', 'rs', 'sql', 'sh', 'yaml', 'yml'].includes(ext)) return 'text';
        if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'svg'].includes(ext)) return 'image';
        if (['mp4', 'avi', 'mov', 'mkv', 'webm'].includes(ext)) return 'video';
        if (['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'].includes(ext)) return 'audio';
        if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return 'archive';
        return 'default';
    }

    function showNotification(message, type = 'info', duration = 3500) {
        let container = document.getElementById('notification-container');
        if (!container) {
            container = document.createElement('div');
            container.id = 'notification-container';
            container.style.cssText = 'position:fixed;top:82px;right:20px;z-index:10050;display:flex;flex-direction:column;align-items:flex-end;gap:10px;max-width:calc(100vw - 32px);pointer-events:none;';
            document.body.appendChild(container);
        }

        const colors = {
            success: 'linear-gradient(135deg, #27AE60, #2ECC71)',
            error: 'linear-gradient(135deg, #E74C3C, #FF6B6B)',
            warning: 'linear-gradient(135deg, #E67E22, #F39C12)',
            info: 'linear-gradient(135deg, #2E8B57, #3CB371)'
        };
        const icons = {
            success: 'fas fa-check-circle',
            error: 'fas fa-exclamation-circle',
            warning: 'fas fa-exclamation-triangle',
            info: 'fas fa-info-circle'
        };

        const note = document.createElement('div');
        note.className = `toast-notification notification notification-${type}`;
        note.style.cssText = `
            pointer-events:auto;
            display:flex;align-items:center;gap:0.6rem;
            padding:0.8rem 1.2rem;
            background:${colors[type] || colors.info};
            color:#fff;
            border-radius:12px;
            box-shadow:0 8px 24px rgba(0,0,0,0.18);
            transform:translateX(calc(100% + 24px));
            opacity:0;
            transition:transform 0.3s cubic-bezier(0.22,1,0.36,1), opacity 0.3s ease;
            max-width:440px;
            font-size:0.9rem;
            font-weight:500;
            line-height:1.45;
            cursor:pointer;
            word-break:break-word;
        `;
        const iconEl = document.createElement('i');
        iconEl.className = icons[type] || icons.info;
        iconEl.style.flexShrink = '0';
        const textEl = document.createElement('span');
        textEl.textContent = String(message ?? '');
        note.appendChild(iconEl);
        note.appendChild(textEl);
        container.appendChild(note);

        requestAnimationFrame(() => {
            note.style.transform = 'translateX(0)';
            note.style.opacity = '1';
        });

        let removed = false;
        const remove = () => {
            if (removed) return;
            removed = true;
            note.style.transform = 'translateX(calc(100% + 24px))';
            note.style.opacity = '0';
            setTimeout(() => {
                note.remove();
                if (container.children.length === 0) container.remove();
            }, 320);
        };
        const timer = setTimeout(remove, duration);
        note.addEventListener('click', () => {
            clearTimeout(timer);
            remove();
        });
    }

    function showConfirmation({
        title = '确认操作',
        message = '',
        confirmText = '确认',
        cancelText = '取消',
        confirmClass = ''
    }) {
        return new Promise((resolve) => {
            const modalOverlay = document.createElement('div');
            modalOverlay.className = 'confirmation-modal-overlay';
            const modal = document.createElement('div');
            modal.className = 'confirmation-modal';

            const h3 = document.createElement('h3');
            h3.textContent = title;
            const p = document.createElement('p');
            p.innerHTML = message; // 调用方需对动态数据使用 escapeHtml

            const btns = document.createElement('div');
            btns.className = 'confirmation-buttons';
            const cancelBtn = document.createElement('button');
            cancelBtn.type = 'button';
            cancelBtn.className = 'confirm-btn-cancel';
            cancelBtn.textContent = cancelText;
            const confirmBtn = document.createElement('button');
            confirmBtn.type = 'button';
            confirmBtn.className = `confirm-btn ${confirmClass}`.trim();
            confirmBtn.textContent = confirmText;

            btns.appendChild(cancelBtn);
            btns.appendChild(confirmBtn);
            modal.appendChild(h3);
            modal.appendChild(p);
            modal.appendChild(btns);
            modalOverlay.appendChild(modal);
            document.body.appendChild(modalOverlay);

            let closed = false;
            const close = (result) => {
                if (closed) return;
                closed = true;
                if (window.AccessibleModal) {
                    window.AccessibleModal.close(modalOverlay);
                } else {
                    document.removeEventListener('keydown', onKey);
                }
                modalOverlay.classList.add('closing');
                setTimeout(() => {
                    modalOverlay.remove();
                    resolve(result);
                }, 220);
            };
            const onKey = (e) => {
                if (e.key === 'Escape') close(false);
            };
            if (window.AccessibleModal) {
                window.AccessibleModal.open(modalOverlay, { onClose: () => close(false) });
            } else {
                document.addEventListener('keydown', onKey);
            }
            confirmBtn.addEventListener('click', () => close(true));
            cancelBtn.addEventListener('click', () => close(false));
            modalOverlay.addEventListener('click', (e) => {
                if (e.target === modalOverlay) close(false);
            });
        });
    }

    function showPrompt({
        title = '请输入',
        message = '',
        initialValue = '',
        placeholder = '',
        confirmText = '确认',
        cancelText = '取消'
    }) {
        return new Promise((resolve, reject) => {
            const modalOverlay = document.createElement('div');
            modalOverlay.className = 'confirmation-modal-overlay';
            modalOverlay.innerHTML = `
                <div class="confirmation-modal">
                    <h3>${escapeHtml(title)}</h3>
                    <p>${escapeHtml(message)}</p>
                    <div class="prompt-input-container">
                        <input type="text" id="prompt-input" placeholder="${escapeHtml(placeholder)}" value="${escapeHtml(initialValue)}">
                    </div>
                    <div class="confirmation-buttons">
                        <button type="button" class="confirm-btn-cancel">${escapeHtml(cancelText)}</button>
                        <button type="button" class="confirm-btn">${escapeHtml(confirmText)}</button>
                    </div>
                </div>
            `;
            document.body.appendChild(modalOverlay);
            const input = modalOverlay.querySelector('#prompt-input');
            requestAnimationFrame(() => {
                input.focus();
                input.select();
            });

            let closed = false;
            const close = (value) => {
                if (closed) return;
                closed = true;
                if (window.AccessibleModal) {
                    window.AccessibleModal.close(modalOverlay);
                }
                modalOverlay.classList.add('closing');
                setTimeout(() => {
                    modalOverlay.remove();
                    if (value !== null) resolve(value);
                    else reject(new Error('User cancelled'));
                }, 220);
            };
            if (window.AccessibleModal) {
                window.AccessibleModal.open(modalOverlay, {
                    initialFocus: '#prompt-input',
                    onClose: () => close(null)
                });
            }
            modalOverlay.querySelector('.confirm-btn').addEventListener('click', () => close(input.value));
            modalOverlay.querySelector('.confirm-btn-cancel').addEventListener('click', () => close(null));
            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') close(input.value);
                else if (e.key === 'Escape') close(null);
            });
            modalOverlay.addEventListener('click', (e) => {
                if (e.target === modalOverlay) close(null);
            });
        });
    }

    // 10 套主题菜单（复用 whut-resource base.css 类名，默认 light 为生科树洞绿）
    const THEMES = [
        { id: 'light', name: '生科浅绿', icon: 'fa-sun', color: '#2E8B57', bg: '#FFFFFF' },
        { id: 'dark', name: '静谧深空', icon: 'fa-moon', color: '#3CB371', bg: '#1A1A2E' },
        { id: 'forest', name: '森系护眼', icon: 'fa-leaf', color: '#16A34A', bg: '#F0FDF4' },
        { id: 'ocean', name: '蔚蓝海洋', icon: 'fa-water', color: '#0EA5E9', bg: '#F0F9FF' },
        { id: 'sepia', name: '复古羊皮', icon: 'fa-book-open', color: '#8B5A2B', bg: '#F5E6C8' },
        { id: 'nord', name: '极光北欧', icon: 'fa-snowflake', color: '#5E81AC', bg: '#ECEFF4' },
        { id: 'rose', name: '樱花粉韵', icon: 'fa-heart', color: '#FF7B9D', bg: '#FFF5F7' },
        { id: 'cyberpunk', name: '赛博霓虹', icon: 'fa-bolt', color: '#00F0FF', bg: '#0D0D14' },
        { id: 'terminal', name: '琥珀终端', icon: 'fa-terminal', color: '#FFAE00', bg: '#14100A' },
        { id: 'volcano', name: '赤焰熔岩', icon: 'fa-fire', color: '#FF4500', bg: '#1A0A0A' }
    ];

    function updateThemeToggleIcon(theme) {
        const btn = document.getElementById('theme-toggle');
        if (!btn) return;
        const icon = btn.querySelector('i');
        const info = THEMES.find(t => t.id === theme) || THEMES[0];
        if (icon) {
            icon.className = `fas ${info.icon}`;
        }
        const metaTheme = document.querySelector('meta[name="theme-color"]');
        if (metaTheme) {
            metaTheme.setAttribute('content', info.color);
        }
    }

    function setTheme(theme, disableAuto = true) {
        const valid = THEMES.some(t => t.id === theme) ? theme : 'light';
        document.documentElement.setAttribute('data-theme', valid);
        localStorage.setItem('theme', valid);
        if (disableAuto) localStorage.setItem('autoTheme', 'false');
        updateThemeToggleIcon(valid);
        updateThemeMenuActive();
        if (typeof window.createParticleBackground === 'function') {
            window.createParticleBackground();
        }
    }

    function updateThemeMenuActive() {
        const menu = document.getElementById('theme-menu');
        if (!menu) return;
        const current = document.documentElement.getAttribute('data-theme') || 'light';
        const isAuto = localStorage.getItem('autoTheme') === 'true';
        menu.querySelectorAll('.theme-menu-item').forEach(el => {
            const tid = el.dataset.themeId;
            el.classList.toggle('active', tid === 'auto' ? isAuto : (!isAuto && tid === current));
        });
    }

    function initThemeSwitcher() {
        const current = document.documentElement.getAttribute('data-theme') || 'light';
        updateThemeToggleIcon(current);

        const toggleBtn = document.getElementById('theme-toggle');
        const menu = document.getElementById('theme-menu');
        if (!toggleBtn) return;

        if (!menu) {
            toggleBtn.addEventListener('click', () => {
                const now = document.documentElement.getAttribute('data-theme');
                setTheme(now === 'dark' ? 'light' : 'dark', true);
            });
            return;
        }

        let html = `<button type="button" class="theme-menu-item" data-theme-id="auto">
            <i class="fas fa-adjust"></i>
            <span>自动昼夜</span>
            <span class="theme-preview"><span style="background:#2E8B57;"></span><span style="background:#1A1A2E;"></span></span>
        </button>`;
        THEMES.forEach(t => {
            html += `<button type="button" class="theme-menu-item" data-theme-id="${t.id}">
                <i class="fas ${t.icon}"></i>
                <span>${t.name}</span>
                <span class="theme-preview"><span style="background:${t.bg};border:1px solid rgba(128,128,128,0.3);"></span><span style="background:${t.color};"></span></span>
            </button>`;
        });
        menu.innerHTML = html;
        updateThemeMenuActive();

        toggleBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            menu.classList.toggle('show');
        });

        menu.addEventListener('click', (e) => {
            const opt = e.target.closest('.theme-menu-item');
            if (!opt) return;
            const tid = opt.dataset.themeId;
            if (tid === 'auto') {
                localStorage.setItem('autoTheme', 'true');
                const h = new Date().getHours();
                setTheme((h >= 18 || h < 6) ? 'dark' : 'light', false);
                showNotification('已开启自动昼夜主题', 'info', 2000);
            } else {
                setTheme(tid, true);
            }
            menu.classList.remove('show');
        });

        document.addEventListener('click', (e) => {
            if (!menu.contains(e.target) && !toggleBtn.contains(e.target)) {
                menu.classList.remove('show');
            }
        });
    }

    function filterTreeByKeyword(container, keyword, options = {}) {
        const {
            nodeSelector = '.path-tree-node',
            itemSelector = '.path-tree-item',
            nameSelector = '.path-folder-name',
            listSelector = '.path-tree-list',
            toggleSelector = '.path-toggle-icon',
            useTransform = true
        } = options;
        const term = String(keyword || '').toLowerCase().trim();
        const allNodes = container.querySelectorAll(nodeSelector);
        if (!term) {
            allNodes.forEach(node => {
                node.style.display = '';
                const sublist = node.querySelector(':scope > ' + listSelector);
                if (sublist) sublist.style.display = 'none';
                const item = node.querySelector(':scope > ' + itemSelector);
                const toggle = node.querySelector(toggleSelector);
                if (toggle && useTransform) toggle.style.transform = '';
                if (toggle) toggle.classList.remove('expanded');
                if (item && item.dataset && item.dataset.expanded !== undefined) {
                    item.dataset.expanded = 'false';
                }
            });
            const rootList = container.querySelector(':scope > ' + listSelector);
            if (rootList) rootList.style.display = 'block';
            return;
        }
        const matchesTerm = (name) => {
            if (!name) return false;
            if (name.includes(term)) return true;
            let i = 0;
            for (let j = 0; j < name.length && i < term.length; j++) {
                if (name[j] === term[i]) i++;
            }
            return i === term.length;
        };
        allNodes.forEach(node => { node.style.display = 'none'; });
        allNodes.forEach(node => {
            const item = node.querySelector(':scope > ' + itemSelector);
            const nameEl = item ? item.querySelector(nameSelector) : null;
            const name = nameEl ? nameEl.textContent.toLowerCase() : '';
            if (matchesTerm(name)) {
                node.style.display = '';
                let parent = node.parentElement ? node.parentElement.closest(nodeSelector) : null;
                while (parent) {
                    parent.style.display = '';
                    const sublist = parent.querySelector(':scope > ' + listSelector);
                    if (sublist) sublist.style.display = 'block';
                    const pItem = parent.querySelector(':scope > ' + itemSelector);
                    const toggle = parent.querySelector(':scope > ' + itemSelector + ' ' + toggleSelector);
                    if (toggle && useTransform) toggle.style.transform = 'rotate(90deg)';
                    if (toggle) toggle.classList.add('expanded');
                    if (pItem && pItem.dataset && pItem.dataset.expanded !== undefined) {
                        pItem.dataset.expanded = 'true';
                    }
                    parent = parent.parentElement ? parent.parentElement.closest(nodeSelector) : null;
                }
            }
        });
    }

    // 导出到全局
    window.escapeHtml = escapeHtml;
    window.formatBytes = formatBytes;
    window.formatDate = formatDate;
    window.getFileExtension = getFileExtension;
    window.getFileIcon = getFileIcon;
    window.getFileType = getFileType;
    window.showNotification = showNotification;
    window.showConfirmation = showConfirmation;
    window.showPrompt = showPrompt;
    window.initThemeSwitcher = initThemeSwitcher;
    window.setTheme = setTheme;
    window.filterTreeByKeyword = filterTreeByKeyword;
})();
