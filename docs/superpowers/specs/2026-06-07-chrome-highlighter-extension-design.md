# Chrome Text Highlighter Extension — Design Spec

**Date:** 2026-06-07
**Status:** Approved

## Overview

A minimal Manifest V3 Chrome extension that lets users highlight selected text with a chosen color on any webpage. Highlights live in memory only — they disappear on page refresh. Designed for reading English articles: highlight unfamiliar words while reading, look them all up afterward.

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
User selects text → right-click menu OR Ctrl+Shift+H OR a color button next to the selection
       ↓
(background.js for menu/shortcut) → content.js
       ↓
content.js wraps each selected text-node segment in <mark> with the chosen color
```

### Highlight

1. `background.js` receives context menu click or keyboard shortcut
2. Sends a `"highlight"` message to the active tab's content script
3. `content.js` reads `window.getSelection()` and wraps each selected text-node segment in a `<mark>` element whose `backgroundColor` is the chosen color (multiple adjacent marks may represent one selection spanning elements). When the selection overlaps existing highlights, the new marks are nested inside the older marks and the older highlights are preserved. The context menu and the keyboard shortcut use the default color (yellow); the floating color palette uses the clicked color.

### Selection Palette

- After a non-collapsed text selection (mouseup or keyup), `content.js` shows a floating toolbar next to the selection with five color buttons: yellow, green, blue, pink and purple.
- The palette is a page DOM element (`.highlighter-palette`) positioned with `position: fixed` near the last rect of the selection, and clamped to the viewport.
- `mousedown` on the palette is prevented so clicking a color does not clear the current selection.
- Clicking a color highlights the current selection with that color.
- The palette hides when the selection collapses, on right-click, on scroll, on resize, and after highlighting.
- The palette does not appear for selections inside `<input>` or `<textarea>`.

### Unhighlight

- **Click on highlighted text** → `content.js` listens for clicks on `<mark>` elements and unwraps the whole highlight group that mark belongs to.
- Every highlight action assigns one shared group id (`data-highlight-group`) to all `<mark>` elements it creates. Clicking any segment of a selection that spans multiple text nodes or block elements therefore removes the entire highlight from that action, while separate highlight actions remain independent.
- Highlight occurrences stack: overlapping highlights are nested `<mark>` elements, each with its own group id. Clicking the topmost mark removes only that group and reveals the earlier highlight underneath. Clicking an older highlight outside an overlap removes only that older group, leaving newer groups intact. An overlap may show the topmost color visually, but no earlier occurrence is deleted.
- Unwrapping preserves the underlying text content.
- The click listener is registered on `window` in the capture phase and injected at `document_start`; it uses `event.composedPath()` to locate the mark. This keeps unhighlighting working on pages that call `stopPropagation()` in their own click handlers (common in SPA/React pages) and for marks inside shadow DOM.

### Highlight Summary for AI Side Panels

- Chrome's built-in Gemini ("Ask Gemini") side panel reads the current page's content; there is no public extension API for pushing custom context into it (Chromium's internal `glicPrivate` API is limited to privileged/component extensions).
- To make highlights visible to page-context readers, `content.js` appends a fixed summary panel (`div.highlighter-summary`) to `document.body` whenever highlights exist. It lists every highlight occurrence in order with its color name and selected text, e.g. `第 1 次（黄色）：selected text`. The panel is part of the page DOM, `innerText` and accessibility tree and stays inside the viewport.
- The panel is collapsed by default: only the title bar ("高亮内容（N）") and the expand button are visible. While collapsed, the list is visually clipped but stays in the DOM, `innerText` and accessibility tree so page-context readers can still read it. The button expands/collapses the list.
- The summary updates when a highlight is added or cancelled; it is hidden and cleared when no highlights remain.
- Selections inside the summary panel itself are ignored by the highlight/palette logic.

### Lifetime

- All highlight state is in the DOM (`<mark>` elements)
- The highlight summary panel is derived from in-memory highlight occurrences and disappears on page refresh
- No data is persisted to storage
- Page refresh clears all highlights

## Permissions

- `contextMenus` — for right-click menu
- `activeTab` — to send messages to the current tab
- `scripting` — not needed; content script is registered in manifest for all URLs

## Content Script Matching

`"matches": ["<all_urls>"]` — inject into all HTTP/HTTPS pages.

Content scripts run at `document_start` so the capture-phase click listener is registered before page scripts can intercept clicks.

## Keyboard Shortcut

- Default: `Ctrl+Shift+H` (configurable by user at `chrome://extensions/shortcuts`)
- Registered via `commands` in `manifest.json`
- Fallback: `content.js` also listens for `keydown` (`Ctrl+Shift+H`) and highlights directly. This keeps the shortcut working when Chrome refuses to auto-bind the suggested key (for example, when another extension already owns the combination). The fallback only activates when text is selected, so it does not swallow the key on pages where nothing would be highlighted.

