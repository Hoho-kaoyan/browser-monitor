// 元素监控器 - Content Script
// 核心链路（默认启用）：监控目标元素/按钮状态 → 计时；文字检测 + 比对结果 → 灯泡提示。
// 拦截器链路（默认搁置）：注入拦截器 → ajaxResponse → background → backendResponse → updateCompareResults。启用方式见 ENABLE_GUIDE.md


// ========== 新增：结果面板模块 ==========

// 规则状态定义：每种状态独立图标 + 颜色类 + 文案（边界情况必须有明确文字提醒）
const RULE_STATUS_DEFS = {
  'loading':       { icon: '🔄', cls: 'status-loading', text: '检测中...' },
  'loading-stuck': { icon: '⏳', cls: 'status-stuck',   text: '响应超时未返回' },
  'capture-empty': { icon: '⚠️', cls: 'status-empty',   text: '未抓取到数据' },
  'success':       { icon: '✅', cls: 'status-success', text: '查询成功' },
  'empty':         { icon: '⚠️', cls: 'status-empty',   text: '未查询到结果' },
  'error-timeout': { icon: '❌', cls: 'status-error',   text: '请求超时' },
  'error-http':    { icon: '❌', cls: 'status-error',   text: '服务异常' },
  'error-backend': { icon: '❌', cls: 'status-error',   text: '后端返回失败' },
};

class ResultPanel {
  constructor() {
    this.panel = null;
    this.isVisible = false;
    this.isMinimized = false;
    this.ruleResults = new Map();  // ruleId -> { status, data, error, timestamp }
    this.expandedRules = new Set();  // ruleId -> 抓取详情是否展开（默认收起）
    this.expandedMulti = new Set();  // ruleId -> 多行命中列表是否展开
    this.loadingTimers = new Map();  // ruleId -> loading 超时兜底定时器
    this.fontSize = 14; // 默认字号（px）
    this.minFontSize = 11;
    this.maxFontSize = 20;
    this.config = {
      position: 'bottom-right',
      width: 360,
      height: 400,
      autoShow: true,
      showIcon: true,
    };
  }

  init(config) {
    Object.assign(this.config, config || {});
    this.createPanel();
    this.restoreSize();
    this.restoreFontSize();
    // 默认隐藏面板，位置设为左上角
    this.panel.style.left = '20px';
    this.panel.style.top = '20px';
    this.panel.style.right = 'auto';
    this.panel.style.bottom = 'auto';
    this.hide();
  }

  createPanel() {
    const existingPanel = document.getElementById('result-panel');
    if (existingPanel) existingPanel.remove();

    this.panel = document.createElement('div');
    this.panel.id = 'result-panel';
    this.panel.innerHTML = this.getPanelHtml();

    // 应用配置
    this.applyStyles();
    document.body.appendChild(this.panel);

    this.bindEvents();
  }

  applyStyles() {
    const { width, height, position } = this.config;

    // 位置设置
    if (position === 'bottom-right') {
      this.panel.style.right = '20px';
      this.panel.style.bottom = '20px';
      this.panel.style.left = 'auto';
      this.panel.style.top = 'auto';
    } else if (position === 'bottom-left') {
      this.panel.style.left = '20px';
      this.panel.style.bottom = '20px';
      this.panel.style.right = 'auto';
      this.panel.style.top = 'auto';
    } else if (position === 'top-right') {
      this.panel.style.right = '20px';
      this.panel.style.top = '20px';
      this.panel.style.left = 'auto';
      this.panel.style.bottom = 'auto';
    } else if (position === 'top-left') {
      this.panel.style.left = '20px';
      this.panel.style.top = '20px';
      this.panel.style.right = 'auto';
      this.panel.style.bottom = 'auto';
    }

    this.panel.style.width = `${width}px`;
    this.panel.style.maxHeight = `${height}px`;
  }

  getPanelHtml() {
    return `
      <div class="result-panel-header" id="panel-header">
        <span class="panel-icon">📊</span>
        <span class="panel-title">审核提示</span>
        <div class="header-zoom-control">
          <span class="zoom-icon">A-</span>
          <input type="range" id="zoom-slider" min="11" max="20" step="1" value="14" title="调整字号">
          <span class="zoom-icon">A+</span>
        </div>
        <div class="panel-controls">
          <button class="panel-btn-minimize" id="btn-minimize" title="最小化">−</button>
          <button class="panel-btn-close" id="btn-close" title="关闭">×</button>
        </div>
      </div>
      <div class="result-panel-content" id="panel-content">
        <div class="panel-empty">暂无数据</div>
      </div>
      <div class="resize-handle" id="resize-handle"></div>
      <div class="result-panel-icon" id="panel-icon" style="display: none;">📊</div>
    `;
  }

  bindEvents() {
    // 最小化按钮
    document.getElementById('btn-minimize').addEventListener('click', () => this.minimize());
    // 关闭按钮
    document.getElementById('btn-close').addEventListener('click', () => this.hide());
    // 面板图标点击
    document.getElementById('panel-icon').addEventListener('click', () => this.restore());

    // 字号滑块
    const zoomSlider = document.getElementById('zoom-slider');
    if (zoomSlider) {
      zoomSlider.value = this.fontSize;
      zoomSlider.addEventListener('input', (e) => {
        this.setFontSize(parseInt(e.target.value, 10));
      });
    }

    // 使面板可拖拽
    this.makeDraggable();

    // 使面板可调整大小
    this.makeResizable();
  }

  /**
   * 使面板可调整大小
   */
  makeResizable() {
    const handle = document.getElementById('resize-handle');
    const panel = this.panel;
    let isResizing = false;
    let startX, startY, startWidth, startHeight;

    handle.addEventListener('mousedown', (e) => {
      isResizing = true;
      startX = e.clientX;
      startY = e.clientY;
      startWidth = panel.offsetWidth;
      startHeight = panel.offsetHeight;
      e.preventDefault();
      e.stopPropagation();
    });

    document.addEventListener('mousemove', (e) => {
      if (!isResizing) return;

      const dx = e.clientX - startX;
      const dy = e.clientY - startY;

      // 计算新尺寸（确保最小尺寸）
      const newWidth = Math.max(200, startWidth + dx);
      const newHeight = Math.max(100, startHeight + dy);

      panel.style.width = `${newWidth}px`;
      panel.style.height = 'auto';  // 高度自适应内容
    });

    document.addEventListener('mouseup', () => {
      if (isResizing) {
        isResizing = false;
        this.saveSize();
      }
    });
  }

  /**
   * 保存面板大小
   */
  saveSize() {
    const width = this.panel.offsetWidth;
    chrome.storage.local.set({ resultPanelSize: { width } });
  }

  /**
   * 恢复面板大小
   */
  restoreSize() {
    chrome.storage.local.get(['resultPanelSize'], (result) => {
      if (result.resultPanelSize) {
        this.panel.style.width = `${result.resultPanelSize.width}px`;
      }
    });
  }

  /**
   * 从 storage 恢复字号设置
   */
  restoreFontSize() {
    chrome.storage.local.get(['resultPanelFontSize'], (result) => {
      if (result.resultPanelFontSize) {
        this.fontSize = Math.max(
          this.minFontSize,
          Math.min(this.maxFontSize, result.resultPanelFontSize)
        );
      }
      this.applyFontSize();
    });
  }

  /**
   * 设置字号（自动限制范围）
   */
  setFontSize(size) {
    this.fontSize = Math.max(
      this.minFontSize,
      Math.min(this.maxFontSize, size)
    );
    this.applyFontSize();
    // 同步更新 slider 的值
    const slider = document.getElementById('zoom-slider');
    if (slider && parseInt(slider.value, 10) !== this.fontSize) {
      slider.value = this.fontSize;
    }
    chrome.storage.local.set({ resultPanelFontSize: this.fontSize });
  }

  /**
   * 应用字号到面板 DOM
   */
  applyFontSize() {
    if (this.panel) {
      this.panel.style.fontSize = `${this.fontSize}px`;
    }
    // 同步更新 slider 的值
    const slider = document.getElementById('zoom-slider');
    if (slider && parseInt(slider.value, 10) !== this.fontSize) {
      slider.value = this.fontSize;
    }
  }

