import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
export const retryDelays = [5000, 20000, 60000];
export function transientFailure(detail, { httpStatus, code } = {}) {
  if (httpStatus >= 400 && httpStatus < 500) return httpStatus === 408;
  return httpStatus >= 500 || /server_error|internal_error|overloaded|service_unavailable|ECONNRESET|ETIMEDOUT|ENETUNREACH|ENOTFOUND|EAI_AGAIN|fetch failed|connection (?:error|reset|closed)|terminated|UND_ERR_SOCKET|socket hang up|network error|abort|timeout|timed out|stream ended|stream completed with an unfinished/i.test([code, detail].join(' '));
}
// No request is sent: ask macOS whether it currently has an internet route.
export async function networkReady() {
  if (process.platform !== 'darwin') return true;
  try { const { stdout } = await exec('/usr/sbin/scutil', ['-r', '1.1.1.1'], { timeout: 3000 }); return /^Reachable\b/i.test(stdout.trim()); }
  catch { return true; } // Let the provider decide if the probe is unavailable.
}
