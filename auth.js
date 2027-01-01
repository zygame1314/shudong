(function () {
    'use strict';

    let isAuthenticated = false;
    let isAdminAuthenticated = false;
    let currentPassword = null;
    let currentAdminPassword = null;

    function getAuthApiUrl() {
        return (window.API_ENDPOINTS && window.API_ENDPOINTS.auth)
            || `${window.API_BASE_URL || ''}/api/auth`;
    }

    function getAdminPassword() {
        if (isAdminAuthenticated && currentAdminPassword) {
            return currentAdminPassword;
        }
        const stored = sessionStorage.getItem('adminAuth');
        if (stored) {
            try {
                const parsed = JSON.parse(stored);
                if (parsed && parsed.password) {
                    isAdminAuthenticated = true;
                    currentAdminPassword = parsed.password;
                    return currentAdminPassword;
                }
            } catch (_) {
                sessionStorage.removeItem('adminAuth');
            }
        }
        return null;
    }

    function createAuthModal(options = {}) {
        const {
            title = '身份验证',
            subtitle = '请输入访问口令以继续',
            placeholder = '请输入访问口令',
            buttonText = '验证',
            iconClass = 'fa-key',
            performValidation = true,
            isAdmin = false,
            action = null
        } = options;

        const safe = typeof escapeHtml === 'function' ? escapeHtml : (s) => String(s ?? '');

        const overlay = document.createElement('div');
        overlay.className = 'auth-modal-overlay';
        overlay.innerHTML = `
            <div class="auth-modal-card" role="dialog" aria-modal="true" aria-label="${safe(title)}">
                <div class="auth-modal-header">
                    <div class="auth-modal-icon">
                        <i class="fas ${safe(iconClass)}"></i>
                    </div>
                    <h2>${safe(title)}</h2>
                    <p>${safe(subtitle)}</p>
                </div>
                <div class="auth-input-wrap">
                    <i class="fas fa-lock auth-input-icon"></i>
                    <input type="password" id="auth-password-input" placeholder="${safe(placeholder)}" autocomplete="current-password">
                    <button type="button" class="auth-toggle-eye" id="toggle-password-visibility" aria-label="显示或隐藏口令">
                        <i class="fas fa-eye"></i>
                    </button>
                </div>
                <div id="auth-error" class="auth-error"></div>
                <div class="auth-modal-actions">
                    <button type="button" id="auth-cancel-btn" class="auth-btn-cancel">取消</button>
                    <button type="button" id="auth-submit-btn" class="auth-btn-submit">
                        <i class="fas fa-sign-in-alt"></i>
                        <span>${safe(buttonText)}</span>
                    </button>
                </div>
                <div class="auth-modal-footer">
                    <i class="fas fa-tree"></i>
                    <span>生科树洞 · 知识传承共享平台</span>
                </div>
            </div>
        `;

        document.body.appendChild(overlay);
        requestAnimationFrame(() => overlay.classList.add('visible'));

        const input = overlay.querySelector('#auth-password-input');
        const submitBtn = overlay.querySelector('#auth-submit-btn');
        const cancelBtn = overlay.querySelector('#auth-cancel-btn');
        const errorDiv = overlay.querySelector('#auth-error');
        const toggleEye = overlay.querySelector('#toggle-password-visibility');

        setTimeout(() => input.focus(), 60);

        toggleEye.addEventListener('click', () => {
            const isPwd = input.type === 'password';
            input.type = isPwd ? 'text' : 'password';
            toggleEye.querySelector('i').className = isPwd ? 'fas fa-eye-slash' : 'fas fa-eye';
        });

        function setLoading(loading, text) {
            submitBtn.disabled = loading;
            if (loading) {
                submitBtn.innerHTML = `<i class="fas fa-spinner fa-spin"></i><span>${safe(text || '验证中...')}</span>`;
            } else {
                submitBtn.innerHTML = `<i class="fas fa-sign-in-alt"></i><span>${safe(buttonText)}</span>`;
            }
        }

        function showError(msg) {
            errorDiv.textContent = msg;
            input.style.borderColor = 'var(--accent-color)';
            input.style.animation = 'shake 0.3s ease';
            setTimeout(() => { input.style.animation = ''; }, 320);
        }

        function closeModal() {
            overlay.classList.remove('visible');
            setTimeout(() => overlay.remove(), 260);
        }

        return new Promise((resolve, reject) => {
            let done = false;
            const handleSubmit = async () => {
                if (done) return;
                const password = input.value.trim();
                if (!password) {
                    showError('输入不能为空');
                    return;
                }
                errorDiv.textContent = '';
                input.style.borderColor = '';

                if (action) {
                    setLoading(true, '处理中...');
                    try {
                        await action(password);
                        done = true;
                        submitBtn.innerHTML = '<i class="fas fa-check"></i><span>操作成功</span>';
                        submitBtn.style.background = 'var(--success-color)';
                        setTimeout(() => { closeModal(); resolve(password); }, 600);
                    } catch (err) {
                        setLoading(false);
                        showError(err.message || '操作失败');
                    }
                    return;
                }

                if (!performValidation) {
                    done = true;
                    closeModal();
                    resolve(password);
                    return;
                }

                setLoading(true, '验证中...');
                try {
                    const resp = await fetch(getAuthApiUrl(), {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            password,
                            type: isAdmin ? 'admin' : 'user'
                        })
                    });
                    const result = await resp.json();
                    if (resp.ok && result.success) {
                        done = true;
                        submitBtn.innerHTML = '<i class="fas fa-check"></i><span>验证成功</span>';
                        submitBtn.style.background = 'var(--success-color)';
                        setTimeout(() => { closeModal(); resolve(password); }, 500);
                    } else {
                        setLoading(false);
                        showError(result.error || '口令不正确，请重试');
                    }
                } catch (err) {
                    setLoading(false);
                    showError(`网络错误: ${err.message}`);
                }
            };

            const handleCancel = () => {
                if (done) return;
                done = true;
                closeModal();
                reject(new Error('用户取消验证'));
            };

            submitBtn.addEventListener('click', handleSubmit);
            cancelBtn.addEventListener('click', handleCancel);
            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') handleSubmit();
                else if (e.key === 'Escape') handleCancel();
            });
            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) handleCancel();
            });
        });
    }

    async function checkAuth() {
        try {
            const password = await createAuthModal({
                title: '身份验证',
                subtitle: '请输入访问口令以进入生科树洞',
                placeholder: '请输入访问口令',
                buttonText: '进入树洞',
                iconClass: 'fa-key',
                performValidation: true
            });
            isAuthenticated = true;
            currentPassword = password;
            localStorage.setItem('authData', JSON.stringify({
                password,
                expiry: Date.now() + 7 * 24 * 60 * 60 * 1000
            }));
            updateUIBasedOnAuth();
            document.dispatchEvent(new CustomEvent('authSuccess', { detail: { password } }));
            if (typeof showNotification === 'function') {
                showNotification('验证成功，欢迎回到生科树洞！', 'success');
            }
        } catch (_) { }
    }

    async function checkAdminAuth() {
        try {
            const password = await createAuthModal({
                title: '管理员验证',
                subtitle: '输入管理员密码后可进行删除、移动、重命名',
                placeholder: '请输入管理员密码',
                buttonText: '验证管理员',
                iconClass: 'fa-user-shield',
                performValidation: true,
                isAdmin: true
            });
            isAdminAuthenticated = true;
            currentAdminPassword = password;
            sessionStorage.setItem('adminAuth', JSON.stringify({ password }));
            updateUIBasedOnAuth();
            document.dispatchEvent(new CustomEvent('adminAuthSuccess'));
            if (typeof showNotification === 'function') {
                showNotification('管理员身份已解锁', 'success');
            }
        } catch (_) { }
    }

    function checkStoredAuth() {
        const raw = localStorage.getItem('authData');
        if (!raw) {
            isAuthenticated = false;
            currentPassword = null;
            return false;
        }
        try {
            const data = JSON.parse(raw);
            if (data && data.expiry > Date.now() && data.password) {
                isAuthenticated = true;
                currentPassword = data.password;
                document.dispatchEvent(new CustomEvent('authRestored', { detail: { password: currentPassword } }));
                return true;
            }
            localStorage.removeItem('authData');
        } catch (_) {
            localStorage.removeItem('authData');
        }
        isAuthenticated = false;
        currentPassword = null;
        return false;
    }

    function updateUIBasedOnAuth() {
        const loginButton = document.getElementById('login-button');
        const adminLoginButton = document.getElementById('admin-login-button');
        const logoutButton = document.getElementById('logout-button');
        const uploadLink = document.getElementById('upload-btn-link');

        if (isAuthenticated) {
            if (loginButton) {
                loginButton.innerHTML = '<i class="fas fa-check-circle"></i><span>已验证</span>';
                loginButton.disabled = true;
                loginButton.style.background = 'var(--success-color)';
                loginButton.style.cursor = 'default';
            }
            if (adminLoginButton) {
                adminLoginButton.style.display = 'inline-flex';
                if (isAdminAuthenticated) {
                    adminLoginButton.innerHTML = '<i class="fas fa-user-check"></i><span>管理员</span>';
                    adminLoginButton.disabled = true;
                    adminLoginButton.style.background = 'var(--accent-color)';
                    adminLoginButton.style.cursor = 'default';
                } else {
                    adminLoginButton.innerHTML = '<i class="fas fa-user-shield"></i><span>管理员</span>';
                    adminLoginButton.disabled = false;
                    adminLoginButton.style.background = '';
                    adminLoginButton.style.cursor = 'pointer';
                }
            }
            if (logoutButton) logoutButton.style.display = 'inline-flex';
            if (uploadLink) {
                const path = typeof window.getCurrentPath === 'function' ? window.getCurrentPath() : '';
                uploadLink.href = `upload.html${path ? '?path=' + encodeURIComponent(path) : ''}`;
                uploadLink.style.display = 'inline-flex';
            }
        } else {
            if (loginButton) {
                loginButton.innerHTML = '<i class="fas fa-key"></i><span>口令验证</span>';
                loginButton.disabled = false;
                loginButton.style.background = '';
                loginButton.style.cursor = 'pointer';
            }
            if (adminLoginButton) adminLoginButton.style.display = 'none';
            if (logoutButton) logoutButton.style.display = 'none';
            if (uploadLink) uploadLink.style.display = 'none';
        }
    }

    async function logout() {
        const confirmed = typeof showConfirmation === 'function'
            ? await showConfirmation({
                title: '退出验证',
                message: '确定要清除本机保存的访问口令与管理员状态吗？',
                confirmText: '退出',
                confirmClass: 'confirm-btn-danger'
            })
            : true;
        if (!confirmed) return;

        isAuthenticated = false;
        isAdminAuthenticated = false;
        currentPassword = null;
        currentAdminPassword = null;
        localStorage.removeItem('authData');
        sessionStorage.removeItem('adminAuth');
        if (typeof window.clearApiCache === 'function') window.clearApiCache();
        updateUIBasedOnAuth();
        document.dispatchEvent(new CustomEvent('authLogout'));
        if (typeof showNotification === 'function') {
            showNotification('已安全退出', 'info');
        }
    }

    function isUserAuthenticated() { return isAuthenticated; }
    function getAuthPassword() { return currentPassword; }

    document.addEventListener('DOMContentLoaded', () => {
        const loginButton = document.getElementById('login-button');
        const adminLoginButton = document.getElementById('admin-login-button');
        const logoutButton = document.getElementById('logout-button');

        if (loginButton) loginButton.addEventListener('click', checkAuth);
        if (adminLoginButton) adminLoginButton.addEventListener('click', checkAdminAuth);
        if (logoutButton) logoutButton.addEventListener('click', logout);

        checkStoredAuth();
        getAdminPassword();
        updateUIBasedOnAuth();
    });

    window.checkAuth = checkAuth;
    window.checkAdminAuth = checkAdminAuth;
    window.logout = logout;
    window.isUserAuthenticated = isUserAuthenticated;
    window.getAuthPassword = getAuthPassword;
    window.getAdminPassword = getAdminPassword;
    window.createAuthModal = createAuthModal;
    window.updateUIBasedOnAuth = updateUIBasedOnAuth;
})();