## Context Menu

- Only one item: "高亮选中文字" — shown when text is selected, and applies the default highlight color.
- There is no "取消高亮" item.
- Chrome automatically collapses multiple visible items from the same extension into a single parent menu. Keeping exactly one item makes the entry appear directly in the context menu instead of inside a submenu.

Menus are rebuilt in `background.js` on every service worker start using `chrome.contextMenus.removeAll()` followed by `create()`. This also removes the obsolete "取消高亮" item left by earlier versions.

## Edge Cases

- **Multiple ranges**: `getSelection()` can return multiple ranges (Firefox). Iterate all ranges.
- **Overlapping highlights**: Every highlight action is an independent occurrence. New highlights are layered on top of existing ones as nested `<mark>` elements; older marks are never unwrapped or merged. Removing one occurrence never removes the others.
- **Selection across element/block boundaries**: `content.js` wraps each selected text-node segment in its own `<mark>` instead of wrapping whole elements. This never puts block elements (`<p>`, `<li>`, `<td>`, ...) inside an inline `<mark>`, so the DOM structure stays valid and text is not moved or lost.
- **Empty selection**: Ignore — do nothing.
- **Palette overlapping the native menu**: `contextmenu` hides the palette so it does not cover the right-click menu.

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
3. Select text → verify the floating palette appears next to the selection with five colors
4. Click a color → verify the selection is highlighted with that color
5. Select already highlighted text → pick another color → verify a new highlight layer is added on top (the previous highlight remains underneath); click the overlap → verify only the newer layer is removed and the older color appears again
6. Click on highlighted text → verify the entire highlight from that action is removed (including all segments of a multi-block selection), without affecting highlights from other actions
7. Select text, right-click → verify "高亮选中文字" appears directly (no submenu, no "取消高亮") → click → verify default highlight appears
8. Press Ctrl+Shift+H with text selected → verify default highlight appears
9. Right-click highlighted text → verify there is no highlighter submenu or "取消高亮" item
10. Refresh page → verify all highlights gone
11. Select text that spans multiple elements (e.g., across a link boundary) → verify it works
12. Select text across block elements (paragraphs, list items, table cells) → verify text stays in place, nothing is lost or reordered, and each text segment is highlighted individually
13. Highlight a paragraph, then highlight a second passage that partially overlaps it → verify the old highlight is preserved under the overlap; cancel each occurrence separately and verify the other stays intact
14. On an SPA page whose click handlers stop event propagation → verify clicking a highlight still cancels it
15. Highlight text → verify the bottom-right summary panel appears collapsed by default within the viewport; click the expand button and verify it lists each occurrence with its color and text; ask Gemini in Chrome about the highlighted content and verify it can reference the summary
16. Cancel a highlight → verify the summary list updates; with no highlights left, verify the panel is hidden

## Out of Scope

- Persistent highlights across sessions
- Exporting highlights to files
- Sync across devices
