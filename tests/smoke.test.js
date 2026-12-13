const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

const { sanitizeString, sanitizeValue, sanitizeMiddleware } = require('../middleware/sanitize');

test('sanitizeString strips scripts, event handlers, and dangerous URIs while keeping safe text', () => {
  assert.equal(sanitizeString('<script>alert(1)</script>Hello'), 'Hello');
  assert.equal(sanitizeString('<img src=x onerror="steal()">Safe'), 'Safe');
  assert.equal(sanitizeString('Check javascript:alert(1) here'), 'Check alert(1) here');
  assert.equal(sanitizeString('I <3 KinnPorsche **bold** & *italic*'), 'I <3 KinnPorsche **bold** & *italic*');
});

test('sanitizeValue skips passwords and tokens cleanly', () => {
  const input = {
    password: '<script>P@ss</script>',
    token: 'abc<123>',
    bio: '<script>xss()</script>BL fan',
    nested: ['<b>ok</b>'],
  };
  const out = sanitizeValue(input);
  assert.equal(out.password, '<script>P@ss</script>');
  assert.equal(out.token, 'abc<123>');
  assert.equal(out.bio, 'BL fan');
  assert.deepEqual(out.nested, ['ok']);
});

test('sanitizeMiddleware sanitizes req.body and calls next()', () => {
  let called = false;
  const req = {
    body: { content: '<iframe src="evil"></iframe>Love Bad Buddy!' },
    params: { id: '<b>123</b>' },
    query: {},
  };
  sanitizeMiddleware(req, {}, () => {
    called = true;
  });
  assert.equal(called, true);
  assert.equal(req.body.content, 'Love Bad Buddy!');
  assert.equal(req.params.id, '123');
});

test('all backend route and model modules load cleanly without syntax or import errors', () => {
  const dirs = ['routes', 'models', 'middleware'];
  for (const dir of dirs) {
    const fullDir = path.join(__dirname, '..', dir);
    const files = fs.readdirSync(fullDir).filter((f) => f.endsWith('.js'));
    for (const f of files) {
      const mod = require(path.join(fullDir, f));
      assert.ok(mod, `Failed to load ${dir}/${f}`);
    }
  }
});

