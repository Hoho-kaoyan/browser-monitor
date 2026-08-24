# Ajax 拦截器启用指南

当前 `pageScripts/ajax-interceptor.js` 已被**搁置**：文件保留在原位置，方法实现完整保留，仅在 `content.js` 中不再调用。需要把响应转发到后端做 Excel 比对时，按下方步骤恢复即可。

## 当前状态

| 环节 | 状态 |
|------|------|
| `pageScripts/ajax-interceptor.js` 文件 | 保留 |
| `manifest.json` 中 `web_accessible_resources` 声明 | 保留 |
| `content.js` 中 `injectAjaxInterceptor()` 方法 | 保留 |
| `content.js` 中 `setupAjaxEventListeners()` 方法 | 保留 |
| `background.js` 中 `forwardResponseToBackend` | 保留 |
| 构造函数里的注入调用 | **已注释** |
| `init()` 里的事件监听调用 | **已注释** |
| 拦截链路相关 `console.log` | **已删除**（保留 `console.error`/`warn`） |

搁置后页面不再注入拦截器脚本，`ajaxResponse` 事件不再发出，后端比对功能静默。元素监控、计时、文字检测、灯泡提示等核心功能不受影响。

## 启用步骤

### 1. 取消 `content.js` 中两处注释

`content.js` 构造函数（约 38-40 行）：

```js
// 拦截器已搁置：保留文件与方法实现，仅不在构造函数启用。启用方式见 ENABLE_GUIDE.md
// this.injectAjaxInterceptor();
```

改为：

```js
// 立即注入拦截器脚本
this.injectAjaxInterceptor();
```

`content.js` 的 `init()` 方法末尾（约 116-118 行）：

```js
// 拦截器事件监听已随拦截器一并搁置，启用方式见 ENABLE_GUIDE.md
// this.setupAjaxEventListeners();
console.log('[Content] init 完成');
```

改为：

```js
this.setupAjaxEventListeners();
console.log('[Content] init 完成');
```

### 2. 确认 `manifest.json` 声明

`web_accessible_resources` 应包含 `pageScripts/ajax-interceptor.js`（默认已保留，无需改动）：

```json
"web_accessible_resources": [
  {
    "resources": ["timer-widget.html", "pageScripts/ajax-interceptor.js"],
    "matches": ["<all_urls>"]
  }
]
```

### 3. 确认后端地址

`background.js` 顶部 `BACKEND_URL` 指向运行中的后端服务（默认 `http://localhost:5001/api/process-request`）。如未启动后端，转发会失败但不会影响页面正常业务。

### 4. 重新加载扩展

在 `chrome://extensions` 点击扩展的「重新加载」，再刷新目标页面。打开 DevTools Console，看到 `[Ajax Interceptor] 🚀 脚本开始执行...` 即代表注入成功。

## 完整链路回顾

```
页面发起请求
    │
    ▼
ajax-interceptor.js（注入到页面上下文）
    │ 匹配 ajaxInterceptor_rules
    ▼
CustomEvent('ajaxResponse')  ← content.js setupAjaxEventListeners 监听
    │
    ▼
chrome.runtime.sendMessage({ type: 'forwardResponse' })
    │
    ▼
background.js → forwardResponseToBackend → POST BACKEND_URL
    │
    ▼
后端返回 { success, compareResults: [...] }
    │
    ▼
content.js updateCompareResults / refreshBulbState
```

## 验证启用是否生效

1. 刷新目标页面，Console 出现 `[Ajax Interceptor] 🚀 脚本开始执行...`
2. 触发一条被 `ajaxInterceptor_rules` 匹配的请求
3. 浮窗「请求响应」区域出现比对结果，或灯泡出现比对命中项

## 再次搁置

把上述两处调用重新注释即可。无需改动其他文件。
