(function () {
    'use strict';

    const PAGE_LIST = [
        { href: 'how_to_upload.html', title: '上传指南', icon: 'fa-cloud-upload-alt' },
        { href: 'sharing_rules.html', title: '分享规范', icon: 'fa-book' }
    ];
    const PAGE_HREFS = new Set(PAGE_LIST.map(p => p.href));
    const CACHE = {};
    let isViewerOpen = false;
    let currentHref = null;

    function getPageConfig(href) {
        return PAGE_LIST.find(p => p.href === href) || null;
    }

    function createViewerDOM() {
        if (document.getElementById('page-viewer-overlay')) return;

        const overlay = document.createElement('div');
        overlay.id = 'page-viewer-overlay';
        overlay.className = 'page-viewer-overlay';

        const backdrop = document.createElement('div');
        backdrop.className = 'page-viewer-backdrop';

        const panel = document.createElement('div');
        panel.className = 'page-viewer-panel';

        const header = document.createElement('div');
        header.className = 'page-viewer-header';
        header.innerHTML = `
            <h2 class="page-viewer-title" id="page-viewer-title"></h2>
            <div class="page-viewer-nav">
                <a id="page-viewer-full-link" class="page-viewer-nav-btn" href="#" target="_blank" rel="noopener noreferrer" title="在新标签页打开">
                    <i class="fas fa-external-link-alt"></i><span>新窗口</span>
                </a>
                <button type="button" class="page-viewer-close" id="page-viewer-close" title="关闭"><i class="fas fa-times"></i></button>
            </div>
        `;

        const body = document.createElement('div');
        body.className = 'page-viewer-body';
        body.id = 'page-viewer-body';

        const footer = document.createElement('div');
        footer.className = 'page-viewer-footer';
        footer.id = 'page-viewer-footer';

        PAGE_LIST.forEach(page => {
            const link = document.createElement('a');
            link.className = 'page-viewer-footer-link';
            link.href = page.href;
            link.setAttribute('data-page-href', page.href);
            link.innerHTML = `<i class="fas ${page.icon}"></i> ${page.title}`;
            link.addEventListener('click', (e) => {
                e.preventDefault();
                openPage(page.href);
            });
            footer.appendChild(link);
        });

        panel.appendChild(header);
        panel.appendChild(body);
        panel.appendChild(footer);
        overlay.appendChild(backdrop);
        overlay.appendChild(panel);
        document.body.appendChild(overlay);

        document.getElementById('page-viewer-close').addEventListener('click', closeViewer);
        backdrop.addEventListener('click', closeViewer);
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && isViewerOpen) closeViewer();
        });
    }

    function updateFooterActive(href) {
        const footer = document.getElementById('page-viewer-footer');
        if (!footer) return;
        footer.querySelectorAll('.page-viewer-footer-link').forEach(link => {
            link.classList.toggle('active', link.getAttribute('data-page-href') === href);
        });
    }

    async function openPage(href) {
        const cleanHref = href.split('#')[0];
        const cfg = getPageConfig(cleanHref);
        if (!cfg) return;

        createViewerDOM();
        const overlay = document.getElementById('page-viewer-overlay');
        const panel = overlay.querySelector('.page-viewer-panel');
        const titleEl = document.getElementById('page-viewer-title');
        const bodyEl = document.getElementById('page-viewer-body');
        const fullLink = document.getElementById('page-viewer-full-link');

        currentHref = cleanHref;
        titleEl.innerHTML = `<i class="fas ${cfg.icon}"></i> ${cfg.title}`;
        fullLink.href = cleanHref;
        updateFooterActive(cleanHref);

        if (!isViewerOpen) {
            if (panel) {
                panel.style.transition = 'none';
                panel.style.transform = 'translateX(100%)';
                panel.offsetHeight;
                panel.style.transition = '';
                panel.style.transform = '';
            }
            overlay.offsetHeight;
            overlay.classList.add('active');
            document.body.style.overflow = 'hidden';
            isViewerOpen = true;
        }

        const bindBodyLinks = () => {
            bodyEl.querySelectorAll('a[href]').forEach(a => {
                const target = a.getAttribute('href');
                if (target && PAGE_HREFS.has(target.split('#')[0])) {
                    a.addEventListener('click', (e) => {
                        e.preventDefault();
                        openPage(target);
                    });
                }
            });
        };

        if (CACHE[cleanHref]) {
            bodyEl.innerHTML = CACHE[cleanHref];
            bodyEl.scrollTop = 0;
            bindBodyLinks();
            return;
        }

        bodyEl.innerHTML = `
            <div class="page-viewer-loader">
                <div class="page-viewer-skeleton-block">
                    <div class="page-viewer-skeleton-title">
                        <div class="page-viewer-skeleton-icon"></div>
                        <div class="page-viewer-skeleton-line title"></div>
                    </div>
                    <div class="page-viewer-skeleton-lines">
                        <div class="page-viewer-skeleton-line"></div>
                        <div class="page-viewer-skeleton-line short"></div>
                    </div>
                </div>
                <div class="page-viewer-skeleton-block">
                    <div class="page-viewer-skeleton-title">
                        <div class="page-viewer-skeleton-icon"></div>
                        <div class="page-viewer-skeleton-line title"></div>
                    </div>
                    <div class="page-viewer-skeleton-lines">
                        <div class="page-viewer-skeleton-line medium"></div>
                        <div class="page-viewer-skeleton-line short"></div>
                    </div>
                </div>
            </div>
        `;

        try {
            const resp = await fetch(cleanHref);
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const htmlText = await resp.text();
            const doc = new DOMParser().parseFromString(htmlText, 'text/html');
            const content = doc.querySelector('.content-box') || doc.querySelector('.page-content') || doc.querySelector('main');
            if (!content) throw new Error('未找到页面内容');

            // 去掉多余的“返回首页”按钮，弹窗内直接点关闭即可
            const clone = content.cloneNode(true);
            clone.querySelectorAll('a[href="index.html"]').forEach(a => {
                if (a.textContent.includes('返回首页')) a.remove();
            });
            const html = clone.outerHTML;
            CACHE[cleanHref] = html;
            if (currentHref === cleanHref) {
                bodyEl.innerHTML = html;
                bodyEl.scrollTop = 0;
                bindBodyLinks();
            }
        } catch (err) {
            if (currentHref === cleanHref) {
                bodyEl.innerHTML = `<div style="text-align:center;padding:2.5rem;color:var(--accent-color);">
                    <i class="fas fa-exclamation-triangle fa-2x"></i>
                    <p style="margin-top:0.75rem;">加载失败，请<a href="${cleanHref}" target="_blank" rel="noopener">在新标签页打开</a></p>
                </div>`;
            }
        }
    }

    function closeViewer() {
        const overlay = document.getElementById('page-viewer-overlay');
        if (!overlay) return;
        overlay.classList.remove('active');
        document.body.style.overflow = '';
        isViewerOpen = false;
    }

    function bindLinks() {
        document.addEventListener('click', (e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            const link = e.target.closest('a[href]');
            if (!link) return;
            if (link.closest('#page-viewer-overlay')) return;
            const href = link.getAttribute('href');
            if (!href) return;
            const normalized = href.replace(/^\.\//, '').split('#')[0];
            if (PAGE_HREFS.has(normalized)) {
                e.preventDefault();
                openPage(href.replace(/^\.\//, ''));
            }
        });
    }

    window.PageViewer = { open: openPage, close: closeViewer };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bindLinks);
    } else {
        bindLinks();
    }
})();
