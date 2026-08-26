# 结果面板功能文档

## 功能概述

结果面板是「浏览器元素监控器」扩展的核心功能之一，用于在页面中特定条件满足时，自动抓取页面元素内容并调用后端接口，将后端返回的结果以浮窗形式展示在页面上。

### 核心能力

- **条件监控**：支持 8 种条件类型，可灵活组合（AND/OR 逻辑）
- **内容抓取**：自动抓取页面元素的文本内容
- **后端调用**：支持调用真实后端接口或使用 Mock 数据
- **实时展示**：以紧凑浮窗形式展示抓取数据和后端返回结果
- **交互操作**：支持拖拽移动、调整大小、最小化、关闭、重试

---

## 工作原理

### 数据流向

```
┌─────────────────────────────────────────────────────────────┐
│                      页面 (Page DOM)                        │
│                                                             │
│   ┌──────────────┐    ┌──────────────┐                   │
│   │  监控元素 A   │    │  监控元素 B   │                   │
│   └──────┬───────┘    └──────┬───────┘                   │
│          │                    │                            │
│          └────────┬───────────┘                            │
│                   ▼                                        │
│          ┌─────────────────┐                               │
│          │ ConditionWatcher │  ← 条件检测引擎               │
│          │  每 500ms 轮询   │                               │
│          └────────┬────────┘                               │
│                   │ 条件满足时                             │
│                   ▼                                        │
│          ┌─────────────────┐                               │
│          │ ContentCapture   │  ← 抓取元素内容               │
│          └────────┬────────┘                               │
│                   │                                        │
│                   ▼                                        │
│          ┌─────────────────┐                               │
│          │  chrome.runtime │                               │
│          │  .sendMessage   │                               │
│          └────────┬────────┘                               │
└───────────────────┼────────────────────────────────────────┘
                    │
                    ▼
┌─────────────────────────────────────────────────────────────┐
│               background.js (Service Worker)                │
│                                                             │
│          ┌─────────────────┐                               │
│          │  Mock 或真实    │                               │
│          │  HTTP 请求      │                               │
│          └────────┬────────┘                               │
│                   │                                        │
└───────────────────┼────────────────────────────────────────┘
                    │
                    ▼
┌─────────────────────────────────────────────────────────────┐
│                    后端接口 / Mock 数据                      │
│                                                             │
│   POST /api/analyze                                        │
│   Request: { ruleId, data: { ... } }                      │
│   Response: { success, result: { ... } }                   │
└─────────────────────────────────────────────────────────────┘
                    │
                    ▼
┌─────────────────────────────────────────────────────────────┐
│                  ResultPanel (结果面板)                       │
│                                                             │
│   ┌─────────────────────────────────────────────┐         │
│   │ 📊 数据核验                        [−][×]   │         │
│   ├─────────────────────────────────────────────┤         │
│   │ ✅ 订单面板                                   │         │
│   │ 📥 抓取  │ 订单号  ORD20240811001          │         │
│   │           │ 金额    ¥128,000.00            │         │
│   │ 📤 结果  │ 核验  ✅通过   风险  🟢低     │         │
│   ├─────────────────────────────────────────────┤         │
│   │ ✅ 用户面板                                   │         │
│   │ ...                                          │         │
│   └─────────────────────────────────────────────┘         │
└─────────────────────────────────────────────────────────────┘
```

### 触发机制

| 场景 | 行为 |
|------|------|
| 元素出现（之前不存在） | 调用后端 + 显示面板 |
| 元素持续存在 | 不重复调用 |
| 元素消失 | 隐藏面板 |
| 元素再次出现 | 再次调用后端 + 显示面板 |

---

## 配置结构

### 完整配置示例

