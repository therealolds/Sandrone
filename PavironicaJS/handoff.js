// Passes data to another tool opened in a new tab (JSON Tracker → Viewer / Comparator, …).
// The new tab reads it straight from the page that opened it: unlike sessionStorage there is
// no size limit, and nothing is left behind for the next tab.

/** Opens `url` in a new tab, handing it `data`. Throws if the browser blocks the tab. */
export function openWithData(url, data) {
  const id = String(Date.now()) + Math.random().toString(36).slice(2, 8);
  const store = (window.pavironicaHandoff ??= {});
  store[id] = data;
  if (!window.open(`${url}#handoff=${id}`, '_blank')) {
    delete store[id];
    throw new Error('The browser blocked the new tab: allow pop-ups for this site and try again.');
  }
}

/** Data handed over by the page that opened this one, or null. Can be read only once. */
export function takeData() {
  const id = location.hash.match(/^#handoff=(\w+)$/)?.[1];
  if (!id) return null;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const store = window.opener?.pavironicaHandoff;
    const data = store?.[id] ?? null;
    if (store) delete store[id];
    return data;
  } catch (_) { return null; } // the opener has moved to another site
}
