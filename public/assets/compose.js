/**
 * 发帖工具栏（M-B3.6）。本站唯一的自有 JS，静态文件、不联网、不碰 DOM 注入。
 * 只对 textarea[name=body] 做 setRangeText：data-wrap 包住选区，data-prefix 加行首，
 * data-insert 在光标处插入（颜文字/链接模板）。
 */
(() => {
  const buttons = document.querySelectorAll('[data-wrap], [data-prefix], [data-insert]');
  for (const btn of buttons) {
    btn.addEventListener('click', () => {
      const form = btn.closest('form');
      const ta = form ? form.querySelector('textarea[name="body"]') : null;
      if (!ta) return;
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? start;
      const selected = ta.value.slice(start, end);

      if (btn.dataset.wrap !== undefined) {
        const token = btn.dataset.wrap;
        if (selected) {
          ta.setRangeText(token + selected + token, start, end, 'select');
          ta.selectionStart = start + token.length;
          ta.selectionEnd = start + token.length + selected.length;
        } else {
          ta.setRangeText(token + token, start, end, 'start');
          ta.selectionStart = ta.selectionEnd = start + token.length;
        }
      } else if (btn.dataset.prefix !== undefined) {
        const prefix = btn.dataset.prefix;
        const lineStart = ta.value.lastIndexOf('\n', start - 1) + 1;
        ta.setRangeText(prefix, lineStart, lineStart, 'end');
        ta.selectionStart = ta.selectionEnd = start + prefix.length;
      } else {
        const text = btn.dataset.insert ?? '';
        ta.setRangeText(text, start, end, 'end');
      }
      ta.focus();
    });
  }
})();
