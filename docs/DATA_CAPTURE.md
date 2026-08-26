# 数据抓取机制

## 概述

browser-monitor 的数据抓取由 `ContentCapture` 类提供，支持两种抓取方式：表格解析和元素选择器抓取。抓取结果为 `name → value` 的键值对，支持字段映射、数据增强、前端计算。

## 核心方法

### 1. captureTable（表格解析）

**功能**：自动解析表格，将 `name → value` 存储为对象

**配置**：
```javascript
table: {
  scopeSelector: '#trade-panel',      // 表格容器根
  rowSelector: '.info-row',            // 每行选择器
  nameSelector: '.info-label',         // 行内 name 元素
  descSelector: '.info-value',         // 行内 value 元素
}
```

**示例 HTML**：
```html
<div class="info-row">
  <div class="info-label">转出币种</div>
  <div class="info-value">USD</div>
</div>
<div class="info-row">
  <div class="info-label">转出金额</div>
  <div class="info-value">10000</div>
</div>
```

**抓取结果**：
```javascript
{
  "转出币种": "USD",
  "转出金额": "10000",
}
```

**逻辑**：
1. 在 `scopeSelector` 子树内查找所有 `rowSelector` 元素
2. 每行分别查找 `nameSelector` 和 `descSelector`
3. name 去除冒号、空白后作为 key，desc 去空白后作为 value
4. 重复 name 时后者覆盖前者

### 2. captureElements（元素选择器抓取）

**功能**：抓取表格外的零散元素（如徽章、独立字段）

**配置**：
```javascript
captureSelectors: [
  { selector: '#order-panel .badge', key: '徽章' },
]
```

**抓取结果**：
```javascript
{
  "徽章": "VIP",
}
```

### 3. buildPayload（请求体构建）

**功能**：构建请求体，支持模板变量替换和字段映射

**模板变量替换**：
```javascript
payloadTemplate: {
  orderId: '${订单号}',
  amount: '${金额}',
}
```

**字段映射（matchKeysMap）**：
```javascript
matchKeysMap: {
  '产品大类': { target: '产品大类', truncate: 4 },  // 截取前 4 位
  '产品子类': '产品子类',                     // 直接映射
}
```

## 汇率监控扩展机制

### 4. getBusinessKeyName（获取联机交易码）

**功能**：从表快照（infoTable）的 `businessKeyName` 字段获取联机交易码

**配置**：
```javascript
config: {
  infoTable: {
    selector: '.prompt-table-common',
    rowSelector: '.content',
    nameSelector: '.name',
    descSelector: '.desc',
  },
  businessKeyName: '交易码',  // 表中 name 等于此值的行，取其 desc 作为业务分组 key
}
```

**返回**：`'57013'` / `'21076'` / `null`（未获取到）

### 5. applyFieldMappings（字段映射）

**功能**：按联机交易码动态选择字段名，解决同一表格不同交易码时字段名不同的问题

**配置**：
```javascript
fieldMappings: {
  '57013': {
    outCurrency: '转出币种',     // 交易码 57013 的转出币种字段名
    outAmount: '转出金额',
    inCurrency: '转入币种',
    inAmount: '转入金额',
    baseRate: '基准汇率',
    bp: '优惠BP',
  },
  '21076': {
    outCurrency: '卖出币种',     // 交易码 21076 的转出币种字段名
    ...
  },
  'default': {
    outCurrency: '转出币种',     // 默认兜底字段名
    ...
  },
}
```

**逻辑**：
1. 优先使用 `fieldMappings[businessKeyName]`
2. 不匹配时使用 `fieldMappings['default']`
3. 将原始 `capturedData` 的字段值映射到统一的目标 key

### 6. enrichForexData（汇率数据增强）

**功能**：解析币种、判断场景、计算最终汇率

#### 6.1 无 label 币种解析

**问题**：表格中有些行没有 label，直接显示 `0xx-JPY-日元` 格式

**解析逻辑**：
```javascript
const match = value && String(value).match(/^\d+-(\w+)-/);
if (match) {
  const code = match[1];  // 提取币种代码（JPY）
  currencyMap[`row_${index}`] = { code, raw: value, index };
}
```

#### 6.2 位置归属（离谁近归谁）

**问题**：无 label 的币种行，判断属于转出还是转入

**逻辑**：
1. 找到"转出币种"和"转入币种"有 label 行的行号
2. 遍历无 label 币种行，计算行号距离
3. 距离"转出币种"更近 → 归入转出币种；否则归入转入币种

**示例**：
```
行 0: name="转出币种", desc="USD"
行 1: name="", desc="001-JPY-日元"      → 离行 0 近，归入转出
行 2: name="转入币种", desc="CNY"
行 3: name="", desc="002-EUR-欧元"      → 离行 2 近，归入转入
```

#### 6.3 场景判断

**规则**：
- 转出币种是 CNY → 购汇
- 转入币种是 CNY → 结汇
- 都是 CNY 或都不是 CNY → 场景为空（兜底展示）

**代码**：
```javascript
const cnyCode = rule.cnyCode || 'CNY';
let scenario = '';
if (outCurrencyCode === cnyCode && inCurrencyCode !== cnyCode) {
  scenario = '购汇';
} else if (inCurrencyCode === cnyCode && outCurrencyCode !== cnyCode) {
  scenario = '结汇';
}
```

#### 6.4 最终汇率计算

**规则**：
- 非特殊币种（JPY/KRW）：`最终汇率 = 基准汇率 + BP / 100`
- 特殊币种：`最终汇率 = 基准汇率 + BP / 10000`（BP 先 × 100 再除以 10000 = BP / 100）

**示例**：
- 非特殊：基准 7.25，BP 100 → `7.25 + 100/100 = 8.25`
- 特殊：基准 7.25，BP 100 → `7.25 + 100/10000 = 7.2601`

**代码**：
```javascript
const isSpecial = rule.specialCurrencies?.includes(outCurrencyCode) ||
                  rule.specialCurrencies?.includes(inCurrencyCode);
if (baseRate > 0) {
  if (isSpecial) {
    finalRate = baseRate + bp / 10000;
  } else {
    finalRate = baseRate + bp / 100;
  }
}
```

## 数据流向总结

```
DOM 表格
  ↓
captureTable（name → value）
  ↓
getBusinessKeyName（获取交易码）
  ↓
applyFieldMappings（字段映射）
  ↓
enrichForexData（解析币种、场景、计算）
  ↓
ResultPanel（展示）
```

## 边界情况处理

| 边界情况 | 处理方式 |
|---------|---------|
| 无 label 币种解析失败 | Fallback 到有 label 行的值 |
| 位置归属失败（找不到转出/转入行号） | 不归属，显示原始抓取值 |
| 交易码不匹配 | 使用 `default` 字段映射 |
| 场景无法判断（都是 CNY 或都不是） | scenario 为空字符串，ResultPanel 展示「—」 |
| baseRate 或 bp 非数字 | 当作 0 或 null |
| 转入手工汇率为空 | 不展示面板（直接 return） |
