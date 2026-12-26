// Line-number gutter for the JSON / XML Viewer editors.
// Only the lines that changed are touched: rebuilding every number at each keystroke made
// typing in long documents slow.

export function countLines(text) {
  let n = 1;
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) n++;
  return n;
}

export function createLineGutter(container) {
  let count = 0;
  let errorLine = -1;

  const lineHtml = (n) => `<span class="${n % 2 === 0 ? 'ln ln-even' : 'ln'}">${n}</span>`;
  const mark = (n, on) => { if (n > 0) container.children[n - 1]?.classList.toggle('ln-err', on); };

  return function update(newCount, newErrorLine = -1) {
    if (newCount > count) {
      let html = '';
      for (let n = count + 1; n <= newCount; n++) html += lineHtml(n);
      container.insertAdjacentHTML('beforeend', html);
    } else if (newCount < count) {
      const range = document.createRange();
      range.setStartBefore(container.children[newCount]);
      range.setEndAfter(container.lastElementChild);
      range.deleteContents();
    }
    count = newCount;
    if (newErrorLine !== errorLine) mark(errorLine, false);
    errorLine = newErrorLine;
    mark(errorLine, true);
  };
}