  makeDraggable() {
    const header = document.getElementById('panel-header');
    let isDragging = false;
    let initialX, initialY, xOffset = 0, yOffset = 0;

    const initOffset = () => {
      const rect = this.panel.getBoundingClientRect();
      xOffset = rect.left;
      yOffset = rect.top;
    };

    header.addEventListener('mousedown', (e) => {
      if (e.target.classList.contains('panel-btn-minimize') ||
          e.target.classList.contains('panel-btn-close') ||
          e.target.id === 'zoom-slider' ||
          e.target.classList.contains('zoom-icon') ||
          e.target.closest('.header-zoom-control')) return;

      initOffset();
      initialX = e.clientX - xOffset;
      initialY = e.clientY - yOffset;
      isDragging = true;
      header.style.cursor = 'grabbing';
      e.preventDefault();
    });

    document.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      e.preventDefault();

      const currentX = e.clientX - initialX;
      const currentY = e.clientY - initialY;

      const maxX = window.innerWidth - this.panel.offsetWidth;
      const maxY = window.innerHeight - this.panel.offsetHeight;

      xOffset = Math.max(0, Math.min(currentX, maxX));
      yOffset = Math.max(0, Math.min(currentY, maxY));

      this.panel.style.left = `${xOffset}px`;
      this.panel.style.top = `${yOffset}px`;
      this.panel.style.right = 'auto';
      this.panel.style.bottom = 'auto';
    });

    document.addEventListener('mouseup', () => {
      if (isDragging) {
        isDragging = false;
        header.style.cursor = 'grab';
        this.savePosition();
      }
    });
  }

  savePosition() {
    chrome.storage.local.set({
      resultPanelPosition: {
        left: this.panel.style.left,
        top: this.panel.style.top,
      }
    });
  }

  restoreVisibility() {
    chrome.storage.local.get(['resultPanelVisible'], (result) => {
      if (result.resultPanelVisible !== false) {
        this.show();
      }
    });
  }

  saveVisibility(isVisible) {
    chrome.storage.local.set({ resultPanelVisible: isVisible });
  }

  minimize() {
    this.isMinimized = true;
    this.panel.style.display = 'none';
    document.getElementById('panel-icon').style.display = 'block';
    this.saveVisibility(false);
  }

  restore() {
    this.isMinimized = false;
    this.panel.style.display = 'flex';
    document.getElementById('panel-icon').style.display = 'none';
    this.saveVisibility(true);
  }

  show() {
    this.isVisible = true;
    if (this.isMinimized) {
      this.restore();
    } else {
      this.panel.style.display = 'flex';
    }
    this.saveVisibility(true);
  }

  hide() {
    this.isVisible = false;
    this.panel.style.display = 'none';
    this.saveVisibility(false);
  }

  /**
   * 更新单个规则的结果
   */
  updateRuleResult(ruleId, result) {
    const existing = this.ruleResults.get(ruleId) || {};
    this.ruleResults.set(ruleId, {
      ...existing,   // 保留之前的数据（如有）
      ...result,
      timestamp: Date.now(),
    });

    // loading 超时兜底：endpoint.timeout + 2s 无响应 → loading-stuck（防消息链路卡死）
    this.clearLoadingTimer(ruleId);
    if (result.status === 'loading') {
      const rule = result.rule || existing.rule;
      const timeoutMs = (rule?.endpoint?.timeout || 8000) + 2000;
      const timer = setTimeout(() => {
        const cur = this.ruleResults.get(ruleId);
        if (cur && cur.status === 'loading') {
          this.updateRuleResult(ruleId, { status: 'loading-stuck' });
        }
      }, timeoutMs);
      this.loadingTimers.set(ruleId, timer);
    }

    this.render();
  }

  clearLoadingTimer(ruleId) {
    const timer = this.loadingTimers.get(ruleId);
    if (timer) {
      clearTimeout(timer);
      this.loadingTimers.delete(ruleId);
    }
  }

  /**
   * 渲染面板内容
   */
  render() {
    const content = document.getElementById('panel-content');
    if (!content) return;

    if (this.ruleResults.size === 0) {
      content.innerHTML = '<div class="panel-empty">暂无数据</div>';
      return;
    }

    let html = '';
    this.ruleResults.forEach((result, ruleId) => {
      html += this.renderRuleCard(ruleId, result);
    });

    content.innerHTML = html;

    // 绑定重试按钮事件
    content.querySelectorAll('.retry-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const ruleId = e.target.dataset.ruleId;
        this.handleRetry(ruleId);
      });
    });

    // 绑定抓取详情折叠切换（默认收起）
    content.querySelectorAll('.capture-toggle').forEach(el => {
      el.addEventListener('click', (e) => {
        const ruleId = e.target.dataset.ruleId;
        if (this.expandedRules.has(ruleId)) {
          this.expandedRules.delete(ruleId);
        } else {
          this.expandedRules.add(ruleId);
        }
        this.render();
      });
    });

    // 绑定多行命中列表展开切换
    content.querySelectorAll('.multi-toggle').forEach(el => {
      el.addEventListener('click', (e) => {
        const ruleId = e.target.dataset.ruleId;
        if (this.expandedMulti.has(ruleId)) {
          this.expandedMulti.delete(ruleId);
        } else {
          this.expandedMulti.add(ruleId);
        }
        this.render();
      });
    });
  }

  /**
   * 渲染单个规则卡片（紧凑两列式）
   */
  renderRuleCard(ruleId, result) {
    const { rule, capturedData, status, data, error, timestamp } = result;
    const def = RULE_STATUS_DEFS[status] || RULE_STATUS_DEFS['loading'];

    // 时间格式化（状态行右侧弱化灰色）
    const timeStr = timestamp ? new Date(timestamp).toLocaleTimeString('zh-CN') : '';

    // 内容区域（按状态分流，每种边界情况都有明确文字提醒）
    let contentHtml = '';
    if (status === 'loading') {
      contentHtml = '<div class="rule-loading">⏳ 正在检测，请稍候...</div>';
    } else if (status === 'loading-stuck') {
      contentHtml = `
        <div class="rule-error">
          <div class="error-message">⏳ 后端响应超时未返回</div>
          <button class="retry-btn" data-rule-id="${ruleId}">重新检测</button>
        </div>
      `;
    } else if (status === 'capture-empty') {
      contentHtml = '<div class="rule-warn">⚠️ 未抓取到交易画面数据，请检查规则抓取配置</div>';
    } else if (status === 'empty') {
      contentHtml = '<div class="rule-warn">⚠️ 未在产品码表中查询到结果——请慎重核准！</div>';
    } else if (status === 'success') {
      contentHtml = this.renderResultFields(rule.resultFields, data, ruleId);
    } else if (status === 'false') {
      contentHtml = this.renderResultFields(rule.resultFields, data, ruleId);
    } else if (status && status.startsWith('error-')) {
      // 三类错误文案：仅超时提供重试（网络瞬时故障可自愈），科技类错误联系人工处理
      let msg;
      if (status === 'error-timeout') {
        msg = `请求超时，请检查网络${error ? `（${error}）` : ''}`;
      } else if (status === 'error-http') {
        msg = `服务异常，请联系科技${error ? `（${error}）` : ''}`;
      } else {
        msg = `后端返回失败，请联系科技${error ? `（${error}）` : ''}`;
      }
      contentHtml = `
        <div class="rule-error">
          <div class="error-message">❌ ${msg}</div>
          ${status === 'error-timeout' ? `<button class="retry-btn" data-rule-id="${ruleId}">重新检测</button>` : ''}
        </div>
      `;
    }

    // 抓取数据：默认收起的「详情」入口（排查时才看）
    let capturedHtml = '';
    const capturedEntries = capturedData
      ? Object.entries(capturedData).filter(([, v]) => v !== undefined && v !== null)
      : [];
    if (capturedEntries.length > 0) {
      // 按 captureDisplayFields 过滤（如果配置了）
      const displayFields = rule.captureDisplayFields;
      const filteredEntries = displayFields
        ? capturedEntries.filter(([name]) => displayFields.includes(name))
        : capturedEntries;

      if (filteredEntries.length > 0) {
        const expanded = this.expandedRules.has(ruleId);
        capturedHtml = `
          <div class="capture-toggle" data-rule-id="${ruleId}">${expanded ? '▾' : '▸'} 抓取详情(${filteredEntries.length}项)</div>
          ${expanded ? `<div class="captured-list">${filteredEntries.map(([name, value]) => `
            <div class="field-row">
              <span class="field-label">${name}</span>
              <span class="field-value" title="${this.escapeHtml(String(value))}">${this.escapeHtml(String(value))}</span>
            </div>`).join('')}</div>` : ''}
        `;
      }
    }

    return `
      <div class="rule-card ${def.cls}" data-rule-id="${ruleId}">
        <div class="rule-header">
          <span class="rule-status-icon">${def.icon}</span>
          <span class="rule-name">${rule.name}</span>
          <span class="rule-status-text">${def.text}</span>
          ${timeStr ? `<span class="rule-time">${timeStr}</span>` : ''}
        </div>
        <div class="rule-content">
          ${contentHtml}
        </div>
        ${capturedHtml}
      </div>
    `;
  }

  /**
   * 渲染结果字段（两列表格 + 多行命中展开）
   */
  renderResultFields(resultFields, data, ruleId) {
    if (!resultFields || !data) return '<div class="panel-empty">无数据</div>';

    // 提取数据行：支持 [row...] / {key: [row...]} / 单对象 三种结构
    let rows = data;
    if (!Array.isArray(data) && data && typeof data === 'object') {
      const firstKey = Object.keys(data)[0];
      rows = (firstKey && Array.isArray(data[firstKey])) ? data[firstKey] : [data];
    }
    if (!Array.isArray(rows) || rows.length === 0) rows = [data];

    const flatData = rows[0] || {};

    let html = '<div class="result-fields">';

    // key 匹配检测：全部取不到值时提示配置问题，与"无数据"区分
    const matchedFields = resultFields.filter(f => {
      const v = flatData[f.key];
      return v !== undefined && v !== null;
    });

    if (matchedFields.length === 0) {
      html += '<div class="rule-warn">⚠️ 返回字段与配置不匹配，请检查配置内容</div>';
    } else {
      matchedFields.forEach(field => {
        html += this.renderField(field, flatData[field.key]);
      });
    }

    // 多行命中：提示 + 卡片内展开列表（多行数据可能冲突，不能只静默看第一条）
    if (rows.length > 1) {
      const expanded = this.expandedMulti.has(ruleId);
      html += `
        <div class="multi-toggle" data-rule-id="${ruleId}">${expanded ? '▾ 收起全部' : `▸ 匹配到 ${rows.length} 条，当前展示第 1 条，展开全部`}</div>
        ${expanded ? `<div class="multi-list">${rows.map((row, idx) => `
          <div class="multi-row">
            <div class="multi-row-title">第 ${idx + 1} 条</div>
            ${resultFields.filter(f => row[f.key] !== undefined && row[f.key] !== null)
              .map(f => this.renderField(f, row[f.key])).join('')}
          </div>`).join('')}</div>` : ''}
      `;
    }

    html += '</div>';
    return html;
  }

  /**
   * 渲染单个字段（两列布局，长值截断悬停，空串灰色「—」）
   */
  renderField(field, value) {
    const { label, key, format } = field;

    const isEmptyStr = value === '';
    const displayValue = isEmptyStr ? '—' : value;

    let valueHtml = '';
    let valueClass = '';
    let titleAttr = '';

    switch (format) {
      case 'badge':
        valueHtml = this.renderBadge(displayValue);
        valueClass = 'field-badge';
        break;
      case 'number':
        valueHtml = `⭐ ${displayValue}`;
        valueClass = 'field-number';
        break;
      case 'warning':
        valueHtml = `⚠️ ${displayValue}`;
        valueClass = 'field-warning';
        break;
      case 'progress':
        const percent = Math.min(100, Math.max(0, Number(value)));
        valueHtml = `
          <div class="progress-bar">
            <div class="progress-fill" style="width: ${percent}%"></div>
            <span class="progress-text">${percent}%</span>
          </div>
        `;
        valueClass = 'field-progress';
        break;
      case 'link':
        valueHtml = `<a href="${value}" target="_blank" class="field-link">🔗 查看详情</a>`;
        valueClass = 'field-link';
        break;
      default: // text：超长截断，title 悬停显示全文
        titleAttr = ` title="${this.escapeHtml(String(value))}"`;
        valueHtml = this.escapeHtml(String(displayValue));
        valueClass = isEmptyStr ? 'field-text field-empty-value' : 'field-text';
    }

    return `
      <div class="field-row">
        <span class="field-label">${label}</span>
        <span class="field-value ${valueClass}"${titleAttr}>${valueHtml}</span>
      </div>
    `;
  }

  /**
   * HTML 转义（值展示与 title 属性防注入/防属性截断）
   */
  escapeHtml(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /**
   * 渲染 badge（彩色标签）
   */
  renderBadge(value) {
    let colorClass = 'badge-default';
    let icon = '';

    const lowerValue = String(value).toLowerCase().trim();

    // ====== 是/否特定判断 ======
    if (lowerValue === '是' || lowerValue === 'yes' || lowerValue === 'true' || lowerValue === '1') {
      colorClass = 'badge-success';
      icon = '🟢';
    } else if (lowerValue === '否' || lowerValue === 'no' || lowerValue === 'false' || lowerValue === '0') {
      colorClass = 'badge-danger';
      icon = '🔴';
    }
    // ====== 关键词判断 ======
    else if (lowerValue.includes('通过') || lowerValue.includes('成功') || lowerValue.includes('合格') || lowerValue.includes('低') ||lowerValue.includes('不自动转存') ) {
      colorClass = 'badge-success';
      icon = '🟢';
    } else if (lowerValue.includes('失败') || lowerValue.includes('错误') || lowerValue.includes('拒绝') || lowerValue.includes('高风险') ||lowerValue.includes('自动转存')) {
      colorClass = 'badge-danger';
      icon = '🔴';
    } else if (lowerValue.includes('警告') || lowerValue.includes('注意') || lowerValue.includes('中风险')) {
      colorClass = 'badge-warning';
      icon = '🟡';
    } else if (lowerValue.includes('进行') || lowerValue.includes('处理') || lowerValue.includes('中')) {
      colorClass = 'badge-info';
      icon = '🔵';
    } else {
      icon = '⚪';
    }

    return `<span class="badge ${colorClass}">${icon} ${value}</span>`;
  }

  /**
   * 处理重试
   */
  handleRetry(ruleId) {
    // 触发自定义事件，让外部处理重试逻辑
    window.dispatchEvent(new CustomEvent('panelRetry', {
      detail: { ruleId }
    }));
  }
}

