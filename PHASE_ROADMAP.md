# 浏览器元素监控器 - 计时统计功能 4 阶段实施方案

**当前状态：Phase 1-4 已完成 ✅**

---

## 核心架构决策（不可违反）

| 决策点 | 结果 | 影响范围 |
|--------|------|----------|
| 「修改时间」定义 | `buttonTimer`(按钮不可点击时长) | Phase 1-4 |
| 样本落盘时机 | 归零边沿触发(元素消失/按钮恢复可点击/stopMonitoring) | Phase 1-4 |
| 业务分组 key | 窗口内 `infoTable` 表中 `name="交易码"` 的 `desc` 文本 | Phase 1-4 |
| title 抓取 | 子树选择器 + 持续缓存 + URL 回退 | Phase 1-4 |
| 存储位置 | IndexedDB 在 background service worker(不在 content script) | Phase 1-4 |
| 2000ms 偏移 | 保持原值，不修正 | Phase 1-4 |
| 表格抓取时机 | 窗口关闭时抓一次，挂到 element 样本 | Phase 2-4 |
| 图表方案 | 独立 stats.html 页面 + 时间趋势图 + 异常检测（无柱状图） | Phase 4 |

**数据流**:
```
content.js (DOM 计时/抓 title/抓表格)
    │  chrome.runtime.sendMessage
    ▼
background.js (写 IndexedDB,扩展 origin,跨所有 tab 共享)
    ▲
popup / stats 页 (读 IndexedDB,展示)
```

**数据模型**(IndexedDB `monitor-db.samples` store):
```js
{
  id: autoIncrement,
  business: string,          // 业务标识（从表内「交易码」desc 提取）
  type: 'element' | 'button',
  duration: number,          // 毫秒（含 2000ms 初始偏移）
  ts: number,                // 落盘时间戳
  tableSnapshot: null | {     // Phase 2 填充
    "分行": "浙江",
    "xxx": "yyy",
    ...
  }
}
```

---

## Phase 1（已完成 ✅ ca9f864）

**目标**: 浮窗内嵌当前业务的平均值展示，实现最小闭环。

### 实现内容

**新增配置** (`content.js`):
```js
infoTable: {
  selector: '.prompt-table-common',
  rowSelector: '.content',
  nameSelector: '.name',
  descSelector: '.desc',
},
businessKeyName: '交易码',
enableStats: true,
```

**新增方法** (`content.js`):
- `refreshBusinessTitle(scopeElement)`: 遍历表行，获取业务标识
- `recordSample(type, duration)`: 构造样本对象，发消息给 background
- `startAvgRefresh()`: 启动轮询，调用 refreshAverages
- `refreshAverages()`: 查询当前业务平均值，更新浮窗 DOM

**修改方法** (`content.js`):
- `startElementMonitoring()`: 调用 refreshBusinessTitle；元素消失边沿调用 recordSample
- `startButtonMonitoring()`: 按钮恢复可点击/按钮消失边沿调用 recordSample
- `stopMonitoring()`: 归零前先调用 recordSample；清除 avgRefreshInterval

**Background 新增** (`background.js`):
- IndexedDB 封装：`SAMPLE_DB_NAME = 'monitor-db'`, `SAMPLE_STORE = 'samples'`
- 方法：`getSampleDb()`, `addSample()`, `getAllSamples()`, `aggregateSamples()`, `queryAllAvg`
- 消息监听器：`addSample`, `queryAllAvg`

**Manifest 新增** (`manifest.json`):
- `"unlimitedStorage"` 权限

---

## Phase 2（已完成 ✅ ff475da）

**目标**: 窗口关闭时把整张表 `{name: desc, ...}` 抓下来存进 `tableSnapshot` 字段。

### 实现内容

**新增方法** (`content.js`):
```js
parseTable(tableEl) {
  const cfg = this.config.infoTable;
  const rows = tableEl.querySelectorAll(cfg.rowSelector);
  const snapshot = {};
  rows.forEach(row => {
    const nameEl = row.querySelector(cfg.nameSelector);
    const descEl = row.querySelector(cfg.descSelector);
    const name = nameEl && nameEl.textContent ? nameEl.textContent.replace(/[:：]/g, '').replace(/\s+/g, ' ').trim() : '';
    const desc = descEl && descEl.textContent ? descEl.textContent.replace(/\s+/g, ' ').trim() : '';
    if (name) snapshot[name] = desc;
  });
  return Object.keys(snapshot).length > 0 ? snapshot : null;
}
```

