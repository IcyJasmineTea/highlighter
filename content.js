const MARK_CLASS = 'highlighter-mark';

// 可选的高亮颜色，第一个是默认色
const HIGHLIGHT_COLORS = [
  { name: '黄色', value: '#ffe58a' },
  { name: '绿色', value: '#a8f0a8' },
  { name: '蓝色', value: '#a8d8ff' },
  { name: '粉色', value: '#ffc2d1' },
  { name: '紫色', value: '#d9c2ff' }
];
const DEFAULT_COLOR = HIGHLIGHT_COLORS[0].value;

// 同一次高亮操作创建的所有 <mark> 共享一个分组 ID，点击任意一段即可整组取消
const GROUP_PREFIX = `${Date.now().toString(36)}-${Math.random()
  .toString(36)
  .slice(2, 8)}`;
let groupSequence = 0;

function createGroupId() {
  groupSequence += 1;
  return `${GROUP_PREFIX}-${groupSequence}`;
}

// 按高亮顺序记录每一次高亮，用于生成供页面内 AI 侧边栏读取的摘要
const highlightGroups = new Map();

// --- 消息处理 ---

chrome.runtime.onMessage.addListener((message, _sender, _sendResponse) => {
  if (message.action === 'highlight') {
    highlightSelection(message.color);
  }
});

// --- 高亮 ---

function resolveColor(color) {
  return HIGHLIGHT_COLORS.some((item) => item.value === color)
    ? color
    : DEFAULT_COLOR;
}

function highlightSelection(color) {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return;
  if (isOwnUiSelection(selection)) return;

  const fill = resolveColor(color);
  const text = selection.toString().replace(/\s+/g, ' ').trim();
  const groupId = createGroupId();
  const ranges = [];
  for (let i = 0; i < selection.rangeCount; i++) {
    ranges.push(selection.getRangeAt(i));
  }

  let created = 0;
  for (const range of ranges) {
    created += highlightTextInRange(range, fill, groupId);
  }

  if (created > 0) {
    highlightGroups.set(groupId, {
      color: fill,
      colorName: getColorName(fill),
      text
    });
  }

  updateSummaryPanel();
  selection.removeAllRanges();
  hidePalette();
}

function highlightTextInRange(range, color, groupId) {
  // 逐文本节点包裹，只移动文字节点本身，不把段落、列表项、表格单元格等
  // 块级元素塞进 <mark>。否则跨块选区会生成非法结构，文字会错位甚至消失。
  // 与已有高亮重叠时直接嵌套新的 <mark>，按“次”叠加，不展开旧高亮。
  let created = 0;
  const root = range.commonAncestorContainer;
  const textNodes = [];
  if (root.nodeType === Node.TEXT_NODE) {
    textNodes.push(root);
  } else {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      if (range.intersectsNode(node)) {
        textNodes.push(node);
      }
      node = walker.nextNode();
    }
  }

  for (const node of textNodes) {
    let start = 0;
    let end = node.nodeValue.length;
    if (node === range.startContainer) start = range.startOffset;
    if (node === range.endContainer) end = range.endOffset;
    if (start >= end) continue;

    const textRange = document.createRange();
    textRange.setStart(node, start);
    textRange.setEnd(node, end);
    try {
      textRange.surroundContents(createMark(color, groupId));
      created += 1;
    } catch (_e) {
      // 单个文本节点内不应失败；失败就跳过这一段
    }
  }

  return created;
}

function createMark(color, groupId) {
  const mark = document.createElement('mark');
  mark.style.backgroundColor = color;
  mark.style.cursor = 'pointer';
  mark.classList.add(MARK_CLASS);
  mark.dataset.highlightGroup = groupId;
  return mark;
}

// --- 取消高亮 ---

function unwrapMarkGroup(mark) {
  const groupId = mark.dataset.highlightGroup;
  if (!groupId) {
    unwrapMark(mark);
    return;
  }

  const root = mark.getRootNode();
  const marks = root.querySelectorAll
    ? [...root.querySelectorAll(`.${MARK_CLASS}`)].filter(
        (item) => item.dataset.highlightGroup === groupId
      )
    : [];
  for (const item of marks) {
    unwrapMark(item);
  }
  highlightGroups.delete(groupId);
  updateSummaryPanel();
}

