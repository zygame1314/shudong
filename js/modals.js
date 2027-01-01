const AccessibleModal = (() => {
    const FOCUSABLE_SELECTOR = [
        'a[href]',
        'area[href]',
        'button:not([disabled])',
        'input:not([disabled]):not([type="hidden"])',
        'select:not([disabled])',
        'textarea:not([disabled])',
        'iframe',
        'audio[controls]',
        'video[controls]',
        '[contenteditable]:not([contenteditable="false"])',
        '[tabindex]:not([tabindex="-1"])'
    ].join(', ');

    const HEADING_SELECTOR = 'h1, h2, h3, h4, .modal-title, .auth-title, [data-modal-title]';
    const IGNORED_TOP_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'TEMPLATE', 'NOSCRIPT']);
    const supportsInert = typeof HTMLElement !== 'undefined' && 'inert' in HTMLElement.prototype;

    const stack = [];
    const hiddenSiblings = new Map();
    let titleIdCounter = 0;
    let listenersBound = false;

    function isFocusableVisible(el) {
        if (!el || !el.isConnected) return false;
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
        if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        if (el.getClientRects().length === 0) return false;
        return true;
    }

    function getFocusableElements(container) {
        if (!container) return [];
        return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(isFocusableVisible);
    }

    function getTopLevelAncestor(element) {
        let node = element;
        while (node && node.parentElement && node.parentElement !== document.body) {
            node = node.parentElement;
        }
        return node && node.parentElement === document.body ? node : null;
    }

    function isIgnoredSibling(el) {
        if (!el || el.nodeType !== 1) return true;
        if (IGNORED_TOP_TAGS.has(el.tagName)) return true;
        if (el.id === 'notification-container' || el.classList.contains('notification-container')) return true;
        if (el.getAttribute('aria-live') && el.getAttribute('role') !== 'dialog') return true;
        return false;
    }

    function hideSibling(el) {
        if (hiddenSiblings.has(el)) return;
        hiddenSiblings.set(el, {
            inert: supportsInert ? Boolean(el.inert) : false,
            ariaHidden: el.getAttribute('aria-hidden')
        });
        if (supportsInert) {
            el.inert = true;
        } else {
            el.setAttribute('aria-hidden', 'true');
        }
    }

    function restoreSibling(el) {
        const prev = hiddenSiblings.get(el);
        if (!prev) return;
        hiddenSiblings.delete(el);
        if (!el.isConnected) return;
        if (supportsInert) {
            el.inert = prev.inert;
        } else if (prev.ariaHidden === null) {
            el.removeAttribute('aria-hidden');
        } else {
            el.setAttribute('aria-hidden', prev.ariaHidden);
        }
    }

    function syncBackgroundInert() {
        pruneDisconnected();
        if (stack.length === 0) {
            for (const el of Array.from(hiddenSiblings.keys())) {
                restoreSibling(el);
            }
            return;
        }

        const topEntry = stack[stack.length - 1];
        const activeRoot = getTopLevelAncestor(topEntry.element);

        if (activeRoot && hiddenSiblings.has(activeRoot)) {
            restoreSibling(activeRoot);
        }

        const children = Array.from(document.body.children);
        for (const child of children) {
            if (child === activeRoot) continue;
            if (isIgnoredSibling(child)) continue;
            hideSibling(child);
        }

        for (const el of Array.from(hiddenSiblings.keys())) {
            if (!el.isConnected) {
                hiddenSiblings.delete(el);
            }
        }
    }

    function pruneDisconnected() {
        for (let i = stack.length - 1; i >= 0; i--) {
            if (!stack[i].element || !stack[i].element.isConnected) {
                stack.splice(i, 1);
            }
        }
    }

    function ensureDialogSemantics(element, options = {}) {
        element.setAttribute('role', 'dialog');
        element.setAttribute('aria-modal', 'true');
        if (!element.hasAttribute('tabindex')) {
            element.setAttribute('tabindex', '-1');
        }

        let labelId = '';
        if (typeof options.labelledBy === 'string' && options.labelledBy.trim()) {
            labelId = options.labelledBy.trim();
        } else if (options.labelledBy instanceof Element) {
            if (!options.labelledBy.id) {
                options.labelledBy.id = `accessible-modal-title-${++titleIdCounter}`;
            }
            labelId = options.labelledBy.id;
        } else {
            const existing = element.getAttribute('aria-labelledby');
            if (existing && document.getElementById(existing)) {
                labelId = existing;
            }
        }

        if (!labelId) {
            const heading = (options.labelSelector && element.querySelector(options.labelSelector))
                || element.querySelector(HEADING_SELECTOR);
            if (heading) {
                if (!heading.id) {
                    heading.id = `accessible-modal-title-${++titleIdCounter}`;
                }
                labelId = heading.id;
            }
        }

        if (labelId) {
            element.setAttribute('aria-labelledby', labelId);
        } else if (!element.getAttribute('aria-label')) {
            element.setAttribute('aria-label', options.ariaLabel || '对话框');
        }
    }

    function resolveInitialFocusTarget(element, initialFocus) {
        let target = null;
        if (typeof initialFocus === 'function') {
            target = initialFocus(element);
        } else if (typeof initialFocus === 'string') {
            target = element.querySelector(initialFocus);
        } else if (initialFocus instanceof HTMLElement) {
            target = initialFocus;
        }
        if (target && element.contains(target) && isFocusableVisible(target)) {
            return target;
        }
        const focusables = getFocusableElements(element);
        return focusables.length > 0 ? focusables[0] : element;
    }

    function focusInsideModal(entry) {
        if (!entry || !entry.element || !entry.element.isConnected) return;
        const target = resolveInitialFocusTarget(entry.element, entry.initialFocus);
        try {
            target.focus({ preventScroll: true });
        } catch (e) { }

        if (target === entry.element || document.activeElement !== target) {
            requestAnimationFrame(() => {
                if (getTop() !== entry || !entry.element.isConnected) return;
                if (entry.element.contains(document.activeElement) && document.activeElement !== entry.element) return;
                const retryTarget = resolveInitialFocusTarget(entry.element, entry.initialFocus);
                try {
                    retryTarget.focus({ preventScroll: true });
                } catch (e) { }
            });
        }
    }

    function handleKeydown(event) {
        pruneDisconnected();
        if (stack.length === 0) return;
        const topEntry = stack[stack.length - 1];
        const modalEl = topEntry.element;

        if (event.key === 'Escape') {
            if (topEntry.closeOnEscape === false) return;
            event.preventDefault();
            if (typeof topEntry.onClose === 'function') {
                topEntry.onClose(event);
            } else {
                close(modalEl);
            }
            return;
        }

        if (event.key === 'Tab') {
            const focusables = getFocusableElements(modalEl);
            if (focusables.length === 0) {
                event.preventDefault();
                try {
                    modalEl.focus({ preventScroll: true });
                } catch (e) { }
                return;
            }
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            const active = document.activeElement;
            if (!modalEl.contains(active)) {
                event.preventDefault();
                (event.shiftKey ? last : first).focus();
            } else if (event.shiftKey) {
                if (active === first || active === modalEl) {
                    event.preventDefault();
                    last.focus();
                }
            } else if (active === last) {
                event.preventDefault();
                first.focus();
            }
        }
    }

    function handleFocusIn(event) {
        pruneDisconnected();
        if (stack.length === 0) return;
        const topEntry = stack[stack.length - 1];
        const modalEl = topEntry.element;
        if (!modalEl.contains(event.target)) {
            const focusables = getFocusableElements(modalEl);
            const target = focusables.length > 0 ? focusables[0] : modalEl;
            try {
                target.focus({ preventScroll: true });
            } catch (e) { }
        }
    }

    function bindGlobalListeners() {
        if (listenersBound) return;
        listenersBound = true;
        document.addEventListener('keydown', handleKeydown);
        document.addEventListener('focusin', handleFocusIn);
    }

    function getTop() {
        pruneDisconnected();
        return stack.length > 0 ? stack[stack.length - 1] : null;
    }

    function isTop(element) {
        const top = getTop();
        return Boolean(top && top.element === element);
    }

    function open(element, options = {}) {
        if (!element) return null;
        bindGlobalListeners();
        pruneDisconnected();
        ensureDialogSemantics(element, options);

        const existingIndex = stack.findIndex(item => item.element === element);
        if (existingIndex !== -1) {
            const existing = stack[existingIndex];
            if (options.onClose !== undefined) existing.onClose = options.onClose;
            if (options.closeOnEscape !== undefined) existing.closeOnEscape = options.closeOnEscape;
            if (options.initialFocus !== undefined) existing.initialFocus = options.initialFocus;
            if (existingIndex !== stack.length - 1) {
                stack.splice(existingIndex, 1);
                stack.push(existing);
            }
            syncBackgroundInert();
            if (options.refocus) {
                focusInsideModal(existing);
            }
            return existing;
        }

        const triggerElement = options.restoreFocusTo instanceof HTMLElement
            ? options.restoreFocusTo
            : (document.activeElement instanceof HTMLElement && document.activeElement !== document.body
                ? document.activeElement
                : null);

        const entry = {
            element,
            triggerElement,
            onClose: typeof options.onClose === 'function' ? options.onClose : null,
            closeOnEscape: options.closeOnEscape !== false,
            initialFocus: options.initialFocus || null
        };

        stack.push(entry);
        syncBackgroundInert();
        focusInsideModal(entry);
        return entry;
    }

    function close(element, options = {}) {
        if (!element) return;
        const index = stack.findIndex(item => item.element === element);
        if (index === -1) {
            syncBackgroundInert();
            return;
        }
        const wasTop = index === stack.length - 1;
        const [entry] = stack.splice(index, 1);
        syncBackgroundInert();

        if (options.restoreFocus === false || !wasTop) return;

        const target = entry.triggerElement;
        if (target && target.isConnected && isFocusableVisible(target)) {
            try {
                target.focus({ preventScroll: true });
                return;
            } catch (e) { }
        }

        const nextTop = getTop();
        if (nextTop) {
            focusInsideModal(nextTop);
        }
    }

    return {
        open,
        close,
        isTop,
        getTop,
        getStack: () => stack.slice(),
        getFocusableElements
    };
})();
window.AccessibleModal = AccessibleModal;