**修改方法** (`content.js`):
- `startElementMonitoring()`: 窗口打开期间持续缓存表快照到 `this.lastTableSnapshot`
- `recordSample()`: element 样本落盘时把 `this.lastTableSnapshot` 填入 `tableSnapshot` 字段

**注意**: 表快照缓存逻辑每 tick 调用 parseTable (100ms 一次)，如果表结构不变，重复解析可接受。

---

## Phase 3（已完成 ✅ c27a064）

**目标**: 持久化入口。popup 加「查看历史」按钮打开 stats 页，按时间段/业务筛选原始样本列表。

### 实现内容

**新增文件**:
- `stats.html` - 独立 stats 页面
- `stats.js` - 统计页面逻辑
- `stats.css` - 统计页面样式

**stats.html 内容**:
- 样本列表表格（支持分页）
- 筛选控件：业务选择下拉、时间范围选择（最近 1 天 / 1 周 / 全部）
- 导出/导入按钮（JSON/CSV）

**数据读取**:
- 通过 `chrome.runtime.sendMessage` 与 background 通信
- 直接读 IndexedDB（extension origin 页面可直接访问）
- 支持时间范围查询（`timeRange: 'today'`）

**变更**:
- `manifest.json`: `stats.html` 添加到 `web_accessible_resources`
- `popup.html`: 添加「查看历史」按钮
- `popup.js`: 添加 `openStats` 消息处理

---

## Phase 4（已完成 ✅ c27a064）

**目标**: 独立 stats.html + 数据分析功能。

### 实现内容

**Dashboard 统计卡片**（4 个卡片，每卡片 2 个指标）:
- 元素统计：样本数 + 平均时长
- 按钮统计：样本数 + 平均时长
- 今日元素统计：样本数 + 平均时长
- 今日按钮统计：样本数 + 平均时长

**时间趋势图**（最近 7 天）:
- 纯 SVG 折线图实现
- 蓝色线 = 元素，橙色线 = 按钮
- 鼠标悬停显示具体数值和次数

**异常检测**（基于业务平均）:
- 按业务和类型分组计算平均时长
- 超过该业务平均 2 倍标记为异常
- 显示时长、业务平均、倍数

**样本列表功能**:
- 支持分页显示（10/20/50/100 条/页）
- 显示表快照内容

**数据管理**:
- 导出 JSON/CSV
- 导入 JSON 备份
- 统计开关控制（`enableStats: true/false`）

**删除的功能**:
- 业务柱状图（业务过多导致拥挤）
- 浮窗平均值显示（移至 popup）

---

## 配置参考

**当前有效配置** (`content.js` config):
```js
enableStats: true,              // 启用统计功能
targetSelector: '#parent-id #child-id',
infoTable: {
  selector: '.prompt-table-common',
  rowSelector: '.content',
  nameSelector: '.name',
  descSelector: '.desc',
},
businessKeyName: '交易码',
buttonSelector: '#submit-button',
warningTime: 5,
dangerTime: 10,
monitorInterval: 100,
```

---

## 启用指南

**ajax-interceptor 搁置状态**:
- 文件位置: `pageScripts/ajax-interceptor.js`（保留）
- `manifest.json` `web_accessible_resources` 中保留
- `content.js` 注入调用已注释（见 ENABLE_GUIDE.md 恢复方式）

**启用条件**: 后续如果需要恢复拦截器链路（转发到后端 Excel 比对），取消 `content.js` 相关注释即可。

---

## 技术债务与优化方向

**已优化**:
- ✅ IndexedDB 缓存错误重置机制
- ✅ 浮窗宽度改为 auto（更紧凑）
- ✅ 按钮监控简化（isUnclickable 逻辑）
- ✅ 清理调试日志
- ✅ 异常检测改为基于业务平均

**可选优化**:
- **文件拆分**: stats.js（984 行）可拆分为多个模块
- **性能优化**: 一次遍历计算所有统计指标
- **虚拟滚动**: 大数据量时优化表格渲染
