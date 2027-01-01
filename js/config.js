(function () {
    'use strict';

    // 同域部署默认走当前 origin；本地通过 file:// 或其它端口预览时自动指向线上 API
    const isLocalStatic = window.location.protocol === 'file:' ||
        (window.location.hostname === 'localhost' && window.location.port && window.location.port !== '8787') ||
        (window.location.hostname === '127.0.0.1' && window.location.port && window.location.port !== '8787');

    const API_BASE_URL = isLocalStatic
        ? 'https://shudong.zygame1314.com'
        : window.location.origin;

    window.API_BASE_URL = API_BASE_URL;
    window.API_BASE = API_BASE_URL;
    window.API_ENDPOINTS = {
        auth: `${API_BASE_URL}/api/auth`,
        files: `${API_BASE_URL}/api/files`,
        upload: `${API_BASE_URL}/api/upload`,
        preview: `${API_BASE_URL}/api/preview`,
        download: `${API_BASE_URL}/api/download`,
        batchDownload: `${API_BASE_URL}/api/batch-download`
    };

    // 简单内存 + sessionStorage 缓存（避免频繁重复拉取目录树/统计）
    const memoryCache = new Map();

    window.fetchCached = async function fetchCached(url, cacheKey, ttlMs = 300000, options = {}) {
        const now = Date.now();
        const key = `sd_cache_${cacheKey}`;

        const mem = memoryCache.get(key);
        if (mem && mem.expire > now) {
            return mem.data;
        }

        try {
            const raw = sessionStorage.getItem(key);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.expire > now && parsed.data) {
                    memoryCache.set(key, parsed);
                    return parsed.data;
                }
                sessionStorage.removeItem(key);
            }
        } catch (_) { }

        const response = await fetch(url, options);
        const data = await response.json();
        if (response.ok && data && data.success) {
            const entry = { expire: now + ttlMs, data };
            memoryCache.set(key, entry);
            try {
                sessionStorage.setItem(key, JSON.stringify(entry));
            } catch (_) { }
        }
        return data;
    };

    window.clearApiCache = function clearApiCache(prefixKey) {
        if (!prefixKey) {
            memoryCache.clear();
            try {
                const toRemove = [];
                for (let i = 0; i < sessionStorage.length; i++) {
                    const k = sessionStorage.key(i);
                    if (k && k.startsWith('sd_cache_')) toRemove.push(k);
                }
                toRemove.forEach(k => sessionStorage.removeItem(k));
            } catch (_) { }
            return;
        }
        const target = `sd_cache_${prefixKey}`;
        memoryCache.delete(target);
        try {
            sessionStorage.removeItem(target);
        } catch (_) { }
    };

    function escapePrismText(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    window.renderPrismLoaderMarkup = function (options) {
        const opts = options || {};
        const icon = opts.icon || 'fas fa-layer-group';
        const text = opts.text || '正在加载';
        const size = opts.size === 'sm' || opts.size === 'inline' ? opts.size : 'md';
        const allowedAccents = ['primary', 'search', 'ai', 'warning', 'danger', 'success'];
        const accent = allowedAccents.includes(opts.accent) ? opts.accent : 'primary';
        const ghostRows = Math.max(0, Math.min(3, Number(opts.ghostRows) || 0));
        const showBrackets = opts.showBrackets !== false && size !== 'inline';
        const showOrbit = opts.showOrbit !== false && size !== 'inline';
        const extraClass = opts.className ? ' ' + String(opts.className).trim() : '';
        const safeText = escapePrismText(text);
        const safeIcon = escapePrismText(icon);

        if (size === 'inline') {
            return `<div class="prism-loader prism-loader--inline${extraClass}" data-size="inline" data-accent="${accent}" role="status" aria-live="polite">` +
                `<span class="prism-loader-inline-core" aria-hidden="true"><span class="prism-loader-inline-ring"></span><span class="prism-loader-inline-dot"></span></span>` +
                `<span class="prism-loader-label"><span class="prism-loader-text">${safeText}</span><span class="creative-loader-dots" aria-hidden="true"></span></span>` +
                `</div>`;
        }

        const ghostWidths = ['58%', '44%', '52%'];
        let ghostHtml = '';
        if (ghostRows > 0) {
            let items = '';
            for (let i = 0; i < ghostRows; i++) {
                const delay = i > 0 ? ` style="animation-delay:${(i * 0.25).toFixed(2)}s"` : '';
                items += `<div class="prism-ghost-row"><span class="prism-ghost-ico"></span><span class="prism-ghost-bar" style="width:${ghostWidths[i % ghostWidths.length]}${i > 0 ? `;animation-delay:${(i * 0.25).toFixed(2)}s` : ''}"></span><span class="prism-ghost-pill"${delay}></span></div>`;
            }
            ghostHtml = `<div class="prism-loader-ghost" aria-hidden="true">${items}</div>`;
        }

        return `<div class="prism-loader prism-loader--${size}${extraClass}" data-size="${size}" data-accent="${accent}" role="status" aria-live="polite">` +
            `<div class="prism-loader-backdrop" aria-hidden="true"><div class="prism-loader-grid"></div><div class="prism-loader-aura"></div></div>` +
            `<div class="prism-loader-stage" aria-hidden="true">` +
                (showOrbit ? `<div class="prism-loader-orbit"></div>` : '') +
                (showBrackets ? `<div class="prism-loader-brackets"><span class="pb-tl"></span><span class="pb-tr"></span><span class="pb-bl"></span><span class="pb-br"></span></div>` : '') +
                `<div class="prism-loader-card">` +
                    `<div class="prism-loader-emblem"><i class="${safeIcon}"></i></div>` +
                    `<div class="prism-loader-card-bars"><span></span><span></span></div>` +
                    `<div class="prism-loader-scan"></div>` +
                `</div>` +
            `</div>` +
            ghostHtml +
            `<div class="prism-loader-status">` +
                `<span class="prism-loader-dot"></span>` +
                `<span class="prism-loader-label"><span class="prism-loader-text">${safeText}</span><span class="creative-loader-dots" aria-hidden="true"></span></span>` +
            `</div>` +
            `</div>`;
    };
})();
