(() => {
  const focusableSelector = [
    'a[href]:not([tabindex="-1"])',
    'button:not(:disabled):not([tabindex="-1"])',
    'input:not(:disabled):not([tabindex="-1"])',
    'select:not(:disabled):not([tabindex="-1"])',
    'textarea:not(:disabled):not([tabindex="-1"])',
    '[tabindex]:not([tabindex="-1"])',
  ].join(',');

  const focusableWithin = (container) =>
    [...container.querySelectorAll(focusableSelector)].filter(
      (element) => !element.closest('[inert]'),
    );

  const setInert = (elements, inert) => {
    for (const element of elements) {
      element.inert = inert;
      if (inert) element.setAttribute('aria-hidden', 'true');
      else element.removeAttribute('aria-hidden');
    }
  };

  const keepFocusInside = (event, container) => {
    if (event.key !== 'Tab') return;
    const focusable = focusableWithin(container);
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!container.contains(document.activeElement)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    }
  };

  const closeReference = () => {
    window.location.href = 'grid.html';
  };

  const dialog = document.querySelector('.tag-dialog');
  if (dialog) {
    setInert(
      [
        document.querySelector('.app-header'),
        document.querySelector('.workspace-shell'),
      ].filter(Boolean),
      true,
    );
    window.requestAnimationFrame(() => {
      (dialog.querySelector('[autofocus]') || focusableWithin(dialog)[0])?.focus();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeReference();
      else keepFocusInside(event, dialog);
    });
    return;
  }

  const detail = document.querySelector('.detail-panel');
  if (!detail) return;
  document.querySelector('.detail-backdrop')?.addEventListener('click', closeReference);
  const detailMedia = window.matchMedia('(max-width: 949px)');
  const detailBackground = [
    document.querySelector('.app-header'),
    document.querySelector('.sidebar'),
    document.querySelector('.inventory-pane'),
  ].filter(Boolean);
  const syncDetailMode = () => {
    setInert(detailBackground, detailMedia.matches);
    if (detailMedia.matches && !detail.contains(document.activeElement)) {
      window.requestAnimationFrame(() => focusableWithin(detail)[0]?.focus());
    }
  };
  syncDetailMode();
  detailMedia.addEventListener('change', syncDetailMode);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeReference();
    else if (detailMedia.matches) keepFocusInside(event, detail);
  });
})();