```javascript
watchRules: [
  {
    // ========== 规则标识 ==========
    id: 'rule-1',                    // 唯一标识
    name: '订单面板',                 // 显示名称

    // ========== 触发条件 ==========
    conditions: {
      logic: 'AND',                  // 条件组合方式：AND / OR
      items: [
        {
          type: 'textContains',       // 条件类型
          selector: '#order-panel .title',
          value: '订单',
        },
        {
          type: 'textNotEmpty',
          selector: '#order-panel .order-id',
        },
      ],
    },

    // ========== 表格解析（主要数据来源，自动抓取 name→value）==========
    table: {
      scopeSelector: '#order-panel',  // 表格所在容器根
      rowSelector:    '.info-row',     // 每行一个 name-value 对
      nameSelector:   '.info-label',   // 行内 name 元素
      descSelector:   '.info-value',   // 行内 value 元素
    },
    // 解析结果 capturedData = { '订单号':'ORD...', '金额':'¥...' }（中文 name 作 key）

    // ========== 可选：表格外的零散补充字段 ==========
    // captureSelectors: [
    //   { selector: '#order-panel .badge', key: '徽章', label: '徽章' },
    // ],

    // ========== 可选：英文 key 映射（发后端用英文 key）==========
    // payloadTemplate: { orderId: '${订单号}', amount: '${金额}' },

    // ========== 后端配置 ==========
    endpoint: {
      url: 'http://localhost:5001/api/analyze',
      method: 'POST',
      timeout: 8000,
      // 加密口子（先不实现，留配置占位）
      // encrypt: { algorithm: 'aes-128-cbc', keyRef: 'storage:API_KEY', scope: 'body' },
    },

    // ========== 展示字段 ==========
    resultFields: [
      { key: 'checkResult', label: '核验结果', format: 'badge' },
      { key: 'riskLevel', label: '风险等级', format: 'badge' },
      { key: 'suggestion', label: '建议', format: 'text' },
      { key: 'score', label: '评分', format: 'number' },
    ],
  },
],
```

---

## 配置项详解

### 1. 规则基础配置

| 配置项 | 类型 | 必填 | 说明 |
|--------|------|------|------|
| `id` | string | ✅ | 唯一标识，用于区分不同规则 |
| `name` | string | ✅ | 显示名称，会展示在面板卡片上 |

### 2. 触发条件 (conditions)

```javascript
conditions: {
  logic: 'AND',  // 条件组合方式
  items: []      // 条件数组
}
```

| 值 | 说明 |
|----|------|
| `AND` | 所有条件都满足才算满足 |
| `OR` | 任一条件满足即满足 |

#### 支持的条件类型

| 类型 | 说明 | 配置示例 |
|------|------|---------|
| `textContains` | 元素文本包含指定字符串 | `{ type: 'textContains', selector: '.title', value: '订单' }` |
| `textEquals` | 元素文本等于指定字符串 | `{ type: 'textEquals', selector: '.status', value: '已完成' }` |
| `textNotEmpty` | 元素文本非空 | `{ type: 'textNotEmpty', selector: '.order-id' }` |
| `textMatches` | 元素文本匹配正则 | `{ type: 'textMatches', selector: '.phone', pattern: '^1[3-9]\\d{9}$' }` |
| `elementExists` | 元素存在于 DOM | `{ type: 'elementExists', selector: '#submit-btn' }` |
| `elementVisible` | 元素可见（非 display:none） | `{ type: 'elementVisible', selector: '.modal' }` |
| `attrEquals` | 元素属性等于指定值 | `{ type: 'attrEquals', selector: 'input', attr: 'name', value: 'username' }` |
| `attrContains` | 元素属性包含指定值 | `{ type: 'attrContains', selector: 'img', attr: 'src', value: 'avatar' }` |
| `textCheckMatched` | 文字检测（textCheckConfig）**当前**有匹配 | `{ type: 'textCheckMatched' }` 或 `{ type: 'textCheckMatched', value: '春天' }` |
| `textCheckTriggered` | 文字检测**曾经**匹配过（一次性门槛，匹配过即永久放行） | `{ type: 'textCheckTriggered' }` 或 `{ type: 'textCheckTriggered', value: '春天' }` |

