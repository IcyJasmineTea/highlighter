const MARK_CLASS = 'highlighter-mark';

// --- 消息处理 ---

chrome.runtime.onMessage.addListener((message, _sender, _sendResponse) => {
  if (message.action === 'highlight') {
    highlightSelection();
  } else if (message.action === 'unhighlight') {
    unhighlightAtCursor();
  }
});

// --- 高亮 ---

function highlightSelection() {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return;

  const ranges = [];
  for (let i = 0; i < selection.rangeCount; i++) {
    ranges.push(selection.getRangeAt(i));
  }

  for (const range of ranges) {
    wrapRange(range);
  }

  selection.removeAllRanges();
}

function wrapRange(range) {
  // 如果选区内已有 mark，先展开
  unwrapMarksInRange(range);

  try {
    const mark = createMark();
    range.surroundContents(mark);
  } catch (_e) {
    // 跨元素边界：extractContents + wrap + reinsert
    try {
      const fragment = range.extractContents();
      const mark = createMark();
      mark.appendChild(fragment);
      range.insertNode(mark);
    } catch (_e2) {
      // 放弃
    }
  }
}

function createMark() {
  const mark = document.createElement('mark');
  mark.style.backgroundColor = '#a8f0a8';
  mark.style.cursor = 'pointer';
  mark.classList.add(MARK_CLASS);
  return mark;
}

function unwrapMarksInRange(range) {
  // 找到选区内的所有 mark 并展开
  const ancestor = range.commonAncestorContainer;
  const marks = ancestor.querySelectorAll
    ? ancestor.querySelectorAll(`.${MARK_CLASS}`)
    : [];
  for (const mark of marks) {
    if (range.intersectsNode(mark)) {
      unwrapMark(mark);
    }
  }
}

// --- 取消高亮 ---

function unhighlightAtCursor() {
  const selection = window.getSelection();
  if (!selection) return;

  // 从当前光标位置向上查找 mark
  let node = selection.anchorNode;
  while (node && node !== document.body) {
    if (node.classList && node.classList.contains(MARK_CLASS)) {
      unwrapMark(node);
      return;
    }
    node = node.parentNode;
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
    unwrapMark(mark);
  }
});
