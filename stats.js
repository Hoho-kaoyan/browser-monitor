/**
 * Stats Page Script - 统计页面脚本
 *
 * 功能:
 * 1. 从 IndexedDB 读取所有样本数据
 * 2. 展示样本列表（时间、业务、类型、时长、表快照）
 * 3. 支持按业务和时间范围筛选
 * 4. 支持导出 JSON 和 CSV
 * 5. Phase 4: 纯 SVG 柱状图展示各业务平均处理时长
 */

const SAMPLE_DB_NAME = 'monitor-db';
const SAMPLE_DB_VERSION = 1;
const SAMPLE_STORE = 'samples';

let allSamples = [];
let filteredSamples = [];
let currentPage = 1;
let pageSize = 20;

/**
 * 打开 IndexedDB
 */
function getSampleDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SAMPLE_DB_NAME, SAMPLE_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SAMPLE_STORE)) {
        const store = db.createObjectStore(SAMPLE_STORE, { keyPath: 'id', autoIncrement: true });
        store.createIndex('business', 'business', { unique: false });
        store.createIndex('type', 'type', { unique: false });
        store.createIndex('ts', 'ts', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * 获取所有样本
 */
async function getAllSamples() {
  const db = await getSampleDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SAMPLE_STORE, 'readonly');
    const req = tx.objectStore(SAMPLE_STORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

/**
 * 格式化时间戳
 */
function formatTimestamp(ts) {
  const date = new Date(ts);
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  });
}

/**
 * 格式化时长
 */
function formatDuration(ms) {
  const seconds = Math.floor(ms / 1000);
  return `${seconds}秒`;
}

/**
 * 渲染样本列表（分页）
 */
function renderSamples(samples) {
  const tbody = document.getElementById('samplesBody');

  if (samples.length === 0) {
    tbody.innerHTML = '<tr class="no-data"><td colspan="5">暂无数据</td></tr>';
    document.getElementById('samplesCount').textContent = '共 0 条记录';
    renderPagination(0);
    return;
  }

  // 计算分页
  const totalPages = Math.ceil(samples.length / pageSize);
  if (currentPage > totalPages) currentPage = totalPages;
  if (currentPage < 1) currentPage = 1;

  const startIndex = (currentPage - 1) * pageSize;
  const endIndex = startIndex + pageSize;
  const pageSamples = samples.slice(startIndex, endIndex);

  // 渲染当前页数据
  tbody.innerHTML = pageSamples.map(sample => `
    <tr data-business="${sample.business}" data-type="${sample.type}">
      <td>${formatTimestamp(sample.ts)}</td>
      <td>${sample.business || '未知'}</td>
      <td>${sample.type === 'element' ? '元素' : '按钮'}</td>
      <td>${formatDuration(sample.duration)}</td>
      <td class="snapshot-cell">
        ${sample.tableSnapshot ? formatSnapshot(sample.tableSnapshot) : '-'}
      </td>
    </tr>
  `).join('');

  // 更新样本数量显示
  document.getElementById('samplesCount').textContent = `共 ${samples.length} 条记录，第 ${currentPage}/${totalPages} 页`;

  // 渲染分页控件
  renderPagination(totalPages);
}

/**
 * 渲染分页控件
 */
function renderPagination(totalPages) {
  const pagination = document.getElementById('pagination');
  const prevBtn = document.getElementById('prevPageBtn');
  const nextBtn = document.getElementById('nextPageBtn');
  const pageNumbers = document.getElementById('pageNumbers');

  if (totalPages <= 1) {
    pagination.style.display = 'none';
    return;
  }

  pagination.style.display = 'flex';

  // 更新按钮状态
  prevBtn.disabled = currentPage === 1;
  nextBtn.disabled = currentPage === totalPages;

  // 生成页码
  let pagesHtml = '';
  const maxVisiblePages = 5;

  if (totalPages <= maxVisiblePages) {
    // 总页数少，显示全部
    for (let i = 1; i <= totalPages; i++) {
      pagesHtml += `<button class="page-number ${i === currentPage ? 'active' : ''}" data-page="${i}">${i}</button>`;
    }
  } else {
    // 总页数多，显示部分
    let startPage = Math.max(1, currentPage - 2);
    let endPage = Math.min(totalPages, currentPage + 2);

    if (startPage > 1) {
      pagesHtml += `<button class="page-number" data-page="1">1</button>`;
      if (startPage > 2) pagesHtml += `<span class="page-ellipsis">...</span>`;
    }

    for (let i = startPage; i <= endPage; i++) {
      pagesHtml += `<button class="page-number ${i === currentPage ? 'active' : ''}" data-page="${i}">${i}</button>`;
    }

    if (endPage < totalPages) {
      if (endPage < totalPages - 1) pagesHtml += `<span class="page-ellipsis">...</span>`;
      pagesHtml += `<button class="page-number" data-page="${totalPages}">${totalPages}</button>`;
    }
  }

  pageNumbers.innerHTML = pagesHtml;
}

/**
 * 切换到指定页
 */
function goToPage(page) {
  currentPage = page;
  renderSamples(filteredSamples);
}

/**
 * 切换每页大小
 */
function changePageSize(newSize) {
  pageSize = newSize;
  currentPage = 1; // 重置到第一页
  renderSamples(filteredSamples);
}

/**
 * 格式化表快照
 * snapshot 格式: { name: desc } 对象
 */
function formatSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return '-';
  const entries = Object.entries(snapshot);
  if (entries.length === 0) return '-';
  return entries.map(([key, value]) => `
    <div class="snapshot-row">
      <span class="snapshot-key">${key || ''}</span>
      <span class="snapshot-value">${value || ''}</span>
    </div>
  `).join('');
}