#### 条件配置字段

| 字段 | 说明 |
|------|------|
| `type` | 条件类型，见上方表格 |
| `selector` | CSS 选择器 |
| `value` | 期望匹配的文本值（textContains / textEquals / attrEquals 时需要；textCheckMatched / textCheckTriggered 时可选，用于限定具体文本） |
| `pattern` | 正则表达式（textMatches 时需要） |
| `attr` | 属性名（attrEquals / attrContains 时需要） |

#### 跨功能点联动：以文字检测结果为触发前提

`textCheckMatched` / `textCheckTriggered` 不读 DOM，而是读取 `textCheckConfig`（文字检测灯泡）的匹配结果，实现"规则 B 在文字检测触发的前提下才触发"：

```javascript
// textCheckConfig 检测到页面上存在"春天"字样
textCheckConfig: [
  { selector: '.opr-toplist1-table_544Ty', texts: ['春天'] },
],

// watchRules 中的规则：文字检测匹配期间才允许触发
{
  id: 'rule-B',
  conditions: {
    logic: 'AND',
    items: [
      { type: 'textContains', selector: '#order-panel .title', value: '订单' }, // 自身 DOM 条件
      { type: 'textCheckMatched' },        // 前提：文字检测当前有匹配（持续依赖，文字消失则本规则失效）
      // { type: 'textCheckTriggered', value: '春天' },  // 替代写法：'春天'曾匹配过即永久放行（一次性门槛）
    ],
  },
  // ...
}
```

两种语义的区别：

| 条件类型 | 语义 | 文字消失后 |
|----------|------|-----------|
| `textCheckMatched` | 文字检测**当前**处于匹配状态 | 前提失效，规则随之失满足（触发 onConditionLeft） |
| `textCheckTriggered` | 文字检测**历史上**匹配过至少一次 | 前提仍然成立（一次性门槛，直到监控重启） |

说明：文字检测轮询间隔（monitorInterval，默认 100ms）快于规则引擎（500ms），条件读取到的匹配状态足够新；监控停止/重启时历史匹配记录会一并重置。

### 3. 表格解析 (table) —— 主要数据来源

自动解析面板内表格，提取所有 name→value 对，无需逐字段配 selector/label。

```javascript
table: {
  scopeSelector: '#order-panel',  // 表格所在容器根
  rowSelector:    '.info-row',     // 每行
  nameSelector:   '.info-label',   // 行内 name
  descSelector:   '.info-value',   // 行内 value
}
```

| 字段 | 说明 |
|------|------|
| `scopeSelector` | 表格所在容器的 CSS 选择器（定位面板） |
| `rowSelector` | 行元素选择器（在 scopeSelector 子树内查询） |
| `nameSelector` | 行内 name 元素（解析后清洗冒号和空白） |
| `descSelector` | 行内 value 元素 |

- 解析结果：`{ '订单号': 'ORD...', '金额': '¥...' }`（中文 name 作 key）
- 重复 name：后者覆盖前者
- 面板展示：label 直接用 name，超过 3 项自动折叠

### 3.1 可选：表格外补充字段 (captureSelectors)

表格外的零散字段（如独立徽章）可继续用 captureSelectors 补充，与 table 解析结果合并：

```javascript
captureSelectors: [
  { selector: '#order-panel .badge', key: '徽章', label: '徽章' },
]
```

| 字段 | 说明 |
|------|------|
| `selector` | CSS 选择器 |
| `key` | 数据键名（与 table 解析结果合并） |
| `label` | 显示标签 |

### 3.2 可选：英文 key 映射 (payloadTemplate)

capturedData 内部用中文 name 作 key（面板展示 label 天然用中文）。若后端需要英文 key，用 payloadTemplate 把中文变量映射成英文 key（变量名支持中文）：

```javascript
payloadTemplate: { orderId: '${订单号}', amount: '${金额}' }
// 报文 data 部分 = { orderId: 'ORD...', amount: '¥...' }
```

