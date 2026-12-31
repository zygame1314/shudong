import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

async function loadUtilsContext() {
    const utilsSource = await fs.readFile(new URL('../utils.js', import.meta.url), 'utf8');
    const context = { window: {} };
    vm.createContext(context);
    vm.runInContext(utilsSource, context);
    return context;
}

test('escapeHtml escapes all five HTML metacharacters and preserves safe text', async () => {
    const { escapeHtml, window } = await loadUtilsContext();
    assert.equal(typeof escapeHtml, 'function');
    assert.equal(window.escapeHtml, escapeHtml);

    assert.equal(
        escapeHtml(`<b data-marker="file-1" title='x'>A & B</b>`),
        '&lt;b data-marker=&quot;file-1&quot; title=&#39;x&#39;&gt;A &amp; B&lt;/b&gt;'
    );
    assert.equal(escapeHtml('plain_file-123.pdf'), 'plain_file-123.pdf');
    assert.equal(escapeHtml(''), '');
    assert.equal(escapeHtml(null), '');
    assert.equal(escapeHtml(undefined), '');
    assert.equal(escapeHtml(42), '42');
});

test('index.html and upload.html load utils.js before script.js, auth.js, and upload.js', async () => {
    const indexHtml = await fs.readFile(new URL('../index.html', import.meta.url), 'utf8');
    const uploadHtml = await fs.readFile(new URL('../upload.html', import.meta.url), 'utf8');

    const indexUtilsPos = indexHtml.indexOf('<script src="utils.js"></script>');
    const indexScriptPos = indexHtml.indexOf('<script src="script.js"></script>');
    const indexAuthPos = indexHtml.indexOf('<script src="auth.js"></script>');
    assert.ok(indexUtilsPos !== -1, 'index.html must include utils.js');
    assert.ok(indexUtilsPos < indexScriptPos, 'index.html must load utils.js before script.js');
    assert.ok(indexUtilsPos < indexAuthPos, 'index.html must load utils.js before auth.js');

    const uploadUtilsPos = uploadHtml.indexOf('<script src="utils.js"></script>');
    const uploadAuthPos = uploadHtml.indexOf('<script src="auth.js"></script>');
    const uploadScriptPos = uploadHtml.indexOf('<script src="upload.js"></script>');
    assert.ok(uploadUtilsPos !== -1, 'upload.html must include utils.js');
    assert.ok(uploadUtilsPos < uploadAuthPos, 'upload.html must load utils.js before auth.js');
    assert.ok(uploadUtilsPos < uploadScriptPos, 'upload.html must load utils.js before upload.js');
});