/**
 * 应用筛选条件
 */
function applyFilters() {
  // 筛选条件改变时重置到第一页
  currentPage = 1;
  const businessFilter = document.getElementById('businessFilter').value;
  const timeRange = document.getElementById('timeRange').value;

  filteredSamples = allSamples.filter(sample => {
    // 业务筛选
    if (businessFilter && sample.business !== businessFilter) {
      return false;
    }

    // 时间范围筛选
    if (timeRange) {
      const now = Date.now();
      const oneDay = 24 * 60 * 60 * 1000;
      const oneWeek = 7 * oneDay;

      if (timeRange === '1d' && now - sample.ts > oneDay) {
        return false;
      }
      if (timeRange === '1w' && now - sample.ts > oneWeek) {
        return false;
      }
    }

    return true;
  });

  renderSamples(filteredSamples);

  // 更新 dashboard（显示筛选后的统计）
  const dashboardStats = calculateDashboardStats(filteredSamples);
  renderDashboard(dashboardStats);

  // 更新趋势图（基于筛选后的数据）
  const trendData = calculateTrendData(filteredSamples);
  renderTrendChart(trendData);

  // 更新异常检测（基于筛选后的数据）
  const anomalies = detectAnomalies(filteredSamples);
  renderAnomalyTable(anomalies);
}

/**
 * 填充业务筛选下拉框
 */
function populateBusinessFilter() {
  const businesses = [...new Set(allSamples.map(s => s.business).filter(Boolean))].sort();
  const select = document.getElementById('businessFilter');

  // 保留"全部"选项
  select.innerHTML = '<option value="">全部</option>';

  businesses.forEach(business => {
    const option = document.createElement('option');
    option.value = business;
    option.textContent = business;
    select.appendChild(option);
  });
}

/**
 * 导出 JSON
 */
function exportJson() {
  const data = filteredSamples.length > 0 ? filteredSamples : allSamples;
  const json = JSON.stringify(data, null, 2);
  downloadFile(json, 'monitor-stats.json', 'application/json');
}

/**
 * 导出 CSV
 */
