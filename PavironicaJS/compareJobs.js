// Dispatch of comparator jobs (CSV / JSON / XML), shared by compare.worker.js and the pages.
// job: { tool: 'csv' | 'json' | 'xml', type: 'pair' | 'batch' | 'crc32', ... } — see each tool's runJob.
import { crc32Files } from './compareCommon.js';
import * as csv from './csvComparator.js';
import * as json from './jsonComparator.js';
import * as xml from './xmlComparator.js';

const tools = { csv, json, xml };

export function runJob(job, onProgress, signal) {
  if (job.type === 'crc32') return crc32Files(job.files, onProgress, signal);
  const tool = tools[job.tool];
  if (!tool) return Promise.reject(new Error(`Unknown tool: ${job.tool}`));
  return tool.runJob(job, onProgress, signal);
}
