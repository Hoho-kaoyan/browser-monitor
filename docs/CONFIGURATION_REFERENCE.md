# 配置参考手册

## 概述

browser-monitor 的所有核心行为通过 `content.js` 的 `config` 对象配置。本手册提供完整的配置示例和字段说明。

## 顶层配置结构

```javascript
const config = {
  // 计时器配置
  enableStats: true,
  targetSelector: '#parent-id #child-id',
  buttonTarget: { ... },
  buttonSelector: '#submit-button',
  warningTime: 5,
  dangerTime: 10,
  monitorInterval: 100,
  
  // 文字检测灯泡配置
  textCheckConfig: [ ... ],
  blinkFrequency: 1000,
  bulbSize: 1.5,
  
  // 结果面板监控规则配置
  watchRules: [ ... ],
  resultPanel: { ... },
  
  // 业务信息表结构（用于表快照）
  infoTable: { ... },
  businessKeyName: '交易码',
};
```

## watchRules 配置

### 完整示例

```javascript
watchRules: [
  {
    id: 'deposit-check',               // 规则唯一标识
    name: '单位定期存款提示',            // 显示名称
    
    // 触发条件
    conditions: {
      logic: 'AND',                     // 组合逻辑：AND / OR
      items: [                          // 条件数组
        {
          type: 'textContains',          // 条件类型
          selector: '#deposit-panel .title',
          value: '存款',
        },
        {
          type: 'textNotEmpty',
          selector: '#deposit-panel .info-value',
        },
      ],
    },
    
    // 表格解析（name → value）
    table: {
      scopeSelector: '#deposit-panel',
      rowSelector: '.info-row',
      nameSelector: '.info-label',
      descSelector: '.info-value',
    },
    
    // 零散元素抓取（可选）
    captureSelectors: [
      { selector: '#order-panel .badge', key: '徽章' },
    ],
    
    // 抓取后只展示这些字段（可选）
    captureDisplayFields: [
      '产品大类',
      '产品子类',
    ],
    
    // 字段映射（汇率专用，可选）
    fieldMappings: {
      '57013': {
        outCurrency: '转出币种',
        outAmount: '转出金额',
        inCurrency: '转入币种',
        inAmount: '转入金额',
        baseRate: '基准汇率',
        bp: '优惠BP',
      },
      '21076': { ... },
      'default': { ... },
    },
    
    // 特殊币种配置（汇率专用，可选）
    specialCurrencies: ['JPY', 'KRW'],
    cnyCode: 'CNY',
    
    // 后端接口配置（可选，不需要接口则不配）
    endpoint: {
      url: 'http://localhost:5002/api/panel/query',
      method: 'POST',
      timeout: 8000,
      payloadTemplate: { ... },
    },
    
    // 展示字段配置
    resultFields: [
      { key: '核心系统产品名称', label: '核心系统产品名称', format: 'text' },
      { key: '产品基准利率（%）', label: '产品基准利率（%）', format: 'text' },
      { key: '是否可议价', label: '是否可议价', format: 'badge' },
      { key: 'score', label: '评分', format: 'number' },
    ],
  },
],
```

## 字段说明

### conditions（触发条件）

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `logic` | string | 否 | 组合逻辑：`'AND'` / `'OR'`，默认 `AND` |
| `items` | array | 是 | 条件数组，每个条件对象见下表 |

#### 条件类型（type）

| type | 说明 | 配置示例 | 备注 |
|------|------|---------|------|
| `textContains` | 元素文本包含指定字符串 | `{ type: 'textContains', selector: '.title', value: '订单' }` | |
| `textEquals` | 元素文本等于指定字符串 | `{ type: 'textEquals', selector: '.status', value: '已完成' }` | |
| `textNotEmpty` | 元素文本非空 | `{ type: 'textNotEmpty', selector: '.order-id' }` | |
| `textMatches` | 元素文本匹配正则 | `{ type: 'textMatches', selector: '.phone', pattern: '^1[3-9]\\d{9}$' }` | |
| `elementExists` | 元素存在于 DOM | `{ type: 'elementExists', selector: '#submit-btn' }` | 找到元素即满足 |
| `elementVisible` | 元素可见（非 display:none） | `{ type: 'elementVisible', selector: '.modal' }` | |
| `attrEquals` | 元素属性等于指定值 | `{ type: 'attrEquals', selector: 'input', attr: 'name', value: 'username' }` | |
| `attrContains` | 元素属性包含指定值 | `{ type: 'attrContains', selector: 'img', attr: 'src', value: 'avatar' }` | |
| `textCheckMatched` | 文字检测当前有匹配 | `{ type: 'textCheckMatched' }` | 跨功能点联动，读 textCheckConfig 共享状态 |
| `textCheckTriggered` | 文字检测曾经匹配过 | `{ type: 'textCheckTriggered' }` | 跨功能点联动，读 textCheckConfig ever Set |