function unwrapMark(mark) {
  const parent = mark.parentNode;
  if (!parent) return;

  // 把 mark 的所有子节点移出来
  while (mark.firstChild) {
    parent.insertBefore(mark.firstChild, mark);
  }
  parent.removeChild(mark);
  // 合并相邻的文本节点，避免 DOM 碎片化
  parent.normalize();
}

// --- 点击已高亮文字直接取消 ---

function findMarkInEvent(event) {
  // composedPath 同时覆盖页面嵌套 <mark> 和 shadow DOM 内部的情况
  const path =
    typeof event.composedPath === 'function' ? event.composedPath() : [];
  for (const node of path) {
    if (node && node.classList && node.classList.contains(MARK_CLASS)) {
      return node;
    }
  }

  const target = event.target;
  return target && target.closest ? target.closest(`.${MARK_CLASS}`) : null;
}

// 在 window 的捕获阶段监听：某些页面会在自己的 click 处理器里调用
// stopPropagation()，如果监听冒泡阶段，点击事件到不了 document。
window.addEventListener(
  'click',
  (event) => {
    const mark = findMarkInEvent(event);
    if (mark) {
      unwrapMarkGroup(mark);
    }
  },
  true
);

// --- 选中文字后显示颜色按钮 ---

let palette = null;

function ensurePalette() {
  if (palette) return palette;

  palette = document.createElement('div');
  palette.className = 'highlighter-palette';
  palette.setAttribute('role', 'toolbar');
  palette.setAttribute('aria-label', '高亮颜色');
  Object.assign(palette.style, {
    position: 'fixed',
    display: 'none',
    alignItems: 'center',
    gap: '6px',
    padding: '6px',
    borderRadius: '999px',
    background: '#ffffff',
    border: '1px solid rgba(0, 0, 0, 0.12)',
    boxShadow: '0 2px 8px rgba(0, 0, 0, 0.25)',
    boxSizing: 'content-box',
    zIndex: '2147483647',
    userSelect: 'none'
  });

  // 在按钮上按下鼠标时不要清掉文字选区
  palette.addEventListener('mousedown', (event) => {
    event.preventDefault();
    event.stopPropagation();
  });

  palette.addEventListener('click', (event) => {
    const button = event.target.closest('.highlighter-palette-button');
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    highlightSelection(button.dataset.color);
  });

  for (const color of HIGHLIGHT_COLORS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'highlighter-palette-button';
    button.dataset.color = color.value;
    button.title = `${color.name}高亮`;
    button.setAttribute('aria-label', `${color.name}高亮`);
    Object.assign(button.style, {
      width: '22px',
      height: '22px',
      padding: '0',
      border: '1px solid rgba(0, 0, 0, 0.25)',
      borderRadius: '50%',
      backgroundColor: color.value,
      cursor: 'pointer',
      boxSizing: 'border-box'
    });
    palette.appendChild(button);
  }

  document.documentElement.appendChild(palette);
  return palette;
}

function hidePalette() {
  if (palette) {
    palette.style.display = 'none';
  }
}

function isTextControlSelection(selection) {
  const anchor = selection.anchorNode;
  const element =
    anchor &&
    (anchor.nodeType === Node.ELEMENT_NODE ? anchor : anchor.parentElement);
  return Boolean(element && element.closest('input, textarea'));
}

function isOwnUiSelection(selection) {
  const anchor = selection.anchorNode;
  const element =
    anchor &&
    (anchor.nodeType === Node.ELEMENT_NODE ? anchor : anchor.parentElement);
  return Boolean(
    element &&
      element.closest('.highlighter-summary, .highlighter-palette')
  );
}

