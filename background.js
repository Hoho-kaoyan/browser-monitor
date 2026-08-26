/**
 * Background Script - 后台脚本（兼容 Manifest V2 和 V3）
 * 
 * 核心功能:
 * 1. 接收来自content script转发的Ajax响应信息
 * 2. 将响应信息转发到后端服务器进行处理
 * 
 * 数据流向:
 * content script → background → 后端
 */

// ========== 后端配置 ==========
// 后端服务器地址（直接在此处修改）
const BACKEND_URL = 'http://localhost:5001/api/process-request';

// ========== Mock 模式开关 ==========
// true = 使用 Mock 数据，false = 使用真实接口
const WATCH_MOCK_MODE = false;

// ========== Mock 数据库 ==========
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
  'rule-2': {
    success: true,
    result: {
      checkResult: '需要人工审核',
      riskLevel: '中风险',
      suggestion: '建议核对以下信息',
      score: 60,
    }
  },
  'rule-3': {
    success: true,
    result: {
      checkResult: '测试通过',
      message: '空值测试正常',
    }
  },
};

// ========== Mock 处理函数 ==========
async function handleMockRequest(ruleId, payload) {
  console.log('[Background] Mock 模式：模拟请求', { ruleId, payload });

  // 模拟网络延迟（300-800ms）
  await new Promise(resolve => setTimeout(resolve, 300 + Math.random() * 500));

  // 查找对应规则的 Mock 数据
  const mockData = WATCH_MOCK_DATABASE[ruleId];

  if (mockData) {
    // 每次返回随机分数（模拟真实场景）
    const result = { ...mockData };
    if (result.result && result.result.score !== undefined) {
      result.result.score = Math.floor(Math.random() * 30) + 70;
    }
    return { ...result, timestamp: Date.now() };
  }

  return {
    success: false,
    ruleId: ruleId,
    error: `Mock 模式：未找到规则 "${ruleId}" 的 Mock 数据`,
  };
}

