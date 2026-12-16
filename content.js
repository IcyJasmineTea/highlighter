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

  const fill = resolveColor(color);
  const groupId = createGroupId();
  const ranges = [];
  for (let i = 0; i < selection.rangeCount; i++) {
    ranges.push(selection.getRangeAt(i));
  }

  for (const range of ranges) {
    wrapRange(range, fill, groupId);
  }

  selection.removeAllRanges();
  hidePalette();
}

function insertBoundaryMarker(container, offset) {
  const marker = document.createElement('span');
  marker.style.display = 'none';
  const pointRange = document.createRange();
  pointRange.setStart(container, offset);
  pointRange.collapse(true);
  pointRange.insertNode(marker);
  return marker;
}

function wrapRange(range, color, groupId) {
  if (range.collapsed) return;

  // 选区里没有旧高亮时直接处理，避免插入/移除占位元素带来的额外 DOM 改动
  const hasExistingMarks = [...document.querySelectorAll(`.${MARK_CLASS}`)].some((mark) =>
    range.intersectsNode(mark)
  );
  if (!hasExistingMarks) {
    highlightTextInRange(range, color, groupId);
    return;
  }

  // 先用占位元素固定选区边界：展开已有 mark 会移动或删除选区边界所在的
  // 节点（例如选区正好是 mark 的 contents），直接操作会让 Range 失效。
  const startContainer = range.startContainer;
  const startOffset = range.startOffset;
  const endContainer = range.endContainer;
  const endOffset = range.endOffset;
  // 先插尾部占位，再插头部占位，避免同一文本节点被拆分时偏移量错乱。
  const endMarker = insertBoundaryMarker(endContainer, endOffset);
  const startMarker = insertBoundaryMarker(startContainer, startOffset);

  try {
    // 选出与选区相交的已有 mark 并全部展开（用占位元素定位，Range 不会失效）
    const markRange = document.createRange();
    markRange.setStartAfter(startMarker);
    markRange.setEndBefore(endMarker);
    const marks = [...document.querySelectorAll(`.${MARK_CLASS}`)].filter((mark) =>
      markRange.intersectsNode(mark)
    );
    for (const mark of marks) {
      unwrapMark(mark);
    }

    const contentRange = document.createRange();
    contentRange.setStartAfter(startMarker);
    contentRange.setEndBefore(endMarker);

    // 移除占位元素后，Range 会自动收缩到原来的选区内容
    startMarker.remove();
    endMarker.remove();

    if (contentRange.collapsed) return;

    highlightTextInRange(contentRange, color, groupId);
  } finally {
    // 出错时清理占位元素
    startMarker.remove();
    endMarker.remove();
  }
}

function highlightTextInRange(range, color, groupId) {
  // 逐文本节点包裹，只移动文字节点本身，不把段落、列表项、表格单元格等
  // 块级元素塞进 <mark>。否则跨块选区会生成非法结构，文字会错位甚至消失。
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
    } catch (_e) {
      // 单个文本节点内不应失败；失败就跳过这一段
    }
  }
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

  const marks = [...document.querySelectorAll(`.${MARK_CLASS}`)].filter(
    (item) => item.dataset.highlightGroup === groupId
  );
  for (const item of marks) {
    unwrapMark(item);
  }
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

document.addEventListener('click', (event) => {
  const mark = event.target.closest(`.${MARK_CLASS}`);
  if (mark) {
    unwrapMarkGroup(mark);
  }
});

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
    isTextControlSelection(selection)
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
