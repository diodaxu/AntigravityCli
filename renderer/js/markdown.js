(function () {
  const AG = (window.AG = window.AG || {});

  AG.getRenderedMarkdown = async function getRenderedMarkdown(text, opts = {}) {
    if (!text) return '';
    const cache = AG.state.mdCache;
    if (cache.has(text)) {
      const hit = cache.get(text);
      cache.delete(text);
      cache.set(text, hit);
      return hit;
    }
    const html = await AG.api.renderMarkdown(text);
    if (opts.cache !== false) {
      while (cache.size >= 450) {
        const firstKey = cache.keys().next().value;
        cache.delete(firstKey);
      }
      cache.set(text, html);
    }
    return html;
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
})();