// ========== 真实接口处理函数 ==========
async function handleRealWatchRequest(endpoint, payload) {
  console.log('[Background] 真实接口：发送请求', { endpoint, payload });
  console.log('[Background] 请求体字符串:', JSON.stringify(payload));

  // 加密口子：endpoint.encrypt 声明时走加密分支（暂未实现，暂以明文发送）
  let finalBody = JSON.stringify(payload);
  if (endpoint.encrypt) {
    console.log('[Background] ⚠️ 检测到 endpoint.encrypt 配置，加密尚未实现，暂以明文发送', endpoint.encrypt);
    // TODO: 按 endpoint.encrypt.{algorithm, keyRef, scope} 对 payload 加密后赋值 finalBody
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), endpoint.timeout || 8000);

  try {
    const response = await fetch(endpoint.url, {
      method: endpoint.method || 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: finalBody,
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    // HTTP 层异常：非 2xx 状态码
    if (!response.ok) {
      return {
        success: false,
        ruleId: payload.ruleId,
        errorType: 'http',
        error: `服务异常（HTTP ${response.status}）`,
      };
    }

    // 响应体非合法 JSON 归为后端异常
    let data;
    try {
      data = await response.json();
    } catch (e) {
      return {
        success: false,
        ruleId: payload.ruleId,
        errorType: 'backend',
        error: '后端返回了无法解析的内容',
      };
    }
    console.log('[Background] 后端响应:', data);
    // 标准化返回格式
    const ok = data.success === true;
    return {
      success: ok,
      data: data.data,
      error: data.message,
      message: data.message,
      errorType: ok ? undefined : 'backend',
    };

  } catch (error) {
    clearTimeout(timeoutId);

    if (error.name === 'AbortError') {
      return {
        success: false,
        ruleId: payload.ruleId,
        errorType: 'timeout',
        error: '请求超时，请检查网络',
      };
    }

    return {
      success: false,
      ruleId: payload.ruleId,
      errorType: 'backend',
      error: error.message || '网络请求失败',
    };
  }
}

chrome.runtime.onInstalled.addListener(() => {
  // 插件已安装
});

/**
 * 消息监听器 - 处理来自 content script 和 popup 的消息
 */
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === 'forwardResponse') {
    forwardResponseToBackend(request.responseData, sendResponse);
    return true;
  }

  if (request.type === 'addSample') {
    addSample(request.sample)
      .then(() => sendResponse({ success: true }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.action === 'openStats') {
    const url = chrome.runtime.getURL('stats.html');
    chrome.tabs.create({ url }, (tab) => {
      sendResponse({ success: true, tab: tab });
    });
    return true;
  }

  if (request.type === 'queryAvg') {
    queryAvgByBusiness(request.business)
      .then((data) => sendResponse({ success: true, data }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (request.type === 'queryAllAvg') {
    queryAllAvg(request.timeRange || null)
      .then((data) => sendResponse({ success: true, data }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true;
  }

  // ========== 新增：处理监控规则的后端接口调用 ==========
  if (request.type === 'callWatchEndpoint') {
    const { endpoint, payload, ruleId } = request;
    // 直接使用来源 tab 的 ID，避免 tabs.query 因 tab 切换而找错目标
    const tabId = sender.tab?.id;

    if (!tabId) {
      console.warn('[Background] callWatchEndpoint: 无法获取来源 tabId，消息无法回传');
      sendResponse({ success: false });
      return true;
    }

    // 根据模式选择处理方式
    if (WATCH_MOCK_MODE) {
      handleMockRequest(ruleId, payload).then((response) => {
        chrome.tabs.sendMessage(tabId, {
          type: 'watchEndpointResponse',
          ruleId: ruleId,
          success: response.success,
          data: response.result,
          error: response.error,
        });
        sendResponse({ success: true });
      });
    } else {
      handleRealWatchRequest(endpoint, payload).then((response) => {
        chrome.tabs.sendMessage(tabId, {
          type: 'watchEndpointResponse',
          ruleId: ruleId,
          success: response.success,
          data: response.data,
          error: response.error || response.message,
          errorType: response.errorType,
        });
        sendResponse({ success: true });
      });
    }
    return true;
  }

  // V3需要返回true来保持消息通道打开（如果使用异步操作）
  return true;
});

/**
 * 转发响应到后端服务器
 * 
 * 功能流程:
 * 1. 使用fetch发送POST请求到后端
 * 2. 后端接收响应数据，可以进行进一步处理（如Excel比对等）
 * 3. 将处理结果返回给调用者(content script)
 * 
 * @param {Object} responseData - 响应数据对象，包含:
 *   - requestId: 请求唯一标识
 *   - url: 响应URL
 *   - method: 请求方法
 *   - status: HTTP状态码
 *   - statusText: 状态文本
 *   - response: 响应内容
 *   - responseText: 响应文本
 *   - headers: 响应头对象
 *   - matchedRule: 匹配到的拦截规则key
 *   - isModified: 响应是否被拦截器修改
 * @param {Function} sendResponse - 响应回调函数
 */
function forwardResponseToBackend(responseData, sendResponse) {
  // 直接使用配置的后端地址
  const backendUrl = BACKEND_URL;

  // ========== 发送响应到后端 ==========
  fetch(backendUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      type: 'response',  // 标识这是响应数据（区别于请求数据）
      requestId: responseData.requestId,
      url: responseData.url,
      method: responseData.method,
      status: responseData.status,
      statusText: responseData.statusText,
      response: responseData.response,
      responseText: responseData.responseText,
      headers: responseData.headers,
      matchedRule: responseData.matchedRule,
      isModified: responseData.isModified
    })
  })
  // ========== 处理HTTP响应 ==========
  .then(response => {
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    return response.json();
  })
  // ========== 处理后端返回结果并回传 content script ==========
  .then(result => {
    sendResponse({
      success: true,
      data: result
    });
  })
  .catch(error => {
    console.error('[Background] ❌ 转发响应到后端失败:', {
      error: error.message,
      backendUrl: backendUrl,
      requestId: responseData.requestId,
      url: responseData.url
    });
    
    sendResponse({
      success: false,
      error: error.message
    });
  });
}

// ========== 计时样本持久化（IndexedDB） ==========
// 数据归属：chrome-extension://<id>/ origin，跨所有 tab 共享，浏览器重启不丢。
// 手动查看：chrome://extensions → 本扩展「Service Worker」→ DevTools → Application → IndexedDB。

const SAMPLE_DB_NAME = 'monitor-db';
const SAMPLE_DB_VERSION = 1;
const SAMPLE_STORE = 'samples';

let _sampleDbPromise = null;

function getSampleDb() {
  if (_sampleDbPromise === null || _sampleDbPromise._failed) {
    _sampleDbPromise = new Promise((resolve, reject) => {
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
      req.onsuccess = () => {
        _sampleDbPromise._failed = false;
        resolve(req.result);
      };
      req.onerror = () => {
        _sampleDbPromise._failed = true;
        reject(req.error);
      };
    });
  }
  return _sampleDbPromise;
}

async function addSample(sample) {
  const db = await getSampleDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SAMPLE_STORE, 'readwrite');
    tx.objectStore(SAMPLE_STORE).add(sample);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

async function getAllSamples() {
  const db = await getSampleDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SAMPLE_STORE, 'readonly');
    const req = tx.objectStore(SAMPLE_STORE).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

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

async function queryAvgByBusiness(business) {
  const all = await getAllSamples();
  return aggregateSamples(all).find((x) => x.business === business) || null;
}

async function queryAllAvg(timeRange = null) {
  let samples = await getAllSamples();

  // 支持时间范围过滤
  if (timeRange === 'today') {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayStart = today.getTime();
    samples = samples.filter(s => s.ts >= todayStart);
  }

  return aggregateSamples(samples);
}

