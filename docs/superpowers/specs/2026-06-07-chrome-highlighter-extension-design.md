# Chrome Text Highlighter Extension — Design Spec

**Date:** 2026-06-07
**Status:** Approved

## Overview

A minimal Manifest V3 Chrome extension that lets users highlight selected text with a green background on any webpage. Highlights live in memory only — they disappear on page refresh. Designed for reading English articles: highlight unfamiliar words while reading, look them all up afterward.

## Architecture

Three files:

| File | Role |
|---|---|
| `manifest.json` | Extension metadata, permissions, content script registration |
| `background.js` | Service worker: creates context menus, handles keyboard shortcut, sends messages to content script |
| `content.js` | Injected into all pages: performs highlight/unhighlight on the DOM |

No external dependencies. No storage. No options page.

## Workflow

```
User selects text → right-click menu OR Ctrl+Shift+H
       ↓
background.js → chrome.tabs.sendMessage() → content.js
       ↓
content.js wraps Selection Range in <mark> with green background
```

### Highlight

1. `background.js` receives context menu click or keyboard shortcut
2. Sends a `"highlight"` message to the active tab's content script
3. `content.js` reads `window.getSelection()`, wraps each selected Range in a `<mark>` element with `style="background-color: #a8f0a8; cursor: pointer;"`

### Unhighlight

Two triggers:

- **Right-click on highlighted text** → context menu shows "取消高亮" → `background.js` sends `"unhighlight"` → `content.js` unwraps the `<mark>` (replaces with its textContent)
- **Click on highlighted text** → `content.js` listens for clicks on `<mark>` elements → directly unwraps that specific mark

Both preserve the underlying text content.

### Lifetime

- All highlight state is in the DOM (`<mark>` elements)
- No data is persisted to storage
- Page refresh clears all highlights

## Permissions

- `contextMenus` — for right-click menu
- `activeTab` — to send messages to the current tab
- `scripting` — not needed; content script is registered in manifest for all URLs

## Content Script Matching

`"matches": ["<all_urls>"]` — inject into all HTTP/HTTPS pages.

## Keyboard Shortcut

- Default: `Ctrl+Shift+H` (configurable by user at `chrome://extensions/shortcuts`)
- Registered via `commands` in `manifest.json`

## Context Menu

- Title: "高亮选中文字" — shown when text is selected
- Title: "取消高亮" — shown when clicking on an existing highlight (a `<mark>` element)

Menus are created in `background.js` on `chrome.runtime.onInstalled`.

## Edge Cases

- **Multiple ranges**: `getSelection()` can return multiple ranges (Firefox). Iterate all ranges.
- **Overlapping highlights**: If user highlights already-highlighted text, unwrap the existing `<mark>` first, then wrap the entire selection fresh.
- **Selection across element boundaries**: `Range.surroundContents()` will fail if the selection spans partial elements. Fallback: use `Range.extractContents()` + wrap in `<mark>` + reinsert.
- **Empty selection**: Ignore — do nothing.

## File Structure

```
highlighter/
├── manifest.json
├── background.js
├── content.js
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

## Testing

Manual testing checklist:

1. Install extension in Chrome
2. Navigate to any article page
3. Select text, right-click → "高亮选中文字" → verify green highlight appears
4. Click on highlighted text → verify it unhighlights
5. Right-click on highlighted text → "取消高亮" → verify it unhighlights
6. Press Ctrl+Shift+H with text selected → verify highlight
7. Refresh page → verify all highlights gone
8. Select text that spans multiple elements (e.g., across a link boundary) → verify it works

## Out of Scope

- Persistent highlights across sessions
- Multiple colors
- Export/summary of highlighted words
- Sync across devices
