// 插件安装/更新时创建右键菜单
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'highlight',
    title: '高亮选中文字',
    contexts: ['selection']
  });

  chrome.contextMenus.create({
    id: 'unhighlight',
    title: '取消高亮',
    contexts: ['all']
  });
});

// 右键菜单点击
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'highlight') {
    chrome.tabs.sendMessage(tab.id, { action: 'highlight' });
  } else if (info.menuItemId === 'unhighlight') {
    chrome.tabs.sendMessage(tab.id, { action: 'unhighlight' });
  }
});

// 键盘快捷键
chrome.commands.onCommand.addListener((command) => {
  if (command === 'highlight') {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]) {
        chrome.tabs.sendMessage(tabs[0].id, { action: 'highlight' });
      }
    });
  }
});
