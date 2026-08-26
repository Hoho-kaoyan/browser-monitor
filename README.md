# 浏览器元素监控器

支持 Manifest V3 的浏览器扩展插件，用于监控页面元素和按钮的处理时长，提供数据统计和分析功能；并支持基于条件触发的「结果面板」——满足条件时自动抓取页面内容、调用后端接口、以浮窗展示结果。

## 核心功能

### 实时监控
- ✅ 元素存在监控（窗口时长）
- ✅ 按钮可用性监控（处理时长）
- ✅ 实时计时显示（支持秒数/分秒格式）
- ✅ 可拖拽浮窗（自动保存位置）
- ✅ 文字检测功能（匹配时显示灯泡提示）

### 数据统计
- ✅ IndexedDB 持久化存储
- ✅ 样本记录（元素/按钮分别记录）
- ✅ 业务数据提取（自动识别业务名称）
- ✅ 表格快照抓取（窗口关闭时保存）

### 数据分析
- ✅ Dashboard 统计卡片（4 个维度：元素/按钮/今日元素/今日按钮）
- ✅ 时间趋势图（最近 7 天折线图）
- ✅ 异常检测（基于业务平均，超过 2 倍标记为异常）
- ✅ 样本列表（支持分页，可按业务/时间筛选）

### 数据管理
- ✅ 导出 JSON/CSV
- ✅ 导入 JSON 备份
- ✅ 统计开关控制（`enableStats: true/false`）

### 条件监控（结果面板）
- ✅ 8 种条件类型（文本匹配/正则/元素存在/属性匹配等），支持 AND/OR 组合
- ✅ 边沿触发（元素出现调后端、持续存在不重复调、消失隐藏、再现重调）
- ✅ 自动抓取页面元素内容并调用后端接口
- ✅ 紧凑浮窗展示抓取数据 + 后端返回结果（badge/number/warning/progress 等格式）
- ✅ 浮窗支持拖拽移动、调整大小、最小化、关闭、重试
- ✅ Mock 模式 / 真实接口一键切换（`WATCH_MOCK_MODE`）
- ✅ 配套测试页面（`test-page.html`）多规则验证

> 详细配置与接口规范见 [RESULT_PANEL_GUIDE.md](./RESULT_PANEL_GUIDE.md)
>
> 机制设计文档见 [docs/](./docs/) 目录：
> - [整体架构设计](./docs/ARCHITECTURE.md)
> - [数据抓取机制](./docs/DATA_CAPTURE.md)
> - [配置参考手册](./docs/CONFIGURATION_REFERENCE.md)

## 安装使用

### 安装
1. 克隆项目到本地
2. 打开 Chrome 扩展管理页面（chrome://extensions/）
3. 启用"开发者模式"
4. 点击"加载已解压的扩展程序"
5. 选择项目根目录

### 配置
编辑 `content.js` 中的配置对象：

```javascript
this.config = {
  enableStats: true,                    // 启用统计功能
  targetSelector: '#parent-id #child-id',  // 目标元素选择器
  buttonSelector: '#submit-button',        // 按钮选择器
  
  // 业务信息表结构
  infoTable: {
    selector: '.prompt-table-common',
    rowSelector: '.content',
    nameSelector: '.name',
    descSelector: '.desc',
  },
  businessKeyName: '交易码',             // 业务字段名称
  
  // 警告时间配置
  warningTime: 5,                        // 警告时间（秒）
  dangerTime: 10,                        // 危险时间（秒）
  monitorInterval: 100,                  // 监控间隔（毫秒）
  
  // 文字检测配置
  textCheckConfig: [
    { selector: '.opr-toplist1-table_544Ty', texts: ['春天'] }
  ],
  blinkFrequency: 1000,                  // 灯泡闪烁频率（毫秒）
  bulbSize: 1.5                           // 灯泡大小倍数
};
```

### 使用
1. 访问目标网页，扩展自动开始监控
2. 点击扩展图标打开控制面板
3. 点击"显示浮窗"查看实时计时
4. 点击"查看历史"查看统计分析和异常记录
5. 结果面板：配置 `watchRules` 后，页面条件满足时自动弹出浮窗并调用后端（详见 [RESULT_PANEL_GUIDE.md](./RESULT_PANEL_GUIDE.md)）

## 功能说明

### 浮窗功能
- 显示元素和按钮的实时计时
- 支持秒数/分秒两种显示格式
- 可拖拽移动位置，位置自动保存
- 按钮不可点击时开始计时，可点击或消失时停止并记录