### table（表格解析）

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `scopeSelector` | string | 是 | 表格容器根选择器 |
| `rowSelector` | string | 是 | 每行选择器（在 scopeSelector 子树内查询） |
| `nameSelector` | string | 是 | 行内 name 元素选择器 |
| `descSelector` | string | 是 | 行内 value 元素选择器 |

### captureSelectors（零散元素抓取）

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `selector` | string | 是 | 元素选择器 |
| `key` | string | 是 | 存储的键名（抓取的 textContent 作为 value） |

### fieldMappings（字段映射，汇率专用）

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `manualRate` | string | 是 | 入口判断字段（转入手工汇率） |
| `outCurrency` | string | 是 | 转出币种字段名 |
| `outAmount` | string | 是 | 转出金额字段名 |
| `inCurrency` | string | 是 | 转入币种字段名 |
| `inAmount` | string | 是 | 转入金额字段名 |
| `baseRate` | string | 是 | 基准汇率字段名 |
| `bp` | string | 是 | 优惠 BP 字段名 |

### specialCurrencies（特殊币种，汇率专用）

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| - | array | 是 | 币种代码数组，如 `['JPY', 'KRW']` |

### resultFields（展示字段）

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `key` | string | 是 | 数据键名（对应 capturedData 或后端返回的 key） |
| `label` | string | 是 | 显示标签 |
| `format` | string | 是 | 格式类型：`text` / `badge` / `number` / `warning` / `progress` / `link` |

## resultPanel 配置

```javascript
resultPanel: {
  position: 'bottom-right',      // 面板位置：bottom-right / bottom-left / top-right / top-left
  width: 360,                    // 面板宽度（px）
  height: 400,                   // 面板高度（px）
  autoShow: true,                // 是否自动显示
  showIcon: true,                 // 是否显示最小化图标
},
```

## infoTable 配置（表快照）

```javascript
infoTable: {
  selector: '.prompt-table-common',
  rowSelector: '.content',
  nameSelector: '.name',
  descSelector: '.desc',
},
businessKeyName: '交易码',  // 表中 name 等于此值的行，取其 desc 作为业务分组 key
```

## textCheckConfig 配置（文字检测灯泡）

```javascript
textCheckConfig: [
  { selector: '.opr-toplist1-table_544Ty', texts: ['春天'] },
],
```

## 常见配置模式

### 模式 1：后端接口核验

```javascript
{
  id: 'rule-1',
  name: '订单面板',
  conditions: { logic: 'AND', items: [...] },
  table: { ... },
  endpoint: {
    url: 'http://localhost:5001/api/analyze',
    method: 'POST',
    timeout: 8000,
  },
  resultFields: [
    { key: 'checkResult', label: '核验结果', format: 'badge' },
  ],
}
```

### 模式 2：前端计算（汇率监控）

```javascript
{
  id: 'rule-forex',
  name: '汇率监控',
  conditions: { logic: 'AND', items: [...] },
  table: { ... },
  fieldMappings: { '57013': { ... }, '21076': { ... }, 'default': { ... } },
  specialCurrencies: ['JPY', 'KRW'],
  cnyCode: 'CNY',
  resultFields: [
    { key: 'scenario', label: '场景', format: 'text' },
    { key: 'finalRate', label: '最终汇率', format: 'number' },
  ],
}
```

**关键区别**：前端计算模式**不需要 endpoint**，在 `onConditionMet` 中识别 `fieldMappings` 存在时直接展示增强数据，不发送后端请求。

## 配置调试技巧

1. **查看抓取结果**：在 `onConditionMet` 中添加 `console.log('抓取数据:', capturedData)`
2. **验证字段映射**：打印 `mappedData` 查看映射后的键值对
3. **验证汇率计算**：打印 `enrichedData` 查看 scenario / finalRate
4. **监控交易码**：打印 `businessKeyName` 确认获取到正确的交易码