// ========== 新增：条件检测模块 ==========
class ConditionWatcher {
  constructor(config, onConditionMet, onConditionLeft) {
    this.config = config;
    this.onConditionMet = onConditionMet;      // 条件满足时的回调
    this.onConditionLeft = onConditionLeft;    // 条件从满足变为不满足时的回调
    this.watchInterval = null;
    this.lastMatchState = new Map();   // ruleId -> 是否上次已满足
    this.hasLeft = new Map();         // ruleId -> 是否之前已离开过（用于区分"首次出现"和"消失后再次出现"）
  }

  /**
   * 启动监控
   */
  start(interval = 500) {
    if (this.watchInterval) {
      clearInterval(this.watchInterval);
    }

    // 立即执行一次
    this.checkAllRules();

    // 定时轮询
    this.watchInterval = setInterval(() => {
      this.checkAllRules();
    }, interval);
  }

  /**
   * 停止监控
   */
  stop() {
    if (this.watchInterval) {
      clearInterval(this.watchInterval);
      this.watchInterval = null;
    }
    this.lastMatchState.clear();
    this.hasLeft.clear();
  }

  /**
   * 检查所有规则
   */
  checkAllRules() {
    if (!this.config || !Array.isArray(this.config)) return;

    this.config.forEach(rule => {
      this.checkRule(rule);
    });
  }

  /**
   * 检查单条规则
   */
  checkRule(rule) {
    if (!rule || !rule.conditions || !rule.conditions.items) return;

    const isMet = this.evaluateConditions(rule.conditions);
    const wasMet = this.lastMatchState.get(rule.id) || false;
    const hadLeft = this.hasLeft.get(rule.id) || false;

    if (isMet) {
      // 条件满足
      if (!wasMet) {
        // 之前不满足，现在满足（首次出现 或 消失后再次出现）
        this.onConditionMet && this.onConditionMet(rule);
      }
      // 无论首次出现还是持续存在，都标记为已满足
      this.lastMatchState.set(rule.id, true);
      // 重置离开状态
      this.hasLeft.set(rule.id, false);
    } else {
      // 条件不满足
      if (wasMet) {
        // 之前满足，现在不满足（元素消失）
        this.hasLeft.set(rule.id, true);
        // 触发离开回调
        this.onConditionLeft && this.onConditionLeft(rule);
      }
      this.lastMatchState.set(rule.id, false);
    }
  }

  /**
   * 评估条件组（AND/OR）
   */
  evaluateConditions(conditions) {
    if (!conditions || !conditions.items) return false;

    const { logic = 'AND', items } = conditions;

    if (logic === 'AND') {
      return items.every(item => this.evaluateCondition(item));
    } else { // OR
      return items.some(item => this.evaluateCondition(item));
    }
  }

  /**
   * 评估单条条件
   */
  evaluateCondition(condition) {
    const { type, selector, value, pattern, attr, tableSelector,fieldName } = condition;

    const element = document.querySelector(selector);
    if (!element && type !== 'tableFieldNotEmpty') return false;
    
    switch (type) {
      case 'textContains':
        return element.textContent.includes(value);

      case 'textNotContains':
        return !element.textContent.includes(value);

      case 'textEquals':
        return element.textContent.trim() === value;

      case 'textNotEmpty':
        return element.textContent.trim().length > 0;

      case 'textMatches':
        try {
          const regex = new RegExp(pattern);
          return regex.test(element.textContent);
        } catch (e) {
          console.error('[ConditionWatcher] 正则表达式错误:', pattern, e);
          return false;
        }

      case 'elementExists':
        return true;  // 能找到元素就是存在

      case 'elementVisible':
        const style = window.getComputedStyle(element);
        return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';

      case 'attrEquals':
        return element.getAttribute(attr) === value;

      case 'attrContains':
        const attrValue = element.getAttribute(attr) || '';
        return attrValue.includes(value);

      case 'tableFieldNotEmpty': {
        // 检查指定表格中特定字段的值是否不为空
        const root = document.querySelector(tableSelector);
        if (!root) return false;
        const rows = root.querySelectorAll('.bfe-form-item');
        for (const row of rows) {
          const label = row.querySelector('.bfe-form-item__label');
          const value = row.querySelector('.bfe-form-item__content .show-tool-tip .bfe-input__inner');
          if (label && label.textContent.replace(/[:：]/g, '').trim() === fieldName) {
            return !!(value && value.textContent.trim());
          }
        }
        return false;
      }

      default:
        console.warn('[ConditionWatcher] 未知的条件类型:', type);
        return false;
    }
  }
}

// ========== 新增：内容抓取模块 ==========
class ContentCapture {
  /**
   * 按选择器配置抓取元素文本内容（用于表格外的零散补充字段）
   */
  static captureElements(captureSelectors) {
    const result = {};

    if (!captureSelectors || !Array.isArray(captureSelectors)) return result;

    captureSelectors.forEach(({ selector, key }) => {
      const element = document.querySelector(selector);
      if (element) {
        result[key] = element.textContent.trim();
      }
    });

    return result;
  }

  /**
   * 按 table 配置解析表格，返回 { name: desc }（中文 name 作为 key）
   * 逻辑与 ElementMonitor.parseTable 对齐，独立成静态方法以服务多 rule 场景。
   *
   * 同名 key 自增命名 + 无 label 币别自动识别：
   *   - 有 label 的行：同名 name 自动追加 1/2/3 后缀（产品类型1、产品类型2、金额1、金额2）
   *   - 无 label 的行：识别 desc 是否匹配币别格式 `^\d+-(\w+)-`（如 "0xx-JPY-日元"），
   *     命中则命名为 "币别1"、"币别2" ...
   *   - 既无 label 也非币别的行：跳过
   */
  static captureTable(tableCfg) {
    const result = {};

    if (!tableCfg || !tableCfg.scopeSelector) return result;

    const root = document.querySelector(tableCfg.scopeSelector);
    if (!root) return result;

    const rows = root.querySelectorAll(tableCfg.rowSelector);
    const nameCounters = {};        // 追踪同名出现次数: { '产品类型': 2, '金额': 2 }
    const currencyCounter = { n: 0 }; // 追踪币别自增

    rows.forEach(row => {
      const nameEl = row.querySelector(tableCfg.nameSelector);
      const descEl = row.querySelector(tableCfg.descSelector);
      const name = nameEl && nameEl.textContent
        ? nameEl.textContent.replace(/[:：]/g, '').replace(/\s+/g, ' ').trim()
        : '';
      const desc = descEl && descEl.textContent
        ? descEl.textContent.replace(/\s+/g, ' ').trim()
        : '';

      let key;
      if (name) {
        // 有 label：同名自增命名（产品类型1、产品类型2、金额1、金额2）
        nameCounters[name] = (nameCounters[name] || 0) + 1;
        key = `${name}${nameCounters[name]}`;
      } else {
        // 无 label：识别 `^\d+-(\w+)-` 格式的币别（"0xx-JPY-日元" → "币别1"）
        const match = desc.match(/^\d+-(\w+)-/);
        if (match) {
          currencyCounter.n += 1;
          key = `币别${currencyCounter.n}`;
        } else {
          return; // 既无 label 也非币别，跳过
        }
      }
      result[key] = desc;
    });

    return result;
  }

  /**
   * 构建请求体（支持模板变量替换，变量名支持中文）
   */
  static buildPayload(template, capturedData, rule) {
    if (!template) return capturedData;

    // 深拷贝模板
    const payload = JSON.parse(JSON.stringify(template));

    // 递归替换变量
    const replaceVars = (obj) => {
      if (typeof obj === 'string') {
        // 替换 ${var} 格式的变量，var 支持中文（如 ${订单号}）
        return obj.replace(/\$\{([^}]+)\}/g, (match, key) => {
          return capturedData[key] !== undefined ? capturedData[key] : match;
        });
      } else if (typeof obj === 'object' && obj !== null) {
        for (const key in obj) {
          obj[key] = replaceVars(obj[key]);
        }
      }
      return obj;
    };

    const result = replaceVars(payload);

    // 如果 rule 配置了 matchKeysMap，将 capturedData 的 key 映射到目标列名
    // 例: {transCode: "交易码", branchCode: "机构号"}
    // 支持 fieldSelectors.pick：srcKey 可以写 baseKey（如"产品类型"），按 pick 配置
    // 在 capturedData 中找所有匹配 baseKey 的自增 key（产品类型1、产品类型2...），
    // 按 pick 取第 N 个或最后一个；默认 pick=1（向后兼容）。
    if (rule && rule.matchKeysMap) {
      const mappedMatchValues = {};
      for (const [srcKey, mapping] of Object.entries(rule.matchKeysMap)) {
        // 解析 baseKey（去掉末尾数字）：'产品类型1' → '产品类型'；'产品类型' → '产品类型'
        const baseKey = srcKey.replace(/\d+$/, '');
        // 收集 capturedData 中所有匹配 baseKey 的 keys，按末尾数字升序排序
        const matchedKeys = Object.keys(capturedData)
          .filter(k => k === baseKey || k.startsWith(baseKey))
          .sort((a, b) => {
            const na = parseInt(a.match(/(\d+)$/)?.[1] || '0', 10);
            const nb = parseInt(b.match(/(\d+)$/)?.[1] || '0', 10);
            return na - nb;
          });

        if (matchedKeys.length === 0) continue;

        // 按 fieldSelectors.pick 取值（默认 1）
        const pickConfig = rule.fieldSelectors?.[baseKey];
        const pick = pickConfig?.pick ?? 1;
        const idx = pick === 'last' ? matchedKeys.length - 1 : Math.max(0, pick - 1);
        let val = capturedData[matchedKeys[idx]];

        if (val !== undefined && val !== null) {
          const isObj = typeof mapping === 'object';
          const targetKey = isObj ? mapping.target : mapping;
          if (isObj && mapping.truncate) {
            val = String(val).substring(0, mapping.truncate);
          }
          mappedMatchValues[targetKey] = val;
        }
      }
      result.matchValues = mappedMatchValues;
    }