### 统计页面
**Dashboard 卡片**：
- 元素统计：样本数 + 平均时长
- 按钮统计：样本数 + 平均时长  
- 今日元素统计：样本数 + 平均时长
- 今日按钮统计：样本数 + 平均时长

**时间趋势图**：
- 最近 7 天的每日平均时长折线图
- 蓝色线 = 元素，橙色线 = 按钮
- 鼠标悬停显示具体数值和次数

**异常检测**：
- 自动识别超过该业务平均 2 倍的记录
- 显示时长、业务平均、倍数
- 按倍数降序排序

**样本列表**：
- 支持按业务和时间范围筛选
- 分页显示（10/20/50/100 条/页）
- 显示表快照内容

### 数据管理
- **导出**：JSON 或 CSV 格式
- **导入**：恢复之前导出的备份数据
- **统计开关**：`enableStats: false` 时禁用所有统计功能

## 文件结构

```
browser-monitor/
├── manifest.json             # 扩展配置（Manifest V3）
├── background.js             # 后台脚本（IndexedDB + 结果面板后端调用/Mock）
├── content.js                # 内容脚本（计时监控 + 结果面板三大类）
├── popup.html/js/css         # 弹出窗口
├── stats.html/js/css         # 统计页面
├── styles.css                # 浮窗样式（计时浮窗 + 结果面板）
├── test-page.html            # 结果面板功能测试页
├── README.md                 # 项目说明（本文档）
├── RESULT_PANEL_GUIDE.md     # 结果面板功能详细文档
├── PHASE_ROADMAP.md          # 计时统计 4 阶段实施记录
└── ENABLE_GUIDE.md           # 拦截器启用指南
```

## 数据流向

```
页面元素/按钮状态变化
    ↓
content.js（监控 + 计时）
    ↓
边沿触发记录（元素消失/按钮恢复可点击）
    ↓
chrome.runtime.sendMessage
    ↓
background.js（写 IndexedDB）
    ↓
IndexedDB（monitor-db/samples）
    ↓
stats 页面（读取 + 分析 + 展示）
```

## 技术栈

- **原生 JavaScript**（无框架依赖）
- **IndexedDB**（数据持久化）
- **Chrome Extension API**（Manifest V3）
- **纯 SVG**（图表渲染）

## 配置说明

### 统计开关
设置 `enableStats: false` 可禁用所有统计相关功能：
- 不记录样本到 IndexedDB
- 浮窗不显示平均值
- popup 不显示"查看历史"按钮
- stats 页面无法访问

### 计时器格式
popup 中可选择：
- 秒数格式：90秒
- 分秒格式：1:30

### 异常检测阈值
当前设置为超过该业务平均 2 倍，可在 `stats.js` 中修改：
```javascript
if (sample.duration > avg * 2) { ... }
```

## 注意事项

1. **数据备份**：重装扩展会清空 IndexedDB 数据，建议定期导出备份
2. **性能影响**：监控间隔默认 100ms，可根据需要调整
3. **业务识别**：通过表中的业务字段自动识别，确保配置正确
4. **样式隔离**：浮窗使用独立样式，不影响页面样式

## 开发说明

### 兼容性
- Chrome 88+（Manifest V3）
- 支持所有基于 Chromium 的浏览器

### 调试
- F12 打开开发者工具
- Console 查看日志
- 扩展管理页面查看 Service Worker 日志
- Application → IndexedDB 查看存储数据

## 版本历史

### v2.6.0813
- 新增结果面板：`ResultPanel` / `ConditionWatcher` / `ContentCapture` 三个类
- 8 种条件类型 + AND/OR 组合，边沿触发
- Mock 模式 / 真实接口切换（`WATCH_MOCK_MODE`）
- 配套 `test-page.html` 测试页 + `RESULT_PANEL_GUIDE.md` 文档
- 版本号格式改为 `主.次.MMDD`（对应当天日期）

### v2.0.0
- Phase 3-4：统计和分析功能完整实现
  - Dashboard 统计卡片（4 个维度）
  - 时间趋势图（最近 7 天）
  - 异常检测（基于业务平均）
  - 样本列表分页（支持筛选）
  - 导入/导出数据
- 浮窗宽度优化（auto）
- 按钮监控简化（isUnclickable 逻辑）
- 清理调试日志

### v1.1.0
- Phase 2：表格快照抓取功能
- 元素样本包含表快照数据

### v1.0.0
- Phase 1：计时样本持久化
- 业务平均值统计
- 浮窗显示平均值

### v0.6.0 及更早
- 基础监控功能
- 实时计时显示
- 灯泡文字检测
- 可拖拽浮窗