function getSelectionRect(selection) {
  const range = selection.getRangeAt(0);
  const rects = range.getClientRects();
  for (let i = rects.length - 1; i >= 0; i--) {
    const rect = rects[i];
    if (rect.width > 0 || rect.height > 0) return rect;
  }
  const rect = range.getBoundingClientRect();
  if (rect.width > 0 || rect.height > 0) return rect;
  return null;
}

function showPalette() {
  const selection = window.getSelection();
  if (
    !selection ||
    selection.isCollapsed ||
    selection.rangeCount === 0 ||
    isTextControlSelection(selection) ||
    isOwnUiSelection(selection)
  ) {
    hidePalette();
    return;
  }

  const rect = getSelectionRect(selection);
  if (!rect) {
    hidePalette();
    return;
  }

  const paletteEl = ensurePalette();
  paletteEl.style.display = 'flex';

  const gap = 8;
  const width = paletteEl.offsetWidth;
  const height = paletteEl.offsetHeight;

  let left = rect.left + rect.width / 2 - width / 2;
  left = Math.max(gap, Math.min(left, window.innerWidth - width - gap));

  let top = rect.top - height - gap;
  if (top < gap) {
    top = rect.bottom + gap;
  }
  top = Math.max(gap, Math.min(top, window.innerHeight - height - gap));

  paletteEl.style.left = `${left}px`;
  paletteEl.style.top = `${top}px`;
}

function showPaletteAfterSelection() {
  // 等选区稳定后再计算位置
  setTimeout(showPalette, 0);
}

document.addEventListener('mouseup', (event) => {
  if (event.button !== 0) {
    hidePalette();
    return;
  }
  showPaletteAfterSelection();
});

document.addEventListener('keyup', () => {
  showPaletteAfterSelection();
});

document.addEventListener('selectionchange', () => {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) {
    hidePalette();
  }
});

document.addEventListener('contextmenu', hidePalette, true);
window.addEventListener('scroll', hidePalette, true);
window.addEventListener('resize', hidePalette, true);

// --- 页面内高亮摘要（供 Gemini 等能读取页面内容的侧边栏使用） ---

let summaryPanel = null;
let summaryTitle = null;
let summaryBody = null;
let summaryToggle = null;
let summaryCollapsed = true;

function getColorName(color) {
  const entry = HIGHLIGHT_COLORS.find((item) => item.value === color);
  return entry ? entry.name : '高亮';
}

function ensureSummaryPanel() {
  if (summaryPanel) return summaryPanel;

  const panel = document.createElement('div');
  panel.className = 'highlighter-summary';
  panel.setAttribute('role', 'complementary');
  panel.setAttribute('aria-label', 'Highlighter summary');
  Object.assign(panel.style, {
    position: 'fixed',
    right: '16px',
    bottom: '16px',
    zIndex: '2147483646',
    boxSizing: 'border-box',
    maxWidth: 'min(360px, calc(100vw - 32px))',
    maxHeight: '45vh',
    overflow: 'auto',
    padding: '10px 12px',
    borderRadius: '12px',
    background: '#ffffff',
    color: '#111827',
    border: '1px solid rgba(0, 0, 0, 0.12)',
    boxShadow: '0 4px 16px rgba(0, 0, 0, 0.25)',
    fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
    fontSize: '12px',
    lineHeight: '1.5',
    textAlign: 'left',
    whiteSpace: 'normal',
    wordBreak: 'break-word',
    display: 'none'
  });

  const header = document.createElement('div');
  Object.assign(header.style, {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px'
  });

  const title = document.createElement('span');
  Object.assign(title.style, {
    fontWeight: '600',
    fontSize: '12px',
    color: '#111827'
  });

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.title = '收起/展开高亮摘要';
  toggle.setAttribute('aria-label', '收起或展开高亮摘要');
  Object.assign(toggle.style, {
    flex: '0 0 auto',
    width: '20px',
    height: '20px',
    padding: '0',
    border: 'none',
    borderRadius: '4px',
    background: 'transparent',
    color: '#374151',
    cursor: 'pointer',
    fontSize: '14px',
    lineHeight: '1'
  });
  toggle.addEventListener('click', (event) => {
    event.stopPropagation();
    summaryCollapsed = !summaryCollapsed;
    renderSummary();
  });

  const body = document.createElement('div');
  Object.assign(body.style, {
    marginTop: '6px',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px'
  });

  header.appendChild(title);
  header.appendChild(toggle);
  panel.appendChild(header);
  panel.appendChild(body);

  // 阻止页面上的点击处理器干扰摘要面板
  for (const type of ['pointerdown', 'mousedown', 'click']) {
    panel.addEventListener(type, (event) => event.stopPropagation());
  }

  (document.body || document.documentElement).appendChild(panel);
  summaryPanel = panel;
  summaryTitle = title;
  summaryBody = body;
  summaryToggle = toggle;
  return panel;
}

