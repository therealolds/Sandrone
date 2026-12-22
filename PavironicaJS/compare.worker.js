// Comparator worker: runs comparator jobs off the page's main thread, so the page stays
// responsive and can show progress / cancel (cancel = the page terminates the worker).
import { runJob } from './compareJobs.js';

let lastPost = 0;
const progress = (label, fraction) => {
  const now = Date.now();
  if (fraction !== null && now - lastPost < 100) return; // throttle percentage updates
  lastPost = now;
  self.postMessage({ type: 'progress', label, fraction });
};

self.onmessage = async (ev) => {
  try {
    const result = await runJob(ev.data, progress);
    self.postMessage({ type: 'done', result });
  } catch (err) {
    self.postMessage({ type: 'error', message: err?.message || String(err) });
  }
};