    return result;
  }

  /**
   * 从表快照中获取联机交易码（businessKeyName）
   * @param {Object} config - ElementMonitor.config（包含 infoTable 配置）
   * @returns {string|null} - 交易码，如 '57013' / '21076'
   */
  static getBusinessKeyName(config) {
    if (!config.infoTable || !config.businessKeyName) return null;

    const infoTable = ContentCapture.captureTable(config.infoTable);
    console.log(infoTable)
    const businessKeyName = infoTable[config.businessKeyName];
    // 去除可能的空格/前缀，提取纯数字交易码
    if (!businessKeyName) return null;
    return businessKeyName.trim();
  }

  /**
   * 应用字段映射（按联机交易码动态选择字段名）
   * @param {Object} rawData - 原始抓取数据（capturedData）
   * @param {Object} fieldMappings - 字段映射配置
   * @param {string} businessKeyName - 联机交易码
   * @returns {Object} - 映射后的数据
   */
  static applyFieldMappings(rawData, fieldMappings, businessKeyName) {
    if (!fieldMappings || typeof fieldMappings !== 'object') return rawData;

    const mapping = fieldMappings[businessKeyName] || fieldMappings['default'] || {};
    const mapped = {};

    for (const [targetKey, sourceKey] of Object.entries(mapping)) {
      mapped[targetKey] = rawData[sourceKey] || null;
    }

    return { ...rawData, ...mapped };
  }

  /**
   * 从原始抓取数据中提取并增强汇率相关字段
   *
   * 关键语义：
   *   - 不再依赖 label 锚点（生产上交易画面没有 label），按 fieldMappings 直接从 capturedData 取值
   *   - fieldMappings 的 value 现在是 captureTable 输出的自增 key（'币别1'、'币别2'、'金额1'、'金额2' 等）
   *   - 场景判断：币别1 是 CNY → 购汇；币别2 是 CNY → 结汇
   *   - 计算公式不变：特殊币种 finalRate = baseRate + bp / 10000；普通币种 = baseRate + bp / 100
   *   - BP × 100 展示：特殊币种时面板 BP 字段显示原值 × 100（仅展示口径，不影响计算）
   *
   * @param {Object} capturedData - 抓取的表格数据（name → value）
   * @param {Object} rule - 规则配置
   * @param {string} businessKeyName - 联机交易码
   * @returns {Object} - 增强后的数据（包含场景、币种代码、最终汇率）
   */
  static enrichForexData(capturedData, rule, businessKeyName) {
    if (!capturedData || typeof capturedData !== 'object') return capturedData;

    const fieldMapping = rule.fieldMappings[businessKeyName] || rule.fieldMappings['default'] || {};

    // 直接从 capturedData 取'币别1'、'币别2' 等（fieldMappings.outCurrency 指向的 key）
    const outCurrencyKey = fieldMapping['outCurrency'];   // 例如 '币别1'
    const inCurrencyKey = fieldMapping['inCurrency'];     // 例如 '币别2'

    // 解析币种代码：'0xx-JPY-日元' → 'JPY'
    const outRaw = (outCurrencyKey && capturedData[outCurrencyKey]) || '';
    const inRaw = (inCurrencyKey && capturedData[inCurrencyKey]) || '';
    const outCurrencyCode = (outRaw.match(/^\d+-(\w+)-/) || [])[1] || null;
    const inCurrencyCode = (inRaw.match(/^\d+-(\w+)-/) || [])[1] || null;

    // 场景判断：币别1 是 CNY → 购汇；币别2 是 CNY → 结汇
    const cnyCode = rule.cnyCode || 'CNY';
    let scenario = '';
    if (outCurrencyCode === cnyCode && inCurrencyCode !== cnyCode) {
      scenario = '购汇';
    } else if (inCurrencyCode === cnyCode && outCurrencyCode !== cnyCode) {
      scenario = '结汇';
    } else {
      scenario = ''; // 兜底：都是 CNY 或都不是 CNY，无法判断
    }

    // 取金额（amount 字段也是 captureTable 输出 key，如 '金额1'、'金额2'）
    const outAmount = (fieldMapping['outAmount'] && capturedData[fieldMapping['outAmount']]) || null;
    const inAmount = (fieldMapping['inAmount'] && capturedData[fieldMapping['inAmount']]) || null;

    // 取基准汇率和 BP（这两个一般是有 label 的固定字段）
    const baseRate = parseFloat(capturedData[fieldMapping['baseRate']]) || 0;
    const bp = parseFloat(capturedData[fieldMapping['bp']]) || 0;

    // 计算最终汇率（公式不变）
    let finalRate = null;
    const isSpecial = rule.specialCurrencies?.includes(outCurrencyCode) ||
                      rule.specialCurrencies?.includes(inCurrencyCode);
    if (baseRate > 0) {
      if (isSpecial) {
        // 特殊币种：BP / 10000（BP 先 × 100，再除以 10000 = BP / 100）
        finalRate = baseRate + bp / 10000;
      } else {
        // 非特殊币种：BP / 100
        finalRate = baseRate + bp / 100;
      }
    }

    // BP × 100 展示（特殊币种）：仅展示口径，不影响 finalRate 计算
    const displayedBp = isSpecial ? bp * 100 : bp;

    return {
      ...capturedData,
      scenario,
      outCurrency: outCurrencyCode,
      outAmount,
      inCurrency: inCurrencyCode,
      inAmount,
      baseRate: baseRate || null,
      bp: displayedBp,
      finalRate,
    };
  }

  /**
   * 前端专用规则（frontendOnly）的增强示例：基于抓取字段做判断并产出"类型化值"。
   * 返回值中每个字段值可以是：
   *   - 普通值（字符串/数字）：按 resultFields 配置的 format 渲染（与后端字段行为一致）
   *   - 类型化值 { text, format?, color? }：format 复用 badge/number/warning/progress/link/text，
   *     值自带的 format 优先于配置；color 仅对 badge 生效（缺省走自动配色）
   * 注意：本函数产出的字段只进结果区，不会混入"抓取详情"折叠区（详情区仅显示页面真实抓取字段）。
   */
  static enrichRenewal(capturedData, rule) {
    const renewalType = capturedData['定期续存类型'] || capturedData['自动转存'] || '';
    let hint = ''
    if (renewalType.includes('不续存') || renewalType.includes('否')){
      hint = '不自动转存'
    }else{
      hint = '自动转存'
    }
    console.log(hint)
    return {
      ...capturedData,
      续存提示: renewalType===''? '无法识别，请注意判断' : (renewalType.includes('不续存')||renewalType.includes('否'))
        ? '不自动转存':'自动转存',
    };
  }
}

