// Match recognizable provider tokens, including X's URL-encoded app bearer.
const token = /(?:A{7}[A-Za-z0-9]{6,96}(?:%3[dD]|=)[A-Za-z0-9%_+\/=.-]{25,}|(?:sk-(?:proj-|ant-|svcacct-)?|gh[pousr]_|github_pat_|GOCSPX-)[A-Za-z0-9_-]{20,}|AIza[A-Za-z0-9_-]{35})/g;
const field = /((?:client[ _-]?secret|consumer[ _-]?secret|api[ _-]?key|access[ _-]?token|refresh[ _-]?token|bearer[ _-]?token)["'\s]*[:=]["'\s]*)([\w./%+=~-]{16,})/gi;

export function redactCredentials(text) {
  return text.replace(token, '[redacted]').replace(field, '$1[redacted]')
    .replace(/((?:client secret|consumer secret)(?:\s|\\n)*- (?:paragraph|generic) \[ref=[\w-]+\]: )[\w=+/-]{25,}/gi, '$1[redacted]')
    .replace(/([?#&](?:access_token|refresh_token|id_token|client_secret|code)=)[^\s&#"'<>]+/gi, '$1[redacted]')
    .replace(/(\bBearer\s+)[\w.+/%~=\-]{16,}/gi, '$1[redacted]');
}

export function privateBrowserURL(raw) {
  let url;
  try { url = new URL(raw); } catch { return true; }
  if (url.href === 'about:blank') return false;
  if (!['http:', 'https:'].includes(url.protocol)) return true;
  return /^(?:console\.x\.com|developer\.(?:twitter|x)\.com|accounts\.google\.com|console\.cloud\.google\.com|platform\.openai\.com|console\.anthropic\.com)$/.test(url.hostname) ||
    /\/(?:oauth2?|authorize|callback|api[-_]?keys|credentials|settings\/tokens|settings\/developers)(?:\/|$)/i.test(url.pathname) ||
    /(?:^|[?#&])(?:access_token|refresh_token|id_token|code|client_secret)=/i.test(url.search + url.hash);
}

export function privateCredentialView(text) {
  return /\b(?:client secret|consumer secret|api key secret|bearer token)\b/i.test(text) &&
    /\b(?:regenerate|copy to clipboard|reveal|show secret)\b/i.test(text);
}