function setSummaryBodyCollapsed(collapsed) {
  if (collapsed) {
    // 视觉上收起，但文字仍留在页面内容/无障碍树中，页面助手仍可读取
    Object.assign(summaryBody.style, {
      position: 'absolute',
      width: '1px',
      height: '1px',
      margin: '-1px',
      padding: '0',
      overflow: 'hidden',
      clip: 'rect(0, 0, 0, 0)',
      clipPath: 'inset(50%)',
      whiteSpace: 'nowrap',
      border: '0',
      pointerEvents: 'none',
      display: 'flex',
      flexDirection: 'column',
      gap: '4px'
    });
  } else {
    Object.assign(summaryBody.style, {
      position: '',
      width: '',
      height: '',
      margin: '',
      padding: '',
      overflow: '',
      clip: '',
      clipPath: '',
      whiteSpace: '',
      border: '',
      pointerEvents: '',
      display: 'flex',
      flexDirection: 'column',
      gap: '4px',
      marginTop: '6px'
    });
  }
}

function renderSummary() {
  const entries = [...highlightGroups.entries()];
  if (entries.length === 0) {
    if (summaryPanel) {
      summaryPanel.style.display = 'none';
      summaryTitle.textContent = '';
      summaryBody.textContent = '';
    }
    return;
  }

  const panel = ensureSummaryPanel();
  panel.style.display = 'block';
  summaryTitle.textContent = `高亮内容（${entries.length}）`;
  summaryToggle.textContent = summaryCollapsed ? '+' : '–';
  summaryToggle.setAttribute('aria-expanded', String(!summaryCollapsed));
  setSummaryBodyCollapsed(summaryCollapsed);
  summaryBody.textContent = '';

  entries.forEach(([, group], index) => {
    const row = document.createElement('div');
    Object.assign(row.style, {
      display: 'flex',
      alignItems: 'flex-start',
      gap: '6px'
    });

    const dot = document.createElement('span');
    Object.assign(dot.style, {
      flex: '0 0 auto',
      width: '9px',
      height: '9px',
      marginTop: '4px',
      borderRadius: '50%',
      backgroundColor: group.color
    });

    const text = document.createElement('span');
    text.style.flex = '1 1 auto';
    text.textContent = `第 ${index + 1} 次（${group.colorName}）：${
      group.text || '（空白选区）'
    }`;

    row.appendChild(dot);
    row.appendChild(text);
    summaryBody.appendChild(row);
  });
}

function updateSummaryPanel() {
  if (highlightGroups.size === 0 && !summaryPanel) return;
  renderSummary();
}

// --- 键盘快捷键兜底 ---
// chrome.commands 的快捷键可能因为与其他扩展冲突而没有被 Chrome 自动绑定，
// 此时按 manifest.json 里声明的快捷键不会有任何反应。这里在页面内直接监听，
// 保证 Ctrl+Shift+H 在普通网页上始终可用；有选中文字时才拦截按键。

window.addEventListener(
  'keydown',
  (event) => {
    const isHighlightShortcut =
      event.ctrlKey &&
      event.shiftKey &&
      !event.altKey &&
      !event.metaKey &&
      event.code === 'KeyH';
    if (!isHighlightShortcut) return;

    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) return;

    event.preventDefault();
    event.stopPropagation();
    highlightSelection();
  },
  true
);
