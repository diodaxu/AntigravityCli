(function () {
  const AG = (window.AG = window.AG || {});

  // Extract files edited/written during the active conversation
  function extractSessionTouchedFiles(conv) {
    const map = new Map();
    if (!conv || !Array.isArray(conv.messages)) return [];
    for (const m of conv.messages) {
      if (m.role !== 'assistant') continue;
      const blocks = AG.ensureMessageBlocks(m);
      for (const b of blocks) {
        if (b.type !== 'tool' || !b.tool) continue;
        const st = String(b.tool.state || b.tool.status || '').trim().toUpperCase();
        if (b.tool.isError || b.tool.error || /^(CANCELLED|CANCELED|ERROR|FAILED|REJECTED|DENIED)$/.test(st)) continue;
        const name = String(b.tool.name || '').toLowerCase();
        if (!/write|edit|replace|patch|notebook_edit/.test(name)) continue;
        const fp = AG.extractToolFilePath(b.tool);
        if (!fp) continue;
        const action = /write/.test(name) ? 'W' : 'E';
        const prev = map.get(fp);
        map.set(fp, {
          fullPath: fp,
          name: AG.folderBaseName(fp),
          action,
          count: (prev?.count || 0) + 1
        });
      }
    }
    return Array.from(map.values()).reverse();
  }

  // Extract the latest completed update_steps task checklist (and owning message) from the conversation
  function extractLatestTaskSteps(conv) {
    if (!conv || !Array.isArray(conv.messages)) return null;
    let latest = null;
    for (const m of conv.messages) {
      if (m.role !== 'assistant') continue;
      const blocks = AG.ensureMessageBlocks(m);
      for (const b of blocks) {
        if (b.type === 'tool' && b.tool && /update_steps/i.test(b.tool.name || '')) {
          const st = String(b.tool.state || b.tool.status || '').trim().toUpperCase();
          if (b.tool.isError || b.tool.error || /^(CANCELLED|CANCELED|ERROR|FAILED|REJECTED|DENIED)$/.test(st)) {
            continue;
          }
          const steps = b.tool.parameters?.steps;
          if (Array.isArray(steps) && steps.length > 0) {
            latest = { steps, msg: m };
          }
        }
      }
    }
    return latest;
  }

  AG.stopOrchestrationPolling = function stopOrchestrationPolling() {
    if (AG.state.orchPollTimer) {
      clearInterval(AG.state.orchPollTimer);
      AG.state.orchPollTimer = null;
    }
  };

  AG.syncOrchestrationPolling = function syncOrchestrationPolling() {
    const conv = AG.state.activeConv;
    const isRunning = Boolean(conv && AG.state.activeRuns.has(conv.id));
    const hasWorking = Boolean(AG.state.orchestrationData?.summary?.working > 0);
    // Poll automatically whenever a conversation is running/streaming (even with Inspector closed!) or workers are still working
    const shouldPoll = isRunning || hasWorking;
    if (shouldPoll && !AG.state.orchPollTimer) {
      AG.state.orchPollTimer = setInterval(async () => {
        const curConv = AG.state.activeConv;
        const stillBusy = Boolean(
          (curConv && AG.state.activeRuns.has(curConv.id)) ||
          AG.state.orchestrationData?.summary?.working > 0
        );
        if (!stillBusy) {
          AG.stopOrchestrationPolling();
          return;
        }
        if (AG.state.inspectorOpen && AG.state.inspectorTab === 'orchestration') {
          await AG.refreshInspector(true);
        } else {
          await AG.refreshOrchestrationBadge();
        }
        // Auto-refresh open Worker Detail modal when worker is still running
        const wp = AG.state.openWorkerPreview;
        if (wp && AG.els.previewModal.style.display === 'flex' && wp.workerConvId) {
          const member = AG.state.orchestrationData?.members?.find((m) => m.conversationId === wp.workerConvId);
          if (!member || member.status === 'working' || (member.updatedAt && member.updatedAt !== wp.updatedAt)) {
            await AG.openWorkerTranscriptPreview(wp.workerConvId, wp.memberName, wp.memberRole, { silent: true });
          }
        }
      }, 2400);
    } else if (!shouldPoll && AG.state.orchPollTimer) {
      AG.stopOrchestrationPolling();
    }
  };

  function updateOrchestrationBadge(data) {
    const badge = AG.els.inspOrchBadge;
    if (!badge) return;
    const count = data?.active ? (data.summary?.total || data.members?.length || 0) : 0;
    if (count > 0) {
      badge.style.display = 'inline-flex';
      badge.textContent = String(count);
      badge.classList.toggle('working', Boolean(data.summary?.working > 0));
    } else {
      badge.style.display = 'none';
      badge.textContent = '';
      badge.classList.remove('working');
    }
  }

  // Extract ONLY orchestration-relevant tools (swarm / invoke_subagent / run_workflow)
  // so we never structured-clone a multi-MB full messages array over Electron IPC every 2.4s!
  function extractLightOrchMessages(messages) {
    if (!Array.isArray(messages) || messages.length === 0) return [];
    const orchNameRe = /^(?:[a-z0-9_]+:)?(?:swarm|invoke_subagent|run_workflow)$/i;
    const tools = [];
    for (const msg of messages) {
      if (!msg || msg.role !== 'assistant') continue;
      const seen = new Set();
      const pushIfOrch = (t) => {
        if (!t || seen.has(t)) return;
        seen.add(t);
        const name = String(t.name || '').trim();
        if (!orchNameRe.test(name)) return;
        const p = t.parameters && typeof t.parameters === 'object' ? t.parameters : {};
        tools.push({
          name: name.replace(/^[a-z0-9_]+:/i, ''),
          state: t.state || 'DONE',
          parameters: {
            action: p.action,
            name: p.name,
            title: p.title,
            brief: typeof p.brief === 'string' ? p.brief.slice(0, 260) : undefined,
            model: p.model,
            workspace: p.workspace,
            Role: p.Role,
            TypeName: p.TypeName,
            Model: p.Model,
            Prompt: typeof p.Prompt === 'string' ? p.Prompt.slice(0, 260) : undefined,
            Workspace: p.Workspace,
            Description: p.Description,
            ScriptPath: p.ScriptPath
          },
          output: typeof t.output === 'string' ? t.output.slice(0, 600) : ''
        });
      };
      if (Array.isArray(msg.blocks)) {
        for (const b of msg.blocks) {
          if (b && b.type === 'tool' && b.tool) pushIfOrch(b.tool);
        }
      }
      if (Array.isArray(msg.tools)) {
        for (const t of msg.tools) pushIfOrch(t);
      }
    }
    return tools.length > 0 ? [{ role: 'assistant', tools }] : [];
  }

  AG.refreshOrchestrationBadge = async function refreshOrchestrationBadge() {
    const conv = AG.state.activeConv;
    if (!conv || typeof AG.api.getOrchestrationState !== 'function') {
      AG.state.orchestrationData = null;
      updateOrchestrationBadge(null);
      if (typeof AG.renderChatSubagentsPanel === 'function') AG.renderChatSubagentsPanel();
      if (typeof AG.renderInlineOrchWorkers === 'function') AG.renderInlineOrchWorkers();
      return null;
    }
    try {
      const data = await AG.api.getOrchestrationState({
        conversationId: conv.conversationId || '',
        messages: extractLightOrchMessages(conv.messages),
        isRunning: AG.state.activeRuns.has(conv.id)
      });
      AG.state.orchestrationData = data;
      updateOrchestrationBadge(data);
      AG.updateComposerControls();
      AG.syncOrchestrationPolling();
      return data;
    } catch {
      return null;
    }
  };

  AG.setInspectorOpen = async function setInspectorOpen(open, persist = true) {
    if (open && AG.state.sideChatOpen && typeof AG.setSideChatOpen === 'function') {
      AG.setSideChatOpen(false);
    }
    AG.state.inspectorOpen = Boolean(open);
    AG.els.inspectorPanel.style.display = open ? 'flex' : 'none';
    AG.els.inspectorResizer.style.display = open ? 'block' : 'none';
    AG.els.btnToggleInspector.classList.toggle('active', open);
    if (persist) {
      AG.state.settings = await AG.api.saveSettings({ inspectorOpen: AG.state.inspectorOpen });
    }
    if (open) {
      await AG.refreshInspector();
    } else {
      AG.syncOrchestrationPolling();
    }
  };

  AG.setInspectorTab = async function setInspectorTab(tab) {
    AG.state.inspectorTab = tab;
    AG.els.inspectorTabs.querySelectorAll('.inspector-tab').forEach((el) => {
      el.classList.toggle('active', el.dataset.tab === tab);
    });
    await AG.refreshInspector();
  };

  AG.refreshWorkspaceGitBadge = async function refreshWorkspaceGitBadge() {
    const cwd = AG.state.activeConv?.cwd || AG.state.settings.cwd;
    try {
      const gs = await AG.api.getGitStatus(cwd);
      AG.state.gitStatus = gs;
      if (gs && gs.isRepo && gs.branch) {
        AG.els.workspaceGitBranch.style.display = 'inline-flex';
        AG.els.workspaceGitBranch.textContent = gs.files.length > 0 ? `${gs.branch} · ${gs.files.length}` : gs.branch;
        AG.els.workspaceGitBranch.title = `Git 分支：${gs.branch}（${gs.files.length} 个未提交变更）`;
      } else {
        AG.els.workspaceGitBranch.style.display = 'none';
      }
    } catch {
      AG.els.workspaceGitBranch.style.display = 'none';
    }
  };

  function captureInspectorUiSnapshot() {
    const body = AG.els.inspectorBody;
    if (!body) return null;
    const commitInp = document.getElementById('insp-git-commit-msg');
    if (commitInp) AG.state.gitCommitDraft = commitInp.value;
    const shellInp = document.getElementById('insp-shell-cmd');
    if (shellInp) AG.state.shellCmd = shellInp.value;
    const boardInp = document.getElementById('insp-board-search');
    if (boardInp) AG.state.orchBoardFilter.query = boardInp.value;
    const treeInp = document.getElementById('insp-tree-search');
    if (treeInp) AG.state.filesTreeSearch = treeInp.value;
    const steerInp = document.getElementById('insp-orch-steer-input');
    if (steerInp) AG.state.orchSteerDraft = steerInp.value;

    const ae = document.activeElement;
    let activeId = '';
    let selStart = null;
    let selEnd = null;
    if (ae && body.contains(ae) && ae.id) {
      activeId = ae.id;
      try {
        if (typeof ae.selectionStart === 'number') {
          selStart = ae.selectionStart;
          selEnd = ae.selectionEnd;
        }
      } catch {}
    }
    return {
      scrollTop: body.scrollTop,
      activeId,
      selStart,
      selEnd
    };
  }

  function restoreInspectorUiSnapshot(snap) {
    if (!snap) return;
    const body = AG.els.inspectorBody;
    if (!body) return;
    body.scrollTop = snap.scrollTop || 0;
    if (snap.activeId) {
      const target = document.getElementById(snap.activeId);
      if (target) {
        target.focus();
        if (typeof snap.selStart === 'number' && typeof target.setSelectionRange === 'function') {
          try {
            target.setSelectionRange(snap.selStart, snap.selEnd ?? snap.selStart);
          } catch {}
        }
      }
    }
  }

  AG.refreshInspector = async function refreshInspector(silent = false) {
    if (!AG.state.inspectorOpen) return;
    const conv = AG.state.activeConv;
    const cwd = conv?.cwd || AG.state.settings.cwd;
    const tab = AG.state.inspectorTab;
    const snap = captureInspectorUiSnapshot();

    if (!silent) {
      AG.els.inspectorBody.innerHTML = '<div class="inspector-loading">正在加载工作台数据...</div>';
    }

    if (tab === 'files') {
      const gs = await AG.api.getGitStatus(cwd);
      AG.state.gitStatus = gs;
      AG.refreshWorkspaceGitBadge();
      await renderFilesTab(conv, gs, cwd);
      if (silent) restoreInspectorUiSnapshot(snap);
      AG.syncOrchestrationPolling();
    } else if (tab === 'artifacts') {
      const convId = conv?.conversationId || '';
      const artifacts = convId ? await AG.api.listArtifacts(convId) : [];
      AG.state.artifacts = artifacts;
      renderArtifactsTab(conv, artifacts);
      if (silent) restoreInspectorUiSnapshot(snap);
      AG.syncOrchestrationPolling();
    } else if (tab === 'orchestration') {
      const data = await AG.api.getOrchestrationState({
        conversationId: conv?.conversationId || '',
        messages: extractLightOrchMessages(conv?.messages),
        isRunning: Boolean(conv && AG.state.activeRuns.has(conv.id))
      });
      AG.state.orchestrationData = data;
      updateOrchestrationBadge(data);
      AG.updateComposerControls();
      renderOrchestrationTab(conv, data, silent, snap);
      AG.syncOrchestrationPolling();
    } else if (tab === 'cli') {
      const diag = await AG.api.getCliDiagnostics(cwd);
      AG.state.cliDiagnostics = diag;
      renderCliTab(diag, cwd);
      if (silent) restoreInspectorUiSnapshot(snap);
      AG.syncOrchestrationPolling();
    }
  };

  const FOLDER_SVG =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';

  let gitKnownFilesForRepo = new Set();

  function syncGitSelectedFiles(gs) {
    const repoKey = gs?.repoRoot || '';
    const gitFiles = gs?.isRepo && Array.isArray(gs.files) ? gs.files : [];
    const currentSet = new Set(gitFiles.map((f) => f.relPath));

    if (AG.state.gitSelectionInitializedRepo !== repoKey) {
      AG.state.gitSelectionInitializedRepo = repoKey;
      AG.state.gitSelectedFiles = new Set(currentSet);
      gitKnownFilesForRepo = new Set(currentSet);
      return;
    }

    // Prune vanished files; auto-select newly modified files without overriding user's manual unchecks
    for (const oldPath of Array.from(AG.state.gitSelectedFiles)) {
      if (!currentSet.has(oldPath)) AG.state.gitSelectedFiles.delete(oldPath);
    }
    for (const fPath of currentSet) {
      if (!gitKnownFilesForRepo.has(fPath)) {
        AG.state.gitSelectedFiles.add(fPath);
      }
    }
    gitKnownFilesForRepo = currentSet;
  }

  function formatGitXyBadge(xyRaw, fallbackStatus) {
    const raw = String(xyRaw || fallbackStatus || 'M');
    if (raw === '??' || fallbackStatus === '?') {
      return { code: '?', cls: '?', title: '未跟踪的新文件' };
    }
    const labelMap = {
      A: '新增',
      M: '修改',
      D: '删除',
      R: '重命名',
      MM: '暂存+修改',
      AM: '新增+修改',
      AD: '新增+删除'
    };
    const cls = fallbackStatus || raw[0] || 'M';
    return {
      code: raw,
      cls,
      title: `${labelMap[raw] || raw}（Git 状态 ${raw}）`
    };
  }

  AG.loadWorkspaceTreeListing = async function loadWorkspaceTreeListing(relDir) {
    const cwd = AG.state.activeConv?.cwd || AG.state.settings.cwd;
    if (typeof relDir === 'string') {
      AG.state.filesTreeRelDir = relDir;
    }
    const listEl = document.getElementById('insp-tree-list');
    const crumbEl = document.getElementById('insp-tree-crumb');
    if (!listEl) return;

    const query = (AG.state.filesTreeSearch || '').trim();
    if (query) {
      if (crumbEl) {
        crumbEl.innerHTML = `<span class="insp-tree-searching">🔍 搜索「${AG.escapeHtml(query)}」</span>`;
      }
      const items = await AG.api.searchWorkspaceFiles(cwd, query);
      if (!items || items.length === 0) {
        listEl.innerHTML = '<div class="insp-empty">未找到匹配文件或目录</div>';
        return;
      }
      listEl.innerHTML = items
        .map((it) => {
          const attr = it.isDir
            ? `data-tree-dir="${AG.escapeHtml(it.relPath || '')}"`
            : `data-insp-preview="${AG.escapeHtml(it.fullPath || it.path || '')}"`;
          const extBadge = it.isDir
            ? 'DIR'
            : ((it.name || '').split('.').pop() || 'F').slice(0, 3).toUpperCase();
          return `<div class="insp-file-row" ${attr} tabindex="0" role="button">
            <span class="file-status-badge ${it.isDir ? 'st-dir' : 'st-art'}">${AG.escapeHtml(extBadge)}</span>
            <div class="insp-file-info">
              <div class="insp-file-name">${it.isDir ? '📁 ' : ''}${AG.escapeHtml(it.name || AG.folderBaseName(it.relPath))}</div>
              <div class="insp-file-path">${AG.escapeHtml(it.relPath || '')}</div>
            </div>
            ${it.relPath ? `<button class="insp-mini-btn" data-tree-mention="${AG.escapeHtml(it.relPath)}" title="插入 @${AG.escapeHtml(it.relPath)} 到输入框">@</button>` : ''}
            ${it.fullPath ? `<button class="insp-mini-btn insp-icon-btn" data-insp-reveal="${AG.escapeHtml(it.fullPath)}" title="在资源管理器中定位" aria-label="在资源管理器中定位">${FOLDER_SVG}</button>` : ''}
          </div>`;
        })
        .join('');
      return;
    }

    const res = await AG.api.listWorkspaceDir(cwd, AG.state.filesTreeRelDir || '', 200);
    if (!res || !res.ok) {
      listEl.innerHTML = `<div class="insp-empty">${AG.escapeHtml(res?.error || '无法读取工作区目录')}</div>`;
      return;
    }
    if (crumbEl) {
      const parts = res.relDir ? res.relDir.split('/').filter(Boolean) : [];
      let acc = '';
      const crumbs = [`<button type="button" class="insp-crumb-btn" data-tree-dir="">📁 ${AG.escapeHtml(AG.folderBaseName(cwd) || '根目录')}</button>`];
      for (const part of parts) {
        acc = acc ? `${acc}/${part}` : part;
        crumbs.push(`<span class="insp-crumb-sep">/</span><button type="button" class="insp-crumb-btn" data-tree-dir="${AG.escapeHtml(acc)}">${AG.escapeHtml(part)}</button>`);
      }
      crumbEl.innerHTML = crumbs.join('');
    }
    const rows = [];
    if (res.parentRelDir !== null && res.parentRelDir !== undefined) {
      rows.push(`<div class="insp-file-row" data-tree-dir="${AG.escapeHtml(res.parentRelDir)}" tabindex="0" role="button">
        <span class="file-status-badge st-dir">..</span>
        <div class="insp-file-info">
          <div class="insp-file-name">返回上级目录</div>
          <div class="insp-file-path">${AG.escapeHtml(res.parentRelDir || '根目录')}</div>
        </div>
      </div>`);
    }
    for (const it of res.entries || []) {
      if (it.isDir) {
        rows.push(`<div class="insp-file-row" data-tree-dir="${AG.escapeHtml(it.relPath)}" tabindex="0" role="button">
          <span class="file-status-badge st-dir">DIR</span>
          <div class="insp-file-info">
            <div class="insp-file-name">📁 ${AG.escapeHtml(it.name)}</div>
            <div class="insp-file-path">${AG.escapeHtml(it.relPath)}</div>
          </div>
          <button class="insp-mini-btn" data-tree-mention="${AG.escapeHtml(it.relPath)}" title="插入 @${AG.escapeHtml(it.relPath)} 到输入框">@</button>
        </div>`);
      } else {
        const badge = it.isImage ? '图' : (AG.isVideoPath?.(it.name || it.fullPath) ? '视' : (it.ext ? it.ext.replace(/^\./, '').slice(0, 3).toUpperCase() : '文'));
        rows.push(`<div class="insp-file-row" data-insp-preview="${AG.escapeHtml(it.fullPath)}" tabindex="0" role="button" title="点击预览：${AG.escapeHtml(it.relPath)}">
          <span class="file-status-badge st-art">${AG.escapeHtml(badge)}</span>
          <div class="insp-file-info">
            <div class="insp-file-name">${AG.escapeHtml(it.name)}</div>
            <div class="insp-file-path">${AG.formatFileSize(it.size) || '0 B'} · ${AG.escapeHtml(it.relPath)}</div>
          </div>
          <button class="insp-mini-btn" data-tree-mention="${AG.escapeHtml(it.relPath)}" title="插入 @${AG.escapeHtml(it.relPath)} 到输入框">@</button>
          <button class="insp-mini-btn insp-icon-btn" data-insp-reveal="${AG.escapeHtml(it.fullPath)}" title="在资源管理器中定位" aria-label="在资源管理器中定位">${FOLDER_SVG}</button>
        </div>`);
      }
    }
    if (res.truncated) {
      rows.push('<div class="insp-trunc-note">目录项较多，已展示前 200 项（可使用上方搜索定位）</div>');
    }
    listEl.innerHTML = rows.length > 0 ? rows.join('') : '<div class="insp-empty">该目录为空</div>';
  };

  async function renderFilesTab(conv, gs, cwd) {
    const subTab = AG.state.filesSubTab === 'tree' ? 'tree' : 'git';
    const segBar = `<div class="insp-seg-bar">
      <button type="button" class="insp-seg-btn ${subTab === 'git' ? 'active' : ''}" data-files-subtab="git">变更与 Git</button>
      <button type="button" class="insp-seg-btn ${subTab === 'tree' ? 'active' : ''}" data-files-subtab="tree">📂 工作区目录树</button>
    </div>`;

    if (subTab === 'tree') {
      AG.els.inspectorBody.innerHTML = `
        ${segBar}
        <div class="insp-section">
          <div class="insp-tree-search-row">
            <input type="text" id="insp-tree-search" class="insp-search-input" placeholder="搜索工作区文件（留空浏览目录）…" value="${AG.escapeHtml(AG.state.filesTreeSearch || '')}" />
            <button type="button" class="insp-mini-btn" data-tree-dir="" title="回到工作区根目录">根目录</button>
          </div>
          <div class="insp-tree-crumb" id="insp-tree-crumb">正在读取 ${AG.escapeHtml(AG.folderBaseName(cwd) || '根目录')}…</div>
          <div class="insp-list" id="insp-tree-list"><div class="inspector-loading">读取目录中…</div></div>
        </div>`;
      await AG.loadWorkspaceTreeListing();
      return;
    }

    const touched = extractSessionTouchedFiles(conv);
    const gitFiles = gs?.isRepo ? gs.files : [];
    syncGitSelectedFiles(gs);
    const selectedCount = gitFiles.filter((f) => AG.state.gitSelectedFiles.has(f.relPath)).length;
    const allSelected = gitFiles.length > 0 && selectedCount === gitFiles.length;

    const touchedHtml =
      touched.length > 0
        ? touched
            .map(
              (f) => `<div class="insp-file-row" data-insp-preview="${AG.escapeHtml(f.fullPath)}" tabindex="0" role="button" title="${AG.escapeHtml(f.fullPath)}">
                <span class="file-status-badge st-${f.action === 'W' ? 'A' : 'M'}">${f.action === 'W' ? '写' : '改'}</span>
                <div class="insp-file-info">
                  <div class="insp-file-name">${AG.escapeHtml(f.name)}</div>
                  <div class="insp-file-path">${AG.escapeHtml(AG.shortenPath(f.fullPath))}</div>
                </div>
                <span class="insp-count-pill">×${f.count}</span>
              </div>`
            )
            .join('')
        : '<div class="insp-empty">本次对话暂未通过工具修改文件</div>';

    const gitHeader = gs?.isRepo
      ? `<div class="insp-section-head">
           <span>Git 工作区变更 (${gitFiles.length}${gs.truncated ? '+' : ''})</span>
           <div class="insp-git-head-right">
             ${gitFiles.length > 0 ? `<button type="button" class="insp-mini-btn" data-git-toggle-all="1" title="全选或取消全选待提交文件">${allSelected ? '取消全选' : '全选'}</button>` : ''}
             <button type="button" class="insp-mini-btn" data-git-pull="1" title="在当前仓库执行 git pull --rebase --autostash">拉取 Pull</button>
             <span class="git-branch-pill">${AG.escapeHtml(gs.branch)}</span>
           </div>
         </div>`
      : '<div class="insp-section-head"><span>Git 工作区</span></div>';

    const gitCommitBar =
      gs?.isRepo && gitFiles.length > 0
        ? `<div class="insp-git-commit-row">
             <input type="text" id="insp-git-commit-msg" placeholder="输入提交说明 (git commit -m)…" value="${AG.escapeHtml(AG.state.gitCommitDraft || '')}" />
             <button type="button" class="insp-mini-btn" data-git-commit="1" title="暂存所选文件并提交">${selectedCount === gitFiles.length && !gs.truncated ? '提交' : `提交 (${selectedCount})`}</button>
             <button type="button" class="insp-mini-btn" data-git-ai-commit="1" title="让 AI 根据已勾选文件 Diff 生成提交说明，并严格按勾选范围提交">AI 提交</button>
           </div>`
        : '';

    const gitTruncNotice = gs?.truncated
      ? `<div class="insp-trunc-note">变更较多，当前仅展示前 ${gitFiles.length} / ${gs.totalFiles} 个文件</div>`
      : '';

    const gitBody = !gs?.isRepo
      ? '<div class="insp-empty">当前工作区不是 Git 仓库</div>'
      : gitFiles.length === 0
      ? '<div class="insp-empty">工作区干净，暂无未提交改动</div>'
      : gitFiles
          .map((f) => {
            const stMeta = formatGitXyBadge(f.xy, f.status);
            const checked = AG.state.gitSelectedFiles.has(f.relPath);
            return `<div class="insp-file-row" data-insp-gitdiff="${AG.escapeHtml(f.relPath)}" data-insp-fullpath="${AG.escapeHtml(f.fullPath)}" tabindex="0" role="button" title="点击查看实时 Git Diff：${AG.escapeHtml(f.relPath)}">
              <input type="checkbox" class="git-file-chk" data-git-select="${AG.escapeHtml(f.relPath)}" ${checked ? 'checked' : ''} aria-label="选择提交 ${AG.escapeHtml(f.relPath)}" title="勾选后纳入本次提交" />
              <span class="file-status-badge st-${AG.escapeHtml(stMeta.cls)}" title="${AG.escapeHtml(stMeta.title)}">${AG.escapeHtml(stMeta.code)}</span>
              <div class="insp-file-info">
                <div class="insp-file-name">${AG.escapeHtml(AG.folderBaseName(f.relPath))}</div>
                <div class="insp-file-path">${AG.escapeHtml(f.relPath)}</div>
              </div>
              <button type="button" class="insp-mini-btn del" data-insp-gitdiscard="${AG.escapeHtml(f.relPath)}" title="放弃此文件修改（需确认）">还原</button>
              <button type="button" class="insp-mini-btn insp-icon-btn" data-insp-reveal="${AG.escapeHtml(f.fullPath)}" title="在资源管理器中定位" aria-label="在资源管理器中定位">${FOLDER_SVG}</button>
            </div>`;
          })
          .join('');

    AG.els.inspectorBody.innerHTML = `
      ${segBar}
      <div class="insp-section">
        <div class="insp-section-head"><span>本会话编辑过的文件 (${touched.length})</span></div>
        <div class="insp-list">${touchedHtml}</div>
      </div>
      <div class="insp-section">
        ${gitHeader}
        ${gitCommitBar}
        ${gitTruncNotice}
        <div class="insp-list">${gitBody}</div>
      </div>`;
  }

  function renderArtifactsTab(conv, artifacts) {
    const stepInfo = extractLatestTaskSteps(conv);
    const steps = stepInfo?.steps || null;
    let stepsHtml = '';
    if (steps) {
      const ownerMsg = stepInfo.msg;
      const doneCnt = steps.filter((s) => s.status === 'done' || s.status === 'skipped').length;
      const failedCnt = steps.filter((s) => s.status === 'failed').length;
      const inProgCnt = steps.filter((s) => s.status === 'in_progress').length;
      const allDone = doneCnt >= steps.length && failedCnt === 0 && inProgCnt === 0;
      const isLive = Boolean(ownerMsg?.streaming);
      const replyText = ownerMsg && !isLive && !ownerMsg.error
        ? String((typeof AG.getAssistantPlainMarkdown === 'function' ? AG.getAssistantPlainMarkdown(ownerMsg) : ownerMsg.text) || '').trim()
        : '';
      const isReplied = Boolean(replyText && !/已手动停止生成/.test(replyText));
      const isSettled = Boolean(!isLive && isReplied && !allDone && failedCnt === 0);
      const headLabel = isSettled
        ? `任务步骤清单 (本轮已回复 · 停在 ${doneCnt}/${steps.length})`
        : `任务步骤清单 (${doneCnt}/${steps.length})`;

      stepsHtml = `<div class="insp-section">
           <div class="insp-section-head"><span>${AG.escapeHtml(headLabel)}</span></div>
           <div class="steps-checklist">
             ${steps
               .map((s) => {
                 const st = s.status || 'pending';
                 const settledActive = st === 'in_progress' && isSettled;
                 const rowCls = settledActive ? 'st-settled' : `st-${AG.escapeHtml(st)}`;
                 const icon =
                   st === 'done'
                     ? '<span class="step-ic done">✓</span>'
                     : settledActive
                     ? '<span class="step-ic settled">○</span>'
                     : st === 'in_progress'
                     ? '<span class="step-ic active">●</span>'
                     : st === 'failed'
                     ? '<span class="step-ic failed">✕</span>'
                     : '<span class="step-ic pending">○</span>';
                 const note = settledActive
                   ? '<span class="step-sync-note" title="本轮已正常输出回复，模型未补调收尾步骤更新">未同步</span>'
                   : '';
                 return `<div class="step-row ${rowCls}">${icon}<span>${AG.escapeHtml(s.title)}</span>${note}</div>`;
               })
               .join('')}
           </div>
         </div>`;
    }

    const artHtml =
      artifacts.length > 0
        ? artifacts
            .map(
              (a) => `<div class="insp-file-row" data-insp-preview="${AG.escapeHtml(a.fullPath)}" tabindex="0" role="button" title="点击预览：${AG.escapeHtml(a.relPath)}">
                <span class="file-status-badge st-art">${a.isImage ? '图' : a.isVideo ? '视' : a.isMarkdown ? 'MD' : '文'}</span>
                <div class="insp-file-info">
                  <div class="insp-file-name">${AG.escapeHtml(a.name)}</div>
                  <div class="insp-file-path">${AG.formatFileSize(a.size)} · ${AG.formatTimeAgo(a.updatedAt)}</div>
                </div>
                <button type="button" class="insp-mini-btn insp-icon-btn" data-insp-reveal="${AG.escapeHtml(a.fullPath)}" title="在资源管理器中定位" aria-label="在资源管理器中定位">${FOLDER_SVG}</button>
              </div>`
            )
            .join('')
        : '<div class="insp-empty">当前会话 brain 目录下暂无生成的 Artifacts 文件</div>';

    AG.els.inspectorBody.innerHTML = `
      ${stepsHtml}
      <div class="insp-section">
        <div class="insp-section-head"><span>会话 Artifacts (${artifacts.length})</span></div>
        <div class="insp-list">${artHtml}</div>
      </div>`;
  }

  const ORCH_STATUS_META = {
    working: { label: '运行中', cls: 'st-working' },
    done: { label: '已完成', cls: 'st-done' },
    waiting: { label: '待命中', cls: 'st-waiting' },
    killed: { label: '已终止', cls: 'st-killed' },
    stopped: { label: '未唤醒', cls: 'st-stopped' }
  };

  function formatBoardTextHtml(text) {
    let html = AG.escapeHtml(text || '');
    html = html.replace(/\[\s*done\s*\]/gi, '<span class="orch-done-pill">[done]</span>');
    html = html.replace(
      /@([a-z0-9][a-z0-9_-]{0,23})/gi,
      '<button type="button" class="orch-mention" data-board-mention="$1" title="点击筛选 @$1 并定位成员">@$1</button>'
    );
    return html.replace(/\n/g, '<br/>');
  }

  function renderOrchModelConfigCard(data) {
    const activeMainId = AG.getActiveModelId();
    const activeMainLbl = AG.getModelLabel(activeMainId);
    const workerModelId = String(AG.state.settings.orchestrationWorkerModel || '').trim();
    const models = AG.state.models || [];
    const hasNeon = models.some((m) => /neon/i.test(m.id));
    const hasHydro = models.some((m) => /hydrogen/i.test(m.id));
    const hasOrchModel = models.some((m) => /orchestrator/i.test(m.id));
    const alreadyNh = /neon/i.test(activeMainId || '') && /hydrogen/i.test(workerModelId);
    const isActiveSwarm = Boolean(data?.active && data.mode === 'swarm');

    return `<div class="orch-model-card">
      <div class="orch-model-head">
        <span>双模型编排配置</span>
        ${
          hasNeon && hasHydro
            ? `<button class="orch-preset-chip ${alreadyNh ? 'applied' : ''}" data-orch-action="preset-nh" title="将主模型设为 Neon，Worker 执行模型设为 Hydrogen (High)">${alreadyNh ? '✓ Neon + Hydrogen' : '✨ 推荐 Neon + Hydrogen'}</button>`
            : ''
        }
      </div>
      <div class="orch-model-row">
        <span class="orch-model-role">主模型 (协调者)</span>
        <span class="orch-model-val" title="${AG.escapeHtml(activeMainId)}">${AG.escapeHtml(activeMainLbl)}</span>
        ${
          hasOrchModel && !/orchestrator/i.test(activeMainId || '')
            ? '<button class="insp-mini-btn" data-orch-action="pick-orch-model" title="切换主模型为 Orchestrator (Neon)">切编排版</button>'
            : hasNeon && !/neon/i.test(activeMainId || '')
            ? '<button class="insp-mini-btn" data-orch-action="pick-neon-main" title="切换主模型为 Gemini 4 Neon">切 Neon</button>'
            : ''
        }
      </div>
      <div class="orch-model-row">
        <span class="orch-model-role">执行模型 (Worker)</span>
        <select id="insp-orch-worker-select" class="orch-insp-select" title="所有新派发的 Worker 将默认使用此执行模型">
          ${AG.getWorkerModelOptionsHtml(workerModelId)}
        </select>
      </div>
      ${
        isActiveSwarm && workerModelId
          ? `<div class="orch-model-foot">
               <button class="insp-mini-btn" data-orch-action="apply-worker-model" title="通知协调者将现有待命 Worker 也切换到此执行模型">同步切换在线 Workers → ${AG.escapeHtml(AG.getModelLabel(workerModelId))}</button>
             </div>`
          : ''
      }
    </div>`;
  }

  function computeOrchRenderSig(data, conv) {
    const mainId = AG.getActiveModelId();
    const workerId = String(AG.state.settings.orchestrationWorkerModel || '').trim();
    const { fetchedAt, ...rest } = data || {};
    const coordRunning = Boolean(conv && AG.state.activeRuns.has(conv.id));
    const queueLen = conv ? (AG.state.messageQueues.get(conv.id) || []).length : 0;
    return JSON.stringify({
      mainId,
      workerId,
      modeOn: Boolean(AG.state.orchestrationMode),
      modelCount: (AG.state.models || []).length,
      coordRunning,
      queueLen,
      boardFilter: AG.state.orchBoardFilter,
      data: rest
    });
  }

  function renderOrchestrationTab(conv, data, silent = false, snap = null) {
    if (silent) {
      const ae = document.activeElement;
      if (ae && AG.els.inspectorBody.contains(ae) && ae.tagName === 'SELECT') {
        return;
      }
    }
    const nextSig = computeOrchRenderSig(data, conv);
    if (silent && nextSig === AG.state.orchRenderSig) {
      return;
    }
    AG.state.orchRenderSig = nextSig;

    const savedSteerVal = AG.state.orchSteerDraft || '';
    const modelConfigHtml = renderOrchModelConfigCard(data);

    if (!data || !data.active) {
      const modeOn = Boolean(AG.state.orchestrationMode);
      AG.els.inspectorBody.innerHTML = `
        <div class="orch-empty-hero">
          <div class="orch-empty-icon">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="5" r="3"/><circle cx="5" cy="19" r="3"/><circle cx="19" cy="19" r="3"/><line x1="10.5" y1="7.5" x2="6.5" y2="16.5"/><line x1="13.5" y1="7.5" x2="17.5" y2="16.5"/><line x1="8" y1="19" x2="16" y2="19"/></svg>
          </div>
          <div class="orch-empty-title">多智能体编排模式 (Swarm)</div>
          <div class="orch-empty-desc">支持<strong>主模型负责拆解调度（如 Neon）</strong> + <strong>独立执行模型并行落地（如 Hydrogen）</strong>，通过官方 <code>/swarm</code> 在共享协作板上同步进度。</div>
          <div class="orch-empty-actions">
            <button type="button" class="btn-primary compact-btn" data-orch-action="enable-swarm">${modeOn ? '✓ 编排模式已就绪（去输入任务）' : '⚡ 开启 /swarm 编排模式'}</button>
          </div>
        </div>
        ${modelConfigHtml}
        <div class="insp-section">
          <div class="insp-section-head"><span>一键发起编排模板</span></div>
          <div class="insp-list">
            <div class="insp-skill-card">
              <div class="insp-skill-top">
                <span class="insp-file-name">并行实现 + 自动化验证</span>
                <button type="button" class="insp-mini-btn" data-orch-template="请拆分为开发与验证两个并行 Worker，分别负责实现核心功能与编写自动化测试，最后汇总验证结果：">使用</button>
              </div>
              <div class="insp-skill-desc">由协调者拆分代码实现与测试验证，独立 worktree 并行推进。</div>
            </div>
            <div class="insp-skill-card">
              <div class="insp-skill-top">
                <span class="insp-file-name">多视角代码深度审查</span>
                <button type="button" class="insp-mini-btn" data-orch-template="请派发 3 个并行审查 Worker，分别从【架构与性能】【安全与边界】【交互与可维护性】审查当前项目并输出可执行改进清单。">使用</button>
              </div>
              <div class="insp-skill-desc">三个独立代理并行排查性能、安全与代码质量问题。</div>
            </div>
            <div class="insp-skill-card">
              <div class="insp-skill-top">
                <span class="insp-file-name">前后端 / 多模块联调改造</span>
                <button type="button" class="insp-mini-btn" data-orch-template="请按模块拆分为后端 API、前端 UI、集成回归测试 3 个 Worker 协同完成以下需求：">使用</button>
              </div>
              <div class="insp-skill-desc">适合跨目录、多文件联动的复杂功能迭代。</div>
            </div>
          </div>
        </div>`;
      if (silent && snap) restoreInspectorUiSnapshot(snap);
      return;
    }

    const modeBadge = data.mode === 'swarm' ? 'SWARM 蜂群' : '子代理协同';
    const sum = data.summary || { total: 0, working: 0, waiting: 0, done: 0, killed: 0 };
    const mainMembers = (data.members || []).filter((m) => !m.isRoleWorker);
    const roleMembers = (data.members || []).filter((m) => m.isRoleWorker);
    const tt = data.totalTokens || {};

    const threadsHtml =
      Array.isArray(data.threads) && data.threads.length > 0
        ? `<div class="insp-section">
             <div class="insp-section-head"><span>任务分组与进度 (${data.threads.length})</span></div>
             <div class="insp-list">
               ${data.threads
                 .map(
                   (th) => `<div class="orch-thread-card">
                     <div class="orch-thread-head">
                       <span class="orch-thread-title">${AG.escapeHtml(th.title)}</span>
                       <span class="orch-thread-count">${th.tasks.filter((t) => t.status === 'done').length}/${th.tasks.length}</span>
                     </div>
                     ${th.goal ? `<div class="orch-thread-goal">${AG.escapeHtml(th.goal)}</div>` : ''}
                     <div class="orch-thread-tasks">
                       ${th.tasks
                         .map((t) => {
                           const st = ORCH_STATUS_META[t.status] || ORCH_STATUS_META.waiting;
                           const clickable = t.conversationId ? `data-orch-worker-id="${AG.escapeHtml(t.conversationId)}" data-orch-worker-name="${AG.escapeHtml(t.name)}" data-orch-worker-role="worker" tabindex="0" role="button"` : '';
                           return `<div class="orch-task-row ${t.conversationId ? 'clickable' : ''}" ${clickable}>
                             <span class="orch-status-dot ${st.cls}"></span>
                             <span class="orch-task-name">@${AG.escapeHtml(t.name)}</span>
                             <span class="orch-task-desc" title="${AG.escapeHtml(t.task || '')}">${AG.escapeHtml(t.task || st.label)}</span>
                           </div>`;
                         })
                         .join('')}
                     </div>
                   </div>`
                 )
                 .join('')}
             </div>
           </div>`
        : '';

    const renderMemberCard = (m) => {
      const st = ORCH_STATUS_META[m.status] || ORCH_STATUS_META.waiting;
      const roleLabel =
        m.role === 'coordinator'
          ? '协调者'
          : m.source === 'subagent'
          ? `子代理 · ${m.role}`
          : m.isRoleWorker
          ? `辅助 · ${m.role}`
          : '并行 Worker';
      const canInspect = Boolean(m.conversationId && m.hasTranscript);
      const wsHint = m.workspace || conv?.cwd || AG.state.settings.cwd || '';
      const filesHtml = Array.isArray(m.touchedFiles) && m.touchedFiles.length > 0
        ? `<div class="orch-files-row">${m.touchedFiles
            .slice(0, 6)
            .map(
              (f) =>
                `<button type="button" class="orch-file-chip clickable" data-csa-preview-file="${AG.escapeHtml(f)}" data-csa-workspace="${AG.escapeHtml(wsHint)}" title="点击预览：${AG.escapeHtml(f)}">✏️ ${AG.escapeHtml(f)}</button>`
            )
            .join('')}</div>`
        : '';
      const actionsList = Array.isArray(m.recentActions) ? m.recentActions.slice(-5) : [];
      const actionsHtml = actionsList.length > 0
        ? `<div class="orch-actions-list">${actionsList
            .map((a) => `<div class="orch-act-item"><span class="orch-act-ico">${AG.escapeHtml(a.icon || '•')}</span><span class="orch-act-txt" title="${AG.escapeHtml(a.label || '')}">${AG.escapeHtml(a.label || '')}</span></div>`)
            .join('')}</div>`
        : m.lastAction
        ? `<div class="orch-member-action" title="${AG.escapeHtml(m.lastAction)}">${AG.escapeHtml(m.lastAction)}</div>`
        : '';
      const outputHtml = m.latestOutput
        ? `<div class="orch-member-output" title="${AG.escapeHtml(m.latestOutput)}">${AG.escapeHtml(m.latestOutput)}</div>`
        : '';
      const u = m.usage || {};
      const memTok = (u.inputTokens || 0) + (u.outputTokens || 0);
      return `<div class="orch-member-card ${st.cls} ${canInspect ? 'clickable' : ''}" data-orch-member-card="${AG.escapeHtml(m.name)}" ${
        canInspect
          ? `data-orch-worker-id="${AG.escapeHtml(m.conversationId)}" data-orch-worker-name="${AG.escapeHtml(m.name)}" data-orch-worker-role="${AG.escapeHtml(roleLabel)}" tabindex="0" role="button"`
          : ''
      }>
        <div class="orch-member-top">
          <div class="orch-member-id">
            <span class="orch-status-dot ${st.cls}"></span>
            <span class="orch-member-name">${AG.escapeHtml(m.name)}</span>
            <span class="orch-role-pill ${m.role === 'coordinator' ? 'coord' : ''}">${AG.escapeHtml(roleLabel)}</span>
          </div>
          <span class="orch-status-text ${st.cls}">${st.label}</span>
        </div>
        ${m.task ? `<div class="orch-member-task"><strong>分工：</strong>${AG.escapeHtml(m.task)}</div>` : ''}
        ${filesHtml}
        ${actionsHtml}
        ${outputHtml}
        <div class="orch-member-meta">
          <div class="orch-member-tags">
            ${m.model ? `<span class="orch-mini-tag">${AG.escapeHtml(m.model)}</span>` : ''}
            ${m.workspaceMode && m.workspaceMode !== 'inherit' ? `<span class="orch-mini-tag">${AG.escapeHtml(m.workspaceMode)}</span>` : ''}
            ${memTok > 0 ? `<span class="orch-mini-tag">↑${AG.formatNumber(u.inputTokens || 0)} ↓${AG.formatNumber(u.outputTokens || 0)}</span>` : ''}
            ${m.toolCount > 0 ? `<span class="orch-mini-tag">${m.toolCount} 次工具</span>` : m.stepCount > 0 ? `<span class="orch-mini-tag">${m.stepCount} 步</span>` : ''}
          </div>
          <div class="orch-member-btns">
            ${m.role !== 'coordinator' && data.mode === 'swarm' ? `<button type="button" class="insp-mini-btn" data-orch-mention="${AG.escapeHtml(m.name)}" title="填入 @${AG.escapeHtml(m.name)} 发送指令">@指挥</button>` : ''}
            ${canInspect ? `<button type="button" class="insp-mini-btn" data-orch-worker-id="${AG.escapeHtml(m.conversationId)}" data-orch-worker-name="${AG.escapeHtml(m.name)}" data-orch-worker-role="${AG.escapeHtml(roleLabel)}" title="查看该 Agent 完整执行轨迹">详细轨迹</button>` : ''}
          </div>
        </div>
      </div>`;
    };

    const workflowsHtml =
      Array.isArray(data.workflows) && data.workflows.length > 0
        ? `<div class="insp-section">
             <div class="insp-section-head"><span>Workflow 流水线 (${data.workflows.length})</span></div>
             <div class="insp-list">
               ${data.workflows
                 .map(
                   (wf) => `<div class="orch-member-card">
                     <div class="orch-member-top">
                       <span class="orch-member-name">${AG.escapeHtml(wf.description)}</span>
                       <span class="orch-mini-tag">${AG.escapeHtml(wf.state)}</span>
                     </div>
                     ${wf.summary ? `<div class="orch-member-action">${AG.escapeHtml(wf.summary)}</div>` : ''}
                   </div>`
                 )
                 .join('')}
             </div>
           </div>`
        : '';

    // Board filtering & Load More + Steer bar w/ Coordinator status & quick @worker chips
    const bf = AG.state.orchBoardFilter || { member: '', onlyDone: false, query: '', limit: 30 };
    const allBoardDesc = Array.isArray(data.board) ? data.board.slice().reverse() : [];
    const authorNames = Array.from(
      new Set([
        ...(data.members || []).map((m) => m.name),
        ...allBoardDesc.map((p) => p.from)
      ].filter(Boolean))
    );
    const qLower = String(bf.query || '').trim().toLowerCase();
    const filteredBoard = allBoardDesc.filter((p) => {
      if (bf.onlyDone && !p.isDone) return false;
      if (bf.member) {
        const memLow = bf.member.toLowerCase();
        const fromMatch = String(p.from || '').toLowerCase() === memLow;
        const mentionMatch = Array.isArray(p.mentions) && p.mentions.some((x) => String(x).toLowerCase() === memLow);
        if (!fromMatch && !mentionMatch) return false;
      }
      if (qLower) {
        const hay = `${p.from || ''} ${p.text || ''}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });
    const limit = Math.max(30, Number(bf.limit) || 30);
    const visiblePosts = filteredBoard.slice(0, limit);
    const remainingCount = Math.max(0, filteredBoard.length - visiblePosts.length);

    const coordBusy = Boolean(conv && AG.state.activeRuns.has(conv.id));
    const queueCount = conv ? (AG.state.messageQueues.get(conv.id) || []).length : 0;
    const steerWorkers = (data.members || []).filter((m) => m.role !== 'coordinator' && !m.isRoleWorker);

    const boardHtml =
      data.mode === 'swarm'
        ? `<div class="insp-section">
             <div class="insp-section-head">
               <span>共享协作板 (${filteredBoard.length}/${data.totalBoardCount || allBoardDesc.length})</span>
               <span class="orch-board-hint">最新消息在上</span>
             </div>
             <div class="orch-steer-status-row">
               <span class="orch-coord-pill ${coordBusy ? 'busy' : ''}">
                 <span class="orch-status-dot ${coordBusy ? 'st-working' : 'st-waiting'}"></span>
                 ${coordBusy ? '协调者运行中' : '协调者待命'}
                 ${queueCount > 0 ? ` · 排队 ${queueCount}` : ''}
               </span>
               ${coordBusy ? `<button type="button" class="insp-mini-btn del" data-orch-stop-coord="1" title="停止当前协调者运行">⏹ 停止协调者</button>` : ''}
             </div>
             <div class="orch-steer-chips">
               <button type="button" class="orch-steer-chip" data-orch-mention="all">@all</button>
               <button type="button" class="orch-steer-chip" data-orch-mention="coordinator">@coordinator</button>
               ${steerWorkers.map((w) => `<button type="button" class="orch-steer-chip" data-orch-mention="${AG.escapeHtml(w.name)}">@${AG.escapeHtml(w.name)}</button>`).join('')}
             </div>
             <div class="orch-steer-bar">
               <input type="text" id="insp-orch-steer-input" placeholder="输入 @worker 直接写板，或发给协调者…" value="${AG.escapeHtml(savedSteerVal)}" />
               <button type="button" class="insp-mini-btn" data-orch-steer-send="1" title="若以 @worker 开头直接发至协作板，否则发给协调者">发送</button>
               <button type="button" class="insp-mini-btn" data-orch-steer-board="1" title="直接追加到共享协作板而不占用协调者对话队列">写板</button>
             </div>
             <div class="orch-board-filters">
               <select id="insp-board-member-filter" class="orch-board-select" aria-label="按成员筛选协作板">
                 <option value="">全部成员</option>
                 ${authorNames.map((n) => `<option value="${AG.escapeHtml(n)}" ${bf.member === n ? 'selected' : ''}>@${AG.escapeHtml(n)}</option>`).join('')}
               </select>
               <button type="button" class="insp-mini-btn ${bf.onlyDone ? 'active-pill' : ''}" data-board-filter-done="1" title="仅显示 [done] 汇报">[done]</button>
               <input type="text" id="insp-board-search" class="orch-board-search" placeholder="筛选关键词…" value="${AG.escapeHtml(bf.query || '')}" />
             </div>
             <div class="orch-board-list">
               ${
                 visiblePosts.length > 0
                   ? visiblePosts
                       .map(
                         (p) => `<div class="orch-board-item ${p.isDone ? 'is-done' : ''}">
                           <div class="orch-board-head">
                             <span class="orch-board-seq">#${p.seq}</span>
                             <button type="button" class="orch-board-from-btn" data-board-mention="${AG.escapeHtml(p.from)}" title="按 @${AG.escapeHtml(p.from)} 筛选">${AG.escapeHtml(p.from)}</button>
                             ${p.timestamp ? `<span class="orch-board-time">${AG.formatClockTime(p.timestamp)}</span>` : ''}
                           </div>
                           <div class="orch-board-text">${formatBoardTextHtml(p.text)}</div>
                         </div>`
                       )
                       .join('')
                   : `<div class="insp-empty">${allBoardDesc.length > 0 ? '没有符合当前筛选条件的协作板消息' : '协作板暂无动态，Worker 加入后会在此同步进展'}</div>`
               }
             </div>
             ${remainingCount > 0 ? `<button type="button" class="insp-mini-btn orch-load-more-btn" data-board-load-more="1">加载更多 (还有 ${remainingCount} 条)</button>` : ''}
           </div>`
        : '';

    AG.els.inspectorBody.innerHTML = `
      <div class="orch-goal-card">
        <div class="orch-goal-top">
          <span class="orch-mode-pill ${data.mode === 'swarm' ? 'swarm' : 'sub'}">${modeBadge}</span>
          ${data.viewingAsMember ? `<span class="orch-mini-tag">当前视角: @${AG.escapeHtml(data.viewingAsMember)}</span>` : ''}
          ${Number(tt.total || 0) > 0 ? `<span class="orch-mini-tag" style="margin-left:auto">⚡ ${AG.formatNumber(tt.total)} tok</span>` : ''}
        </div>
        <div class="orch-goal-title">${AG.escapeHtml(data.title || '多智能体协作进行中')}</div>
        ${data.goal?.line ? `<div class="orch-goal-line">${AG.escapeHtml(data.goal.line)}</div>` : ''}
        <div class="orch-metrics">
          <div class="orch-metric"><span class="orch-metric-val">${sum.total}</span><span class="orch-metric-lbl">成员</span></div>
          <div class="orch-metric working"><span class="orch-metric-val">${sum.working}</span><span class="orch-metric-lbl">运行中</span></div>
          <div class="orch-metric done"><span class="orch-metric-val">${sum.done}</span><span class="orch-metric-lbl">已完成</span></div>
          <div class="orch-metric"><span class="orch-metric-val">${sum.waiting}</span><span class="orch-metric-lbl">待命</span></div>
        </div>
      </div>
      ${modelConfigHtml}
      ${threadsHtml}
      <div class="insp-section">
        <div class="insp-section-head"><span>Agent 成员编队 (${mainMembers.length})</span></div>
        <div class="insp-list">
          ${mainMembers.length > 0 ? mainMembers.map(renderMemberCard).join('') : '<div class="insp-empty">暂无成员</div>'}
        </div>
      </div>
      ${
        roleMembers.length > 0
          ? `<div class="insp-section">
               <div class="insp-section-head"><span>系统辅助角色 (${roleMembers.length})</span></div>
               <div class="insp-list">${roleMembers.map(renderMemberCard).join('')}</div>
             </div>`
          : ''
      }
      ${workflowsHtml}
      ${boardHtml}`;

    if (silent && snap) {
      restoreInspectorUiSnapshot(snap);
    }
  }

  AG.renderInlineOrchWorkers = function renderInlineOrchWorkers() {
    const el = AG.els.orchLiveWorkers;
    if (!el) return;
    // Demote/hide redundant composer strip whenever the In-Chat Live Sub-Agent Panel is rendered inside the feed
    const inChatPanelPresent = Boolean(AG.els.messagesInner?.querySelector('.chat-subagents-card'));
    if (inChatPanelPresent) {
      el.style.display = 'none';
      el.dataset.inlineSig = '';
      return;
    }
    const data = AG.state.orchestrationData;
    const workers = data?.active && Array.isArray(data.members)
      ? data.members.filter((m) => m.role !== 'coordinator' && !m.isRoleWorker)
      : [];
    const hasLiveWorkers = workers.some((m) => m.status === 'working');
    if (workers.length === 0 || (!hasLiveWorkers && !AG.state.orchestrationMode)) {
      el.style.display = 'none';
      el.dataset.inlineSig = '';
      return;
    }
    const collapsed = Boolean(AG.state.inlineOrchCollapsed);
    const sig = JSON.stringify({
      collapsed,
      w: workers.map((m) => [m.name, m.status, m.task, m.lastAction, m.latestOutput, m.touchedFiles, m.toolCount, m.stepCount, m.conversationId])
    });
    if (el.dataset.inlineSig === sig && el.style.display === 'block') return;
    el.dataset.inlineSig = sig;
    el.style.display = 'block';

    const workingCnt = workers.filter((m) => m.status === 'working').length;
    const doneCnt = workers.filter((m) => m.status === 'done').length;
    const rowsHtml = workers
      .map((m) => {
        const st = ORCH_STATUS_META[m.status] || ORCH_STATUS_META.waiting;
        const canInspect = Boolean(m.conversationId && m.hasTranscript);
        const wsHint = m.workspace || AG.state.activeConv?.cwd || AG.state.settings.cwd || '';
        const filesHtml = Array.isArray(m.touchedFiles) && m.touchedFiles.length > 0
          ? `<div class="orch-inline-files">${m.touchedFiles.slice(0, 4).map((f) => `<button type="button" class="orch-file-chip clickable" data-csa-preview-file="${AG.escapeHtml(f)}" data-csa-workspace="${AG.escapeHtml(wsHint)}">✏️ ${AG.escapeHtml(f)}</button>`).join('')}</div>`
          : '';
        const whatDid = m.lastAction || m.latestOutput || m.task || '等待分配任务…';
        const subDesc = m.latestOutput && m.lastAction && !m.latestOutput.startsWith(m.lastAction.slice(2, 18))
          ? `<div class="orch-inline-summary">${AG.escapeHtml(m.latestOutput)}</div>`
          : '';
        return `<div class="orch-inline-row ${st.cls} ${canInspect ? 'clickable' : ''}" ${
          canInspect
            ? `data-orch-worker-id="${AG.escapeHtml(m.conversationId)}" data-orch-worker-name="${AG.escapeHtml(m.name)}" data-orch-worker-role="${AG.escapeHtml(m.role || 'Worker')}"`
            : ''
        }>
          <div class="orch-inline-row-top">
            <span class="orch-status-dot ${st.cls}"></span>
            <span class="orch-inline-name">@${AG.escapeHtml(m.name)}</span>
            <span class="orch-status-text ${st.cls}">${st.label}</span>
            ${m.model ? `<span class="orch-mini-tag">${AG.escapeHtml(m.model)}</span>` : ''}
            ${m.toolCount > 0 ? `<span class="orch-mini-tag">${m.toolCount} 工具</span>` : ''}
            ${canInspect ? '<span class="orch-inline-link">看详细轨迹 →</span>' : ''}
          </div>
          ${m.task ? `<div class="orch-inline-task">分工：${AG.escapeHtml(m.task)}</div>` : ''}
          <div class="orch-inline-act">${AG.escapeHtml(whatDid)}</div>
          ${subDesc}
          ${filesHtml}
        </div>`;
      })
      .join('');

    el.innerHTML = `<div class="orch-inline-head" data-toggle-inline-orch="1">
      <div class="orch-inline-title">
        <span>🧩 子 Agent 实时动态</span>
        <span class="orch-mini-tag">${workingCnt > 0 ? `${workingCnt} 运行中` : `${doneCnt}/${workers.length} 完成`}</span>
      </div>
      <div class="orch-inline-head-acts">
        <button class="insp-mini-btn" data-open-orch-panel="1" type="button">右侧全景</button>
        <button class="insp-mini-btn" data-toggle-inline-orch="1" type="button">${collapsed ? '展开查看' : '收起'}</button>
      </div>
    </div>
    ${collapsed ? '' : `<div class="orch-inline-list">${rowsHtml}</div>`}`;
  };

  let wtToolRegistry = new Map();

  AG.toggleWorkerModalTool = function toggleWorkerModalTool(toolKey) {
    if (!toolKey) return;
    if (!AG.state.openWorkerToolKeys) AG.state.openWorkerToolKeys = new Set();
    const isOpen = AG.state.openWorkerToolKeys.has(toolKey);
    if (isOpen) AG.state.openWorkerToolKeys.delete(toolKey);
    else AG.state.openWorkerToolKeys.add(toolKey);

    const pill = AG.els.previewBody.querySelector(`.wt-tool-pill[data-wt-tool-key="${CSS.escape(toolKey)}"]`);
    const msgEl = pill?.closest('.wt-msg');
    const detailEl = msgEl?.querySelector(':scope > .wt-tool-detail-panel');
    if (pill) pill.classList.toggle('active', !isOpen);
    if (detailEl) {
      if (isOpen) {
        detailEl.style.display = 'none';
        detailEl.innerHTML = '';
      } else {
        const entry = wtToolRegistry.get(toolKey);
        const t = entry?.tool;
        if (t) {
          const paramsStr = t.parameters
            ? typeof t.parameters === 'string'
              ? t.parameters
              : JSON.stringify(t.parameters, null, 2)
            : '';
          detailEl.innerHTML = `
            <div class="wt-td-head">
              <span>${AG.escapeHtml(t.name || 'tool')}</span>
              ${t.output ? `<button type="button" class="insp-mini-btn" data-wt-copy-tool="${AG.escapeHtml(toolKey)}">复制输出</button>` : ''}
            </div>
            ${paramsStr ? `<pre class="wt-td-pre">${AG.escapeHtml(paramsStr)}</pre>` : ''}
            ${t.output ? `<pre class="wt-td-pre out">${AG.escapeHtml(t.output)}</pre>` : '<div class="insp-empty" style="padding:6px">（无输出）</div>'}`;
          detailEl.style.display = 'block';
        }
      }
    }
  };

  AG.copyWorkerModalToolOutput = function copyWorkerModalToolOutput(toolKey) {
    const entry = wtToolRegistry.get(toolKey);
    if (entry?.tool?.output) {
      navigator.clipboard.writeText(entry.tool.output);
      AG.showToast('已复制工具输出');
    }
  };

  AG.openWorkerTranscriptPreview = async function openWorkerTranscriptPreview(workerConvId, memberName, memberRole, opts = {}) {
    if (!workerConvId) return;
    const silent = Boolean(opts?.silent);
    const res = await AG.api.getWorkerTranscript(workerConvId);
    if (!res || !res.ok) {
      if (!silent) AG.showToast(res?.error || '该 Agent 暂无可读记录', 'error');
      return;
    }
    const prevScroll = silent ? AG.els.previewBody.scrollTop : 0;
    const wasOpen = AG.els.previewModal.style.display === 'flex';
    AG.state.diffNavState = null;
    AG.state.openWorkerPreview = {
      workerConvId,
      memberName: memberName || '',
      memberRole: memberRole || 'Worker',
      updatedAt: res.updatedAt || 0
    };
    if (!silent) {
      AG.state.openWorkerToolKeys = new Set();
    }
    wtToolRegistry = new Map();

    AG.state.previewFilePath = '';
    const plainDump = (res.messages || [])
      .map((m) => `[${m.role === 'user' ? 'Task/Input' : memberName}]\n${m.text || ''}`)
      .join('\n\n---\n\n');
    AG.state.previewCopyText = plainDump;
    AG.els.previewTitle.textContent = `Agent 执行详情 · @${memberName || workerConvId.slice(0, 8)}`;
    AG.els.previewSubtitle.textContent = `${memberRole || 'Worker'}${res.model ? ` · ${res.model}` : ''} · 共 ${res.totalMessages || res.messages.length} 条记录 · ${workerConvId.slice(0, 8)}`;
    AG.els.btnPreviewCopy.style.display = plainDump ? 'inline-flex' : 'none';
    AG.els.btnPreviewReveal.style.display = 'none';
    AG.els.btnPreviewOpen.style.display = 'none';

    const wsHint = res.cwd || AG.state.activeConv?.cwd || AG.state.settings.cwd || '';
    const sum = res.summary || {};
    const sumFiles = Array.isArray(sum.touchedFiles) && sum.touchedFiles.length > 0
      ? `<div class="orch-files-row" style="margin-top:6px">${sum.touchedFiles.map((f) => `<button type="button" class="orch-file-chip clickable" data-csa-preview-file="${AG.escapeHtml(f)}" data-csa-workspace="${AG.escapeHtml(wsHint)}">✏️ ${AG.escapeHtml(f)}</button>`).join('')}</div>`
      : '';
    const sumActs = Array.isArray(sum.recentActions) && sum.recentActions.length > 0
      ? `<div class="orch-actions-list" style="margin-top:6px">${sum.recentActions.map((a) => `<div class="orch-act-item"><span class="orch-act-ico">${AG.escapeHtml(a.icon || '•')}</span><span class="orch-act-txt">${AG.escapeHtml(a.label || '')}</span></div>`).join('')}</div>`
      : '';
    const summaryBannerHtml = `<div class="wt-summary-card">
      <div class="wt-summary-top">
        <strong>📋 执行概览（工具调用 ${sum.toolCount || 0} 次 · 改动 ${sum.touchedFiles?.length || 0} 个文件）</strong>
        <button class="insp-mini-btn" id="btn-wt-refresh" data-wt-refresh-id="${AG.escapeHtml(workerConvId)}" data-wt-refresh-name="${AG.escapeHtml(memberName || '')}" data-wt-refresh-role="${AG.escapeHtml(memberRole || '')}" type="button">🔄 刷新最新</button>
      </div>
      ${sumFiles}
      ${sumActs}
    </div>`;

    const items = [];
    const msgs = res.messages || [];
    for (let mIdx = 0; mIdx < msgs.length; mIdx++) {
      const m = msgs[mIdx];
      const roleCls = m.role === 'user' ? 'user' : 'assistant';
      const roleTitle = m.role === 'user' ? '分配任务 / 指令' : `@${memberName || 'Agent'}`;
      let activeToolDetailHtml = '';
      const toolsHtml =
        Array.isArray(m.tools) && m.tools.length > 0
          ? `<div class="wt-tools">${m.tools
              .map((t, tIdx) => {
                const tKey = `${mIdx}:${tIdx}`;
                wtToolRegistry.set(tKey, { tool: t });
                const isOpen = AG.state.openWorkerToolKeys?.has(tKey);
                if (isOpen) {
                  const paramsStr = t.parameters
                    ? typeof t.parameters === 'string'
                      ? t.parameters
                      : JSON.stringify(t.parameters, null, 2)
                    : '';
                  activeToolDetailHtml = `<div class="wt-tool-detail-panel" style="display:block">
                    <div class="wt-td-head">
                      <span>${AG.escapeHtml(t.name || 'tool')}</span>
                      ${t.output ? `<button type="button" class="insp-mini-btn" data-wt-copy-tool="${AG.escapeHtml(tKey)}">复制输出</button>` : ''}
                    </div>
                    ${paramsStr ? `<pre class="wt-td-pre">${AG.escapeHtml(paramsStr)}</pre>` : ''}
                    ${t.output ? `<pre class="wt-td-pre out">${AG.escapeHtml(t.output)}</pre>` : ''}
                  </div>`;
                }
                const p = t.parameters || {};
                const target = p.Path || p.TargetFile || p.CommandLine || p.query || p.Query || '';
                const brief = target ? ` ${String(target).slice(0, 56)}` : '';
                return `<button type="button" class="wt-tool-pill clickable ${isOpen ? 'active' : ''}" data-wt-tool-key="${AG.escapeHtml(tKey)}" title="点击展开工具参数与输出">${AG.escapeHtml(t.name || 'tool')}${AG.escapeHtml(brief)}</button>`;
              })
              .join('')}</div>${activeToolDetailHtml || '<div class="wt-tool-detail-panel" style="display:none"></div>'}`
          : '';
      const bodyHtml = m.text
        ? `<div class="markdown-body">${await AG.getRenderedMarkdown(m.text)}</div>`
        : toolsHtml
        ? ''
        : '<div class="insp-empty">（仅工具执行步骤）</div>';
      items.push(`<div class="wt-msg ${roleCls}">
        <div class="wt-msg-head">
          <span class="wt-msg-role">${AG.escapeHtml(roleTitle)}</span>
          ${m.timestamp ? `<span class="wt-msg-time">${AG.formatClockTime(m.timestamp)}</span>` : ''}
        </div>
        ${toolsHtml}
        ${bodyHtml}
      </div>`);
    }

    AG.els.previewBody.innerHTML =
      summaryBannerHtml +
      (items.length > 0
        ? `<div class="worker-transcript-list">${items.join('')}</div>`
        : '<div class="insp-empty">该 Agent 尚未输出对话内容</div>');
    AG.els.previewModal.style.display = 'flex';
    if (silent) {
      AG.els.previewBody.scrollTop = prevScroll;
    } else if (!wasOpen && typeof AG.onModalOpened === 'function') {
      AG.onModalOpened(AG.els.previewModal);
    }
  };

  function renderCliTab(diag, cwd) {
    const localSkills = (AG.state.skills || []).filter((s) => s.category && s.category.includes('Skill'));
    const templates = AG.state.promptTemplates || [];
    const shRes = AG.state.shellResult;
    const shBusy = Boolean(AG.state.shellBusy);
    const shHist = AG.state.shellHistory || [];

    const shellOutHtml = shBusy
      ? '<div class="insp-shell-status">⏳ 正在执行命令…</div>'
      : shRes
      ? `<div class="insp-shell-result">
           <div class="insp-shell-meta">
             <span class="${shRes.timedOut ? 'sh-err' : shRes.exitCode === 0 ? 'sh-ok' : 'sh-err'}">${shRes.timedOut ? '执行超时' : shRes.exitCode === 0 ? '退出码 0 (成功)' : `退出码 ${shRes.exitCode}`}</span>
             <span>${shRes.durationMs || 0}ms${shRes.truncated ? ' · 已截断' : ''}</span>
           </div>
           <pre class="insp-shell-out">${AG.escapeHtml(shRes.stdout || (shRes.stderr ? '' : '（无标准输出）'))}${shRes.stderr ? `\n[stderr]\n${AG.escapeHtml(shRes.stderr)}` : ''}</pre>
           <div class="insp-shell-actions">
             <button type="button" class="insp-mini-btn" data-shell-copy="1">复制输出</button>
             <button type="button" class="insp-mini-btn primary" data-shell-ask-ai="1">发给 AI 分析</button>
           </div>
         </div>`
      : '<div class="insp-empty" style="padding:10px 8px">在当前工作区直接运行命令（零额度消耗），报错可一键发给 AI 诊断。</div>';

    const shellHtml = `
      <div class="insp-section">
        <div class="insp-section-head">
          <span>⚡ 快捷终端 (${AG.escapeHtml(AG.folderBaseName(cwd) || '工作区')})</span>
          ${shHist.length > 0 ? '<button type="button" class="popover-link-btn" data-shell-clear-hist="1">清空历史</button>' : ''}
        </div>
        <div class="insp-shell-card">
          <div class="insp-shell-input-row">
            <input type="text" id="insp-shell-cmd" placeholder="例如 git status / npm test" value="${AG.escapeHtml(AG.state.shellCmd || '')}" autocomplete="off" />
            <button type="button" class="insp-mini-btn primary" id="btn-insp-shell-run" data-shell-run="1" ${shBusy ? 'disabled' : ''}>${shBusy ? '执行中' : '执行'}</button>
          </div>
          <div class="insp-shell-chips">
            <button type="button" class="insp-mini-btn" data-shell-preset="git status -sb">git status</button>
            <button type="button" class="insp-mini-btn" data-shell-preset="git log -n 5 --oneline">最近提交</button>
            <button type="button" class="insp-mini-btn" data-shell-preset="npm test">npm test</button>
            <button type="button" class="insp-mini-btn" data-shell-preset="node -v; python --version; git --version">环境版本</button>
          </div>
          ${
            shHist.length > 0
              ? `<div class="insp-shell-chips hist">
                   ${shHist
                     .map(
                       (h) =>
                         `<button type="button" class="insp-mini-btn" data-shell-preset="${AG.escapeHtml(h)}" title="${AG.escapeHtml(h)}">${AG.escapeHtml(h.length > 22 ? `${h.slice(0, 22)}…` : h)}</button>`
                     )
                     .join('')}
                 </div>`
              : ''
          }
          ${shellOutHtml}
        </div>
      </div>`;

    const mcpHtml =
      diag?.mcpItems?.length > 0
        ? diag.mcpItems.map((l) => `<div class="insp-mono-item">${AG.escapeHtml(l)}</div>`).join('')
        : '<div class="insp-empty">暂未配置 MCP 服务（可通过 agy mcp add 添加）</div>';

    const pluginHtml =
      diag?.pluginItems?.length > 0
        ? diag.pluginItems.map((l) => `<div class="insp-mono-item">${AG.escapeHtml(l)}</div>`).join('')
        : '<div class="insp-empty">暂未安装插件</div>';

    const activeRules = Array.isArray(diag?.activeRules) ? diag.activeRules : [];
    const rulesHtml =
      activeRules.length > 0
        ? activeRules
            .map(
              (r) => `<div class="insp-skill-card">
                <div class="insp-skill-top">
                  <div class="insp-rule-head">
                    <span class="file-status-badge ${r.scope === '全局规则' ? 'st-art' : 'st-A'}">${r.scope === '全局规则' ? '全局' : '项目'}</span>
                    <span class="insp-file-name">${AG.escapeHtml(r.label || r.name)}</span>
                  </div>
                  <div class="insp-skill-btns">
                    <button type="button" class="insp-mini-btn" data-insp-preview="${AG.escapeHtml(r.path)}" title="应用内预览规则内容">预览</button>
                    <button type="button" class="insp-mini-btn insp-icon-btn" data-insp-reveal="${AG.escapeHtml(r.path)}" title="在资源管理器中定位" aria-label="在资源管理器中定位">${FOLDER_SVG}</button>
                  </div>
                </div>
                <div class="insp-skill-desc" title="${AG.escapeHtml(r.path)}">${AG.escapeHtml(AG.shortenPath(r.path))} · ${AG.formatFileSize(r.size || 0)}</div>
              </div>`
            )
            .join('')
        : '<div class="insp-empty">当前未检测到 GEMINI.md / AGENTS.md 规则文件</div>';

    const skillsHtml =
      localSkills.length > 0
        ? localSkills
            .map(
              (s) => `<div class="insp-skill-card">
                <div class="insp-skill-top">
                  <div class="insp-rule-head">
                    <span class="ac-cmd">/${AG.escapeHtml(s.name)}</span>
                    ${s.pluginName ? `<span class="insp-skill-tag">${AG.escapeHtml(s.pluginName)}</span>` : s.category === '工作区 Skill' ? '<span class="insp-skill-tag">工作区</span>' : ''}
                  </div>
                  <div class="insp-skill-btns">
                    <button type="button" class="insp-mini-btn" data-insert-cmd="${AG.escapeHtml(s.cmd)}" title="插入到输入框">使用</button>
                    ${s.skillPath ? `<button type="button" class="insp-mini-btn" data-insp-preview="${AG.escapeHtml(s.skillPath)}" title="查看 SKILL.md">文档</button>` : ''}
                  </div>
                </div>
                <div class="insp-skill-desc">${AG.escapeHtml(s.desc)}</div>
              </div>`
            )
            .join('')
        : '<div class="insp-empty">未在工作区、全局或插件目录发现本地 Skills</div>';

    const tplHtml =
      templates.length > 0
        ? templates
            .map(
              (t) => `<div class="insp-skill-card">
                <div class="insp-skill-top">
                  <span class="insp-file-name">${AG.escapeHtml(t.name)}</span>
                  <button type="button" class="insp-mini-btn" data-insert-cmd="${AG.escapeHtml(t.prompt)}" title="填入输入框">插入</button>
                </div>
                <div class="insp-skill-desc">${AG.escapeHtml(t.desc || t.prompt)}</div>
              </div>`
            )
            .join('')
        : '<div class="insp-empty">暂无模板</div>';

    AG.els.inspectorBody.innerHTML = `
      ${shellHtml}
      <div class="insp-section">
        <div class="insp-section-head"><span>Antigravity CLI 环境</span></div>
        <div class="insp-diag-card">
          <div>版本：<strong>${AG.escapeHtml(diag?.version ? `v${diag.version}` : '未知')}</strong></div>
          <div class="insp-diag-path" title="${AG.escapeHtml(diag?.binaryPath || '')}">${AG.escapeHtml(diag?.binaryPath || '')}</div>
        </div>
      </div>
      <div class="insp-section">
        <div class="insp-section-head">
          <span title="按工作区层级与全局配置目录扫描到的 GEMINI.md / AGENTS.md / rules/*.md（实际注入以 CLI 运行时为准）">发现的规则文件 (${activeRules.length})</span>
        </div>
        <div class="insp-list">${rulesHtml}</div>
      </div>
      <div class="insp-section">
        <div class="insp-section-head">
          <span>本地 Skills (${localSkills.length})</span>
        </div>
        <div class="insp-list">${skillsHtml}</div>
      </div>
      <div class="insp-section">
        <div class="insp-section-head">
          <span>Prompt 模板 (${templates.length})</span>
          <button type="button" class="popover-link-btn" id="insp-manage-templates">管理</button>
        </div>
        <div class="insp-list">${tplHtml}</div>
      </div>
      <div class="insp-section">
        <div class="insp-section-head"><span>MCP 服务 (${diag?.mcpItems?.length || 0})</span></div>
        <div class="insp-list">${mcpHtml}</div>
      </div>
      <div class="insp-section">
        <div class="insp-section-head"><span>已安装插件 (${diag?.pluginItems?.length || 0})</span></div>
        <div class="insp-list">${pluginHtml}</div>
      </div>`;
  }

  AG.runInspectorShell = async function runInspectorShell(overrideCmd) {
    if (AG.state.shellBusy) return;
    const inp = document.getElementById('insp-shell-cmd');
    const cmd = String(typeof overrideCmd === 'string' ? overrideCmd : (inp ? inp.value : AG.state.shellCmd) || '').trim();
    if (!cmd) {
      AG.showToast('请输入要执行的命令', 'error');
      inp?.focus();
      return;
    }
    AG.state.shellCmd = cmd;
    const hist = [cmd, ...(AG.state.shellHistory || []).filter((x) => x !== cmd)].slice(0, 12);
    AG.saveShellHistory(hist);
    AG.state.shellBusy = true;
    AG.refreshInspector(true);
    try {
      const cwd = AG.state.activeConv?.cwd || AG.state.settings.cwd;
      const res = await AG.api.execShell(cmd, cwd, 25000);
      AG.state.shellResult = { ...res, command: cmd };
    } catch (err) {
      AG.state.shellResult = { ok: false, exitCode: -1, stdout: '', stderr: err?.message || '执行失败', command: cmd };
    } finally {
      AG.state.shellBusy = false;
      AG.refreshInspector(true);
    }
  };

  AG.openTouchedFilePreview = async function openTouchedFilePreview(fileOrName, workspaceHint = '') {
    const raw = String(fileOrName || '').trim();
    if (!raw) return;
    if (/^[a-zA-Z]:[\\/]/.test(raw) || raw.startsWith('/')) {
      await AG.openFilePreview(raw);
      return;
    }
    const base = AG.folderBaseName(raw).toLowerCase();
    const gitFiles = AG.state.gitStatus?.files || [];
    const gitHit = gitFiles.find(
      (f) => f.relPath === raw || AG.folderBaseName(f.relPath).toLowerCase() === base
    );
    if (gitHit?.fullPath) {
      await AG.openFilePreview(gitHit.fullPath);
      return;
    }
    const cwd = workspaceHint || AG.state.activeConv?.cwd || AG.state.settings.cwd;
    const matches = await AG.api.searchWorkspaceFiles(cwd, raw);
    if (Array.isArray(matches) && matches.length > 0) {
      const exact = matches.find((m) => !m.isDir && (m.relPath === raw || m.name.toLowerCase() === base)) || matches.find((m) => !m.isDir) || matches[0];
      if (exact?.fullPath) {
        await AG.openFilePreview(exact.fullPath);
        return;
      }
    }
    await AG.openFilePreview(raw);
  };

  // Preview Modal (supports Markdown, Highlighted Code w/ Line Numbers & Range Jump, Git Diff, Images)
  AG.openFilePreview = async function openFilePreview(filePath, opts = {}) {
    if (!filePath) return;
    const convId = AG.state.activeConv?.id || '';
    const res = await AG.api.previewFile(filePath, { convId });
    if (!res || !res.ok) {
      if (opts?.fallbackShowInFolder && res?.forbidden) {
        const ok = await AG.api.showInFolder(filePath);
        AG.showToast(ok ? '该文件在工作区外，已在资源管理器中定位' : (res?.error || '无法预览该文件'));
        return;
      }
      AG.showToast(res?.error || '无法预览该文件', 'error');
      return;
    }
    if (res.isImage) {
      AG.openLightbox(AG.toLocalFileUrl ? AG.toLocalFileUrl(res.filePath) : res.previewUrl, res.filePath, res.name, { mediaType: 'image' });
      return;
    }
    if (res.isVideo) {
      AG.openLightbox(AG.toLocalFileUrl ? AG.toLocalFileUrl(res.filePath) : res.previewUrl, res.filePath, res.name, { mediaType: 'video' });
      return;
    }
    const wasOpen = AG.els.previewModal.style.display === 'flex';
    AG.state.openWorkerPreview = null;
    AG.state.diffNavState = null;
    const { startLine = null, endLine = null } = opts || {};
    AG.state.previewFilePath = res.filePath;
    AG.state.previewCopyText = res.content || '';
    AG.els.previewTitle.textContent = res.name;
    const lineInfo = startLine
      ? ` · L${startLine}${endLine && endLine !== startLine ? `-L${endLine}` : ''}`
      : '';
    AG.els.previewSubtitle.textContent = `${res.filePath}${lineInfo} · ${AG.formatFileSize(res.size)}${res.truncated ? ' (已截断)' : ''}`;
    AG.els.btnPreviewCopy.style.display = 'inline-flex';
    AG.els.btnPreviewReveal.style.display = 'inline-flex';
    AG.els.btnPreviewOpen.style.display = 'inline-flex';

    if (res.isMarkdown && !startLine) {
      const html = await AG.getRenderedMarkdown(res.content);
      AG.els.previewBody.innerHTML = `<div class="markdown-body">${html}</div>`;
      AG.renderMermaidInContainer?.(AG.els.previewBody);
    } else if (Array.isArray(res.highlightedLines)) {
      const rowsHtml = res.highlightedLines
        .map((lineHtml, idx) => {
          const ln = idx + 1;
          const isTarget = startLine && ln >= startLine && ln <= (endLine || startLine);
          return `<div class="code-line-row${isTarget ? ' target' : ''}" data-line="${ln}"><span class="code-line-num">${ln}</span><span class="code-line-text">${lineHtml || ' '}</span></div>`;
        })
        .join('');
      AG.els.previewBody.innerHTML = `<div class="preview-code-lines hljs">${rowsHtml}</div>`;
    } else {
      AG.els.previewBody.innerHTML = `<pre class="preview-code-pre">${AG.escapeHtml(res.content)}</pre>`;
    }
    AG.els.previewModal.style.display = 'flex';
    if (!wasOpen && typeof AG.onModalOpened === 'function') AG.onModalOpened(AG.els.previewModal);
    if (startLine) {
      requestAnimationFrame(() => {
        const targetRow = AG.els.previewBody.querySelector(`.code-line-row[data-line="${startLine}"]`);
        if (targetRow) targetRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
  };

  AG.openGitDiffPreview = async function openGitDiffPreview(relPath, fullPath) {
    const cwd = AG.state.gitStatus?.repoRoot || AG.state.activeConv?.cwd || AG.state.settings.cwd;
    const gitFiles = Array.isArray(AG.state.gitStatus?.files) ? AG.state.gitStatus.files : [];
    const currentIdx = gitFiles.findIndex((f) => f.relPath === relPath);
    const res = await AG.api.getGitDiff(cwd, relPath);
    const wasOpen = AG.els.previewModal.style.display === 'flex';
    AG.state.openWorkerPreview = null;
    AG.state.diffNavState = {
      cwd,
      files: gitFiles,
      currentIdx,
      relPath,
      fullPath: fullPath || '',
      diff: res.diff || '',
      mode: res.mode || 'diff'
    };
    AG.state.previewFilePath = fullPath || '';
    AG.state.previewCopyText = res.diff || '';
    AG.els.previewTitle.textContent = `Git Diff · ${AG.folderBaseName(relPath)}`;
    AG.els.previewSubtitle.textContent = `${relPath} (${res.mode || 'diff'})`;
    AG.els.btnPreviewCopy.style.display = res.diff ? 'inline-flex' : 'none';
    AG.els.btnPreviewReveal.style.display = fullPath ? 'inline-flex' : 'none';
    AG.els.btnPreviewOpen.style.display = fullPath ? 'inline-flex' : 'none';

    const stats = AG.computeUnifiedDiffStats ? AG.computeUnifiedDiffStats(res.diff) : { added: 0, removed: 0 };
    const totalFiles = gitFiles.length;
    const hasPrev = totalFiles > 1 && currentIdx > 0;
    const hasNext = totalFiles > 1 && currentIdx >= 0 && currentIdx < totalFiles - 1;
    const navBarHtml = `<div class="diff-nav-bar">
      <div class="diff-nav-left">
        ${totalFiles > 1 ? `<button type="button" class="insp-mini-btn" data-diff-nav="prev" ${hasPrev ? '' : 'disabled'}>← 上一个</button>
        <span class="diff-nav-pos">${currentIdx >= 0 ? `${currentIdx + 1} / ${totalFiles}` : `1 / ${totalFiles}`}</span>
        <button type="button" class="insp-mini-btn" data-diff-nav="next" ${hasNext ? '' : 'disabled'}>下一个 →</button>` : ''}
        <span class="diff-stat-add">+${stats.added}</span>
        <span class="diff-stat-del">-${stats.removed}</span>
      </div>
      <button type="button" class="insp-mini-btn primary" data-diff-ai-review="1" title="将此文件 Diff 发送给 AI 进行代码审查">🤖 让 AI 审查此 Diff</button>
    </div>`;

    if (!res.diff) {
      AG.els.previewBody.innerHTML = `${navBarHtml}<div class="insp-empty">暂无可显示的文本差异（可能是二进制文件或无改动）</div>`;
    } else {
      AG.els.previewBody.innerHTML = `${navBarHtml}<div class="tool-diff-box preview-diff-box">${AG.renderUnifiedDiffLinesHtml(res.diff)}</div>`;
    }
    AG.els.previewModal.style.display = 'flex';
    if (!wasOpen && typeof AG.onModalOpened === 'function') AG.onModalOpened(AG.els.previewModal);
  };

  AG.closePreviewModal = function closePreviewModal() {
    AG.els.previewModal.style.display = 'none';
    AG.state.previewFilePath = '';
    AG.state.previewCopyText = '';
    AG.state.openWorkerPreview = null;
    AG.state.diffNavState = null;
    if (typeof AG.onModalClosed === 'function') AG.onModalClosed(AG.els.previewModal);
  };

  // Image & Video Lightbox (with wheel zoom + drag pan for images, native HTML5 controls for videos)
  let lbZoom = { scale: 1, tx: 0, ty: 0, bound: false, mode: 'image' };

  function applyLightboxTransform() {
    const img = AG.els.lightboxImg;
    if (img) {
      img.style.transform = `translate(${lbZoom.tx}px, ${lbZoom.ty}px) scale(${lbZoom.scale})`;
    }
    const pct = document.getElementById('lightbox-zoom-pct');
    if (pct) pct.textContent = `${Math.round(lbZoom.scale * 100)}%`;
  }

  function resetLightboxTransform() {
    lbZoom.scale = 1;
    lbZoom.tx = 0;
    lbZoom.ty = 0;
    applyLightboxTransform();
  }

  function ensureLightboxZoomBindings() {
    if (lbZoom.bound) return;
    const modal = AG.els.lightboxModal;
    const stage = modal?.querySelector('.lightbox-stage');
    if (!modal || !stage) return;
    lbZoom.bound = true;

    const setScale = (next) => {
      if (lbZoom.mode !== 'image') return;
      lbZoom.scale = Math.max(0.25, Math.min(5, next));
      if (lbZoom.scale <= 1.01) {
        lbZoom.tx = 0;
        lbZoom.ty = 0;
      }
      applyLightboxTransform();
    };

    modal.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-lb-zoom]');
      if (!btn || lbZoom.mode !== 'image') return;
      e.stopPropagation();
      const act = btn.dataset.lbZoom;
      if (act === 'in') setScale(lbZoom.scale * 1.25);
      else if (act === 'out') setScale(lbZoom.scale / 1.25);
      else if (act === 'reset') resetLightboxTransform();
    });

    stage.addEventListener(
      'wheel',
      (e) => {
        if (modal.style.display !== 'flex' || lbZoom.mode !== 'image') return;
        e.preventDefault();
        setScale(lbZoom.scale * (e.deltaY < 0 ? 1.14 : 1 / 1.14));
      },
      { passive: false }
    );

    stage.addEventListener('dblclick', (e) => {
      if (lbZoom.mode !== 'image' || e.target !== AG.els.lightboxImg) return;
      if (Math.abs(lbZoom.scale - 1) < 0.08) setScale(2);
      else resetLightboxTransform();
    });

    let dragging = false;
    let sx = 0;
    let sy = 0;
    let btx = 0;
    let bty = 0;
    stage.addEventListener('mousedown', (e) => {
      if (lbZoom.mode !== 'image' || e.button !== 0 || e.target !== AG.els.lightboxImg) return;
      e.preventDefault();
      dragging = true;
      sx = e.clientX;
      sy = e.clientY;
      btx = lbZoom.tx;
      bty = lbZoom.ty;
      stage.classList.add('is-dragging');
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      lbZoom.tx = btx + (e.clientX - sx);
      lbZoom.ty = bty + (e.clientY - sy);
      applyLightboxTransform();
    });
    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      stage.classList.remove('is-dragging');
    });

    AG.els.lightboxVideo?.addEventListener('error', () => {
      if (lbZoom.mode !== 'video' || !AG.els.lightboxVideo?.getAttribute('src')) return;
      AG.els.lightboxVideo.style.display = 'none';
      if (AG.els.lightboxVideoFallback) AG.els.lightboxVideoFallback.style.display = 'flex';
    });
  }

  AG.openLightbox = function openLightbox(src, filePath, caption, opts = {}) {
    ensureLightboxZoomBindings();
    const isVideo = opts?.mediaType === 'video' || (opts?.mediaType !== 'image' && AG.isVideoPath?.(filePath || caption || src));
    lbZoom.mode = isVideo ? 'video' : 'image';
    AG.state.lightboxFilePath = filePath || '';
    AG.els.lightboxCaption.textContent = caption || (isVideo ? '视频预览' : '图片预览');
    AG.els.btnLightboxReveal.style.display = filePath ? 'inline-flex' : 'none';
    if (AG.els.btnLightboxOpen) {
      AG.els.btnLightboxOpen.style.display = isVideo && filePath ? 'inline-flex' : 'none';
    }
    if (AG.els.lightboxZoomControls) {
      AG.els.lightboxZoomControls.style.display = isVideo ? 'none' : 'inline-flex';
    }
    if (AG.els.lightboxVideoFallback) {
      AG.els.lightboxVideoFallback.style.display = 'none';
    }

    const vid = AG.els.lightboxVideo;
    if (isVideo) {
      AG.els.lightboxImg.style.display = 'none';
      AG.els.lightboxImg.src = '';
      if (vid) {
        vid.style.display = 'block';
        vid.src = src;
        try { vid.load(); } catch {}
      }
    } else {
      if (vid) {
        try { vid.pause(); } catch {}
        vid.removeAttribute('src');
        try { vid.load(); } catch {}
        vid.style.display = 'none';
      }
      AG.els.lightboxImg.style.display = 'block';
      AG.els.lightboxImg.src = src;
    }

    resetLightboxTransform();
    AG.els.lightboxModal.style.display = 'flex';
    if (typeof AG.onModalOpened === 'function') AG.onModalOpened(AG.els.lightboxModal);
  };

  AG.closeLightbox = function closeLightbox() {
    AG.els.lightboxModal.style.display = 'none';
    AG.els.lightboxImg.src = '';
    const vid = AG.els.lightboxVideo;
    if (vid) {
      try { vid.pause(); } catch {}
      vid.removeAttribute('src');
      try { vid.load(); } catch {}
      vid.style.display = 'none';
    }
    if (AG.els.lightboxVideoFallback) {
      AG.els.lightboxVideoFallback.style.display = 'none';
    }
    AG.state.lightboxFilePath = '';
    lbZoom.mode = 'image';
    resetLightboxTransform();
    if (typeof AG.onModalClosed === 'function') AG.onModalClosed(AG.els.lightboxModal);
  };

  // Resizable Sidebar & Inspector drag handles
  AG.initPanelResizers = function initPanelResizers() {
    const bindResizer = (handleEl, targetEl, side, minW, maxW, settingKey) => {
      let dragging = false;
      let startX = 0;
      let startW = 0;

      handleEl.addEventListener('mousedown', (e) => {
        if (targetEl.classList.contains('collapsed') || targetEl.style.display === 'none') return;
        e.preventDefault();
        dragging = true;
        startX = e.clientX;
        startW = targetEl.getBoundingClientRect().width;
        handleEl.classList.add('dragging');
        document.body.style.cursor = 'col-resize';
      });

      window.addEventListener('mousemove', (e) => {
        if (!dragging) return;
        const delta = side === 'left' ? e.clientX - startX : startX - e.clientX;
        const nextW = Math.round(Math.max(minW, Math.min(maxW, startW + delta)));
        targetEl.style.width = `${nextW}px`;
        targetEl.style.minWidth = `${nextW}px`;
      });

      window.addEventListener('mouseup', () => {
        if (!dragging) return;
        dragging = false;
        handleEl.classList.remove('dragging');
        document.body.style.cursor = '';
        const finalW = Math.round(targetEl.getBoundingClientRect().width);
        if (settingKey.startsWith('local:')) {
          try {
            localStorage.setItem(settingKey.slice(6), String(finalW));
          } catch {}
        } else {
          AG.api.saveSettings({ [settingKey]: finalW });
        }
      });
    };

    bindResizer(AG.els.sidebarResizer, AG.els.sidebar, 'left', 210, 420, 'sidebarWidth');
    bindResizer(AG.els.inspectorResizer, AG.els.inspectorPanel, 'right', 260, 540, 'inspectorWidth');
    if (AG.els.sideChatResizer && AG.els.sideChatPanel) {
      bindResizer(AG.els.sideChatResizer, AG.els.sideChatPanel, 'right', 300, 560, 'local:ag_desktop_sidechat_width_v1');
    }
  };
})();