### 4. 后端配置 (endpoint)

```javascript
endpoint: {
  url: 'http://localhost:5001/api/analyze',
  method: 'POST',
  timeout: 8000,
  // 加密口子（先不实现，留配置占位）
  encrypt: { algorithm: 'aes-128-cbc', keyRef: 'storage:API_KEY', scope: 'body' },
}
```

| 字段 | 默认值 | 说明 |
|------|--------|------|
| `url` | - | 后端接口地址 |
| `method` | `POST` | HTTP 方法 |
| `timeout` | `8000` | 超时时间（毫秒） |
| `encrypt` | `null` | 加密配置（口子，先不实现）。声明后 background 走加密分支，目前明文发送 |

`encrypt` 子字段（预留）：`algorithm`（算法）、`keyRef`（密钥来源，如 `storage:KEY_NAME`）、`scope`（加密范围 `body`/`data`）。

### 5. 展示字段 (resultFields)

```javascript
resultFields: [
  { key: 'checkResult', label: '核验结果', format: 'badge' },
]
```

| 字段 | 说明 |
|------|------|
| `key` | 后端返回数据中的键名 |
| `label` | 显示标签 |
| `format` | 渲染格式 |

#### format 格式类型

| 值 | 渲染效果 | 示例 |
|----|---------|------|
| `text` | 普通文本 | `数据正常` |
| `badge` | 彩色标签，自动配色 | `✅ 通过` `🟢 低风险` |
| `number` | 数字+星号图标 | `⭐ 85` |
| `warning` | 警告样式 | `⚠️ 连接超时` |
| `progress` | 进度条 | `████░░░░ 75%` |
| `link` | 可点击链接 | `🔗 查看详情` |

#### badge 自动配色规则

根据文本内容自动匹配颜色：

| 文本特征 | 颜色 | 图标 |
|---------|------|------|
| 包含"通过"、"成功"、"合格"、"低" | 绿色 | 🟢 |
| 包含"失败"、"错误"、"拒绝"、"高" | 红色 | 🔴 |
| 包含"警告"、"注意"、"中" | 黄色 | 🟡 |
| 包含"进行"、"处理"、"未知" | 蓝色 | 🔵 |
| 其他 | 灰色 | ⚪ |

---

## Mock 模式

### 切换方式

编辑 `background.js` 文件开头：

```javascript
// ========== Mock 模式开关 ==========
const WATCH_MOCK_MODE = true;  // true = Mock 模式，false = 真实接口
```

### Mock 数据配置

```javascript
const WATCH_MOCK_DATABASE = {
  'rule-1': {
    success: true,
    result: {
      checkResult: '核验通过',
      riskLevel: '低风险',
      suggestion: '数据正常，可继续操作',
      score: 85,
    }
  },
  'rule-2': { ... },
};
```

添加新规则的 Mock 数据：

```javascript
'rule-3': {
  success: true,
  result: {
    checkResult: '测试通过',
    message: '测试数据正常',
  }
},
```

---

## 后端接口规范

### 请求格式

报文自动包裹元数据 `{ ruleId, ruleName, capturedAt, data }`。`data` 内部结构由 payloadTemplate 决定：配了 payloadTemplate 时按其映射（常用于英文 key），未配时 `data` = capturedData 原始中文 key map。

```json
POST /api/analyze
Content-Type: application/json

{
  "ruleId": "rule-1",
  "ruleName": "订单面板",
  "capturedAt": 1723358400000,
  "data": {
    "orderId": "ORD20240811001",
    "amount": "¥128,000.00"
  }
}
```

> 未配 payloadTemplate 时，`data` 直接是表格解析出的中文 key map：`{ "订单号": "ORD...", "金额": "¥..." }`。

### 响应格式