// ========== ElementMonitor 类保持不变 ==========
class ElementMonitor {
  constructor() {
    this.isMonitoring = false;
    this.isWidgetVisible = false;
    this.elementTimer = 0; // 初始为0秒，开始计时时从2秒开始
    this.buttonTimer = 0; // 初始为0秒，开始计时时从2秒开始
    this.elementInterval = null;
    this.buttonInterval = null;
    this.textCheckInterval = null;
    this.timerWidget = null;
    this.textIndicatorBulb = null;
    this.lastTextCheckMatches = [];
    this.lastCompareResultMatches = [];
    this.lastBusinessTitle = '';
    this.avgRefreshInterval = null;
    this.timerFormat = 'seconds';
    this.config = {
      // 在这里配置目标元素类选择器
      enableStats:true,
      // targetSelector: '#app > #authorize', //生产环境
      targetSelector: '#authorize', //测试环境
      // buttonSelector: '#authorize > div > div.box > div.box_content.bl-box-content > div > div > div.box_portrait > div > div > div.btn_grp > button.bfe-button--default', // 在这里配置按钮选择器
      buttonSelector: '#app > #authorize > div > div.box > div.box_content.bl-box-content > div > div > div.box_portrait > div > div > div.btn_grp > button.bfe-button--default',
      warningTime: 300, // 警告时间（秒）
      dangerTime: 600, // 危险时间（秒）#authorize > div > div.box > div.box_content.bl-box-content > div > div > div.box_portrait > div > div.active.resizable.vdr > div.btn_grp > button.bfe-button.bfe-button--default.bfe-elevation-4
      infoTable: {
        scopeSelector: '.prompt-table-common', // 表根，在 targetSelector 子树内查找
        rowSelector: '.content',          // 每行一个 name-desc 对
        nameSelector: '.name',
        descSelector: '.desc',
      },
      businessKeyName: '联机交易码', 
      // 文字检测配置：每个元素可以匹配多个文本
      // 配置格式：数组中的每个对象代表一个要监控的元素
      // selector: CSS选择器，用于查找页面元素
      // texts: 字符串数组，包含该元素需要检测的所有文本（任一匹配即触发）
      // 示例配置：
      // textCheckConfig: [
      //   { selector: '#element1', texts: ['特定文字1', '特定文字2'] },
      //   { selector: '#element2', texts: ['特定文字3'] },
      //   { selector: '.class-name', texts: ['文本4', '文本5'] }
      // ]
      // 说明：
      // - 配置了几个元素，浮窗下方就会显示几个灯泡
      // - 灯泡默认不显示，只有当元素包含配置的任一文本时才显示并闪烁
      // - 鼠标悬停在灯泡上可以查看匹配的所有文本
      textCheckConfig: [
        // 在此添加你的文字检测配置
        { selector: '#app > #authorize .box_check_table .intelligent-audit__wrap', texts: ['不通过-金额超限需审批','不通过-需管理授权','余额超限需审批'] },//智能审核结果
        { selector: '#app > #authorize .approvalTable', texts: ['议价利率','手工汇率','多日频繁提取外钞'] },// 核准点提示
        { selector: '#app > #authorize .ac_d', texts: ['拒绝后重新提交的授权'] },// 提示栏位
      ],
      blinkFrequency: 1000, // 闪烁频率（毫秒），默认1秒，可调整闪烁速度
      bulbSize: 1.5, // 灯泡大小倍数，默认1.0（可以调整，如0.8表示80%大小，1.5表示150%大小）
      // ========== 结果面板监控规则配置 ==========
      // 监控规则配置（触发条件 + 抓取 + 后端调用 + 结果展示）
      watchRules: [
        // 示例规则 - 单位定期存款核验（对接 approval-helper rules_18）
        // {
        //   id: 'deposit-check',
        //   name: '单位定期存款提示',
        //   // 触发条件
        //   conditions: {
        //     logic: 'AND',
        //     items: [
        //       {
        //         type: 'textContains',
        //         selector: '#deposit-panel .title',
        //         value: '存款',
        //       },
        //       {
        //         type: 'textNotEmpty',
        //         selector: '#deposit-panel .info-value',
        //       },
        //     ],
        //   },
        //   // 抓取页面表格（name→value），无需逐字段配置 selector/label
        //   table: {
        //     scopeSelector: '#deposit-panel',
        //     rowSelector: '.info-row',
        //     nameSelector: '.info-label',
        //     descSelector: '.info-value',
        //   },
        //   // 可选：captureSelectors 抓表格外的零散字段
        //   captureSelectors: [],
        //   // 可选：抓取后只展示这些字段（不配置则显示全部抓取字段）
        //   captureDisplayFields: [
        //     '产品大类',
        //     '产品子类',
        //   ],
        //   // 抓取值到 Excel 列名的映射（capturedData 中文 name → matchValues 中文 key）
        //   // value 支持两种写法：
        //   //   1. 字符串（向后兼容）：直接作为 matchValues 的目标 key
        //   //        '产品大类': '产品大类'
        //   //   2. 对象：target 指定目标 key，truncate 表示发送前截断前 N 个字符
        //   //        '产品大类': { target: '产品大类', truncate: 4 }
        //   // truncate 用途：capturedData 抓到的字段常带冗余后缀（如"0101 个人定期存款"），
        //   //   而后端 approval-helper 的 /api/panel/query 接口使用 LIKE 匹配（见
        //   //   backend/app_code/lookup_service.py 的 use_like=True 路径），需要截取
        //   //   前缀编码才能命中 rules_18 sheet（"18单位定期存款整合表"）的 4 位产品码。
        //   matchKeysMap: {
        //     '产品大类': { target: '产品大类', truncate: 4 },
        //     '产品子类': { target: '产品子类', truncate: 4 },
        //   },
        //   // 调用 approval-helper 接口
        //   endpoint: {
        //     url: 'http://localhost:5002/api/panel/query',
        //     method: 'POST',
        //     timeout: 8000,
        //     // 传给后端的字段配置
        //     payloadTemplate: {
        //       fields: [
        //         {
        //           key: '存款产品信息',
        //           tableName: 'rules_18',
        //           autoColumns: true,
        //         }
        //       ]
        //     },
        //   },
        //   // 展示后端返回的哪些字段
        //   resultFields: [
        //     { key: '核心系统产品名称', label: '核心系统产品名称', format: 'text' },
        //     { key: '产品基准利率（%）', label: '产品基准利率（%）', format: 'text' },
        //     { key: '利率类型', label: '利率类型', format: 'text' },
        //     { key: '一级分行审批上限', label: '一级分行审批上限', format: 'text' },
        //     { key: '对应审批表述（BP）', label: '对应审批表述（BP）', format: 'text' },
        //     { key: '是否可议价', label: '是否可议价', format: 'badge' },
        //   ],
        // },
        // 示例规则 4 - 真实页面（box_review_form 结构，所有tab）
        {
          id: 'rule-4',
          name: '单位定期存款提示-1',
          // 根据你真实页面的结构调整 conditions
          conditions: {
            logic: 'AND',
            items: [
              {
                type: 'elementExists',
                selector: '.approvalTable .bfe-table__row',  // 核准点提示div存在
              },
              {
                type: 'textContains',
                selector: '.approvalTable .bfe-table__body', //找approval
                value: '修改议价利率'  // 包含“修改议价利率字样”
              }              
            ],
          },
          // 真实页面的表格结构（所有tab）
          table: {
            scopeSelector: '.box_review_form',
            rowSelector: '.bfe-form-item',
            nameSelector: '.bfe-form-item__label',
            descSelector: '.bfe-form-item__content .show-tool-tip .bfe-input__inner',
          },
          // 可选：captureSelectors 抓表格外的零散字段
          captureSelectors: [],
          // 可选： 抓取后只显示这几个字段
          captureDisplayFields:['产品类型','产品子类','存期','基期','议价利率类型','利率数值','定期续存类型'],
          // 抓取值到 Excel 列名的映射（capturedData 中文 name → matchValues 中文 key）
          matchKeysMap: {
            '产品类型': { target: '产品大类', truncate: 4 },
            '产品子类': { target: '产品子类', truncate: 4 },
            '子账户产品类型': { target: '产品大类', truncate: 4 }, //只有7072、7074才叫这个名字
            '子账户产品子类': { target: '产品子类', truncate: 4 },
          },
          // 同名自增后取哪个：1=第 1 个、2=第 2 个、'last'=最后一个；默认 1
          fieldSelectors: {
            '产品类型': { pick: 1 },
            '产品子类': { pick: 1 },
            '子账户产品类型': { pick: 1 },
            '子账户产品子类': { pick: 1 },
          },
          endpoint: {
            url: 'http://localhost:5002/api/panel/query',
            method: 'POST',
            timeout: 8000,
            // 传给后端的字段配置
            payloadTemplate: {
              fields: [
                {
                  key: '存款产品信息',
                  tableName: 'rules_18',
                  autoColumns: true,
                  matchKeys: ['产品大类', '产品子类']
                }
              ]
            },
          },
          // 展示后端返回的哪些字段
          resultFields: [
            { key: '核心系统产品名称', label: '核心系统产品名称', format: 'text' },
            { key: '产品基准利率（%）', label: '产品基准利率（%）', format: 'text' },
            { key: '利率类型', label: '利率类型', format: 'text' },
            { key: '一级分行审批上限', label: '一级分行审批上限', format: 'text' },
            { key: '对应审批表述（BP）', label: '对应审批表述（BP）', format: 'text' },
            { key: '是否可议价', label: '是否可议价', format: 'badge' },
          ],

        },
        // 规则 5 - 利率提示 条件：核准点不触发“修改议价利率”、产品类型、产品子类不为空
        {
          id: 'rule-5',
          name: '单位定期存款提示-2',
          // 根据你真实页面的结构调整 conditions
          conditions: {
            logic: 'AND',
            items: [
              // 没有"修改议价利率"字样
              {
                type: 'textNotContains',
                selector: '.approvalTable .bfe-table__body-wrapper',
                value: '修改议价利率',
              },
              // 产品类型字段不为空
              {
                type: 'tableFieldNotEmpty',
                tableSelector: '.box_review_form', //指定在哪个表格找字段
                fieldName: '产品类型',
              },
              // 产品子类字段不为空
              {
                type: 'tableFieldNotEmpty',
                tableSelector: '.box_review_form',
                fieldName: '产品子类',
              },
            ],
          },
          // 真实页面的表格结构（所有tab）
          table: {
            scopeSelector: '.box_review_form',
            rowSelector: '.bfe-form-item',
            nameSelector: '.bfe-form-item__label',
            descSelector: '.bfe-form-item__content .show-tool-tip .bfe-input__inner',
          },
          // 可选：captureSelectors 抓表格外的零散字段
          captureSelectors: [],
          // 可选： 抓取后只显示这几个字段
          captureDisplayFields:['产品类型','产品子类','存期','基期','议价利率类型','利率数值','定期续存类型'],
          // 抓取值到 Excel 列名的映射（capturedData 中文 name → matchValues 中文 key）
          matchKeysMap: {
            '产品类型': { target: '产品大类', truncate: 4 },
            '产品子类': { target: '产品子类', truncate: 4 },
          },
          // 同名自增后取哪个：1=第 1 个、2=第 2 个、'last'=最后一个；默认 1
          fieldSelectors: {
            '产品类型': { pick: 1 },
            '产品子类': { pick: 1 },
          },
          endpoint: {
            url: 'http://localhost:5002/api/panel/query',
            method: 'POST',
            timeout: 8000,
            // 传给后端的字段配置
            payloadTemplate: {
              fields: [
                {
                  key: '存款产品信息',
                  tableName: 'rules_18',
                  autoColumns: true,
                  matchKeys: ['产品大类', '产品子类']
                }
              ]
            },
          },
          // 展示后端返回的哪些字段
          resultFields: [
            { key: '核心系统产品名称', label: '核心系统产品名称', format: 'text' },
            { key: '产品基准利率（%）', label: '产品基准利率（%）', format: 'text' },
            { key: '利率类型', label: '利率类型', format: 'text' },
            { key: '一级分行审批上限', label: '一级分行审批上限', format: 'text' },
            { key: '对应审批表述（BP）', label: '对应审批表述（BP）', format: 'text' },
            { key: '是否可议价', label: '是否可议价', format: 'badge' },
          ],
        },
        // ========== 示例规则 - 定期续存提示（纯前端规则，不请求后端） ==========
        // frontendOnly: true 时 onConditionMet 直接调用 transform 处理并展示，不发后端请求
        {
          id: 'renewal-check',
          name: '自动续存提示',
          // 触发条件
          conditions: { // 触发修改议价利率核准点时判断
            logic: 'AND',
            items: [
              {
                type: 'elementExists',
                selector: '.approvalTable .bfe-table__row',  // 核准点提示div存在
              },
              {
                type: 'textContains',
                selector: '.approvalTable .bfe-table__body', //找approval
                value: '修改议价利率'  // 包含“修改议价利率字样”
              },
            ],
          },
          // 真实页面的表格结构（所有tab）
          table: {
            scopeSelector: '.box_review_form',
            rowSelector: '.bfe-form-item',
            nameSelector: '.bfe-form-item__label',
            descSelector: '.bfe-form-item__content .show-tool-tip .bfe-input__inner',
          },
          // 抓取后只展示这些字段
          captureDisplayFields: [
            
          ],
          // 纯前端规则：不请求后端接口，仅基于抓取字段做判断
          frontendOnly: true,
          // 处理函数名（ContentCapture 静态方法）：返回"类型化值"（含 format/color），
          // 由 renderField 解包渲染，与后端返回字段同语法；产物只进结果区不进抓取详情区
          transform: 'enrichRenewal',
          // 展示字段
          resultFields: [
            { key: '续存提示', label: '续存提示', format: 'badge' }
          ],
        },     
        // ========== 汇率监控规则（新增：按联机交易码动态映射字段 + 前端计算） ==========
        {
          id: 'rule-forex',
          name: '汇率监控',
          // 触发条件：交易画面存在（具体条件根据实际页面调整）
          conditions: {
            logic: 'AND',
            items: [
              {
                type: 'elementExists',
                selector: '.approvalTable .bfe-table__row',  // 核准点提示div存在
              },
              {
                type: 'textContains',
                selector: '.approvalTable .bfe-table__body', //找approval
                value: '手工汇率'  // 包含“修改议价利率字样”
              },
            ],
          },
          // 复用 rule-4 的 table 配置
          table: {
            scopeSelector: '.box_review_form',
            rowSelector: '.bfe-form-item',
            nameSelector: '.bfe-form-item__label',
            descSelector: '.bfe-form-item__content .show-tool-tip .bfe-input__inner',
          },
          // 字段映射：按联机交易码（businessKeyName）动态选择 captureTable 输出的 key
          // （币别1/币别2/金额1/金额2 由 captureTable 同名自增 + 币别自动识别产出）
          fieldMappings: {
            '57013': {
              manualRate: '转出手工汇率',      // 入口判断字段（captureTable 抓取后的 key）
              outCurrency: '币别1',           // 第 1 个币别 = 转出
              outAmount: '金额1',             // 第 1 个金额 = 转出
              inCurrency: '币别2',            // 第 2 个币别 = 转入
              inAmount: '金额2',              // 第 2 个金额 = 转入
              baseRate: '基准汇率',
              bp: '优惠BP',
            },
            '21076': {
              manualRate: '手工汇率',
              outCurrency: '币别1',
              outAmount: '金额1',
              inCurrency: '币别2',
              inAmount: '金额2',
              baseRate: '基准汇率',
              bp: 'BP',
            },
            '21077': {
              manualRate: '转出手工汇率',
              outCurrency: '',               // 21077 没有转出币种
              outAmount: '',                 // 21077 没有转出金额
              inCurrency: '币别1',           // 21077 只有转入币别
              inAmount: '金额1',             // 21077 只有转入金额
              baseRate: '基准汇率',
              bp: 'BP',
            },

            // 默认兜底（交易码不匹配时使用）
            'default': {
              manualRate: '转入手工汇率',
              outCurrency: '币别1',
              outAmount: '金额1',
              inCurrency: '币别2',
              inAmount: '金额2',
              baseRate: '基准汇率',
              bp: '优惠BP',
            },
          },
          // 特殊币种配置（可扩展）
          specialCurrencies: ['JPY', 'KRW'],
          // 人民币代码（用于判断场景）
          cnyCode: 'CNY',
          // 展示字段（不需要后端接口，纯前端抓取+计算）
          resultFields: [
            { key: 'scenario', label: '场景', format: 'text' },
            { key: 'outCurrency', label: '转出币种', format: 'text' },
            { key: 'outAmount', label: '转出金额', format: 'text' },
            { key: 'inCurrency', label: '转入币种', format: 'text' },
            { key: 'inAmount', label: '转入金额', format: 'text' },
            { key: 'baseRate', label: '基准汇率', format: 'number' },
            { key: 'bp', label: '优惠BP值', format: 'number' },
            { key: 'finalRate', label: '最终汇率', format: 'number' },
          ],
        },

      ],

      // 结果面板配置
      resultPanel: {
        position: 'bottom-right',
        width: 360,
        autoShow: true,
      },
    };

    // 拦截器已搁置：保留文件与方法实现，仅不在构造函数启用。启用方式见 ENABLE_GUIDE.md
    // this.injectAjaxInterceptor();
    
    this.init();
  }

  // 获取当前页面的URL（用于存储显示状态）
  getCurrentUrl() {
    return window.location.origin + window.location.pathname;
  }

  // 检查当前URL是否应该显示浮窗
  async checkUrlVisibility() {
    const url = this.getCurrentUrl();
    return new Promise((resolve) => {
      chrome.storage.local.get(['widgetVisibleUrls'], (result) => {
        const visibleUrls = result.widgetVisibleUrls || {};
        resolve(visibleUrls[url] === true);
      });
    });
  }

