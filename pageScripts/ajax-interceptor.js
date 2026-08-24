/**
 * Ajax 请求拦截器
 * 
 * 功能概述:
 * 1. 拦截页面中所有的 XMLHttpRequest 和 fetch 请求
 * 2. 根据配置的规则匹配请求URL和方法
 * 3. 可以修改请求参数(请求头、请求体、URL)和响应内容
 * 4. 只将匹配到规则的响应信息通过 CustomEvent 发送到 content script
 * 
 * 工作模式:
 * - 普通模式(isExpert=false): 直接替换响应内容,可选择是否强制返回200状态码
 * - 专家模式(isExpert=true): 使用自定义函数动态生成请求和响应
 * 
 * 数据流向:
 * 页面发起请求 → ajax-interceptor拦截 → 检查规则匹配 → 修改请求/响应 
 * → 只发送匹配到规则的响应CustomEvent → content script监听 → 转发到background → 转发到后端服务器
 * 
 * 转发策略:
 * - 只转发匹配到规则的响应（response）到后端
 * - 不再转发请求（request）信息
 */
(function() {
  'use strict';
  
  // 立即输出日志，确认脚本已开始执行
  console.log('[Ajax Interceptor] 🚀 脚本开始执行...');

  // 命名空间，避免全局污染
  const ajaxInterceptor = {
    // ========== 配置设置 ==========
    settings: {
      ajaxInterceptor_switchOn: true,     // 是否启用拦截器（总开关）
      ajaxInterceptor_always200On: true,   // 普通模式下是否强制返回200状态码
      ajaxInterceptor_rules: [
        // 规则1: 拦截用户检查API请求，转发到后端进行Excel比对
        {
          key: 'api-check-user',
          label: '拦截用户检查API（转发到后端）',
          switchOn: true,
          filterType: 'normal',        // 普通匹配（字符串包含）
          limitMethod: 'GET',          // 只匹配 GET 请求
          match: 'api/check-user',     // 匹配包含 "api/check-user" 的URL
          isExpert: false,             // 普通模式
          forwardToBackend: true       // 转发到后端进行Excel比对
          // 不设置 overrideTxt，让原始响应正常返回
        },
        // 规则2: 拦截用户验证API请求，转发到后端进行Excel比对
        {
          key: 'api-verify-user',
          label: '拦截用户验证API（转发到后端）',
          switchOn: true,
          filterType: 'normal',        // 普通匹配（字符串包含）
          limitMethod: 'GET',          // 只匹配 GET 请求
          match: 'api/verify-user',    // 匹配包含 "api/verify-user" 的URL
          isExpert: false,             // 普通模式
          forwardToBackend: true       // 转发到后端进行Excel比对
          // 不设置 overrideTxt，让原始响应正常返回
        }
      ],
    },
    
    // 保存原始的 XMLHttpRequest 和 fetch
    originalXHR: window.XMLHttpRequest,
    originalFetch: window.fetch.bind(window),
    
    /**
     * 获取完整的URL（处理相对路径）
     */
    getCompleteUrl(inputUrl) {
      let url = inputUrl.trim();
      const protocol = window.location.protocol;
      const host = window.location.host;
      const currentUrl = window.location.href;
      
      try {
        // 如果解析成功，表示输入是完整的URL，不需要处理
        new URL(url);
      } catch (e) {
        if (url.startsWith("./") || url.startsWith("../")) {
          // 相对路由
          url = new URL(url, currentUrl).href;
        } else if (url.startsWith("//")) {
          // 只缺少协议，补全协议
          url = protocol + url;
        } else {
          // 既没有协议也没有域名，补全域名和协议
          url = protocol + "//" + host + (url.startsWith("/") ? "" : "/") + url;
        }
      }
      return url;
    },
    
    /**
     * 获取URL中的查询参数
     */
    getRequestParams(requestUrl) {
      if (!requestUrl) {
        return null;
      }
      const paramStr = requestUrl.split('?').pop();
      const keyValueArr = paramStr.split('&');
      let keyValueObj = {};
      keyValueArr.forEach((item) => {
        // 保证中间不会把=给忽略掉
        const itemArr = item.replace('=', '〓').split('〓');
        const itemObj = {
          [itemArr[0]]: itemArr[1]
        };
        keyValueObj = Object.assign(keyValueObj, itemObj);
      });
      return keyValueObj;
    },
    
    /**
     * 获取匹配到的规则项
     * 
     * 匹配逻辑:
     * 1. 遍历所有规则(ajaxInterceptor_rules数组)
     * 2. 对每个规则检查:
     *    - switchOn: 规则是否启用
     *    - limitMethod: 请求方法是否匹配(ALL表示匹配所有方法)
     *    - match: URL是否匹配(支持普通字符串包含和正则表达式匹配)
     * 3. 返回第一个匹配的规则，如果都不匹配则返回 null
     * 
     * @param {string} thisRequestUrl - 完整的请求URL
     * @param {string} thisMethod - 请求方法(GET/POST/PUT/DELETE等)
     * @returns {Object|null} 匹配到的规则对象，包含以下关键字段:
     *   - key: 规则唯一标识
     *   - label: 规则描述
     *   - filterType: 匹配类型('normal'普通匹配 或 'regex'正则匹配)
     *   - limitMethod: 限制的请求方法
     *   - match: 匹配字符串或正则表达式
     *   - isExpert: 是否为专家模式
     *   - forwardToBackend: 是否转发到后端(默认true)
     *   - overrideTxt: 普通模式的替换文本
     *   - overrideResponseFunc: 专家模式的响应函数字符串
     *   - overrideHeadersFunc: 专家模式的请求头修改函数字符串
     *   - overridePayloadFunc: 专家模式的请求体修改函数字符串
     */
    getMatchedInterface({ thisRequestUrl = '', thisMethod = '' }) {
      console.log('[Ajax Interceptor] 开始匹配规则:', { url: thisRequestUrl, method: thisMethod, rulesCount: ajaxInterceptor.settings.ajaxInterceptor_rules.length });
      
      // 使用 find 遍历所有规则，返回第一个匹配的规则
      const matched = ajaxInterceptor.settings.ajaxInterceptor_rules.find(item => {
        const {
          filterType = 'normal',      // 匹配类型：'normal' 普通匹配(字符串包含) 或 'regex' 正则匹配
          limitMethod = 'ALL',        // 限制请求方法：'ALL'匹配所有 或 'GET'、'POST' 等具体方法
          switchOn = true,            // 规则是否启用
          match                       // 匹配字符串或正则表达式
        } = item;
        
        // 步骤1: 检查请求方法是否匹配
        const matchedMethod = thisMethod === limitMethod || limitMethod === 'ALL';
        
        // 步骤2: 检查URL是否匹配
        // - normal模式: 检查URL中是否包含match字符串
        // - regex模式: 使用正则表达式匹配URL
        const matchedRequest = (filterType === 'normal' && thisRequestUrl.indexOf(match) > -1) ||
          (filterType === 'regex' && thisRequestUrl.match(new RegExp(match, 'i')));
        
        // 步骤3: 判断最终是否匹配（三个条件需同时满足）
        const isMatched = switchOn && matchedMethod && matchedRequest;
        
        if (isMatched) {
          console.log('[Ajax Interceptor] ✅ 匹配到规则:', { key: item.key, label: item.label, filterType, limitMethod, match });
        }
        
        return isMatched;
      }) || null;
      
      if (!matched) {
        console.log('[Ajax Interceptor] ℹ️ 未匹配到任何规则，请求将正常发送');
      }
      
      return matched;
    },
    
    /**
     * 执行用户输入的函数字符串（参考 ajax-interceptor 的设计）
     * @param {string} stringFunction - 函数字符串
     * @param {*} args - 函数参数
     * @param {string} funcName - 函数名称（用于错误提示）
     * @returns {*} 函数执行结果
     */
    executeStringFunction(stringFunction, args, funcName = '') {
      try {
        // 将字符串转换为可执行函数
        const func = new Function('...args', `return (${stringFunction})(...args)`);
        return func(args);
      } catch (e) {
        console.error(`[Ajax Interceptor] ExecuteFunctionError: Please check the ${funcName} function.\n`, e);
        return null;
      }
    },
    
    /**
     * 自定义 XMLHttpRequest 构造函数（拦截器核心）
     * 
     * 拦截原理:
     * 1. 创建一个代理XHR对象，包装原始的XMLHttpRequest
     * 2. 拦截关键方法: open, setRequestHeader, send
     * 3. 拦截关键事件: onreadystatechange, onload
     * 4. 在请求发送前和响应返回后插入自定义逻辑
     * 
     * 拦截时机:
     * - open(): 捕获请求URL和方法，匹配规则，可修改URL(专家模式)
     * - setRequestHeader(): 收集请求头，可在send时统一修改
     * - send(): 修改请求头和请求体(专家模式)
     * - onload/onreadystatechange: 修改响应内容和状态码，发送匹配到的响应信息到content script
     * 
     * 转发控制:
     * - 只转发匹配到规则的响应（response）到后端
     * - 不再转发请求（request）信息
     * - 如果匹配到规则且规则的forwardToBackend=false，则不转发响应
     * - 如果没有匹配到规则，则不转发响应
     */
    myXHR: function() {
      const self = this;
      const xhr = new ajaxInterceptor.originalXHR;
      
      // 保存请求信息
      this._openArgs = null;
      this._sendArgs = null;
      this._headerArgs = {};
      this._requestId = Date.now() + Math.random(); // 生成唯一请求ID
      let pageScriptEventDispatched = false; // 防止重复发送 pageScript 事件
      
      /**
       * 响应修改函数 - 在XHR请求完成后调用
       * 
       * 执行步骤:
       * 1. 获取请求的基本信息(URL、方法、参数等)
       * 2. 检查是否匹配到拦截规则
       * 3. 根据规则类型修改响应:
       *    - 普通模式: 直接替换响应文本，可选强制返回200状态码
       *    - 专家模式: 调用用户自定义的响应函数，动态生成响应内容和状态码
       * 4. 发送响应信息到content script(如果需要转发到后端)
       * 
       * 注意: 
       * - response和responseText是只读属性，通过defineProperty的setter存储到私有属性
       * - 修改状态码只在配置了always200On(普通模式)或函数返回了新状态码(专家模式)时生效
       */
      const modifyResponse = () => {
        const [method, requestUrl] = this._openArgs || [];
        const queryParams = ajaxInterceptor.getRequestParams(requestUrl);
        const [requestPayload] = this._sendArgs || [];
        const matchedInterface = this._matchedInterface;
        
        console.log('[Ajax Interceptor] 开始修改响应:', { 
          requestId: this._requestId,
          url: this.responseURL || requestUrl, 
          method, 
          status: this.status,
          hasMatchedRule: !!matchedInterface 
        });
        
        // ========== 响应修改逻辑 ==========
        if (matchedInterface && (matchedInterface.overrideTxt || matchedInterface.overrideResponseFunc)) {
          const {
            overrideTxt,              // 普通模式: 固定的响应文本
            overrideResponseFunc,     // 专家模式: 响应函数字符串
            match,                    // 规则匹配字符串(用于发送pageScript事件)
            isExpert = false          // 是否为专家模式
          } = matchedInterface;
          
          let overrideResponse = undefined;      // 新的响应内容
          let overrideStatus = undefined;        // 新的状态码
          let overrideStatusText = undefined;    // 新的状态文本
          
          // === 1. 普通模式: 直接替换响应文本 ===
          if (overrideTxt && !isExpert) {
            console.log('[Ajax Interceptor] 📝 普通模式响应替换:', { 
              originalStatus: this.status, 
              always200On: ajaxInterceptor.settings.ajaxInterceptor_always200On,
              overrideTxtLength: overrideTxt.length 
            });
            
            // 使用配置的响应文本替换原始响应
            overrideResponse = overrideTxt;
            
            // 根据always200On配置决定是否强制返回200状态码
            if (ajaxInterceptor.settings.ajaxInterceptor_always200On && this.status !== 200) {
              overrideStatus = 200;
              overrideStatusText = 'OK';
              console.log('[Ajax Interceptor] 🔄 强制返回200状态码');
            }
          } 
          // === 2. 专家模式: 使用自定义函数动态生成响应 ===
          else if (overrideResponseFunc && isExpert) {
            console.log('[Ajax Interceptor] 🔧 专家模式响应替换:', { 
              originalStatus: this.status,
              originalResponseLength: typeof this.response === 'string' ? this.response.length : 'N/A'
            });
            
            // 准备传递给自定义函数的参数
            const funcArgs = {
              method,                    // 请求方法
              payload: {
                queryParams,             // URL查询参数
                requestPayload           // 请求体数据
              },
              orgResponse: this.response,       // 原始响应内容
              orgStatus: this.status,           // 原始状态码
              orgStatusText: this.statusText    // 原始状态文本
            };
            
            // 执行用户自定义的响应函数
            // 函数应返回 { response: string, status: number, statusText: string }
            const res = ajaxInterceptor.executeStringFunction(overrideResponseFunc, funcArgs, 'response');
            
            // 检查函数返回值是否为有效对象
            if (typeof res === 'object' && res !== null) {
              const {
                response: newResponse = undefined,     // 新的响应内容
                status: newStatus = undefined,         // 新的状态码
                statusText: newStatusText = undefined  // 新的状态文本
              } = res;
              
              overrideResponse = newResponse;
              overrideStatus = newStatus;
              overrideStatusText = newStatusText;
              
              console.log('[Ajax Interceptor] ✅ 专家模式函数执行成功:', { 
                newStatus, 
                newStatusText,
                newResponseLength: typeof newResponse === 'string' ? newResponse.length : 'N/A'
              });
            } else {
              console.error('[Ajax Interceptor] ❌ ExecuteFunctionError: 响应函数必须返回对象 { response, status, statusText }');
            }
          }
          
          // === 3. 应用响应修改 ===
          // 只有当修改值不为undefined时才应用修改（允许用户选择性修改）
          // 注意: responseText和response通过defineProperty的setter存储到私有属性_responseText和_response
          this.responseText = overrideResponse !== undefined ? overrideResponse : this.responseText;
          this.response = overrideResponse !== undefined ? overrideResponse : this.response;
          this.status = overrideStatus !== undefined ? overrideStatus : this.status;
          this.statusText = overrideStatusText !== undefined ? overrideStatusText : this.statusText;
          
          console.log('[Ajax Interceptor] ✅ 响应替换完成:', { 
            finalStatus: this.status, 
            finalStatusText: this.statusText,
            responseTextLength: typeof this.responseText === 'string' ? this.responseText.length : 'N/A'
          });
          
          // === 4. 发送pageScript事件 ===
          // 这是原版ajax-interceptor的设计，用于通知页面响应已被修改
          if (!pageScriptEventDispatched) {
            window.dispatchEvent(new CustomEvent("pageScript", {
              detail: {
                url: this.responseURL,
                match: match
              }
            }));
            pageScriptEventDispatched = true;
            console.log('[Ajax Interceptor] 📡 已发送 pageScript 事件');
          }
        }
        
        // ========== 转发控制逻辑 ==========
        // 决定是否将响应信息转发到content script（进而转发到后端）
        // 只有匹配到规则时才转发response
        const matchedRule = this._matchedInterface;
        const shouldForward = !!matchedRule && (matchedRule.forwardToBackend !== false);
        
        console.log('[Ajax Interceptor] 响应转发检查:', { 
          shouldForward, 
          hasMatchedRule: !!matchedRule,
          forwardToBackend: matchedRule?.forwardToBackend 
        });
        
        if (shouldForward) {
          ajaxInterceptor.sendResponseToContentScript({
            requestId: this._requestId,
            url: this.responseURL || this._openArgs[1],
            method: this._openArgs[0],
            status: this.status,
            statusText: this.statusText,
            response: this.response,
            responseText: this.responseText,
            headers: this.getAllResponseHeaders(),
            matchedRule: matchedRule ? matchedRule.key : null,
            isModified: !!matchedRule
          });
        } else {
          console.log('[Ajax Interceptor] ⚠️ 响应不转发到后端（未匹配到规则或规则配置 forwardToBackend: false）');
        }
      };
      
      // 遍历原始XHR的所有属性，创建代理
      for (let attr in xhr) {
        if (attr === 'onreadystatechange') {
          // 拦截 onreadystatechange 事件
          xhr.onreadystatechange = (...args) => {
            if (this.readyState === 4) {
              // 请求成功
              modifyResponse();
            }
            // 调用用户设置的回调
            this.onreadystatechange && this.onreadystatechange.apply(this, args);
          };
          this.onreadystatechange = null;
          continue;
        } else if (attr === 'onload') {
          // 拦截 onload 事件
          xhr.onload = (...args) => {
            // 请求成功
            modifyResponse();
            this.onload && this.onload.apply(this, args);
          };
          this.onload = null;
          continue;
        } else if (attr === 'open') {
          // 拦截 open 方法
          this.open = (...args) => {
            this._openArgs = args;
            const [method, requestUrl] = args;
            const completeUrl = ajaxInterceptor.getCompleteUrl(requestUrl);
            
            console.log('[Ajax Interceptor] XHR.open 被调用:', { 
              requestId: this._requestId,
              method, 
              originalUrl: requestUrl, 
              completeUrl 
            });
            
            // 匹配规则
            this._matchedInterface = ajaxInterceptor.getMatchedInterface({
              thisRequestUrl: completeUrl,
              thisMethod: method
            });
            
            const matchedInterface = this._matchedInterface;
            
            // modify request（参考原版实现）
            if (matchedInterface) {
              const {
                overridePayloadFunc,
                isExpert = false
              } = matchedInterface;
              
              // 专家模式下，可以修改 GET 请求的 URL
              if (overridePayloadFunc && isExpert && args[0] && args[1] && args[0].toUpperCase() === 'GET') {
                const queryParams = ajaxInterceptor.getRequestParams(args[1]);
                const data = {
                  requestUrl: args[1],
                  queryParams
                };
                args[1] = ajaxInterceptor.executeStringFunction(overridePayloadFunc, data, 'payload');
              }
            }
            
            // 不再转发请求信息，只转发匹配到的响应
            xhr.open && xhr.open.apply(xhr, args);
          };
          continue;
        } else if (attr === 'setRequestHeader') {
          // 拦截 setRequestHeader 方法，收集请求头（参考原版实现）
          this.setRequestHeader = (...args) => {
            // get headers
            this._headerArgs = this._headerArgs ? Object.assign(this._headerArgs, {
              [args[0]]: args[1]
            }) : {
              [args[0]]: args[1]
            };
            
            const matchedInterface = this._matchedInterface;
            const hasHeaderOverride = matchedInterface && matchedInterface.overrideHeadersFunc && matchedInterface.isExpert;
            
            console.log('[Ajax Interceptor] XHR.setRequestHeader 被调用:', { 
              requestId: this._requestId,
              header: args[0], 
              value: args[1],
              hasHeaderOverride 
            });
            
            // 如果没有要拦截修改或添加的header，才设置到真实XHR
            if (!hasHeaderOverride) {
              xhr.setRequestHeader && xhr.setRequestHeader.apply(xhr, args);
            } else {
              console.log('[Ajax Interceptor] 请求头将被专家模式函数修改，暂不设置到真实XHR');
            }
          };
          continue;
        } else if (attr === 'send') {
          // 拦截 send 方法（参考原版实现）
          this.send = (...args) => {
            const matchedInterface = this._matchedInterface;
            const [method] = this._openArgs || [];
            
            console.log('[Ajax Interceptor] XHR.send 被调用:', { 
              requestId: this._requestId,
              method, 
              hasPayload: !!args[0],
              hasMatchedRule: !!matchedInterface 
            });
            
            if (matchedInterface) {
              // modify headers（专家模式）
              const {
                overrideHeadersFunc,
                overridePayloadFunc,
                isExpert = false
              } = matchedInterface;
              
              if (overrideHeadersFunc && isExpert) {
                console.log('[Ajax Interceptor] 执行专家模式请求头修改函数');
                const headers = ajaxInterceptor.executeStringFunction(overrideHeadersFunc, this._headerArgs, 'headers');
                console.log('[Ajax Interceptor] 修改后的请求头:', headers);
                Object.keys(headers).forEach((key) => {
                  xhr.setRequestHeader && xhr.setRequestHeader.apply(xhr, [key, headers[key]]);
                });
              }
              
              // modify not GET payload（专家模式）
              if (overridePayloadFunc && isExpert && method !== 'GET') {
                console.log('[Ajax Interceptor] 执行专家模式请求体修改函数');
                const originalPayload = args[0];
                args[0] = ajaxInterceptor.executeStringFunction(overridePayloadFunc, args[0], 'payload');
                console.log('[Ajax Interceptor] 请求体修改完成:', { 
                  originalLength: typeof originalPayload === 'string' ? originalPayload.length : 'N/A',
                  newLength: typeof args[0] === 'string' ? args[0].length : 'N/A'
                });
              }
            }
            
            this._sendArgs = args;
            
            // 不再转发请求信息，只转发匹配到的响应
            xhr.send && xhr.send.apply(xhr, args);
          };
          continue;
        }
        
        // 其他属性：函数直接绑定，非函数使用 defineProperty
        if (typeof xhr[attr] === 'function') {
          this[attr] = xhr[attr].bind(xhr);
        } else {
          // responseText和response不是writeable的，但拦截时需要修改它，所以修改就存储在this[`_${attr}`]上
          if (['responseText', 'response', 'status', 'statusText'].includes(attr)) {
            Object.defineProperty(this, attr, {
              get: () => this[`_${attr}`] == undefined ? xhr[attr] : this[`_${attr}`],
              set: (val) => this[`_${attr}`] = val,
              enumerable: true
            });
          } else {
            Object.defineProperty(this, attr, {
              get: () => xhr[attr],
              set: (val) => xhr[attr] = val,
              enumerable: true
            });
          }
        }
      }
    },
    
    
    /**
     * 拦截 fetch（参考 ajax-interceptor 的实现）
     */
    myFetch: async function(...args) {
      const self = this;
      let [requestUrl, data] = args;
      const requestId = Date.now() + Math.random();
      
      // 解析请求URL（参考原版实现）
      let inputUrl = '';
      if (typeof requestUrl === 'string') {
        inputUrl = requestUrl;
      } else if (typeof requestUrl === 'object') {
        inputUrl = requestUrl.url || '';
        // readableStream 的时候，data(args[1]存在空的情况)
        if (!data) {
          data = requestUrl;
        }
      }
      
      const completeUrl = ajaxInterceptor.getCompleteUrl(inputUrl);
      const method = data?.method || 'GET';
      
      console.log('[Ajax Interceptor] fetch 被调用:', { 
        requestId,
        originalUrl: inputUrl, 
        completeUrl, 
        method 
      });
      
      // 匹配规则
      const matchedInterface = ajaxInterceptor.getMatchedInterface({
        thisRequestUrl: completeUrl,
        thisMethod: method
      });
      
      // 读取请求体（如果是 ReadableStream，参考原版实现）
      let bodyData = data?.body;
      const isReadableStream = (obj) => {
        return obj instanceof ReadableStream;
      };
      
      if (bodyData && isReadableStream(data.body)) {
        const reader = bodyData.getReader();
        const chunks = [];
        let done, value;
        while ({done, value} = await reader.read(), !done) {
          chunks.push(value);
        }
        const combined = new Uint8Array(chunks.reduce((acc, chunk) => acc + chunk.length, 0));
        let offset = 0;
        for (let chunk of chunks) {
          combined.set(chunk, offset);
          offset += chunk.length;
        }
        const decoder = new TextDecoder();
        bodyData = decoder.decode(combined);
      }
      
      // 修改请求（参考原版实现）
      if (matchedInterface && args) {
        const {
          overrideHeadersFunc,
          overridePayloadFunc,
          isExpert = false
        } = matchedInterface;
        
        // 修改 headers（专家模式）
        if (overrideHeadersFunc && isExpert && data) {
          console.log('[Ajax Interceptor] fetch 执行专家模式请求头修改函数');
          const headers = ajaxInterceptor.executeStringFunction(overrideHeadersFunc, data.headers || {}, 'headers');
          console.log('[Ajax Interceptor] fetch 修改后的请求头:', headers);
          args[1].headers = headers;
        }
        
        // 修改 payload（专家模式）
        if (overridePayloadFunc && isExpert && requestUrl && data) {
          const { method } = data;
          if (['GET', 'HEAD'].includes(method?.toUpperCase())) {
            // GET/HEAD 请求，修改 URL
            console.log('[Ajax Interceptor] fetch 执行专家模式 URL 修改函数 (GET/HEAD)');
            const queryParams = ajaxInterceptor.getRequestParams(inputUrl);
            const payloadData = {
              requestUrl: inputUrl,
              queryParams
            };
            const originalUrl = args[0];
            args[0] = ajaxInterceptor.executeStringFunction(overridePayloadFunc, payloadData, 'payload');
            console.log('[Ajax Interceptor] fetch URL 修改完成:', { 
              originalUrl: typeof originalUrl === 'string' ? originalUrl : originalUrl.url,
              newUrl: args[0] 
            });
          } else {
            // POST/PUT 等请求，修改 body
            console.log('[Ajax Interceptor] fetch 执行专家模式请求体修改函数');
            const originalBody = bodyData;
            const modifiedBody = await ajaxInterceptor.executeStringFunction(overridePayloadFunc, bodyData, 'payload');
            console.log('[Ajax Interceptor] fetch 请求体修改完成:', { 
              originalLength: typeof originalBody === 'string' ? originalBody.length : 'N/A',
              newLength: typeof modifiedBody === 'string' ? modifiedBody.length : 'N/A'
            });
            
            if (isReadableStream(data.body)) {
              // 如果是 ReadableStream，需要创建新的 Request
              const encoder = new TextEncoder();
              const encodedText = encoder.encode(modifiedBody);
              const readableStream = new ReadableStream({
                start(controller) {
                  controller.enqueue(encodedText);
                  controller.close();
                }
              });
              args[0] = new Request(args[0], {
                body: readableStream,
                duplex: 'half'
              });
            } else {
              data.body = modifiedBody;
            }
          }
        }
      }
      
      // 不再转发请求信息，只转发匹配到的响应
      
      // 调用原始 fetch（参考原版实现）
      return ajaxInterceptor.originalFetch(...args).then(async (response) => {
        if (matchedInterface && (matchedInterface.overrideTxt || matchedInterface.overrideResponseFunc)) {
          // 发送 pageScript 事件（原版逻辑）
          window.dispatchEvent(new CustomEvent("pageScript", {
            detail: {
              url: response.url,
              match: matchedInterface.match
            }
          }));
          
          // 读取原始响应（参考原版 getOriginalResponse）
          const getOriginalResponse = async (stream) => {
            let text = '';
            const decoder = new TextDecoder('utf-8');
            const reader = stream.getReader();
            const processData = (result) => {
              if (result.done) {
                return text;
              }
              const value = result.value; // Uint8Array
              text += decoder.decode(value, {
                stream: true
              });
              // 读取下一个文件片段，重复处理步骤
              return reader.read().then(processData);
            };
            return await reader.read().then(processData);
          };
          
          let txt = undefined;
          const {
            overrideTxt,
            overrideResponseFunc,
            isExpert = false
          } = matchedInterface;
          
          let overrideResponse = undefined;
          let overrideStatus = undefined;
          let overrideStatusText = undefined;
          
          if (overrideTxt && !isExpert) {
            // 普通模式，直接替换
            overrideResponse = overrideTxt;
            // 状态用200覆盖（根据 always200On 配置）
            if (ajaxInterceptor.settings.ajaxInterceptor_always200On && response.status !== 200) {
              overrideStatus = 200;
              overrideStatusText = 'OK';
            }
          } else if (overrideResponseFunc && isExpert) {
            // 专家模式，用函数替换
            const queryParams = ajaxInterceptor.getRequestParams(inputUrl);
            const orgResponse = await getOriginalResponse(response.body);
            const funcArgs = {
              method: data?.method,
              payload: {
                queryParams,
                requestPayload: bodyData
              },
              orgResponse,
              orgStatus: response.status,
              orgStatusText: response.statusText
            };
            
            const res = ajaxInterceptor.executeStringFunction(overrideResponseFunc, funcArgs, 'response');
            
            // 返回是对象才处理
            if (typeof res === 'object' && res !== null) {
              const {
                response: newResponse = undefined,
                status: newStatus = undefined,
                statusText: newStatusText = undefined
              } = res;
              overrideResponse = newResponse;
              overrideStatus = newStatus;
              overrideStatusText = newStatusText;
            } else {
              console.error('[Ajax Interceptor] ExecuteFunctionError: Please check your return in the response function. See more details in the examples.');
            }
          }
          
          txt = overrideResponse !== undefined ? overrideResponse : await getOriginalResponse(response.clone().body);
          
          // 创建新的 Response 对象（参考原版实现）
          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(txt));
              controller.close();
            }
          });
          
          response = new Response(stream, {
            status: overrideStatus !== undefined ? overrideStatus : response.status,
            statusText: overrideStatusText !== undefined ? overrideStatusText : response.statusText,
            headers: response.headers
          });
        }
        
        // 发送响应信息到 content script（只有匹配到规则时才转发）
        const matchedRule = matchedInterface;
        const shouldForwardResponse = !!matchedRule && (matchedRule.forwardToBackend !== false);
        
        console.log('[Ajax Interceptor] fetch 响应转发检查:', {
          shouldForwardResponse,
          hasMatchedRule: !!matchedRule,
          forwardToBackend: matchedRule?.forwardToBackend,
          url: response.url,
          status: response.status
        });
        
        if (shouldForwardResponse) {
          // 读取响应内容用于显示
          const responseClone = response.clone();
          let responseText = '';
          try {
            responseText = await responseClone.text();
          } catch (e) {
            responseText = '[无法读取响应内容]';
          }
          
          const headers = {};
          response.headers.forEach((value, key) => {
            headers[key] = value;
          });
          
          ajaxInterceptor.sendResponseToContentScript({
            requestId: requestId,
            url: response.url,
            method: method,
            status: response.status,
            statusText: response.statusText,
            response: responseText,
            responseText: responseText,
            headers: headers,
            matchedRule: matchedRule ? matchedRule.key : null,
            isModified: !!(matchedInterface && (matchedInterface.overrideTxt || matchedInterface.overrideResponseFunc))
          });
        } else {
          console.log('[Ajax Interceptor] ⚠️ fetch 响应不转发到后端（未匹配到规则或规则配置 forwardToBackend: false）');
        }
        
        return response;
      });
    },
    
    /**
     * 关键环节：将匹配到的响应通过 CustomEvent('ajaxResponse') 发送给 content script，由 content 再转发到 background → 后端。
     */
    sendResponseToContentScript(responseData) {
      if (!ajaxInterceptor.settings.ajaxInterceptor_switchOn) {
        console.log('[Ajax Interceptor] ⚠️ 拦截器未启用，跳过转发响应');
        return;
      }
      console.log('[Ajax Interceptor] 📥 发送响应事件到 content script:', {
        requestId: responseData.requestId,
        url: responseData.url,
        status: responseData.status,
        isModified: responseData.isModified
      });
      // 页面上下文 → content script 的桥梁：content 监听此事件后转发到 background
      window.dispatchEvent(new CustomEvent('ajaxResponse', {
        detail: {
          type: 'response',
          ...responseData
        }
      }));
    },
    
    /**
     * 更新拦截状态（根据 settings）
     */
    updateInterceptorState() {
      if (ajaxInterceptor.settings.ajaxInterceptor_switchOn) {
        console.log('[Ajax Interceptor] 拦截器已启用');
        window.XMLHttpRequest = ajaxInterceptor.myXHR;
        window.fetch = ajaxInterceptor.myFetch;
      } else {
        console.log('[Ajax Interceptor] 拦截器已禁用');
        window.XMLHttpRequest = ajaxInterceptor.originalXHR;
        window.fetch = ajaxInterceptor.originalFetch;
      }
    }
  };
  
  // 初始化拦截器
  console.log('[Ajax Interceptor] 初始化完成，拦截器已启用');
  console.log('[Ajax Interceptor] 配置的拦截规则数量:', ajaxInterceptor.settings.ajaxInterceptor_rules.length);
  ajaxInterceptor.updateInterceptorState();
  
  // 暴露到全局（用于调试）
  try {
    window.__ajaxInterceptor = ajaxInterceptor;
    console.log('[Ajax Interceptor] ✅ 拦截器已暴露到 window.__ajaxInterceptor');
  } catch (error) {
    console.error('[Ajax Interceptor] ❌ 无法设置 window.__ajaxInterceptor:', error);
  }
})();

