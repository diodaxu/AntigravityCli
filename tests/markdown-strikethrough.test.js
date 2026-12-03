const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Marked } = require('marked');

// Mirror the exact DOUBLE_TILDE_DEL_RE rule configured in main.js
const DOUBLE_TILDE_DEL_RE = /^~~(?=[^\s~])((?:\\.|[^\\])*?(?:\\.|[^\s~\\]))~~(?=[^~]|$)/;

function createConfiguredMarked() {
  const m = new Marked({ gfm: true, breaks: true });
  m.use({
    tokenizer: {
      del(src) {
        const cap = DOUBLE_TILDE_DEL_RE.exec(src);
        if (cap) {
          return {
            type: 'del',
            raw: cap[0],
            text: cap[1],
            tokens: this.lexer.inlineTokens(cap[1])
          };
        }
        return undefined;
      }
    }
  });
  return m;
}

test('main.js configures double-tilde-only strikethrough tokenizer', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(mainSrc, /DOUBLE_TILDE_DEL_RE\s*=\s*\/\^~~/);
  assert.match(mainSrc, /tokenizer:\s*\{\s*del\(src\)/);
  assert.match(mainSrc, /return undefined;/);
});

test('single-tilde ranges like 12~15 ... 12~15 stay literal while ~~text~~ still renders <del>', () => {
  const m = createConfiguredMarked();

  // Exact regression case from user screenshot
  const screenshotLine =
    '接法：接下来给 IAA 链式礼包接 12~15 开关时，需要把 `AdSettingsConfig`（保留 12~15，注意兼容 `verify-ad-settings.mjs` 里的 8 项旧夹具或同步更新）';
  const html1 = m.parse(screenshotLine);
  assert.doesNotMatch(html1, /<del>/, `Unexpected <del> in: ${html1}`);
  assert.equal((html1.match(/12~15/g) || []).length, 2, `Expected two literal 12~15 ranges in: ${html1}`);
  assert.match(html1, /<code>AdSettingsConfig<\/code>/);

  // Double-tilde strikethrough must continue working alongside single-tilde ranges
  const mixed = '价格 10~20 元，~~旧价 30~40 元~~，现价 15~25 元';
  const html2 = m.parse(mixed);
  assert.match(html2, /10~20/);
  assert.match(html2, /<del>旧价 30~40 元<\/del>/);
  assert.match(html2, /15~25/);
});