  // 保存当前URL的显示状态
  async saveUrlVisibility(isVisible) {
    const url = this.getCurrentUrl();
    return new Promise((resolve) => {
      chrome.storage.local.get(['widgetVisibleUrls'], (result) => {
        const visibleUrls = result.widgetVisibleUrls || {};
        if (isVisible) {
          visibleUrls[url] = true;
        } else {
          delete visibleUrls[url];
        }
        chrome.storage.local.set({ widgetVisibleUrls: visibleUrls }, () => {
          resolve();
        });
      });
    });
  }

  async init() {
    // 存储统计开关状态到 chrome.storage，供 popup 和 stats 使用
    chrome.storage.local.set({ enableStats: this.config.enableStats });

    await this.loadTimerFormat();
    this.createTimerWidget();
    this.createTextIndicatorBulb();
    const shouldShow = await this.checkUrlVisibility();
    if (shouldShow) {
      this.showWidget();
    }
    this.startMonitoring();

    // ========== 新增：初始化结果面板和条件监控 ==========
    this.initResultPanel();
    this.initConditionWatcher();

    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
      if (request.action === 'toggleWidget') {
        this.toggleWidget();
        sendResponse({success: true, isVisible: this.isWidgetVisible});
      } else if (request.action === 'stopMonitoring') {
        this.stopMonitoring();
        sendResponse({success: true});
      } else if (request.action === 'getStatus') {
        sendResponse({
          isMonitoring: this.isMonitoring,
          isWidgetVisible: this.isWidgetVisible,
          elementTimer: this.elementTimer,
          buttonTimer: this.buttonTimer
        });
      } else if (request.action === 'updateTimerFormat') {
        this.timerFormat = request.format || 'seconds';
        this.updateDisplay();
        sendResponse({success: true});
      } else if (request.type === 'backendResponse') {
        const compareResults = request.responseData?.compareResults || [];
        this.updateCompareResults(compareResults);
        return true;
      } else if (request.type === 'watchEndpointResponse') {
        // 新增：处理后端接口返回
        this.handleWatchEndpointResponse(request);
        return true;
      }
    });

    // 监听面板重试事件
    window.addEventListener('panelRetry', (e) => {
      this.handlePanelRetry(e.detail.ruleId);
    });

    // 拦截器事件监听已随拦截器一并搁置，启用方式见 ENABLE_GUIDE.md
    // this.setupAjaxEventListeners();
  }

  // ========== 新增：初始化结果面板 ==========
  initResultPanel() {
    if (!this.config.watchRules || this.config.watchRules.length === 0) {
      return;
    }

    this.resultPanel = new ResultPanel();
    this.resultPanel.init(this.config.resultPanel);
    // 默认隐藏面板，只在条件满足时显示
    this.resultPanel.hide();
  }

  // ========== 新增：初始化条件监控 ==========
  initConditionWatcher() {
    if (!this.config.watchRules || this.config.watchRules.length === 0) {
      return;
    }

    this.conditionWatcher = new ConditionWatcher(
      this.config.watchRules,
      (rule) => this.onConditionMet(rule),      // 条件满足时的回调
      (rule) => this.onConditionLeft(rule)      // 条件从满足变为不满足时的回调
    );
    this.conditionWatcher.start(500);  // 500ms 轮询间隔
  }

  // ========== 新增：条件满足时的处理 ==========
  onConditionMet(rule) {
    console.log('[ElementMonitor] 条件满足，触发规则:', rule.id, rule.name);
    console.log(ContentCapture.captureTable(rule.table))
    // 1. 抓取页面内容：表格解析为主 + captureSelectors 补充表格外字段
    const capturedData = {
      ...ContentCapture.captureTable(rule.table),
      ...ContentCapture.captureElements(rule.captureSelectors),
    };

    // 1.5 前置校验：有效抓取条目为 0 时直接进入 capture-empty 态，不发请求
    // （有效 = 值非 null/undefined，交给开发者排查抓取配置是否失效）
    const hasCaptured = Object.values(capturedData).some(v => v !== undefined && v !== null);
    if (!hasCaptured) {
      this.resultPanel.show();
      this.resultPanel.updateRuleResult(rule.id, {
        rule: rule,
        capturedData: capturedData,
        status: 'capture-empty',
        data: null,
        error: null,
      });
      return;
    }

    // ========== 新增：前端专用规则（frontendOnly） ==========
    // 不请求后端接口，仅基于抓取字段做判断/计算。可选 transform 指定处理函数
    // （ContentCapture 静态方法，如 enrichRenewal），其产物为"类型化值"（含 format/color），
    // 由 renderField 解包渲染，与后端返回字段同语法。产物只进结果区，不进抓取详情区。
    if (rule.frontendOnly) {
      let data = capturedData;
      if (rule.transform) {
        const fn = ContentCapture[rule.transform];
        if (typeof fn === 'function') {
          data = fn(capturedData, rule) || capturedData;
        } else {
          console.warn('[ElementMonitor] transform 函数未找到:', rule.transform);
        }
      }
      this.resultPanel.show();
      this.resultPanel.updateRuleResult(rule.id, {
        rule: rule,
        capturedData: capturedData,  // 抓取详情区只显示原始抓取字段（不含 transform 产物）
        status: 'success',
        data: data,
        error: null,
      });
      return; // 前端规则直接返回，不执行后续后端请求流程
    }

    // ========== 新增：汇率监控规则特有逻辑 ==========
    // 检查是否为汇率规则（有 fieldMappings 配置）
    if (rule.fieldMappings) {
      // 1. 获取联机交易码（从表快照的 businessKeyName 字段）

      const businessKeyName = ContentCapture.captureTable(this.config.infoTable)[this.config.businessKeyName];
      if (!businessKeyName) {
        console.warn('[ElementMonitor] 未获取到联机交易码，使用默认字段映射');
      }

      // 2. 应用字段映射（按交易码动态选择字段名）
      const mappedData = ContentCapture.applyFieldMappings(capturedData, rule.fieldMappings, businessKeyName);

      // 3. 判断转入手工汇率是否为空（入口条件）
      const manualRateField = rule.fieldMappings[businessKeyName]?.manualRate ||
                             rule.fieldMappings['default']?.manualRate;
      const manualRate = mappedData[manualRateField];
      if (!manualRate || manualRate === '' || manualRate === '-') {
        console.log('[ElementMonitor] 转入手工汇率为空，不展示汇率监控');
        return; // 不展示面板
      }

      // 4. 增强汇率数据（解析币种、判断场景、计算最终汇率）
      const enrichedData = ContentCapture.enrichForexData(mappedData, rule, businessKeyName);

      // 5. 直接展示增强后的数据（不发送后端请求，不需要 loading）
      this.resultPanel.show();
      this.resultPanel.updateRuleResult(rule.id, {
        rule: rule,
        capturedData: enrichedData,
        status: 'success',
        data: enrichedData,
        error: null,
      });
      return; // 汇率规则直接返回，不执行后续后端请求流程
    }
    // ========== 汇率逻辑结束 ==========

    // 2. 构建请求体（直接使用 payloadTemplate 构建，不包裹元数据）
    // 支持两种 payloadTemplate 位置：rule.payloadTemplate（新）或 rule.endpoint.payloadTemplate（旧兼容）
    const payloadTemplate = rule.payloadTemplate || rule.endpoint?.payloadTemplate;
    const payload = payloadTemplate
      ? ContentCapture.buildPayload(payloadTemplate, capturedData, rule)
      : {
          ruleId: rule.id,
          ruleName: rule.name,
          capturedAt: Date.now(),
          data: capturedData,
        };

    // 3. 显示面板（条件满足时自动显示）
    this.resultPanel.show();

    // 4. 显示 loading 状态，并传入抓取的数据和规则信息
    this.resultPanel.updateRuleResult(rule.id, {
      rule: rule,
      capturedData: capturedData,  // 传入抓取的数据
      status: 'loading',
      data: null,
      error: null,
    });

    // 5. 发送请求到 background
    chrome.runtime.sendMessage({
      type: 'callWatchEndpoint',
      endpoint: rule.endpoint,
      payload: payload,
      ruleId: rule.id,
    });
  }

  // ========== 新增：条件从满足变为不满足时的处理 ==========
  onConditionLeft(rule) {
    console.log('[ElementMonitor] 条件不再满足，清理数据并隐藏面板:', rule.id, rule.name);

    //清理ruleResult中已离开的规则数据，避免残留显示
    this.resultPanel.ruleResults.delete(rule.id)
    //如果没有别的其他活跃规则，隐藏面板
    if(this.resultPanel.ruleResults.size === 0) {
      // 隐藏面板
      this.resultPanel.hide();
    }else{
      //重新渲染，移除已离开规则的卡片
      this.resultPanel.render();
    }
  }

  // ========== 新增：处理后端接口返回 ==========
  handleWatchEndpointResponse(request) {
    const { ruleId, success, data, error, errorType } = request;

    // 找到对应的规则
    const rule = this.config.watchRules.find(r => r.id === ruleId);
    if (!rule) {
      console.error('[ElementMonitor] 未找到规则:', ruleId);
      return;
    }

    // 面板已隐藏（条件已离开）时静默更新数据、不重新弹出，下次触发直接覆盖
    let status;
    if (success) {
      // data 是否有实际内容（空对象/空数组视为查无结果）
      const hasData = data && (
        (Array.isArray(data) && data.length > 0) ||
        (!Array.isArray(data) && typeof data === 'object' && Object.keys(data).length > 0)
      );
      status = hasData ? 'success' : 'empty';
    } else {
      // 后端返回失败，区分两类：
      //  -含“未找到匹配记录”（查无结果，假故障）+empty
      //  -其余后端返回失败（真故障）+ error-backen
      const isNotFound = error && String(error).includes('未找到匹配记录');
      status = isNotFound ? 'empty':'error-'+(errorType||'backend')
    }

    this.resultPanel.updateRuleResult(ruleId, {
      rule: rule,
      status: status,
      data: data || null,
      error: error || null,
    });
  }

  // ========== 新增：处理面板重试 ==========
  handlePanelRetry(ruleId) {
    const rule = this.config.watchRules.find(r => r.id === ruleId);
    if (!rule) {
      console.error('[ElementMonitor] 重试时未找到规则:', ruleId);
      return;
    }

    // 重新触发条件检测流程
    this.onConditionMet(rule);
  }
  
  /** 关键环节：注入拦截器到页面上下文，拦截器通过 CustomEvent('ajaxResponse') 把匹配到的响应交给本脚本。 */
  injectAjaxInterceptor() {
    if (document.getElementById('ajax-interceptor-script')) {
      return;
    }
    const script = document.createElement('script');
    script.setAttribute('type', 'text/javascript');
    script.setAttribute('src', chrome.runtime.getURL('pageScripts/ajax-interceptor.js'));
    script.id = 'ajax-interceptor-script';
    document.documentElement.appendChild(script);
    script.addEventListener('error', (error) => {
      console.error('[Content] Ajax拦截器脚本加载失败:', error);
    });
  }
  
  /** 关键环节：监听页面拦截器发出的 ajaxResponse，将匹配规则的响应转发到 background → 后端。 */
  setupAjaxEventListeners() {
    window.addEventListener('ajaxResponse', (event) => {
      const responseData = event.detail;
      chrome.runtime.sendMessage({ type: 'forwardResponse', responseData }, (response) => {
        if (chrome.runtime.lastError) {
          console.error('[Content] 转发响应到 background 失败:', chrome.runtime.lastError);
        } else {
          const compareResults = response?.success && response?.data
            ? (response.data.compareResults || [])
            : [];
          this.updateCompareResults(compareResults);
          this.refreshBulbState();
        }
      });
    });
  }

  async loadTimerFormat() {
    return new Promise((resolve) => {
      chrome.storage.local.get(['timerFormat'], (result) => {
        this.timerFormat = result.timerFormat || 'seconds';
        resolve();
      });
    });
  }

  formatTime(milliseconds) {
    const seconds = Math.floor(milliseconds / 1000);
    if (this.timerFormat === 'mmss') {
      const minutes = Math.floor(seconds / 60);
      const remainingSeconds = seconds % 60;
      return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`;
    }
    return `${seconds}`;
  }


  createTimerWidget() {
    const existingWidget = document.getElementById('element-monitor-widget');
    if (existingWidget) existingWidget.remove();

    // 创建计时器弹窗
    this.timerWidget = document.createElement('div');
    this.timerWidget.id = 'element-monitor-widget';
    this.timerWidget.innerHTML = `
      <div class="monitor-header">
        <span class="monitor-title">元素监控器</span>
        <button class="close-btn" id="close-monitor">×</button>
      </div>
      <div class="monitor-content">
        <div class="timer-section">
          <div class="timer-label">元素计时:</div>
          <div class="timer-display" id="element-timer">0</div>
        </div>
        <div class="timer-section">
          <div class="timer-label">按钮计时:</div>
          <div class="timer-display" id="button-timer">0</div>
        </div>
      </div>
    `;

    this.timerWidget.style.position = 'fixed';
    chrome.storage.local.get(['widgetPosition'], (result) => {
      if (result.widgetPosition) {
        this.timerWidget.style.top = `${result.widgetPosition.top}px`;
        this.timerWidget.style.left = `${result.widgetPosition.left}px`;
      } else {
        this.timerWidget.style.top = '20px';
        this.timerWidget.style.left = '20px';
      }
    });
    this.timerWidget.style.display = 'none';
    this.isWidgetVisible = false;

    document.body.appendChild(this.timerWidget);
    document.getElementById('close-monitor').addEventListener('click', () => this.hideWidget());
    this.makeDraggable();
  }

  createTextIndicatorBulb() {
    const existingBulb = document.getElementById('text-indicator-bulb');
    if (existingBulb) existingBulb.remove();

    // 创建灯泡组件
    this.textIndicatorBulb = document.createElement('div');
    this.textIndicatorBulb.id = 'text-indicator-bulb';
    this.textIndicatorBulb.className = 'text-indicator-bulb';
    this.textIndicatorBulb.innerHTML = `
      <div class="bulb-container">
        <div class="bulb-base"></div>
        <div class="bulb-glass">
          <div class="bulb-filament"></div>
        </div>
        <div class="bulb-screw"></div>
      </div>
    `;
    
    // 设置闪烁频率和大小CSS变量
    document.documentElement.style.setProperty('--blink-frequency', `${this.config.blinkFrequency}ms`);
    document.documentElement.style.setProperty('--bulb-size', this.config.bulbSize);
    
    // 初始状态隐藏
    this.textIndicatorBulb.style.display = 'none';
    this.textIndicatorBulb.style.position = 'fixed';
    this.textIndicatorBulb.style.zIndex = '10001';
    
    document.body.appendChild(this.textIndicatorBulb);

    // 从存储恢复位置
    chrome.storage.local.get(['bulbPosition'], (result) => {
      if (result.bulbPosition) {
        this.textIndicatorBulb.style.top = `${result.bulbPosition.top}px`;
        this.textIndicatorBulb.style.left = `${result.bulbPosition.left}px`;
        this.textIndicatorBulb.style.right = 'auto';
      } else {
        // 默认位置：右上角
        this.textIndicatorBulb.style.top = '20px';
        this.textIndicatorBulb.style.right = '20px';
        this.textIndicatorBulb.style.left = 'auto';
      }
    });
    
    // 使灯泡可拖拽
    this.makeBulbDraggable();
  }

  makeBulbDraggable() {
    let isDragging = false;
    let initialX;
    let initialY;
    let xOffset = 0;
    let yOffset = 0;

    const self = this;
    const bulb = this.textIndicatorBulb;

    const initOffset = () => {
      const rect = bulb.getBoundingClientRect();
      xOffset = rect.left;
      yOffset = rect.top;
    };
    initOffset();

    function dragStart(e) {
      initOffset();
      initialX = e.clientX - xOffset;
      initialY = e.clientY - yOffset;

      if (e.target.closest('#text-indicator-bulb')) {
        isDragging = true;
        bulb.style.cursor = 'grabbing';
        e.preventDefault();
      }
    }

    function drag(e) {
      if (isDragging) {
        e.preventDefault();
        const currentX = e.clientX - initialX;
        const currentY = e.clientY - initialY;

        // 边界检测
        const bulbRect = bulb.getBoundingClientRect();
        const maxX = window.innerWidth - bulbRect.width;
        const maxY = window.innerHeight - bulbRect.height;
        
        const boundedX = Math.max(0, Math.min(currentX, maxX));
        const boundedY = Math.max(0, Math.min(currentY, maxY));

        xOffset = boundedX;
        yOffset = boundedY;

        // 使用left和top来定位（清除right属性）
        bulb.style.left = `${boundedX}px`;
        bulb.style.top = `${boundedY}px`;
        bulb.style.right = 'auto';
      }
    }

    function dragEnd(e) {
      if (isDragging) {
        isDragging = false;
        bulb.style.cursor = 'grab';
        
        // 保存当前位置
        chrome.storage.local.set({
          bulbPosition: {
            top: yOffset,
            left: xOffset
          }
        });
      }
    }

    bulb.addEventListener('mousedown', dragStart);
    document.addEventListener('mousemove', drag);
    document.addEventListener('mouseup', dragEnd);

    // 设置鼠标样式
    bulb.style.cursor = 'grab';
  }

  makeDraggable() {
    const header = this.timerWidget.querySelector('.monitor-header');
    let isDragging = false;
    let initialX;
    let initialY;
    let xOffset = 0;
    let yOffset = 0;

    const self = this;

    // 初始化偏移量：从当前widget位置或存储的位置获取
    const initOffset = () => {
      const rect = self.timerWidget.getBoundingClientRect();
      xOffset = rect.left;
      yOffset = rect.top;
    };

    // 初始化偏移量
    initOffset();

    function dragStart(e) {
      // 避免拖拽关闭按钮
      if (e.target.classList.contains('close-btn')) {
        return;
      }
      
      // 重新获取当前偏移量，确保从正确位置开始拖拽
      initOffset();
      initialX = e.clientX - xOffset;
      initialY = e.clientY - yOffset;

      if (e.target === header || header.contains(e.target)) {
        isDragging = true;
        header.style.cursor = 'grabbing';
        e.preventDefault();
      }
    }

    function drag(e) {
      if (isDragging) {
        e.preventDefault();
        const currentX = e.clientX - initialX;
        const currentY = e.clientY - initialY;

        // 边界检测，防止拖拽到屏幕外
        const widgetRect = self.timerWidget.getBoundingClientRect();
        const maxX = window.innerWidth - widgetRect.width;
        const maxY = window.innerHeight - widgetRect.height;
        
        const boundedX = Math.max(0, Math.min(currentX, maxX));
        const boundedY = Math.max(0, Math.min(currentY, maxY));

        xOffset = boundedX;
        yOffset = boundedY;

        // 使用left和top来定位
        self.timerWidget.style.left = `${boundedX}px`;
        self.timerWidget.style.top = `${boundedY}px`;
      }
    }

    function dragEnd(e) {
      if (isDragging) {
        isDragging = false;
        header.style.cursor = 'grab';
        
        // 保存当前位置
        chrome.storage.local.set({
          widgetPosition: {
            top: yOffset,
            left: xOffset
          }
        });
      }
    }

    header.addEventListener('mousedown', dragStart);
    document.addEventListener('mousemove', drag);
    document.addEventListener('mouseup', dragEnd);

    // 设置鼠标样式
    header.style.cursor = 'grab';
  }

  startMonitoring() {
    this.isMonitoring = true;
    this.startElementMonitoring();
    this.startButtonMonitoring();
    this.startTextCheckMonitoring();
    this.startAvgRefresh();
    this.refreshBulbState();
  }

  async toggleWidget() {
    if (this.isWidgetVisible) {
      await this.hideWidget();
    } else {
      await this.showWidget();
    }
  }

  async showWidget() {
    this.timerWidget.style.display = 'block';
    this.isWidgetVisible = true;
    // 保存当前URL的显示状态
    await this.saveUrlVisibility(true);
  }

  async hideWidget() {
    this.timerWidget.style.display = 'none';
    this.isWidgetVisible = false;
    // 清除当前URL的显示状态
    await this.saveUrlVisibility(false);
  }

  stopMonitoring() {
    // 归零前先把在途计时记为样本（用户主动中止也保留部分时长）
    if (this.elementTimer > 0) this.recordSample('element', this.elementTimer);
    if (this.buttonTimer > 0) this.recordSample('button', this.buttonTimer);
    this.isMonitoring = false;
    if (this.elementInterval) { clearInterval(this.elementInterval); this.elementInterval = null; }
    if (this.buttonInterval) { clearInterval(this.buttonInterval); this.buttonInterval = null; }
    if (this.textCheckInterval) { clearInterval(this.textCheckInterval); this.textCheckInterval = null; }
    if (this.avgRefreshInterval) { clearInterval(this.avgRefreshInterval); this.avgRefreshInterval = null; }
    this.elementTimer = 0;
    this.buttonTimer = 0;
    this.lastTextCheckMatches = [];
    this.lastCompareResultMatches = [];
    this.refreshBulbState();
    this.updateDisplay();
  }

  startTextCheckMonitoring() {
    if (!this.config.textCheckConfig || this.config.textCheckConfig.length === 0) {
      return; // 如果没有配置，不启动监控
    }

    this.textCheckInterval = setInterval(() => {
      this.checkAllTextElements();
    }, this.config.monitorInterval);
    
    // 立即执行一次检查
    this.checkAllTextElements();
  }

  checkAllTextElements() {
    if (!this.config.textCheckConfig || this.config.textCheckConfig.length === 0) {
      this.lastTextCheckMatches = [];
      return;
    }

    // 收集所有匹配的文本
    const allMatchedTexts = [];

    this.config.textCheckConfig.forEach((config) => {
      const elements = document.querySelectorAll(config.selector);
      
      if (elements.length === 0) {
        return; // 元素不存在，跳过
      }

      // 检查第一个匹配的元素（如果选择器匹配多个，取第一个）
      const element = elements[0];

      // 检查元素是否包含配置的任一文本
      if (config.texts && Array.isArray(config.texts)) {
        config.texts.forEach(text => {
          if (element.textContent && element.textContent.includes(text)) {
            // 避免重复添加相同的文本
            if (!allMatchedTexts.includes(text)) {
              allMatchedTexts.push(text);
            }
          }
        });
      }
    });

    this.lastTextCheckMatches = allMatchedTexts;
  }

  /**
   * 统一刷新灯泡：元素不存在则隐藏；元素存在且（文字检测 OR 比对结果）有匹配则显示，title 为多行合并。
   */
  refreshBulbState() {
    if (!this.textIndicatorBulb) return;
    const monitoredElement = document.querySelector(this.config.targetSelector);
    if (!monitoredElement) {
      this.textIndicatorBulb.style.display = 'none';
      this.textIndicatorBulb.classList.remove('blinking-red');
      this.textIndicatorBulb.title = '';
      this._lastBulbShown = false;
      return;
    }
    const textParts = this.lastTextCheckMatches || [];
    const compareParts = this.lastCompareResultMatches || [];
    const hasContent = textParts.length > 0 || compareParts.length > 0;
    if (!hasContent) {
      this.textIndicatorBulb.style.display = 'none';
      this.textIndicatorBulb.classList.remove('blinking-red');
      this.textIndicatorBulb.title = '';
      this._lastBulbShown = false;
      return;
    }
    const allLines = [...textParts, ...compareParts];
    const tooltipText = allLines.join('\n');
    this.textIndicatorBulb.style.display = 'block';
    this.textIndicatorBulb.classList.add('blinking-red');
    this.textIndicatorBulb.title = tooltipText;
    if (!this._lastBulbShown) {
      this._lastBulbShown = true;
    }
  }

  /**
   * 在 targetSelector 子树内定位业务 key：遍历 infoTable 的每一行，
   * 找到 name === businessKeyName 的行，取其 desc 文本缓存到 lastBusinessTitle。
   * 抓不到时回退到 URL pathname；窗口内短暂匹配不上时保留上一次缓存值。
   */
  refreshBusinessTitle(scopeElement) {
    const cfg = this.config.infoTable;
    const targetName = this.config.businessKeyName;
    if (scopeElement && cfg && cfg.scopeSelector && targetName) {
      const tableEl = scopeElement.querySelector(cfg.scopeSelector);
      if (tableEl) {
        const rows = tableEl.querySelectorAll(cfg.rowSelector);
        for (const row of rows) {
          const nameEl = row.querySelector(cfg.nameSelector);
          const nameText = nameEl && nameEl.textContent ? nameEl.textContent.replace(/\s+/g, ' ').trim() : '';
          if (nameText === targetName) {
            const descEl = row.querySelector(cfg.descSelector);
            const descText = descEl && descEl.textContent ? descEl.textContent.replace(/\s+/g, ' ').trim() : '';
            if (descText) {
              this.lastBusinessTitle = descText;
              return;
            }
          }
        }
      }
    }
    // 没匹配到：若之前也没缓存过，回退到 URL pathname；否则保留上一次缓存值
    if (!this.lastBusinessTitle) {
      this.lastBusinessTitle = window.location.pathname || 'unknown';
    }
  }

  /** 把一条计时样本发给 background 写入 IndexedDB。duration 保持原值（含 2000ms 初始偏移）。 */
  recordSample(type, duration) {
    // 统计开关控制：关闭时不记录样本
    if (!this.config.enableStats) return;

    // element 样本携带表快照，button 样本不携带（每次提交可能变化，窗口关闭时表是最终态）
    const tableSnapshot = (type === 'element' && this.lastTableSnapshot) ? this.lastTableSnapshot : null;
    const sample = {
      business: this.lastBusinessTitle || (window.location.pathname || 'unknown'),
      type,
      duration,
      ts: Date.now(),
      tableSnapshot: tableSnapshot, // Phase 2 填充：element 样本带表快照，button 样本为 null
    };
    chrome.runtime.sendMessage({ type: 'addSample', sample }, (response) => {
      if (chrome.runtime.lastError || !response || !response.success) {
        console.error('[Content] 样本写入失败:', chrome.runtime.lastError || response);
      }
    });
  }

  /** 每 5 秒拉一次当前业务的平均值，刷新浮窗「平均 Xs」显示。改为查全局平均值，不依赖窗口状态。 */
  startAvgRefresh() {
    if (this.avgRefreshInterval) clearInterval(this.avgRefreshInterval);
    this.refreshAverages();
    this.avgRefreshInterval = setInterval(() => this.refreshAverages(), 5000);
  }

  refreshAverages() {
    // 统计开关控制：关闭时不刷新平均值
    if (!this.config.enableStats) return;
    if (!this.isWidgetVisible) return;
    // 浮窗显示今日平均：传递 timeRange: 'today'
    chrome.runtime.sendMessage({ type: 'queryAllAvg', timeRange: 'today' }, (response) => {
      if (chrome.runtime.lastError || !response || !response.success) return;
      const allAvgs = response.data || [];

      // 计算全局平均（作为找不到当前业务时的 fallback）
      const globalElAvg = allAvgs.reduce((sum, a) => sum + (a.elementAvg || 0) * a.elementCount, 0) / (allAvgs.reduce((sum, a) => sum + a.elementCount, 0) || 1);
      const globalBtnAvg = allAvgs.reduce((sum, a) => sum + (a.buttonAvg || 0) * a.buttonCount, 0) / (allAvgs.reduce((sum, a) => sum + a.buttonCount, 0) || 1);

      // 平均值已移至 popup 显示，浮窗不再刷新平均值
    });
  }

  /**
   * 解析业务信息表，返回所有行的 {nameText: descText, ...} 对象。
   * Phase 2 用：窗口关闭时把整表快照存进 element 样本的 tableSnapshot 字段。
   */
  parseTable(tableEl) {
    const cfg = this.config.infoTable;
    if (!tableEl || !cfg) return null;
    const rows = tableEl.querySelectorAll(cfg.rowSelector);
    const snapshot = {};
    rows.forEach(row => {
      const nameEl = row.querySelector(cfg.nameSelector);
      const descEl = row.querySelector(cfg.descSelector);
      const name = nameEl && nameEl.textContent ? nameEl.textContent.replace(/[:：]/g, '').replace(/\s+/g, ' ').trim() : '';
      const desc = descEl && descEl.textContent ? descEl.textContent.replace(/\s+/g, ' ').trim() : '';
      if (name) snapshot[name] = desc; // 重复 name 时后者覆盖前者
    });
    return Object.keys(snapshot).length > 0 ? snapshot : null;
  }

  startElementMonitoring() {
    const interval = typeof this.config.monitorInterval === 'number' && !isNaN(this.config.monitorInterval) && this.config.monitorInterval > 0
      ? this.config.monitorInterval 
      : 10; // 默认值
    
    this.elementInterval = setInterval(() => {
      const element = document.querySelector(this.config.targetSelector);
      const elementExists = element !== null;

      if (elementExists) {
        // 窗口打开期间持续刷新业务 title（业务 key 缓存，关闭时用最后值）
        this.refreshBusinessTitle(element);
        // 持续缓存表快照（窗口关闭时 element 样本会携带）
        this.lastTableSnapshot = this.parseTable(element);
        // 确保 elementTimer 是数字类型
        if (typeof this.elementTimer !== 'number' || isNaN(this.elementTimer)) {
          this.elementTimer = 0;
        }
        if (this.elementTimer === 0) {
          this.elementTimer = 2000;
        } else {
          this.elementTimer += interval;
        }
      } else {
        // 边沿：元素消失，把累计时长记为一条 element 样本（保持原值，含 2000ms 初始偏移）
        if (this.elementTimer > 0) this.recordSample('element', this.elementTimer);
        this.elementTimer = 0;
      }

      this.refreshBulbState();
      this.updateElementTimer();
    }, interval);
  }

  startButtonMonitoring() {
    const interval = typeof this.config.monitorInterval === 'number' && !isNaN(this.config.monitorInterval) && this.config.monitorInterval > 0
      ? this.config.monitorInterval
      : 10; // 默认值

    this.buttonInterval = setInterval(() => {
      const button = document.querySelector(this.config.buttonSelector);

      if (button) {
        const isUnclickable = button.disabled || button.classList.contains('disabled');

        if (isUnclickable) {
          if (typeof this.buttonTimer !== 'number' || isNaN(this.buttonTimer)) {
            this.buttonTimer = 0;
          }
          if (this.buttonTimer === 0) {
            this.buttonTimer = 2000;
          } else {
            this.buttonTimer += interval;
          }
        } else {
          // 边沿：按钮恢复可点击，记一条 button 样本
          if (this.buttonTimer > 0) this.recordSample('button', this.buttonTimer);
          this.buttonTimer = 0;
        }
      } else {
        // 边沿：按钮元素消失（通常窗口关闭连带），记一条 button 样本
        if (this.buttonTimer > 0) this.recordSample('button', this.buttonTimer);
        this.buttonTimer = 0;
      }

      this.updateButtonTimer();
    }, interval);
  }

  updateElementTimer() {
    if (typeof this.elementTimer !== 'number' || isNaN(this.elementTimer)) {
      console.warn('[Content Script] ⚠️ elementTimer 不是有效数字，重置为 0:', this.elementTimer);
      this.elementTimer = 0;
    }
    
    const seconds = Math.floor(this.elementTimer / 1000);
    const timeString = this.formatTime(this.elementTimer);
    if (this.isWidgetVisible) {
      const elementTimerEl = document.getElementById('element-timer');
      if (elementTimerEl) {
        elementTimerEl.textContent = timeString;
        this.updateTimerColor('element-timer', seconds);
      }
    }
  }

  updateButtonTimer() {
    if (typeof this.buttonTimer !== 'number' || isNaN(this.buttonTimer)) {
      console.warn('[Content Script] ⚠️ buttonTimer 不是有效数字，重置为 0:', this.buttonTimer);
      this.buttonTimer = 0;
    }
    
    const seconds = Math.floor(this.buttonTimer / 1000);
    const timeString = this.formatTime(this.buttonTimer);
    if (this.isWidgetVisible) {
      const buttonTimerEl = document.getElementById('button-timer');
      if (buttonTimerEl) {
        buttonTimerEl.textContent = timeString;
        this.updateTimerColor('button-timer', seconds);
      }
    }
  }

  updateTimerColor(timerId, seconds) {
    const timerElement = document.getElementById(timerId);
    
    if (seconds >= this.config.dangerTime) {
      timerElement.className = 'timer-display timer-danger';
    } else if (seconds >= this.config.warningTime) {
      timerElement.className = 'timer-display timer-warning';
    } else {
      timerElement.className = 'timer-display timer-normal';
    }
  }

  updateDisplay() {
    this.updateElementTimer();
    this.updateButtonTimer();
  }
  
  /** 解析比对结果、更新 lastCompareResultMatches；若浮窗可见则更新浮窗内比对结果区域。 */
  updateCompareResults(compareResults) {
    // 停止监控后忽略后端响应，避免灯泡/浮窗在 stop 之后仍被刷新。
    if (!this.isMonitoring) {
      return;
    }
    const matchedTexts = [];
    compareResults.forEach((result) => {
      if (result.matched) matchedTexts.push(result.resultName);
    });
    this.lastCompareResultMatches = matchedTexts;

    if (this.timerWidget && this.isWidgetVisible) {
      let compareSection = this.timerWidget.querySelector('.compare-results-section');
      if (!compareSection) {
        compareSection = document.createElement('div');
        compareSection.className = 'compare-results-section';
        compareSection.innerHTML = `
          <div class="compare-results-header">请求响应</div>
          <div class="compare-results-content" id="compare-results-content"></div>
        `;
        this.timerWidget.querySelector('.monitor-content').appendChild(compareSection);
      }
      
      const contentEl = compareSection.querySelector('#compare-results-content');
      if (contentEl) {
        contentEl.innerHTML = '';
        compareResults.forEach((result) => {
          const resultItem = document.createElement('div');
          resultItem.className = 'compare-result-item';
          const icon = result.matched ? '✅' : '❌';
          const statusClass = result.matched ? 'matched' : 'not-matched';
          const statusText = result.matched ? '是' : '否';
          
          resultItem.innerHTML = `
            <span class="compare-result-name">${result.resultName}:</span>
            <span class="compare-result-status ${statusClass}">${icon} ${statusText}</span>
          `;
          contentEl.appendChild(resultItem);
        });
      }
    }
  }
}

// 初始化监控器
const monitor = new ElementMonitor();
