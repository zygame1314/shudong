(function () {
    'use strict';

    function showTutorialCelebration() {
        if (document.getElementById('tutorial-celebration-overlay')) return;

        const isMobileDevice = window.matchMedia('(max-width: 768px), (hover: none) and (pointer: coarse)').matches;
        const confettiColors = [
            '#2E8B57', '#3CB371', '#4ADE80', '#48dbfb', '#54a0ff',
            '#feca57', '#ff6b6b', '#01a3a4', '#0abde3', '#00b894'
        ];
        const confettiShapes = isMobileDevice ? ['', 'circle'] : ['', 'circle', 'star'];

        const overlay = document.createElement('div');
        overlay.id = 'tutorial-celebration-overlay';
        overlay.className = 'tutorial-celebration-overlay';

        const confettiContainer = document.createElement('div');
        confettiContainer.className = 'tutorial-celebration-confetti';
        overlay.appendChild(confettiContainer);

        const pieceCount = isMobileDevice ? 28 : 55;
        for (let i = 0; i < pieceCount; i++) {
            const piece = document.createElement('div');
            const shape = confettiShapes[Math.floor(Math.random() * confettiShapes.length)];
            piece.className = 'tutorial-confetti-piece' + (shape ? ' ' + shape : '');
            piece.style.left = Math.random() * 100 + '%';
            piece.style.background = confettiColors[Math.floor(Math.random() * confettiColors.length)];
            const size = Math.random() * 8 + 6;
            piece.style.width = size + 'px';
            piece.style.height = size + 'px';
            piece.style.setProperty('--confetti-duration', (Math.random() * 2 + 2.5) + 's');
            piece.style.setProperty('--confetti-delay', (Math.random() * 1.2) + 's');
            piece.style.setProperty('--sway-duration', (Math.random() * 1.5 + 1.5) + 's');
            piece.style.setProperty('--sway-delay', (Math.random() * 0.5) + 's');
            confettiContainer.appendChild(piece);
        }

        const content = document.createElement('div');
        content.className = 'tutorial-celebration-content';

        const sparklePositions = isMobileDevice ? [
            { top: '15%', left: '10%', dur: '2s', del: '0.5s' },
            { top: '50%', right: '8%', dur: '1.8s', del: '0.9s' },
            { top: '75%', left: '12%', dur: '2.2s', del: '1.3s' }
        ] : [
            { top: '8%', left: '12%', dur: '1.8s', del: '0.3s' },
            { top: '15%', right: '10%', dur: '2.2s', del: '0.8s' },
            { top: '45%', left: '5%', dur: '1.5s', del: '1.2s' },
            { top: '60%', right: '8%', dur: '2s', del: '0.5s' },
            { top: '80%', left: '15%', dur: '1.6s', del: '1s' },
            { top: '25%', right: '5%', dur: '2.1s', del: '0.6s' }
        ];
        sparklePositions.forEach(pos => {
            const sparkle = document.createElement('div');
            sparkle.className = 'tutorial-celebration-sparkle';
            if (pos.top) sparkle.style.top = pos.top;
            if (pos.left) sparkle.style.left = pos.left;
            if (pos.right) sparkle.style.right = pos.right;
            sparkle.style.setProperty('--sparkle-duration', pos.dur);
            sparkle.style.setProperty('--sparkle-delay', pos.del);
            overlay.appendChild(sparkle);
        });

        content.innerHTML = `
            <div class="tutorial-celebration-icon"><i class="fas fa-seedling" style="color: var(--primary-color);"></i></div>
            <h3 class="tutorial-celebration-title">恭喜你，教程完成！</h3>
            <p class="tutorial-celebration-subtitle">你已掌握生科树洞所有核心功能，快去探索吧！</p>
            <div class="tutorial-celebration-actions">
                <button type="button" class="tutorial-celebration-btn"><i class="fas fa-rocket"></i> 开始探索</button>
            </div>
        `;

        const closeCelebration = () => {
            if (overlay.classList.contains('closing')) return;
            overlay.classList.add('closing');
            setTimeout(() => overlay.remove(), 300);
        };

        content.querySelector('.tutorial-celebration-btn').addEventListener('click', closeCelebration);
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay || e.target === confettiContainer) closeCelebration();
        });

        overlay.appendChild(content);
        document.body.appendChild(overlay);
    }

    async function startTutorial() {
        if (typeof Shepherd === 'undefined') {
            if (typeof showNotification === 'function') {
                showNotification('教程组件尚未加载完成，请稍后重试', 'warning');
            }
            return;
        }

        const isAuthenticated = typeof isUserAuthenticated === 'function' && isUserAuthenticated();
        const isAdmin = typeof getAdminPassword === 'function' && !!getAdminPassword();
        window._tutorialActive = true;

        const tour = new Shepherd.Tour({
            useModalOverlay: true,
            defaultStepOptions: {
                classes: 'shepherd-theme-arrows shepherd-custom-theme',
                scrollTo: { behavior: 'smooth', block: 'center' },
                modalOverlayOpeningPadding: 4,
                modalOverlayOpeningRadius: 8,
                popperOptions: {
                    modifiers: [
                        { name: 'offset', options: { offset: [0, 12] } }
                    ]
                },
                cancelIcon: { enabled: true }
            }
        });

        tour.on('show', () => {
            if (tour.modal) tour.modal.show();
        });

        // 聚光灯高亮环（100% 复刻 whut-resource）
        const spotlightRing = document.createElement('div');
        spotlightRing.className = 'tutorial-spotlight-ring';
        let spotlightTracking = false;
        let spotlightToken = 0;

        function getSpotlightTarget() {
            const step = tour.getCurrentStep();
            const target = step && typeof step.getTarget === 'function' ? step.getTarget() : null;
            if (!target || target === document.body || !document.body.contains(target)) return null;
            return { step, target };
        }

        function updateSpotlight() {
            const info = getSpotlightTarget();
            if (!info) return;
            const options = info.step.options || {};
            const rect = info.target.getBoundingClientRect();
            if (!rect.width && !rect.height) return;
            const pad = typeof options.modalOverlayOpeningPadding === 'number' ? options.modalOverlayOpeningPadding : 0;
            const radius = typeof options.modalOverlayOpeningRadius === 'number' ? options.modalOverlayOpeningRadius : 0;
            spotlightRing.style.left = (rect.left - pad) + 'px';
            spotlightRing.style.top = (rect.top - pad) + 'px';
            spotlightRing.style.width = (rect.width + pad * 2) + 'px';
            spotlightRing.style.height = (rect.height + pad * 2) + 'px';
            spotlightRing.style.borderRadius = radius + 'px';
        }

        function spotlightLoop() {
            if (!spotlightTracking) return;
            updateSpotlight();
            requestAnimationFrame(spotlightLoop);
        }

        function showSpotlight() {
            if (!getSpotlightTarget()) {
                hideSpotlight();
                return;
            }
            if (!spotlightRing.isConnected) document.body.appendChild(spotlightRing);
            const token = ++spotlightToken;
            spotlightTracking = false;
            spotlightRing.classList.remove('is-hiding', 'is-visible', 'is-pulsing');
            spotlightRing.style.transition = 'none';
            updateSpotlight();
            void spotlightRing.offsetWidth;
            spotlightRing.style.transition = '';
            spotlightTracking = true;
            requestAnimationFrame(spotlightLoop);
            requestAnimationFrame(() => {
                if (token !== spotlightToken) return;
                spotlightRing.classList.add('is-visible', 'is-pulsing');
            });
        }

        function hideSpotlight() {
            spotlightToken++;
            spotlightTracking = false;
            spotlightRing.classList.add('is-hiding');
            spotlightRing.classList.remove('is-visible', 'is-pulsing');
            const token = spotlightToken;
            setTimeout(() => {
                if (token !== spotlightToken) return;
                spotlightRing.classList.remove('is-hiding');
                if (spotlightRing.isConnected) spotlightRing.remove();
            }, 240);
        }

        function fileActionStepHooks(selector) {
            return {
                beforeShowPromise() {
                    return new Promise(resolve => {
                        const el = document.querySelector(selector);
                        if (el) {
                            const li = el.closest('li');
                            const fileActions = el.closest('.file-actions');
                            if (fileActions) fileActions.classList.add('tutorial-highlight');
                            if (li) li.classList.add('actions-visible');
                        }
                        requestAnimationFrame(() => requestAnimationFrame(resolve));
                    });
                },
                when: {
                    hide() {
                        const el = document.querySelector(selector);
                        if (el) {
                            const li = el.closest('li');
                            const fileActions = el.closest('.file-actions');
                            if (fileActions) fileActions.classList.remove('tutorial-highlight');
                            if (li) li.classList.remove('actions-visible');
                        }
                    }
                }
            };
        }

        if (!window._tutorialNavGuardInstalled) {
            window._tutorialNavGuardInstalled = true;
            window._tutorialKeepNavOpen = false;
            let navObserver = null;
            window._setTutorialKeepNavOpen = function (keepOpen) {
                window._tutorialKeepNavOpen = keepOpen;
                const navActions = document.querySelector('.nav-actions');
                if (!navActions) return;
                if (keepOpen) {
                    navActions.classList.add('active');
                    if (!navObserver) {
                        navObserver = new MutationObserver(() => {
                            if (window._tutorialKeepNavOpen && !navActions.classList.contains('active')) {
                                navActions.classList.add('active');
                            }
                        });
                        navObserver.observe(navActions, { attributes: true, attributeFilter: ['class'] });
                    }
                } else {
                    if (navObserver) {
                        navObserver.disconnect();
                        navObserver = null;
                    }
                    navActions.classList.remove('active');
                }
            };
        }

        const navActions = document.querySelector('.nav-actions');
        if (navActions && navActions.classList.contains('active')) {
            navActions.classList.remove('active');
        }

        const steps = [];

        steps.push({
            id: 'intro',
            title: '欢迎来到生科树洞！',
            text: '这是一个互动教程，将引导你了解平台的主要功能。<br>你可以随时点击上方的 <i class="fas fa-question-circle"></i> 图标重新开始哦。',
            attachTo: { element: '.hero-section', on: 'bottom' }
        });

        const mobileMenuToggle = document.getElementById('mobile-menu-toggle');
        const isMobileNav = mobileMenuToggle && getComputedStyle(mobileMenuToggle).display !== 'none';

        if (!isAuthenticated) {
            if (isMobileNav) {
                steps.push({
                    id: 'auth',
                    title: '第一步：口令验证',
                    text: '在移动端，口令验证、主题切换等功能都收纳在“更多”菜单里了。<br>点击这里打开菜单完成口令验证，解锁全部共享资源！',
                    attachTo: { element: '#mobile-menu-toggle', on: 'left' }
                });
            } else {
                steps.push({
                    id: 'auth',
                    title: '第一步：口令验证',
                    text: '要浏览和下载文件，你需要点击这里输入访问口令。<br>这是保护生科树洞共享资源的第一道防线！',
                    attachTo: { element: '#login-button', on: 'bottom' }
                });
            }
        } else {
            const themeStep = {
                id: 'theme-toggle',
                title: '个性化主题',
                text: '点击这里可以在 10 套主题（含自动昼夜切换）之间自由切换，<br>选择你最喜欢的阅读体验！',
                attachTo: { element: '#theme-toggle', on: 'bottom' }
            };
            if (isMobileNav) {
                themeStep.beforeShowPromise = function () {
                    return new Promise(resolve => {
                        window._setTutorialKeepNavOpen(true);
                        requestAnimationFrame(() => requestAnimationFrame(resolve));
                    });
                };
                themeStep.when = {
                    hide() { window._setTutorialKeepNavOpen(false); }
                };
            }
            steps.push(themeStep);

            steps.push({
                id: 'search',
                title: '文件搜索',
                text: '你可以在这里输入关键词快速全局搜索资料，<br>支持历史记录、滚动自动吸顶，以及 <code>关键词 NOT 排除词</code> 语法。',
                attachTo: { element: '.search-box', on: 'bottom' }
            });

            steps.push({
                id: 'recent-uploads',
                title: '最近上传',
                text: '这里展示了最近更新的学习资料，<br>可以直接预览、下载，或一键定位到对应目录。',
                attachTo: { element: '#recent-uploads-section', on: 'bottom' }
            });

            const mobileSidebarToggle = document.getElementById('mobile-sidebar-toggle');
            const isMobileSidebar = mobileSidebarToggle && getComputedStyle(mobileSidebarToggle).display !== 'none';
            if (isMobileSidebar) {
                steps.push({
                    id: 'folder-nav-mobile',
                    title: '文件夹导航',
                    text: '这是文件夹导航树，点击文件夹名称可展开/折叠，点击右侧箭头进入目录。<br><br>点击顶部左侧菜单按钮可随时打开或收起侧边栏。',
                    attachTo: { element: '#folder-tree', on: 'bottom' },
                    beforeShowPromise: function () {
                        return new Promise(resolve => {
                            document.body.classList.add('mobile-sidebar-visible');
                            setTimeout(resolve, 350);
                        });
                    },
                    when: {
                        hide() { document.body.classList.remove('mobile-sidebar-visible'); }
                    }
                });
            } else {
                steps.push({
                    id: 'folder-nav',
                    title: '文件夹导航',
                    text: '左侧是懒加载文件夹导航树和热门文件夹，<br>点击文件夹名称可展开/折叠，点击右侧箭头进入目录。',
                    attachTo: { element: '#folder-tree', on: 'right' }
                });
            }

            steps.push({
                id: 'filter-sort',
                title: '全量筛选与排序',
                text: '支持按文件类型（PDF/文档/图片/视频/音频/压缩包）筛选，<br>并按名称、时间、大小、下载量跨分页排序。',
                attachTo: { element: '.filter-bar', on: 'bottom' }
            });

            const uploadBtn = document.getElementById('upload-btn-link');
            if (uploadBtn && uploadBtn.style.display !== 'none') {
                steps.push({
                    id: 'upload-button',
                    title: '上传你的资料！',
                    text: '所有人都可以分享学习资料！<br>支持拖拽文件夹上传、图片自动转 WebP，还能在上传页切换或新建目录。',
                    attachTo: { element: '#upload-btn-link', on: 'top' }
                });
                steps.push({
                    id: 'upload-path',
                    title: '上传到哪里？',
                    text: '面包屑导航显示了你当前所在的目录。<br>点击下方“上传资料”时会自动把当前目录带过去哦！',
                    attachTo: { element: '#breadcrumb-nav', on: 'bottom' }
                });
            }

            steps.push({
                id: 'storage-limit',
                title: '关于存储容量',
                text: '我们有 10GB 免费存储空间，这个进度条会显示当前使用情况。<br>超出后站长就要自掏腰包啦，请大家共同珍惜空间、上传优质资料！',
                attachTo: { element: '.size-progress-container', on: 'bottom' }
            });

            if (document.querySelector('.preview-button')) {
                steps.push({
                    id: 'preview',
                    title: '在线预览',
                    text: '支持 PDF 页内阅读、Markdown/KaTeX、代码高亮、音视频播放、<br>Office 文档以及 ZIP 压缩包目录浏览！',
                    attachTo: { element: '.preview-button', on: 'bottom' },
                    ...fileActionStepHooks('.preview-button')
                });
            }

            if (document.querySelector('.download-button')) {
                steps.push({
                    id: 'download',
                    title: '下载文件',
                    text: '点击“下载”按钮即可加入右下角下载队列，实时查看进度与速度。',
                    attachTo: { element: '.download-button', on: 'bottom' },
                    ...fileActionStepHooks('.download-button')
                });
            }

            const isTouchDevice = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
            if (isTouchDevice && document.querySelector('.mobile-actions-toggle')) {
                steps.push({
                    id: 'mobile-actions',
                    title: '移动端操作提示',
                    text: '在触屏设备上，文件的操作菜单（预览、下载、重命名、移动、删除）<br>通过点击文件右侧的<strong>「⋮」折叠按钮</strong>展开哦！',
                    attachTo: { element: '.mobile-actions-toggle', on: 'top' }
                });
            }

            steps.push({
                id: 'selection-mode',
                title: '批量选择与打包下载',
                text: '需要同时下载多个文件或整个文件夹？<br>开启“批量选择”后点“批量下载”，即可客户端一键打包为一个 ZIP 下载！',
                attachTo: { element: '#selection-mode-btn', on: 'bottom' }
            });

            if (isAdmin && document.querySelector('.delete-button')) {
                steps.push({
                    id: 'admin-actions',
                    title: '管理员操作',
                    text: '你已解锁管理员权限，可以直接对文件或文件夹进行重命名、移动或删除。',
                    attachTo: { element: '.delete-button', on: 'bottom' },
                    ...fileActionStepHooks('.delete-button')
                });
            }

            steps.push({
                id: 'finish',
                title: '教程结束！',
                text: '你已了解所有主要功能！开始探索吧！<br>如果需要，随时可以再次点击顶部 <i class="fas fa-question-circle"></i> 按钮回顾。'
            });
        }

        const total = steps.length;

        function animateOut(el, callback) {
            if (!el) { if (callback) callback(); return; }
            const content = el.querySelector('.shepherd-content');
            if (!content) { if (callback) callback(); return; }
            content.style.transition = 'transform 0.2s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.15s ease';
            content.style.transform = 'scale(0.96) translateY(8px)';
            content.style.opacity = '0';
            el.style.transition = 'opacity 0.2s ease 0.03s';
            el.style.opacity = '0';
            setTimeout(() => { if (callback) callback(); }, 230);
        }

        const originalNext = tour.next.bind(tour);
        const originalBack = tour.back.bind(tour);
        const originalCancel = tour.cancel.bind(tour);
        const originalComplete = tour.complete.bind(tour);
        let animating = false;

        tour.next = function () {
            if (animating) return;
            animating = true;
            hideSpotlight();
            const el = tour.getCurrentStep()?.el;
            animateOut(el, () => { animating = false; originalNext(); });
        };
        tour.back = function () {
            if (animating) return;
            animating = true;
            hideSpotlight();
            const el = tour.getCurrentStep()?.el;
            animateOut(el, () => { animating = false; originalBack(); });
        };
        tour.cancel = function () {
            if (animating) return;
            animating = true;
            hideSpotlight();
            const el = tour.getCurrentStep()?.el;
            const overlay = document.querySelector('.shepherd-modal-overlay-container.shepherd-modal-is-visible');
            animateOut(el, () => { });
            if (overlay) {
                overlay.style.transition = 'opacity 0.3s ease, backdrop-filter 0.3s ease, -webkit-backdrop-filter 0.3s ease';
                overlay.style.opacity = '0';
                overlay.style.backdropFilter = 'blur(0)';
                overlay.style.webkitBackdropFilter = 'blur(0)';
            }
            setTimeout(() => {
                if (overlay) {
                    overlay.style.transition = '';
                    overlay.style.opacity = '';
                    overlay.style.backdropFilter = '';
                    overlay.style.webkitBackdropFilter = '';
                }
                animating = false;
                originalCancel();
            }, 320);
        };
        tour.complete = function () {
            if (animating) return;
            animating = true;
            hideSpotlight();
            const el = tour.getCurrentStep()?.el;
            const overlay = document.querySelector('.shepherd-modal-overlay-container.shepherd-modal-is-visible');
            animateOut(el, () => { });
            if (overlay) {
                overlay.style.transition = 'opacity 0.3s ease, backdrop-filter 0.3s ease, -webkit-backdrop-filter 0.3s ease';
                overlay.style.opacity = '0';
                overlay.style.backdropFilter = 'blur(0)';
                overlay.style.webkitBackdropFilter = 'blur(0)';
            }
            setTimeout(() => {
                if (overlay) {
                    overlay.style.transition = '';
                    overlay.style.opacity = '';
                    overlay.style.backdropFilter = '';
                    overlay.style.webkitBackdropFilter = '';
                }
                animating = false;
                originalComplete();
            }, 320);
        };

        tour.on('complete', () => {
            document.querySelectorAll('li.actions-visible').forEach(li => li.classList.remove('actions-visible'));
            if (typeof window._setTutorialKeepNavOpen === 'function') window._setTutorialKeepNavOpen(false);
            window._tutorialActive = false;
            document.body.classList.remove('mobile-sidebar-visible');
            showTutorialCelebration();
        });

        tour.on('cancel', () => {
            document.querySelectorAll('li.actions-visible').forEach(li => li.classList.remove('actions-visible'));
            if (typeof window._setTutorialKeepNavOpen === 'function') window._setTutorialKeepNavOpen(false);
            window._tutorialActive = false;
            document.body.classList.remove('mobile-sidebar-visible');
        });

        steps.forEach((step, index) => {
            const isFirst = index === 0;
            const isLast = index === total - 1;
            const buttons = [];
            if (!isFirst && !isLast) {
                buttons.push({ action() { return this.back(); }, secondary: true, text: '上一步' });
            }
            if (isLast) {
                buttons.push({ action() { return this.complete(); }, text: '完成' });
            } else if (isFirst) {
                buttons.push({ action() { return this.next(); }, text: total === 2 ? '开始引导' : '开始教程' });
            } else {
                buttons.push({ action() { return this.next(); }, text: '下一步' });
            }
            step.buttons = buttons;

            const existingWhen = step.when || {};
            const existingShow = existingWhen.show;
            const existingBeforeShowPromise = step.beforeShowPromise;
            step.beforeShowPromise = function () {
                return new Promise(resolve => {
                    const el = this?.el;
                    if (el) {
                        const content = el.querySelector('.shepherd-content');
                        if (content) {
                            content.style.transition = 'none';
                            content.style.transform = 'scale(0.96) translateY(8px)';
                            content.style.opacity = '0';
                        }
                    }
                    if (existingBeforeShowPromise) {
                        existingBeforeShowPromise.call(this).then(resolve);
                    } else {
                        resolve();
                    }
                });
            };
            step.when = {
                ...existingWhen,
                show() {
                    if (existingShow) existingShow.call(this);
                    const currentStep = tour.getCurrentStep();
                    if (!currentStep || !currentStep.el) return;
                    const el = currentStep.el;
                    const content = el.querySelector('.shepherd-content');
                    if (content) {
                        requestAnimationFrame(() => {
                            content.style.transition = 'transform 0.35s cubic-bezier(0.175, 0.885, 0.32, 1.275), opacity 0.25s ease';
                            content.style.transform = 'scale(1) translateY(0)';
                            content.style.opacity = '1';
                        });
                    }
                    const footer = el.querySelector('.shepherd-footer');
                    if (footer && !footer.querySelector('.shepherd-progress')) {
                        const progressEl = document.createElement('div');
                        progressEl.className = 'shepherd-progress';
                        const barEl = document.createElement('div');
                        barEl.className = 'shepherd-progress-bar';
                        for (let i = 0; i < total; i++) {
                            const dot = document.createElement('span');
                            dot.className = 'shepherd-progress-dot';
                            if (i < index) dot.classList.add('completed');
                            if (i === index) dot.classList.add('active');
                            barEl.appendChild(dot);
                        }
                        progressEl.appendChild(barEl);
                        footer.insertBefore(progressEl, footer.firstChild);
                    }
                    requestAnimationFrame(showSpotlight);
                }
            };
        });

        tour.addSteps(steps);
        tour.start();
    }

    window.startTutorial = startTutorial;
})();
