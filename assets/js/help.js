// Help icons: <span class="help" data-help="...">?</span>
// Shows the data-help text in a tooltip on hover / keyboard focus (tap on touch screens).
// The tooltip is position:fixed on <body>, so scrollable panes can't clip it.
(function () {
  let tip = null;
  let current = null;

  function ensureTip() {
    if (tip) return tip;
    tip = document.createElement('div');
    tip.className = 'help-tip';
    tip.id = 'help-tip';
    tip.setAttribute('role', 'tooltip');
    tip.hidden = true;
    document.body.appendChild(tip);
    return tip;
  }

  function show(el) {
    const t = ensureTip();
    current = el;
    t.textContent = el.dataset.help || '';
    t.hidden = false;
    el.setAttribute('aria-describedby', 'help-tip');

    const gap = 8, pad = 8;
    const r = el.getBoundingClientRect();
    const w = t.offsetWidth, h = t.offsetHeight;
    let left = r.left + r.width / 2 - w / 2;
    left = Math.max(pad, Math.min(left, window.innerWidth - w - pad));
    let top = r.bottom + gap;
    if (top + h > window.innerHeight - pad && r.top - gap - h >= pad) top = r.top - gap - h;
    t.style.left = left + 'px';
    t.style.top = Math.max(pad, top) + 'px';
  }

  function hide() {
    if (current) current.removeAttribute('aria-describedby');
    current = null;
    if (tip) tip.hidden = true;
  }

  function init() {
    document.querySelectorAll('.help[data-help]').forEach((el) => {
      if (!el.hasAttribute('tabindex')) el.tabIndex = 0;
      if (!el.hasAttribute('aria-label')) el.setAttribute('aria-label', 'Help');
    });
  }

  const helpFrom = (ev) => ev.target instanceof Element ? ev.target.closest('.help[data-help]') : null;

  document.addEventListener('mouseover', (ev) => { const el = helpFrom(ev); if (el && el !== current) show(el); });
  document.addEventListener('mouseout', (ev) => { const el = helpFrom(ev); if (el && !el.contains(ev.relatedTarget)) hide(); });
  document.addEventListener('focusin', (ev) => { const el = helpFrom(ev); if (el) show(el); });
  document.addEventListener('focusout', (ev) => { if (helpFrom(ev)) hide(); });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') hide(); });
  window.addEventListener('scroll', hide, true);
  window.addEventListener('resize', hide);

  // Icons sit inside labels, drop zones and headers: a click must not toggle/open what's around them.
  document.addEventListener('click', (ev) => {
    const el = helpFrom(ev);
    if (!el) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (current === el) hide(); else show(el);
  }, true);

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