```json
{
  "success": true,
  "ruleId": "rule-1",
  "result": {
    "checkResult": "核验通过",
    "riskLevel": "低风险",
    "suggestion": "数据正常，可继续操作",
    "score": 85
  },
  "timestamp": 1723358400500
}
```

### 错误响应

```json
{
  "success": false,
  "ruleId": "rule-1",
  "error": "接口连接超时"
}
```

---

## 面板操作

| 操作 | 说明 |
|------|------|
| 拖拽标题栏 | 移动面板位置 |
| 拖拽右下角 | 调整面板宽度 |
| 点击 [−] | 最小化到角落图标 |
| 点击角落图标 | 恢复面板 |
| 点击 [×] | 关闭面板 |
| 点击 [重新检测] | 重新调用后端 |

---

## 配置示例

### 示例 1：订单核验

```javascript
{
  id: 'order-check',
  name: '订单核验',
  conditions: {
    logic: 'AND',
    items: [
      { type: 'textContains', selector: '.order-title', value: '订单' },
      { type: 'textNotEmpty', selector: '.order-id' },
    ],
  },
  captureSelectors: [
    { selector: '.order-id', key: 'orderId', label: '订单号' },
    { selector: '.amount', key: 'amount', label: '金额' },
    { selector: '.customer', key: 'customer', label: '客户' },
  ],
  endpoint: {
    url: 'https://api.example.com/order/check',
    method: 'POST',
  },
  resultFields: [
    { key: 'checkStatus', label: '核验状态', format: 'badge' },
    { key: 'riskLevel', label: '风险等级', format: 'badge' },
    { key: 'suggestion', label: '建议', format: 'text' },
  ],
}
```

### 示例 2：用户验证

```javascript
{
  id: 'user-verify',
  name: '用户验证',
  conditions: {
    logic: 'AND',
    items: [
      { type: 'textContains', selector: '.user-title', value: '用户' },
      { type: 'textMatches', selector: '.phone', pattern: '^1[3-9]\\d{9}$' },
    ],
  },
  captureSelectors: [
    { selector: '.user-id', key: 'userId', label: '用户ID' },
    { selector: '.phone', key: 'phone', label: '手机号' },
  ],
  endpoint: {
    url: 'https://api.example.com/user/verify',
    method: 'POST',
  },
  resultFields: [
    { key: 'verifyResult', label: '验证结果', format: 'badge' },
    { key: 'creditScore', label: '信用评分', format: 'number' },
    { key: 'warning', label: '风险提示', format: 'warning' },
  ],
}
```

### 示例 3：多条件 OR 组合

```javascript
{
  id: 'status-check',
  name: '状态检查',
  conditions: {
    logic: 'OR',  // 任一条件满足即可
    items: [
      { type: 'textContains', selector: '.status', value: '已完成' },
      { type: 'textContains', selector: '.status', value: '已取消' },
      { type: 'textContains', selector: '.status', value: '待处理' },
    ],
  },
  captureSelectors: [
    { selector: '.status', key: 'status', label: '状态' },
  ],
  endpoint: {
    url: 'https://api.example.com/status/check',
    method: 'POST',
  },
  resultFields: [
    { key: 'result', label: '检查结果', format: 'text' },
  ],
}
```

---

## 注意事项

1. **选择器**：确保 CSS 选择器能准确匹配目标元素
2. **条件组合**：合理使用 AND/OR 逻辑
3. **Mock 切换**：从 Mock 切换到真实接口时，只需修改 `WATCH_MOCK_MODE` 和 `endpoint.url`
4. **后端返回**：确保后端返回的字段与 `resultFields` 中的 `key` 对应
5. **面板位置**：面板位置和大小会自动保存到浏览器存储

---

## 文件清单

| 文件 | 说明 |
|------|------|
| `content.js` | 包含 `ResultPanel`、`ConditionWatcher`、`ContentCapture` 类 |
| `background.js` | 包含 Mock 数据库和后端请求处理 |
| `styles.css` | 面板样式 |
| `test-page.html` | 功能测试页面 |
