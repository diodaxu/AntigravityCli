(function () {
  const AG = (window.AG = window.AG || {});

  function setMdCacheEntry(key, html) {
    const cache = AG.state.mdCache;
    if (cache.has(key)) cache.delete(key);
    while (cache.size >= 450) {
      const firstKey = cache.keys().next().value;
      cache.delete(firstKey);
    }
    cache.set(key, html);
  }

  // Find a safe top-level blank-line split outside fenced code blocks, lists, blockquotes, and tables
  // so long streaming replies reuse cached HTML for completed paragraphs and only re-parse the tail.
  function findStreamingMarkdownSplit(text) {
    if (!text || text.length < 1600) return -1;
    const lines = text.split('\n');
    let fenceChar = '';
    let fenceLen = 0;
    let offset = 0;
    let bestSplit = -1;
    const maxPrefix = text.length - 260;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/);
      if (fenceMatch) {
        const ch = fenceMatch[1][0];
        const len = fenceMatch[1].length;
        if (!fenceChar) {
          fenceChar = ch;
          fenceLen = len;
        } else if (ch === fenceChar && len >= fenceLen && trimmed.replace(new RegExp(`^\\${ch}+`), '').trim() === '') {
          fenceChar = '';
          fenceLen = 0;
        }
      }
      offset += line.length + 1;
      if (!fenceChar && trimmed === '' && offset >= 800 && offset <= maxPrefix && i + 1 < lines.length) {
        const nextLine = lines[i + 1];
        const nextTrim = nextLine.trim();
        if (
          nextTrim &&
          !/^(\s{2,}|\t|\||>|[-*+]\s|\d+\.\s|\[[^\]]+\]:)/.test(nextLine)
        ) {
          bestSplit = offset;
        }
      }
    }
    return bestSplit;
  }

  AG.getRenderedMarkdown = async function getRenderedMarkdown(text, opts = {}) {
    if (!text) return '';
    const cache = AG.state.mdCache;
    if (cache.has(text)) {
      const hit = cache.get(text);
      cache.delete(text);
      cache.set(text, hit);
      return hit;
    }
    if (opts.streaming) {
      const splitAt = findStreamingMarkdownSplit(text);
      if (splitAt > 0) {
        const prefix = text.slice(0, splitAt);
        const tail = text.slice(splitAt);
        const [prefixHtml, tailHtml] = await Promise.all([
          AG.getRenderedMarkdown(prefix, { cache: true }),
          AG.api.renderMarkdown(tail)
        ]);
        return `${prefixHtml}${tailHtml}`;
      }
    }
    const html = await AG.api.renderMarkdown(text);
    if (opts.cache !== false) {
      setMdCacheEntry(text, html);
    }
    return html;
  };

  AG.prewarmRenderedMarkdown = async function prewarmRenderedMarkdown(texts) {
    if (!Array.isArray(texts) || texts.length === 0) return;
    const cache = AG.state.mdCache;
    const missing = [];
    const seen = new Set();
    for (const t of texts) {
      if (!t || typeof t !== 'string' || cache.has(t) || seen.has(t)) continue;
      seen.add(t);
      missing.push(t);
    }
    if (missing.length === 0) return;
    if (typeof AG.api?.renderMarkdownBatch === 'function') {
      const CHUNK = 60;
      for (let i = 0; i < missing.length; i += CHUNK) {
        const slice = missing.slice(i, i + CHUNK);
        const rendered = await AG.api.renderMarkdownBatch(slice);
        if (Array.isArray(rendered)) {
          for (let j = 0; j < slice.length; j++) {
            if (typeof rendered[j] === 'string') {
              setMdCacheEntry(slice[j], rendered[j]);
            }
          }
        }
      }
      return;
    }
    await Promise.all(missing.map((t) => AG.getRenderedMarkdown(t)));
  };

  AG.getToolCategory = function getToolCategory(toolName) {
    const n = String(toolName || '').toLowerCase();
    if (/command|terminal|bash|shell|exec/.test(n)) {
      return {
        kind: 'terminal',
        label: '终端',
        icon: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>'
      };
    }
    if (/edit|write|replace|patch|notebook_edit/.test(n)) {
      return {
        kind: 'edit',
        label: '编辑',
        icon: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>'
      };
    }
    if (/read|view|list_dir|find_by_name|file/.test(n)) {
      return {
        kind: 'read',
        label: '文件',
        icon: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>'
      };
    }
    if (/search|grep|web|url/.test(n)) {
      return {
        kind: 'search',
        label: '搜索',
        icon: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>'
      };
    }
    if (/browser|page|dom|screenshot/.test(n)) {
      return {
        kind: 'browser',
        label: '浏览器',
        icon: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>'
      };
    }
    if (/subagent|agent|swarm|workflow|update_steps/.test(n)) {
      return {
        kind: 'agent',
        label: /update_steps/.test(n) ? '计划' : '代理',
        icon: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>'
      };
    }
    return {
      kind: 'tool',
      label: '工具',
      icon: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>'
    };
  };

  AG.extractToolFilePath = function extractToolFilePath(tool) {
    const p = tool?.parameters;
    if (!p || typeof p !== 'object') return '';
    const candidate = p.Path || p.TargetFile || p.AbsolutePath || p.path || p.file_path || p.DirectoryPath;
    if (typeof candidate === 'string' && (/^[a-zA-Z]:[\\/]/.test(candidate) || candidate.startsWith('/'))) {
      return candidate;
    }
    return '';
  };

  function shortToolPath(p) {
    const s = String(p || '');
    const parts = s.split(/[\\/]/).filter(Boolean);
    if (parts.length <= 3) return s;
    return `…\\${parts.slice(-3).join('\\')}`;
  }

  AG.summarizeToolParams = function summarizeToolParams(tool) {
    const p = tool?.parameters;
    if (!p) return '';
    if (typeof p === 'string') return p;
    if (p.toolSummary) return p.toolSummary;
    if (Array.isArray(p.steps)) {
      const done = p.steps.filter((s) => s.status === 'done').length;
      const cur = p.steps.find((s) => s.status === 'in_progress');
      return cur ? `${done}/${p.steps.length} · ${cur.title}` : `已完成 ${done}/${p.steps.length} 步`;
    }
    if (p.CommandLine) return p.CommandLine;
    if (p.Path) return shortToolPath(p.Path);
    if (p.TargetFile) return shortToolPath(p.TargetFile);
    if (p.AbsolutePath) return shortToolPath(p.AbsolutePath);
    if (p.Query) return p.Query;
    if (p.query) return p.query;
    if (p.Prompt) return p.Prompt;
    const firstVal = Object.values(p).find((v) => typeof v === 'string' && v.trim());
    return firstVal || JSON.stringify(p);
  };

  AG.computeUnifiedDiffStats = function computeUnifiedDiffStats(diffText) {
    const lines = String(diffText || '').split(/\r?\n/);
    let added = 0;
    let removed = 0;
    for (const line of lines) {
      if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff --git')) continue;
      if (line.startsWith('+')) added++;
      else if (line.startsWith('-')) removed++;
    }
    return { added, removed };
  };

  AG.renderUnifiedDiffLinesHtml = function renderUnifiedDiffLinesHtml(diffText) {
    const lines = String(diffText || '').split(/\r?\n/);
    let oldLine = 0;
    let newLine = 0;
    let hasHunk = false;
    return lines
      .map((line) => {
        if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff --git') || line.startsWith('index ')) {
          return `<div class="diff-line diff-meta"><span class="diff-ln"></span><span class="diff-ln"></span><span class="diff-code">${AG.escapeHtml(line)}</span></div>`;
        }
        if (line.startsWith('@@')) {
          const m = line.match(/^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/);
          if (m) {
            oldLine = Number(m[1]);
            newLine = Number(m[2]);
            hasHunk = true;
          }
          return `<div class="diff-line diff-hunk"><span class="diff-ln">…</span><span class="diff-ln">…</span><span class="diff-code">${AG.escapeHtml(line)}</span></div>`;
        }
        if (line.startsWith('+')) {
          const nStr = hasHunk ? String(newLine++) : '';
          return `<div class="diff-line diff-add"><span class="diff-ln"></span><span class="diff-ln">${nStr}</span><span class="diff-code">${AG.escapeHtml(line)}</span></div>`;
        }
        if (line.startsWith('-')) {
          const oStr = hasHunk ? String(oldLine++) : '';
          return `<div class="diff-line diff-del"><span class="diff-ln">${oStr}</span><span class="diff-ln"></span><span class="diff-code">${AG.escapeHtml(line)}</span></div>`;
        }
        const oStr = hasHunk && line !== '' ? String(oldLine++) : '';
        const nStr = hasHunk && line !== '' ? String(newLine++) : '';
        return `<div class="diff-line diff-ctx"><span class="diff-ln">${oStr}</span><span class="diff-ln">${nStr}</span><span class="diff-code">${AG.escapeHtml(line)}</span></div>`;
      })
      .join('');
  };

  AG.renderToolDiffHtml = function renderToolDiffHtml(tool) {
    const p = tool?.parameters;
    if (!p || typeof p !== 'object') return '';

    const chunks = [];
    let truncatedChunks = 0;
    if (typeof p.Target === 'string' && typeof p.Replacement === 'string') {
      chunks.push({ before: p.Target, after: p.Replacement });
    } else if (typeof p.TargetContent === 'string' && typeof p.ReplacementContent === 'string') {
      chunks.push({ before: p.TargetContent, after: p.ReplacementContent });
    } else if (Array.isArray(p.ReplacementChunks)) {
      if (p.ReplacementChunks.length > 6) {
        truncatedChunks = p.ReplacementChunks.length - 6;
      }
      for (const ch of p.ReplacementChunks.slice(0, 6)) {
        if (typeof ch.TargetContent === 'string' || typeof ch.ReplacementContent === 'string') {
          chunks.push({ before: ch.TargetContent || '', after: ch.ReplacementContent || '' });
        }
      }
    } else if (typeof p.Content === 'string' && /write/i.test(tool.name || '')) {
      const allLines = p.Content.split(/\r?\n/);
      const previewLines = allLines.slice(0, 40);
      const htmlLines = previewLines
        .map((line) => `<div class="diff-line diff-add">+ ${AG.escapeHtml(line)}</div>`)
        .join('');
      const more = allLines.length > 40 ? `<div class="diff-more">… 仅预览前 40 行（共 ${allLines.length} 行）</div>` : '';
      return `<div class="tool-detail-label">写入预览</div><div class="tool-diff-box">${htmlLines}${more}</div>`;
    }

    if (chunks.length === 0) return '';

    const LINE_CAP = 35;
    let truncatedLinesNote = false;
    const parts = chunks.map((ch) => {
      const allDel = ch.before ? ch.before.split(/\r?\n/) : [];
      const allAdd = ch.after ? ch.after.split(/\r?\n/) : [];
      const delLines = allDel.slice(0, LINE_CAP);
      const addLines = allAdd.slice(0, LINE_CAP);
      const delTrunc = allDel.length > LINE_CAP;
      const addTrunc = allAdd.length > LINE_CAP;
      if (delTrunc || addTrunc) truncatedLinesNote = true;
      return [
        ...delLines.map((l) => `<div class="diff-line diff-del">- ${AG.escapeHtml(l)}</div>`),
        delTrunc ? `<div class="diff-more">… 删除块已截断（展示前 ${LINE_CAP} / 共 ${allDel.length} 行）</div>` : '',
        ...addLines.map((l) => `<div class="diff-line diff-add">+ ${AG.escapeHtml(l)}</div>`),
        addTrunc ? `<div class="diff-more">… 新增块已截断（展示前 ${LINE_CAP} / 共 ${allAdd.length} 行）</div>` : ''
      ].join('');
    });
    const chunkMore = truncatedChunks > 0
      ? `<div class="diff-more">… 其余 ${truncatedChunks} 个替换块未展开（可查看下方原始参数 JSON）</div>`
      : '';
    const capHint = truncatedLinesNote || truncatedChunks > 0 ? '（部分长变更已截断预览）' : '';

    return `<div class="tool-detail-label">变更 Diff ${capHint}</div><div class="tool-diff-box">${parts.join('<div class="diff-sep"></div>')}${chunkMore}</div>`;
  };

  // =========================================================================
  // Offline Mermaid Diagram Rendering (Lazy-loaded, Theme-aware, Zoomable)
  // =========================================================================
  const mermaidSvgCache = new Map();
  const MAX_MERMAID_SVG_CACHE = 120;
  let mermaidLoadPromise = null;
  let mermaidLastTheme = '';
  let mermaidRenderSeq = 0;
  let mermaidRenderChain = Promise.resolve();

  function decodeBase64Utf8(b64) {
    try {
      const bin = atob(String(b64 || ''));
      const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
      return new TextDecoder('utf-8').decode(bytes);
    } catch {
      return '';
    }
  }

  function getCurrentMermaidTheme() {
    return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  }

  function ensureMermaidLoaded() {
    if (window.mermaid && typeof window.mermaid.render === 'function') {
      return Promise.resolve(window.mermaid);
    }
    if (mermaidLoadPromise) return mermaidLoadPromise;
    mermaidLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '../node_modules/mermaid/dist/mermaid.min.js';
      script.async = true;
      script.onload = () => {
        if (window.mermaid && typeof window.mermaid.render === 'function') {
          resolve(window.mermaid);
        } else {
          mermaidLoadPromise = null;
          reject(new Error('Mermaid script loaded without global mermaid export'));
        }
      };
      script.onerror = () => {
        mermaidLoadPromise = null;
        reject(new Error('Failed to load offline mermaid.min.js'));
      };
      document.head.appendChild(script);
    });
    return mermaidLoadPromise;
  }

  function configureMermaidTheme(mermaidLib, theme) {
    if (mermaidLastTheme === theme) return;
    const isLight = theme === 'light';
    mermaidLib.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme: isLight ? 'default' : 'dark',
      fontFamily: '"Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
      flowchart: {
        useMaxWidth: true,
        htmlLabels: true,
        curve: 'basis',
        padding: 14
      },
      sequence: {
        useMaxWidth: true,
        mirrorActors: false
      },
      themeVariables: isLight
        ? {
            background: '#ffffff',
            primaryColor: '#eef2ff',
            primaryTextColor: '#0f172a',
            primaryBorderColor: '#818cf8',
            lineColor: '#64748b',
            secondaryColor: '#f8fafc',
            tertiaryColor: '#f1f5f9',
            clusterBkg: '#f8fafc',
            clusterBorder: '#cbd5e1'
          }
        : {
            background: '#0f1420',
            primaryColor: '#1b2338',
            primaryTextColor: '#e2e8f0',
            primaryBorderColor: '#6366f1',
            lineColor: '#94a3b8',
            secondaryColor: '#151c2e',
            tertiaryColor: '#111827',
            clusterBkg: '#111726',
            clusterBorder: '#334155',
            edgeLabelBackground: '#131a2a'
          }
    });
    mermaidLastTheme = theme;
  }

  function setMermaidCache(key, svg) {
    if (mermaidSvgCache.has(key)) mermaidSvgCache.delete(key);
    while (mermaidSvgCache.size >= MAX_MERMAID_SVG_CACHE) {
      const oldest = mermaidSvgCache.keys().next().value;
      mermaidSvgCache.delete(oldest);
    }
    mermaidSvgCache.set(key, svg);
  }

  function applyMermaidBlockView(blockEl, svgHtml, theme, errorMsg = '') {
    if (!blockEl || !blockEl.isConnected) return;
    const canvasEl = blockEl.querySelector('.mermaid-canvas');
    const sourceEl = blockEl.querySelector('.mermaid-source');
    const statusEl = blockEl.querySelector('.mermaid-status');
    const toggleBtn = blockEl.querySelector('[data-mermaid-toggle]');
    const zoomBtn = blockEl.querySelector('[data-mermaid-zoom]');

    if (svgHtml) {
      blockEl.dataset.mermaidState = 'rendered';
      blockEl.dataset.mermaidTheme = theme;
      if (canvasEl) canvasEl.innerHTML = svgHtml;
      const showSource = blockEl.dataset.viewMode === 'source';
      if (canvasEl) canvasEl.style.display = showSource ? 'none' : 'flex';
      if (sourceEl) sourceEl.style.display = showSource ? 'block' : 'none';
      if (toggleBtn) {
        toggleBtn.style.display = 'inline-flex';
        toggleBtn.textContent = showSource ? '图表' : '源码';
      }
      if (zoomBtn) zoomBtn.style.display = 'inline-flex';
      if (statusEl) {
        statusEl.textContent = '';
        statusEl.title = '';
        statusEl.classList.remove('is-error');
      }
    } else {
      blockEl.dataset.mermaidState = 'error';
      blockEl.dataset.mermaidTheme = theme;
      if (canvasEl) {
        canvasEl.innerHTML = '';
        canvasEl.style.display = 'none';
      }
      if (sourceEl) sourceEl.style.display = 'block';
      if (toggleBtn) toggleBtn.style.display = 'none';
      if (zoomBtn) zoomBtn.style.display = 'none';
      if (statusEl) {
        statusEl.textContent = '语法解析失败，已显示源码';
        statusEl.title = String(errorMsg || 'Mermaid 语法无法解析');
        statusEl.classList.add('is-error');
      }
    }
  }

  function renderSingleMermaidSvg(source, b64, theme) {
    const cacheKey = `${theme}|${b64}`;
    if (mermaidSvgCache.has(cacheKey)) {
      const hit = mermaidSvgCache.get(cacheKey);
      mermaidSvgCache.delete(cacheKey);
      mermaidSvgCache.set(cacheKey, hit);
      return Promise.resolve({ ok: true, svg: hit });
    }
    const task = async () => {
      if (mermaidSvgCache.has(cacheKey)) {
        return { ok: true, svg: mermaidSvgCache.get(cacheKey) };
      }
      const mermaidLib = await ensureMermaidLoaded();
      configureMermaidTheme(mermaidLib, theme);
      const renderId = `ag-mmd-${++mermaidRenderSeq}`;
      try {
        const res = await mermaidLib.render(renderId, source);
        const svg = typeof res === 'string' ? res : res?.svg || '';
        if (!svg || !svg.includes('<svg')) {
          throw new Error('Empty Mermaid SVG output');
        }
        setMermaidCache(cacheKey, svg);
        return { ok: true, svg };
      } catch (err) {
        try {
          document.getElementById(`d${renderId}`)?.remove();
          document.getElementById(renderId)?.remove();
        } catch {}
        return { ok: false, error: err?.message || String(err) };
      }
    };
    const p = mermaidRenderChain.then(task, task);
    mermaidRenderChain = p.catch(() => {});
    return p;
  }

  AG.renderMermaidInContainer = async function renderMermaidInContainer(rootEl, opts = {}) {
    if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return 0;
    const blocks = Array.from(rootEl.querySelectorAll('.mermaid-block[data-mermaid-b64]'));
    if (blocks.length === 0) return 0;
    const theme = getCurrentMermaidTheme();
    const force = Boolean(opts?.force);
    const vp = AG.els?.messagesViewport;
    const wasNearBottom = Boolean(
      vp &&
      rootEl === AG.els?.messagesInner &&
      vp.scrollHeight - vp.scrollTop - vp.clientHeight < 110
    );

    let renderedCount = 0;
    for (const blockEl of blocks) {
      if (!blockEl.isConnected) continue;
      if (!force && blockEl.dataset.mermaidState === 'rendered' && blockEl.dataset.mermaidTheme === theme) {
        continue;
      }
      const b64 = blockEl.dataset.mermaidB64 || '';
      const source = decodeBase64Utf8(b64).trim();
      if (!source) continue;

      const statusEl = blockEl.querySelector('.mermaid-status');
      const cacheKey = `${theme}|${b64}`;
      if (!mermaidSvgCache.has(cacheKey) && statusEl && blockEl.dataset.mermaidState !== 'rendered') {
        statusEl.textContent = '渲染图表中…';
        statusEl.classList.remove('is-error');
      }

      const result = await renderSingleMermaidSvg(source, b64, theme);
      if (!blockEl.isConnected) continue;
      if (result.ok) {
        applyMermaidBlockView(blockEl, result.svg, theme);
        renderedCount++;
      } else {
        applyMermaidBlockView(blockEl, '', theme, result.error);
      }
    }

    if (renderedCount > 0 && wasNearBottom && vp) {
      vp.scrollTop = vp.scrollHeight;
      AG.updateScrollBottomButton?.();
    }
    return renderedCount;
  };

  AG.rerenderAllMermaidForTheme = function rerenderAllMermaidForTheme() {
    const containers = [AG.els?.messagesInner, AG.els?.sideChatFeed, AG.els?.previewBody].filter(Boolean);
    for (const c of containers) {
      AG.renderMermaidInContainer(c, { force: true });
    }
  };

  // Fullscreen interactive Mermaid SVG modal (wheel zoom + drag pan + download SVG)
  let mmdModalState = null;

  function ensureMermaidModal() {
    let modal = document.getElementById('mermaid-zoom-modal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'mermaid-zoom-modal';
    modal.className = 'mermaid-modal';
    modal.style.display = 'none';
    modal.innerHTML = `
      <div class="mermaid-modal-bar">
        <span class="mermaid-modal-title">Mermaid 图表预览</span>
        <div class="mermaid-modal-actions">
          <button type="button" class="code-action-btn" data-mmd-act="out" title="缩小">−</button>
          <span class="mermaid-zoom-pct" id="mmd-zoom-pct">100%</span>
          <button type="button" class="code-action-btn" data-mmd-act="in" title="放大">+</button>
          <button type="button" class="code-action-btn" data-mmd-act="reset" title="重置视图">重置</button>
          <button type="button" class="code-action-btn" data-mmd-act="copy" title="复制 Mermaid 源码">复制源码</button>
          <button type="button" class="code-action-btn" data-mmd-act="download" title="导出 SVG 文件">导出 SVG</button>
          <button type="button" class="code-action-btn" data-mmd-act="close" title="关闭 (Esc)">✕</button>
        </div>
      </div>
      <div class="mermaid-modal-stage" id="mmd-modal-stage">
        <div class="mermaid-modal-canvas" id="mmd-modal-canvas"></div>
      </div>`;
    document.body.appendChild(modal);

    const stage = modal.querySelector('#mmd-modal-stage');
    const canvas = modal.querySelector('#mmd-modal-canvas');
    const pctEl = modal.querySelector('#mmd-zoom-pct');

    const applyTransform = () => {
      if (!mmdModalState) return;
      canvas.style.transform = `translate(${mmdModalState.tx}px, ${mmdModalState.ty}px) scale(${mmdModalState.scale})`;
      pctEl.textContent = `${Math.round(mmdModalState.scale * 100)}%`;
    };

    const setScale = (next) => {
      if (!mmdModalState) return;
      mmdModalState.scale = Math.max(0.3, Math.min(4.5, next));
      applyTransform();
    };

    modal.addEventListener('click', async (e) => {
      if (e.target === modal || e.target === stage) {
        AG.closeMermaidFullscreen();
        return;
      }
      const btn = e.target.closest('[data-mmd-act]');
      if (!btn || !mmdModalState) return;
      const act = btn.dataset.mmdAct;
      if (act === 'close') AG.closeMermaidFullscreen();
      else if (act === 'in') setScale(mmdModalState.scale * 1.2);
      else if (act === 'out') setScale(mmdModalState.scale / 1.2);
      else if (act === 'reset') {
        mmdModalState.scale = 1;
        mmdModalState.tx = 0;
        mmdModalState.ty = 0;
        applyTransform();
      } else if (act === 'copy') {
        try {
          await navigator.clipboard.writeText(mmdModalState.source || '');
          AG.showToast?.('已复制 Mermaid 源码');
        } catch {}
      } else if (act === 'download') {
        try {
          const blob = new Blob([mmdModalState.svg || ''], { type: 'image/svg+xml;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `mermaid-diagram-${Date.now()}.svg`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch {}
      }
    });

    stage.addEventListener(
      'wheel',
      (e) => {
        if (!mmdModalState) return;
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
        setScale(mmdModalState.scale * factor);
      },
      { passive: false }
    );

    let dragging = false;
    let startX = 0;
    let startY = 0;
    let baseTx = 0;
    let baseTy = 0;
    stage.addEventListener('mousedown', (e) => {
      if (!mmdModalState || e.button !== 0) return;
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      baseTx = mmdModalState.tx;
      baseTy = mmdModalState.ty;
      stage.classList.add('is-dragging');
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging || !mmdModalState) return;
      mmdModalState.tx = baseTx + (e.clientX - startX);
      mmdModalState.ty = baseTy + (e.clientY - startY);
      applyTransform();
    });
    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      stage.classList.remove('is-dragging');
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modal.style.display === 'flex') {
        e.stopPropagation();
        AG.closeMermaidFullscreen();
      }
    });

    modal._applyTransform = applyTransform;
    return modal;
  }

  AG.openMermaidFullscreen = function openMermaidFullscreen(blockEl) {
    const canvasEl = blockEl?.querySelector('.mermaid-canvas');
    const svg = canvasEl?.innerHTML || '';
    if (!svg) return;
    const modal = ensureMermaidModal();
    const canvas = modal.querySelector('#mmd-modal-canvas');
    const source = decodeBase64Utf8(blockEl.dataset.mermaidB64 || '');
    canvas.innerHTML = svg;
    mmdModalState = { scale: 1, tx: 0, ty: 0, svg, source };
    modal._applyTransform();
    modal.style.display = 'flex';
  };

  AG.closeMermaidFullscreen = function closeMermaidFullscreen() {
    const modal = document.getElementById('mermaid-zoom-modal');
    if (modal) modal.style.display = 'none';
    mmdModalState = null;
  };

  // Global delegated handler for Mermaid card toggle / fullscreen across main chat, sidechat & preview modal
  document.addEventListener('click', (e) => {
    const toggleBtn = e.target.closest('[data-mermaid-toggle]');
    if (toggleBtn) {
      const block = toggleBtn.closest('.mermaid-block');
      if (!block || block.dataset.mermaidState !== 'rendered') return;
      e.stopPropagation();
      const showSource = block.dataset.viewMode !== 'source';
      block.dataset.viewMode = showSource ? 'source' : 'diagram';
      const canvasEl = block.querySelector('.mermaid-canvas');
      const sourceEl = block.querySelector('.mermaid-source');
      if (canvasEl) canvasEl.style.display = showSource ? 'none' : 'flex';
      if (sourceEl) sourceEl.style.display = showSource ? 'block' : 'none';
      toggleBtn.textContent = showSource ? '图表' : '源码';
      return;
    }

    const zoomBtn = e.target.closest('[data-mermaid-zoom]');
    if (zoomBtn) {
      const block = zoomBtn.closest('.mermaid-block');
      if (block && block.dataset.mermaidState === 'rendered') {
        e.stopPropagation();
        AG.openMermaidFullscreen(block);
      }
      return;
    }

    const dblCanvas = e.target.closest('.mermaid-canvas');
    if (dblCanvas && e.detail === 2) {
      const block = dblCanvas.closest('.mermaid-block');
      if (block && block.dataset.mermaidState === 'rendered') {
        AG.openMermaidFullscreen(block);
      }
    }
  });
})();
