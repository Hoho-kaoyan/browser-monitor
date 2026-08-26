# 整体架构设计

## 概述

browser-monitor 是一个 Chrome 扩展，用于监控交易画面中的数据变化，并在 ResultPanel 中展示实时核验结果。系统采用模块化设计，各组件职责清晰，便于扩展。

## 模块划分

### 1. ElementMonitor（主控制器）
- **职责**：协调所有模块，管理计时器、文字检测、规则引擎、结果面板
- **核心功能**：
  - 初始化各子模块（ConditionWatcher、ResultPanel）
  - 监听 Chrome 消息（popup 交互）
  - 管理浮窗显示/隐藏
  - 调度规则触发（`onConditionMet` / `onConditionLeft`）
- **扩展点**：
  - `onConditionMet`：支持规则级别的数据增强钩子（如汇率监控的字段映射、前端计算）
  - 配置化的 `watchRules`：每条规则可独立配置触发条件、抓取方式、展示字段

### 2. ConditionWatcher（条件引擎）
- **职责**：轮询检测规则条件是否满足，维护状态机（首次出现/消失/持续）
- **核心功能**：
  - 500ms 轮询每条规则的 `conditions` 配置
  - 支持逻辑组合（AND/OR）
  - 支持 8 种条件类型：`textContains`、`textEquals`、`textNotEmpty`、`textMatches`、`elementExists`、`elementVisible`、`attrEquals`、`attrContains`、`textCheckMatched`、`textCheckTriggered`
- **状态管理**：
  - `lastMatchState`：规则当前是否满足
  - `hasLeft`：规则是否曾经满足后消失（用于区分"首次出现"和"消失后再次出现"）
  - `textMatchState`：文字检测共享状态（current / ever Set）

### 3. ResultPanel（结果面板）
- **职责**：展示规则检测结果的浮窗面板
- **核心功能**：
  - 可拖拽/缩放/最小化的浮窗
  - 多规则卡片堆叠展示
  - 9 种状态渲染（loading / loading-stuck / capture-empty / success / empty / error-timeout / error-http / error-backend）
  - 两列表格布局（紧凑式，支持字号调节）
- **扩展点**：
  - `renderRuleCard` / `renderField`：可自定义渲染逻辑
  - 字号调节：通过 `panel.style.fontSize` 继承实现

### 4. ContentCapture（数据抓取工具）
- **职责**：从页面 DOM 抓取数据，提供静态方法服务多规则场景
- **核心功能**：
  - `captureTable`：自动解析表格（name → value）
  - `captureElements`：按选择器抓取零散元素
  - `buildPayload`：构建请求体（支持变量替换、字段映射）
- **扩展方法**（汇率监控新增）：
  - `getBusinessKeyName`：从表快照获取联机交易码
  - `applyFieldMappings`：按交易码动态映射字段名
  - `enrichForexData`：解析币种、判断场景、计算最终汇率

## 数据流向

```
DOM 页面
  ↓
ConditionWatcher（条件检测）
  ↓
onConditionMet（触发回调）
  ↓
ContentCapture（数据抓取）
  ├─ captureTable
  ├─ captureElements
  └─ enrichForexData（汇率增强）
  ↓
ResultPanel（展示）
```

## 扩展机制

### 规则级别扩展（不改动现有功能）

在 `onConditionMet` 中增加规则类型判断钩子：

```javascript
if (rule.fieldMappings) {
  // 汇率监控逻辑：字段映射 + 前端计算
  // 不发送后端请求，直接展示增强数据
  return;
}

// 其他规则继续原有流程（发送后端请求）
```

### 字段映射机制

不同联机交易码（businessKeyName）对应不同字段名：

```javascript
fieldMappings: {
  '57013': { outCurrency: '转出币种', ... },
  '21076': { outCurrency: '卖出币种', ... },
  'default': { outCurrency: '转出币种', ... },
}
```

### 数据增强流程

1. 抓取原始数据（`capturedData`）
2. 获取 `businessKeyName`（从表快照）
3. 应用字段映射（`applyFieldMappings`）
4. 增强汇率数据（`enrichForexData`）：
   - 解析无 label 币种（`0xx-JPY-日元` → `JPY`）
   - 按位置归属（离"转出/转入"近 → 归谁）
   - 场景判断（转出 CNY → 购汇；转入 CNY → 结汇）
   - 计算最终汇率（特殊币种 BP/10000，非特殊 BP/100）

## 配置驱动

所有核心行为均可通过 `content.js` 的 `config` 配置：

- `targetSelector`、`buttonSelector`：计时器目标
- `infoTable`、`businessKeyName`：表快照配置
- `textCheckConfig`：文字检测灯泡配置
- `watchRules`：监控规则配置（条件、抓取、映射、展示）

## 兼容性保证

- **向后兼容**：新增功能（字段映射、汇率增强）仅在 `rule.fieldMappings` 存在时触发，不影响现有规则
- **降级兜底**：交易码不匹配时使用 `default` 字段映射；币种解析失败时使用有 label 行的值
- **错误隔离**：单条规则解析失败不影响其他规则（ResultPanel 独立卡片展示）
