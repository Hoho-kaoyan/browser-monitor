// Popup脚本 - 兼容 V2 和 V3
// 兼容 sendMessage API
const tabsSendMessage = (tabId, message, callback) => {
  const manifestVersion = chrome.runtime.getManifest().manifest_version || 2;
  if (manifestVersion === 3) {
    // V3: 返回Promise
    const promise = chrome.tabs.sendMessage(tabId, message);
    if (callback) {
      promise.then(callback).catch((error) => {
        if (chrome.runtime.lastError) {
          callback(null);
        }
      });
    }
    return promise;
  } else {
    // V2: 使用回调
    return chrome.tabs.sendMessage(tabId, message, callback);
  }
};

class PopupController {
  constructor() {
    this.isMonitoring = false;
    this.updateInterval = null;
    this.timerFormat = 'seconds'; // 计时器显示格式：'seconds' 或 'mmss'
    this.init();
  }

  init() {
    this.loadCurrentUrl();
    this.loadEnableStats(); // 加载统计开关状态
    this.loadTodayStats(); // 加载今日统计
    this.bindEvents();
    this.checkWidgetVisibility();
    this.startStatusUpdate();
    this.loadTimerFormat();
    this.listenStorageChanges();
  }

  // 监听 storage 变化，实时更新 UI
  listenStorageChanges() {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && changes.enableStats) {
        this.loadEnableStats();
        if (changes.enableStats.newValue === true) {
          this.loadTodayStats(); // 重新启用时加载数据
        }
      }
    });
  }

  loadCurrentUrl() {
    chrome.tabs.query({active: true, currentWindow: true}, (tabs) => {
      if (tabs[0]) {
        const url = tabs[0].url;
        const displayUrl = url.length > 50 ? url.substring(0, 50) + '...' : url;
        document.getElementById('current-url').textContent = displayUrl;
      }
    });
  }

  // 检查当前浮窗的实际显示状态
  checkWidgetVisibility() {
    chrome.tabs.query({active: true, currentWindow: true}, (tabs) => {
      if (tabs[0]) {
        tabsSendMessage(tabs[0].id, {
          action: 'getStatus'
        }, (response) => {
          if (response && response.hasOwnProperty('isWidgetVisible')) {
            this.updateWidgetToggleButton(response.isWidgetVisible);
          }
        });
      }
    });
  }

  bindEvents() {
    document.getElementById('toggleWidgetBtn').addEventListener('click', () => {
      this.toggleWidget();
    });

    document.getElementById('openStatsBtn').addEventListener('click', () => {
      chrome.runtime.sendMessage({ action: 'openStats' }, (response) => {
        // stats 页已打开
      });
    });

    document.getElementById('stopBtn').addEventListener('click', () => {
      this.stopMonitoring();
    });

    document.getElementById('restartBtn').addEventListener('click', () => {
      this.restartMonitoring();
    });

    // 计时器格式选择器
    document.getElementById('timerFormatSelect').addEventListener('change', (e) => {
      this.saveTimerFormat(e.target.value);
    });
  }

  toggleWidget() {
    chrome.tabs.query({active: true, currentWindow: true}, (tabs) => {
      if (tabs[0]) {
        tabsSendMessage(tabs[0].id, {
          action: 'toggleWidget'
        }, (response) => {
          if (chrome.runtime.lastError) {
            this.showError('无法连接到页面，请刷新页面后重试');
            return;
          }
          
          if (response && response.success) {
            this.updateWidgetToggleButton(response.isVisible);
            this.showSuccess(response.isVisible ? '浮窗已显示' : '浮窗已隐藏');
          }
        });
      }
    });
  }

  restartMonitoring() {
    // 重新加载页面来重启监控
    chrome.tabs.query({active: true, currentWindow: true}, (tabs) => {
      if (tabs[0]) {
        chrome.tabs.reload(tabs[0].id);
        this.showSuccess('页面已重新加载，监控将自动启动');
      }
    });
  }

  stopMonitoring() {
    chrome.tabs.query({active: true, currentWindow: true}, (tabs) => {
      if (tabs[0]) {
        tabsSendMessage(tabs[0].id, {
          action: 'stopMonitoring'
        }, (response) => {
          if (response && response.success) {
            this.isMonitoring = false;
            this.updateUI();
            this.showSuccess('监控已停止');
          }
        });
      }
    });
  }


  updateUI() {
    const stopBtn = document.getElementById('stopBtn');
    const restartBtn = document.getElementById('restartBtn');
    const statusIndicator = document.getElementById('status-indicator');
    const statusDot = statusIndicator.querySelector('.status-dot');
    const statusText = statusIndicator.querySelector('.status-text');

    if (this.isMonitoring) {
      stopBtn.disabled = false;
      restartBtn.disabled = false;
      statusText.textContent = '监控中';
      statusDot.className = 'status-dot active';
    } else {
      stopBtn.disabled = true;
      restartBtn.disabled = false;
      statusText.textContent = '已停止';
      statusDot.className = 'status-dot';
    }
  }

  updateWidgetToggleButton(isVisible) {
    const toggleBtn = document.getElementById('toggleWidgetBtn');
    const toggleText = document.getElementById('toggleWidgetText');
    
    if (isVisible) {
      toggleText.textContent = '隐藏浮窗';
      toggleBtn.className = 'btn btn-secondary';
    } else {
      toggleText.textContent = '显示浮窗';
      toggleBtn.className = 'btn btn-primary';
    }
  }

  startStatusUpdate() {
    // 立即更新一次状态
    this.updateTimerDisplay();
    
    this.updateInterval = setInterval(() => {
      this.updateTimerDisplay();
    }, 100);
  }

  updateTimerDisplay() {
    chrome.tabs.query({active: true, currentWindow: true}, (tabs) => {
      if (tabs[0]) {
        tabsSendMessage(tabs[0].id, {
          action: 'getStatus'
        }, (response) => {
          if (response) {
            this.isMonitoring = response.isMonitoring;
            this.updateTimerValues(response.elementTimer, response.buttonTimer);
            this.updateStatusIndicator(response.elementTimer, response.buttonTimer);
            this.updateWidgetToggleButton(response.isWidgetVisible);
            this.updateUI();
          }
        });
      }
    });
  }

  updateTimerValues(elementTimer, buttonTimer) {
    const formatTime = (milliseconds) => {
      const seconds = Math.floor(milliseconds / 1000);
      
      if (this.timerFormat === 'mmss') {
        // 分秒格式：M:SS 或 MM:SS
        const minutes = Math.floor(seconds / 60);
        const remainingSeconds = seconds % 60;
        return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`;
      } else {
        // 秒数格式：直接显示秒数
        return `${seconds.toString()}`;
      }
    };

    document.getElementById('element-timer-display').textContent = formatTime(elementTimer);
    document.getElementById('button-timer-display').textContent = formatTime(buttonTimer);
  }

  updateStatusIndicator(elementTimer, buttonTimer) {
    const statusDot = document.querySelector('.status-dot');
    // 使用默认配置值
    const warningTime = 5;
    const dangerTime = 10;
    const maxTime = Math.max(elementTimer, buttonTimer);
    const maxSeconds = Math.floor(maxTime / 1000);

    if (maxSeconds >= dangerTime) {
      statusDot.className = 'status-dot danger';
    } else if (maxSeconds >= warningTime) {
      statusDot.className = 'status-dot warning';
    } else {
      statusDot.className = 'status-dot active';
    }
  }

  showError(message) {
    this.showNotification(message, 'error');
  }

  showSuccess(message) {
    this.showNotification(message, 'success');
  }

  // 加载计时器格式设置
  loadTimerFormat() {
    chrome.storage.local.get(['timerFormat'], (result) => {
      const format = result.timerFormat || 'seconds'; // 默认使用秒数格式
      this.timerFormat = format;
      document.getElementById('timerFormatSelect').value = format;
    });
  }

  // 加载统计开关状态
  loadEnableStats() {
    chrome.storage.local.get(['enableStats'], (result) => {
      const enabled = result.enableStats !== false; // 默认启用
      const openStatsBtn = document.getElementById('openStatsBtn');
      if (openStatsBtn) {
        openStatsBtn.style.display = enabled ? 'block' : 'none';
      }
      // 同时隐藏今日统计区域
      const todayStatsSection = document.querySelector('.today-stats-section');
      if (todayStatsSection) {
        todayStatsSection.style.display = enabled ? 'block' : 'none';
      }
    });
  }

  // 加载今日统计数据
  loadTodayStats() {
    chrome.runtime.sendMessage({ type: 'queryAllAvg', timeRange: 'today' }, (response) => {
      if (chrome.runtime.lastError || !response || !response.success) {
        return;
      }

      const allAvgs = response.data || [];

      // 计算今日全局平均
      const elementSamples = allAvgs.reduce((sum, a) => sum + (a.elementCount || 0), 0);
      const buttonSamples = allAvgs.reduce((sum, a) => sum + (a.buttonCount || 0), 0);

      const elementAvg = elementSamples > 0
        ? allAvgs.reduce((sum, a) => sum + (a.elementAvg || 0) * (a.elementCount || 0), 0) / elementSamples
        : null;
      const buttonAvg = buttonSamples > 0
        ? allAvgs.reduce((sum, a) => sum + (a.buttonAvg || 0) * (a.buttonCount || 0), 0) / buttonSamples
        : null;

      // 格式化显示
      const formatAvg = (ms) => ms !== null ? `${Math.round(ms / 1000)}秒` : '-';

      document.getElementById('today-element-avg').textContent = formatAvg(elementAvg);
      document.getElementById('today-button-avg').textContent = formatAvg(buttonAvg);
      document.getElementById('today-element-count').textContent = `${elementSamples} 次`;
      document.getElementById('today-button-count').textContent = `${buttonSamples} 次`;
    });
  }

  // 保存计时器格式设置
  saveTimerFormat(format) {
    this.timerFormat = format;
    chrome.storage.local.set({
      timerFormat: format
    }, () => {
      this.showSuccess(`计时器格式已切换为${format === 'mmss' ? '分秒' : '秒数'}`);
      
      // 通知 content script 更新显示格式
      chrome.tabs.query({active: true, currentWindow: true}, (tabs) => {
        if (tabs[0]) {
          tabsSendMessage(tabs[0].id, {
            action: 'updateTimerFormat',
            format: format
          }, (response) => {
            // 连接失败时设置将在页面刷新后生效
          });
        }
      });
      
      // 立即更新 popup 中的显示
      chrome.tabs.query({active: true, currentWindow: true}, (tabs) => {
        if (tabs[0]) {
          tabsSendMessage(tabs[0].id, {
            action: 'getStatus'
          }, (response) => {
            if (response) {
              this.updateTimerValues(response.elementTimer, response.buttonTimer);
            }
          });
        }
      });
    });
  }

  showNotification(message, type) {
    // 创建通知元素
    const notification = document.createElement('div');
    notification.className = `notification notification-${type}`;
    notification.textContent = message;
    
    // 添加样式
    Object.assign(notification.style, {
      position: 'fixed',
      top: '10px',
      left: '50%',
      transform: 'translateX(-50%)',
      padding: '12px 20px',
      borderRadius: '8px',
      color: 'white',
      fontWeight: '600',
      fontSize: '14px',
      zIndex: '10000',
      opacity: '0',
      transition: 'opacity 0.3s ease',
      backgroundColor: type === 'error' ? '#dc3545' : '#28a745',
      boxShadow: '0 4px 12px rgba(0, 0, 0, 0.2)'
    });

    document.body.appendChild(notification);

    // 显示动画
    setTimeout(() => {
      notification.style.opacity = '1';
    }, 10);

    // 自动隐藏
    setTimeout(() => {
      notification.style.opacity = '0';
      setTimeout(() => {
        if (notification.parentNode) {
          notification.parentNode.removeChild(notification);
        }
      }, 300);
    }, 3000);
  }

}

// 初始化popup控制器
document.addEventListener('DOMContentLoaded', () => {
  new PopupController();
});
