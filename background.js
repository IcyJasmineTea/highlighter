// 每次 service worker 启动时重建右键菜单。
// 只保留一个「高亮选中文字」项：Chrome 会把同一扩展的多个可见菜单项
// 自动折叠成一个二级菜单，只留一项才能直接在右键菜单里点击。
chrome.contextMenus.removeAll(() => {
  chrome.contextMenus.create({
    id: 'highlight',
    title: '高亮选中文字',
    contexts: ['selection']
  });
});

// 右键菜单点击
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'highlight') {
    chrome.tabs.sendMessage(tab.id, { action: 'highlight' });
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