function exportCsv() {
  const data = filteredSamples.length > 0 ? filteredSamples : allSamples;

  const headers = ['时间', '业务', '类型', '时长(ms)', '时长(秒)', '表快照'];
  const rows = data.map(sample => [
    formatTimestamp(sample.ts),
    sample.business || '',
    sample.type === 'element' ? '元素' : '按钮',
    sample.duration,
    Math.floor(sample.duration / 1000),
    sample.tableSnapshot ? JSON.stringify(sample.tableSnapshot) : ''
  ]);

  const csvContent = [
    headers.join(','),
    ...rows.map(row => row.map(cell => `"${cell}"`).join(','))
  ].join('\n');

  downloadFile(csvContent, 'monitor-stats.csv', 'text/csv');
}

/**
 * 下载文件
 */
function downloadFile(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * 导入 JSON 数据
 */
function importJson() {
  const fileInput = document.getElementById('importFileInput');
  fileInput.click();
}

/**
 * 处理导入文件选择
 */
async function handleImportFile(event) {
  const file = event.target.files[0];
  if (!file) return;

  try {
    const text = await file.text();
    const data = JSON.parse(text);

    // 验证数据格式
    if (!Array.isArray(data)) {
      throw new Error('导入数据格式错误：应为数组');
    }

    // 验证每个样本的必需字段
    for (const sample of data) {
      if (!sample.business || !sample.type || typeof sample.duration !== 'number' || !sample.ts) {
        throw new Error('导入数据缺少必需字段：business, type, duration, ts');
      }
    }

    // 清空旧数据
    const db = await getSampleDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(SAMPLE_STORE, 'readwrite');
      const store = tx.objectStore(SAMPLE_STORE);
      const req = store.clear();
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });

    // 导入新数据
    await new Promise((resolve, reject) => {
      const tx = db.transaction(SAMPLE_STORE, 'readwrite');
      const store = tx.objectStore(SAMPLE_STORE);
      data.forEach(sample => {
        store.add(sample);
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    // 刷新显示
    allSamples = await getAllSamples();
    filteredSamples = [...allSamples];

    const dashboardStats = calculateDashboardStats(allSamples);
    renderDashboard(dashboardStats);

    populateBusinessFilter();
    renderSamples(filteredSamples);

    // 显示成功消息
    alert(`导入成功！共导入 ${data.length} 条数据`);

  } catch (error) {
    console.error('导入失败:', error);
    alert(`导入失败: ${error.message}`);
  }

  // 清空文件输入
  event.target.value = '';
}

/**
 * Phase 4: 聚合样本数据，按业务计算平均时长
 */
function aggregateSamples(samples) {
  const map = new Map();
  for (const s of samples) {
    let entry = map.get(s.business);
    if (!entry) {
      entry = { business: s.business, elementSum: 0, elementCount: 0, buttonSum: 0, buttonCount: 0 };
      map.set(s.business, entry);
    }
    if (s.type === 'element') {
      entry.elementSum += s.duration;
      entry.elementCount++;
    } else if (s.type === 'button') {
      entry.buttonSum += s.duration;
      entry.buttonCount++;
    }
  }
  return Array.from(map.values()).map((e) => ({
    business: e.business,
    elementAvg: e.elementCount ? e.elementSum / e.elementCount : null,
    buttonAvg: e.buttonCount ? e.buttonSum / e.buttonCount : null,
    elementCount: e.elementCount,
    buttonCount: e.buttonCount,
  }));
}

/**
 * 计算 Dashboard 全局统计数据
 */
function calculateDashboardStats(samples) {
  if (!samples || samples.length === 0) {
    return {
      elementCount: 0,
      buttonCount: 0,
      elementAvg: null,
      buttonAvg: null,
      todayElementCount: 0,
      todayButtonCount: 0,
      todayElementAvg: null,
      todayButtonAvg: null,
    };
  }

  // 全局样本数
  const elementSamples = samples.filter(s => s.type === 'element');
  const buttonSamples = samples.filter(s => s.type === 'button');
  const elementCount = elementSamples.length;
  const buttonCount = buttonSamples.length;

  // 全局平均
  const elementAvg = elementSamples.length > 0
    ? elementSamples.reduce((sum, s) => sum + s.duration, 0) / elementSamples.length
    : null;
  const buttonAvg = buttonSamples.length > 0
    ? buttonSamples.reduce((sum, s) => sum + s.duration, 0) / buttonSamples.length
    : null;

  // 今日数据
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayStart = today.getTime();
  const todaySamplesData = samples.filter(s => s.ts >= todayStart);
  const todayElementSamples = todaySamplesData.filter(s => s.type === 'element');
  const todayButtonSamples = todaySamplesData.filter(s => s.type === 'button');
  const todayElementCount = todayElementSamples.length;
  const todayButtonCount = todayButtonSamples.length;
  const todayElementAvg = todayElementSamples.length > 0
    ? todayElementSamples.reduce((sum, s) => sum + s.duration, 0) / todayElementSamples.length
    : null;
  const todayButtonAvg = todayButtonSamples.length > 0
    ? todayButtonSamples.reduce((sum, s) => sum + s.duration, 0) / todayButtonSamples.length
    : null;

  return {
    elementCount,
    buttonCount,
    elementAvg,
    buttonAvg,
    todayElementCount,
    todayButtonCount,
    todayElementAvg,
    todayButtonAvg,
  };
}

/**
 * 渲染 Dashboard 统计卡片
 */
function renderDashboard(stats) {
  const formatAvg = (ms) => ms !== null ? `${Math.round(ms / 1000)}秒` : '-';

  // 元素统计
  document.getElementById('elementCount').textContent = stats.elementCount;
  document.getElementById('elementAvg').textContent = formatAvg(stats.elementAvg);

  // 按钮统计
  document.getElementById('buttonCount').textContent = stats.buttonCount;
  document.getElementById('buttonAvg').textContent = formatAvg(stats.buttonAvg);

  // 今日元素统计
  document.getElementById('todayElementCount').textContent = stats.todayElementCount;
  document.getElementById('todayElementAvg').textContent = formatAvg(stats.todayElementAvg);

  // 今日按钮统计
  document.getElementById('todayButtonCount').textContent = stats.todayButtonCount;
  document.getElementById('todayButtonAvg').textContent = formatAvg(stats.todayButtonAvg);
}

/**
 * 计算时间趋势数据（最近 7 天）
 */
function calculateTrendData(samples) {
  const days = [];
  const today = new Date();
  today.setHours(23, 59, 59, 999);

  for (let i = 6; i >= 0; i--) {
    const date = new Date(today);
    date.setDate(date.getDate() - i);
    date.setHours(0, 0, 0, 0);
    const dayStart = date.getTime();
    date.setHours(23, 59, 59, 999);
    const dayEnd = date.getTime();

    const daySamples = samples.filter(s => s.ts >= dayStart && s.ts <= dayEnd);
    const elementSamples = daySamples.filter(s => s.type === 'element');
    const buttonSamples = daySamples.filter(s => s.type === 'button');

    const elementAvg = elementSamples.length > 0
      ? elementSamples.reduce((sum, s) => sum + s.duration, 0) / elementSamples.length
      : null;
    const buttonAvg = buttonSamples.length > 0
      ? buttonSamples.reduce((sum, s) => sum + s.duration, 0) / buttonSamples.length
      : null;

    days.push({
      date: dayStart,
      dateLabel: date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }),
      elementAvg,
      buttonAvg,
      elementCount: elementSamples.length,
      buttonCount: buttonSamples.length,
    });
  }

  return days;
}

/**
 * 渲染时间趋势折线图
 */
function renderTrendChart(trendData) {
  const container = document.getElementById('trendChartContainer');
  if (!container) return;

  if (trendData.length === 0) {
    container.innerHTML = '<div class="chart-empty">暂无数据</div>';
    return;
  }

  // SVG 配置
  const svgWidth = 700;
  const svgHeight = 300;
  const padding = { top: 40, right: 30, bottom: 50, left: 50 };
  const chartWidth = svgWidth - padding.left - padding.right;
  const chartHeight = svgHeight - padding.top - padding.bottom;

  // 计算最大值
  let maxAvg = 0;
  trendData.forEach(d => {
    if (d.elementAvg && d.elementAvg > maxAvg) maxAvg = d.elementAvg;
    if (d.buttonAvg && d.buttonAvg > maxAvg) maxAvg = d.buttonAvg;
  });
  if (maxAvg === 0) maxAvg = 1;

  // Y 轴刻度
  const yTicks = 5;
  const yMaxSeconds = Math.ceil(maxAvg / 1000 / yTicks) * yTicks;
  const yMax = yMaxSeconds * 1000;

  // X 轴刻度
  const xStep = chartWidth / (trendData.length - 1);

  // 生成 Y 轴刻度线
  let yAxisHtml = '';
  for (let i = 0; i <= yTicks; i++) {
    const value = (yMax / yTicks) * i;
    const y = padding.top + chartHeight - (value / yMax) * chartHeight;
    const secondsLabel = Math.round(value / 1000);

    yAxisHtml += `
      <g class="grid-line">
        <line x1="${padding.left}" y1="${y}" x2="${svgWidth - padding.right}" y2="${y}" stroke="#e9ecef" stroke-dasharray="4"/>
        <text x="${padding.left - 10}" y="${y + 4}" text-anchor="end" class="axis-label">${secondsLabel}s</text>
      </g>
    `;
  }

  // 生成折线
  const elementPoints = trendData.map((d, i) => {
    if (d.elementAvg === null) return null;
    const x = padding.left + i * xStep;
    const y = padding.top + chartHeight - (d.elementAvg / yMax) * chartHeight;
    return `${x},${y}`;
  }).filter(p => p !== null).join(' ');

  const buttonPoints = trendData.map((d, i) => {
    if (d.buttonAvg === null) return null;
    const x = padding.left + i * xStep;
    const y = padding.top + chartHeight - (d.buttonAvg / yMax) * chartHeight;
    return `${x},${y}`;
  }).filter(p => p !== null).join(' ');

  // 生成数据点和 X 轴标签
  let pointsHtml = '';
  let xAxisHtml = '';

  trendData.forEach((d, i) => {
    const x = padding.left + i * xStep;

    // X 轴标签
    xAxisHtml += `
      <text x="${x}" y="${svgHeight - padding.bottom + 20}" text-anchor="middle" class="x-axis-label">${d.dateLabel}</text>
    `;

    // 元素数据点
    if (d.elementAvg !== null) {
      const y = padding.top + chartHeight - (d.elementAvg / yMax) * chartHeight;
      pointsHtml += `
        <g class="data-point">
          <circle cx="${x}" cy="${y}" r="4" fill="#2196f3" class="element-point"/>
          <title>${d.dateLabel} 元素: ${Math.round(d.elementAvg / 1000)}秒 (${d.elementCount}次)</title>
        </g>
      `;
    }

    // 按钮数据点
    if (d.buttonAvg !== null) {
      const y = padding.top + chartHeight - (d.buttonAvg / yMax) * chartHeight;
      pointsHtml += `
        <g class="data-point">
          <circle cx="${x}" cy="${y}" r="4" fill="#ff9800" class="button-point"/>
          <title>${d.dateLabel} 按钮: ${Math.round(d.buttonAvg / 1000)}秒 (${d.buttonCount}次)</title>
        </g>
      `;
    }
  });

  // 图例
  const legendHtml = `
    <g class="legend" transform="translate(${svgWidth - 150}, 10)">
      <line x1="0" y1="5" x2="25" y2="5" stroke="#2196f3" stroke-width="2"/>
      <circle cx="12.5" cy="5" r="4" fill="#2196f3"/>
      <text x="32" y="9" class="legend-label">元素</text>
      <line x1="60" y1="5" x2="85" y2="5" stroke="#ff9800" stroke-width="2"/>
      <circle cx="72.5" cy="5" r="4" fill="#ff9800"/>
      <text x="92" y="9" class="legend-label">按钮</text>
    </g>
  `;

  // 组装 SVG
  const svgHtml = `
    <svg width="100%" height="${svgHeight}" viewBox="0 0 ${svgWidth} ${svgHeight}" class="line-chart">
      <!-- 背景 -->
      <rect x="${padding.left}" y="${padding.top}" width="${chartWidth}" height="${chartHeight}" fill="#f8f9fa"/>

      <!-- Y 轴刻度线 -->
      ${yAxisHtml}

      <!-- 折线 -->
      ${elementPoints ? `<polyline points="${elementPoints}" fill="none" stroke="#2196f3" stroke-width="2"/>` : ''}
      ${buttonPoints ? `<polyline points="${buttonPoints}" fill="none" stroke="#ff9800" stroke-width="2"/>` : ''}

      <!-- 数据点 -->
      ${pointsHtml}

      <!-- X 轴标签 -->
      ${xAxisHtml}

      <!-- 图例 -->
      ${legendHtml}

      <!-- 轴线 -->
      <line x1="${padding.left}" y1="${padding.top}" x2="${padding.left}" y2="${padding.top + chartHeight}" stroke="#666" stroke-width="1"/>
      <line x1="${padding.left}" y1="${padding.top + chartHeight}" x2="${svgWidth - padding.right}" y2="${padding.top + chartHeight}" stroke="#666" stroke-width="1"/>
    </svg>
  `;

  container.innerHTML = svgHtml;
}

/**
 * 检测异常记录（超过该业务平均 2 倍）
 */
function detectAnomalies(samples) {
  if (!samples || samples.length === 0) return [];

  // 按业务和类型分组计算平均时长
  const businessAvgs = new Map();

  samples.forEach(sample => {
    const key = `${sample.business}-${sample.type}`;
    if (!businessAvgs.has(key)) {
      businessAvgs.set(key, { sum: 0, count: 0 });
    }
    const stats = businessAvgs.get(key);
    stats.sum += sample.duration;
    stats.count += 1;
  });

  // 转换为平均时长映射
  const avgMap = new Map();
  businessAvgs.forEach((stats, key) => {
    if (stats.count > 0) {
      avgMap.set(key, stats.sum / stats.count);
    }
  });

  const anomalies = [];

  samples.forEach(sample => {
    const key = `${sample.business}-${sample.type}`;
    const avg = avgMap.get(key) || 0;

    if (avg > 0 && sample.duration > avg * 2) {
      anomalies.push({
        ...sample,
        ratio: (sample.duration / avg).toFixed(1),
        avg: Math.round(avg / 1000),
        businessAvg: Math.round(avg / 1000),
      });
    }
  });

  // 按倍数降序排序
  return anomalies.sort((a, b) => parseFloat(b.ratio) - parseFloat(a.ratio));
}

/**
 * 渲染异常检测表格
 */
function renderAnomalyTable(anomalies) {
  const container = document.getElementById('anomalyTableContainer');
  if (!container) return;

  if (anomalies.length === 0) {
    container.innerHTML = '<div class="anomaly-empty">暂无异常记录，所有处理时长都在正常范围内</div>';
    return;
  }

  const tableHtml = `
    <table class="anomaly-table">
      <thead>
        <tr>
          <th>时间</th>
          <th>业务</th>
          <th>类型</th>
          <th>时长</th>
          <th>该业务平均</th>
          <th>倍数</th>
        </tr>
      </thead>
      <tbody>
        ${anomalies.map(a => `
          <tr class="anomaly-row">
            <td>${formatTimestamp(a.ts)}</td>
            <td>${a.business || '未知'}</td>
            <td>${a.type === 'element' ? '元素' : '按钮'}</td>
            <td class="anomaly-duration">${Math.round(a.duration / 1000)}秒</td>
            <td>${a.businessAvg}秒</td>
            <td class="anomaly-ratio">${a.ratio}x</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;

  container.innerHTML = tableHtml;
}

/**
 * Phase 4: 渲染纯 SVG 柱状图
 */
function renderChart(aggregatedData) {
  const chartContainer = document.getElementById('chartContainer');
  if (!chartContainer) return;

  if (aggregatedData.length === 0) {
    chartContainer.innerHTML = '<div class="chart-empty">暂无统计数据</div>';
    return;
  }

  // 计算最大值用于 Y 轴缩放
  let maxAvg = 0;
  aggregatedData.forEach(d => {
    if (d.elementAvg && d.elementAvg > maxAvg) maxAvg = d.elementAvg;
    if (d.buttonAvg && d.buttonAvg > maxAvg) maxAvg = d.buttonAvg;
  });
  if (maxAvg === 0) maxAvg = 1;

  // SVG 配置
  const svgWidth = 600;
  const svgHeight = 400;
  const padding = { top: 40, right: 20, bottom: 80, left: 60 };
  const chartWidth = svgWidth - padding.left - padding.right;
  const chartHeight = svgHeight - padding.top - padding.bottom;
  const barWidth = Math.min(30, chartWidth / aggregatedData.length / 2.5);
  const groupGap = chartWidth / aggregatedData.length;

  // Y 轴刻度
  const yTicks = 5;
  const yMaxSeconds = Math.ceil(maxAvg / 1000 / yTicks) * yTicks; // 向上取整到秒
  const yMax = yMaxSeconds * 1000;

  // 生成 Y 轴刻度线和标签
  let yAxisHtml = '';
  for (let i = 0; i <= yTicks; i++) {
    const value = (yMax / yTicks) * i;
    const y = padding.top + chartHeight - (value / yMax) * chartHeight;
    const secondsLabel = Math.round(value / 1000);

    yAxisHtml += `
      <g class="grid-line">
        <line x1="${padding.left}" y1="${y}" x2="${svgWidth - padding.right}" y2="${y}" stroke="#e9ecef" stroke-dasharray="4"/>
        <text x="${padding.left - 10}" y="${y + 4}" text-anchor="end" class="axis-label">${secondsLabel}s</text>
      </g>
    `;
  }

  // 生成柱状图
  let barsHtml = '';
  aggregatedData.forEach((d, i) => {
    const groupX = padding.left + i * groupGap + groupGap / 2;

    // 元素柱（蓝色）
    if (d.elementAvg) {
      const barHeight = (d.elementAvg / yMax) * chartHeight;
      const x = groupX - barWidth - 2;
      const y = padding.top + chartHeight - barHeight;

      barsHtml += `
        <g class="bar-group">
          <rect x="${x}" y="${y}" width="${barWidth}" height="${barHeight}" fill="#2196f3" class="bar element-bar" rx="2"/>
          <text x="${x + barWidth / 2}" y="${y - 5}" text-anchor="middle" class="bar-label">${Math.round(d.elementAvg / 1000)}s</text>
        </g>
      `;
    }

    // 按钮柱（橙色）
    if (d.buttonAvg) {
      const barHeight = (d.buttonAvg / yMax) * chartHeight;
      const x = groupX + 2;
      const y = padding.top + chartHeight - barHeight;

      barsHtml += `
        <g class="bar-group">
          <rect x="${x}" y="${y}" width="${barWidth}" height="${barHeight}" fill="#ff9800" class="bar button-bar" rx="2"/>
          <text x="${x + barWidth / 2}" y="${y - 5}" text-anchor="middle" class="bar-label">${Math.round(d.buttonAvg / 1000)}s</text>
        </g>
      `;
    }

    // X 轴标签（业务名称）
    const labelY = svgHeight - padding.bottom + 20;
    const truncatedBusiness = d.business.length > 8 ? d.business.substring(0, 8) + '...' : d.business;

    barsHtml += `
      <text x="${groupX}" y="${labelY}" text-anchor="middle" class="x-axis-label">${truncatedBusiness}</text>
      <text x="${groupX}" y="${labelY + 16}" text-anchor="middle" class="x-axis-sublabel">
        (E:${d.elementCount} B:${d.buttonCount})
      </text>
    `;
  });

  // 图例
  const legendHtml = `
    <g class="legend" transform="translate(${svgWidth - 150}, 10)">
      <rect x="0" y="0" width="12" height="12" fill="#2196f3" rx="2"/>
      <text x="18" y="10" class="legend-label">元素</text>
      <rect x="60" y="0" width="12" height="12" fill="#ff9800" rx="2"/>
      <text x="78" y="10" class="legend-label">按钮</text>
    </g>
  `;

  // 组装 SVG
  const svgHtml = `
    <svg width="100%" height="${svgHeight}" viewBox="0 0 ${svgWidth} ${svgHeight}" class="bar-chart">
      <!-- 背景 -->
      <rect x="${padding.left}" y="${padding.top}" width="${chartWidth}" height="${chartHeight}" fill="#f8f9fa"/>

      <!-- Y 轴刻度线 -->
      ${yAxisHtml}

      <!-- 柱状图 -->
      ${barsHtml}

      <!-- 图例 -->
      ${legendHtml}

      <!-- 轴线 -->
      <line x1="${padding.left}" y1="${padding.top}" x2="${padding.left}" y2="${padding.top + chartHeight}" stroke="#666" stroke-width="1"/>
      <line x1="${padding.left}" y1="${padding.top + chartHeight}" x2="${svgWidth - padding.right}" y2="${padding.top + chartHeight}" stroke="#666" stroke-width="1"/>
    </svg>
  `;

  chartContainer.innerHTML = svgHtml;
}

/**
 * 初始化
 */
async function init() {
  try {
    // 检查统计开关
    const enableStats = await checkEnableStats();
    if (!enableStats) {
      document.body.innerHTML = `
        <div class="stats-disabled">
          <h2>统计功能已禁用</h2>
          <p>请在 content.js 配置中设置 enableStats: true</p>
        </div>
      `;
      return;
    }

    // 加载样本数据
    allSamples = await getAllSamples();
    filteredSamples = [...allSamples];

    // Dashboard 统计
    const dashboardStats = calculateDashboardStats(allSamples);
    renderDashboard(dashboardStats);

    // 时间趋势图
    const trendData = calculateTrendData(allSamples);
    renderTrendChart(trendData);

    // 异常检测
    const anomalies = detectAnomalies(allSamples);
    renderAnomalyTable(anomalies);

    // 初始化 UI
    populateBusinessFilter();
    renderSamples(filteredSamples);

    // 绑定事件
    document.getElementById('businessFilter').addEventListener('change', applyFilters);
    document.getElementById('timeRange').addEventListener('change', applyFilters);
    document.getElementById('exportJson').addEventListener('click', exportJson);
    document.getElementById('exportCsv').addEventListener('click', exportCsv);
    document.getElementById('importJson').addEventListener('click', importJson);
    document.getElementById('importFileInput').addEventListener('change', handleImportFile);

    // 分页事件
    document.getElementById('prevPageBtn').addEventListener('click', () => goToPage(currentPage - 1));
    document.getElementById('nextPageBtn').addEventListener('click', () => goToPage(currentPage + 1));
    document.getElementById('pageNumbers').addEventListener('click', (e) => {
      if (e.target.classList.contains('page-number')) {
        goToPage(parseInt(e.target.dataset.page));
      }
    });
    document.getElementById('pageSizeSelect').addEventListener('change', (e) => {
      changePageSize(parseInt(e.target.value));
    });

  } catch (error) {
    console.error('初始化失败:', error);
    const tbody = document.getElementById('samplesBody');
    if (tbody) {
      tbody.innerHTML = `
        <tr class="error">
          <td colspan="5">加载失败: ${error.message}</td>
        </tr>
      `;
    }
  }
}

/**
 * 检查统计开关是否启用
 */
function checkEnableStats() {
  return new Promise((resolve) => {
    chrome.storage.local.get(['enableStats'], (result) => {
      resolve(result.enableStats !== false); // 默认启用
    });
  });
}

// 页面加载完成后初始化
document.addEventListener('DOMContentLoaded', init);
