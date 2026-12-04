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

  // 提交确认：打开前校验表单；确认按钮才真正 submit；Esc/遮罩关闭。
  for (const form of document.querySelectorAll('form.wform')) {
    const gate = form.querySelector('[data-confirm]');
    const open = form.querySelector('[data-confirm-open]');
    if (!gate || !open) continue;
    const card = gate.querySelector('.confirm-card');
    const close = form.querySelector('[data-confirm-close]');
    const confirm = form.querySelector('[data-confirm-submit]');
    const slot = gate.querySelector('[data-turnstile]');
    let turnstileTries = 0;
    const renderTurnstile = () => {
      if (!slot || slot.dataset.rendered === '1') return;
      if (!window.turnstile) {
        if (turnstileTries++ < 40) setTimeout(renderTurnstile, 250);
        return;
      }
      window.turnstile.render(slot, {
        sitekey: slot.dataset.sitekey ?? '',
        theme: 'dark',
        appearance: 'always',
      });
      slot.dataset.rendered = '1';
    };
    const hide = () => {
      delete form.dataset.confirm;
      gate.hidden = true;
      open.focus();
    };
    const show = () => {
      if (!form.reportValidity()) return;
      gate.hidden = false;
      renderTurnstile();
      card?.focus();
    };
    open.addEventListener('click', show);
    form.addEventListener('submit', (event) => {
      if (form.dataset.confirm === '1') return;
      event.preventDefault();
      show();
    });
    confirm?.addEventListener('click', () => {
      form.dataset.confirm = '1';
    });
    close?.addEventListener('click', hide);
    gate.addEventListener('click', (event) => {
      if (event.target === gate) hide();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !gate.hidden) hide();
    });
  }
})();
