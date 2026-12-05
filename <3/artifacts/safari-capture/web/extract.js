// The output is built from visible text and a small vocabulary, never cloned from page HTML.
const Trail = (() => {
  const sensitiveRoute = /(?:^|[/.\-_])(?:log[-_]?in|sign[-_]?in|logon|oauth2?|authorize|sso|passkeys?|passwords?|reset|recover(?:y)?|credentials?|verification|verify|two[-_]?factor|mfa|2fa|authenticate|authentication|backup[-_]?codes?)(?:$|[/.\-_])/i;
  function clean(raw, base) {
    try {
      const u = new URL(raw, base), p = decodeURIComponent(u.pathname);
      if (!['http:','https:'].includes(u.protocol) || u.username || u.password || u.href.length > 8192 ||
          sensitiveRoute.test(u.hostname+'.'+p) || /(?:^|\/)(?:[\w-]{32,}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})(?:\/|$)/i.test(p) ||
          [...u.searchParams.keys()].some(k => /^(?:code|access_token|id_token|token|secret|signature|session|ticket|password|key)$/i.test(k)) ||
          /(?:access_token|id_token|password|token)=/i.test(u.hash) || sensitiveRoute.test(u.hash.slice(1))) return null;
      return (u.origin + u.pathname).slice(0,4096);
    } catch { return null; }
  }
  const controls = 'form,input,textarea,select,option,button[contenteditable],[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="searchbox"]';
  const skip = controls+',nav,aside,footer,script,style,noscript,template,iframe,canvas,svg,object,embed,audio,video,head,[hidden],[inert],[aria-hidden="true"],[role="navigation"],[role="menu"],[data-private]';
  const secret = 'input[type="password" i],input[autocomplete~="one-time-code" i],input[autocomplete~="current-password" i],input[autocomplete~="new-password" i],input[autocomplete~="webauthn" i]';
  function sensitive(doc) { return !!doc.querySelector(secret); }
  const esc = s => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  function inView(rect) { return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth; }
  const tags = new Set('p h1 h2 h3 h4 h5 h6 li tr td th blockquote figcaption pre code em strong a'.split(' '));
  const block = new Set('p h1 h2 h3 h4 h5 h6 li tr blockquote figcaption pre'.split(' '));
  function parts(doc) {
    const main = [...doc.querySelectorAll('main,[role="main"]')].find(e=>inView(e.getBoundingClientRect()));
    const articles = doc.querySelectorAll('article');
    const root = main || (articles.length===1 ? articles[0] : doc.body);
    if (!root || root.closest(skip)) return [];
    const result = []; let budget = 100000, nodes = 0;
    function read(n, group) {
      if (budget <= 0 || ++nodes > 12000) return '';
      if (n.nodeType === 3) {
        if (!n.textContent.trim()) return ' ';
        const range = doc.createRange(); range.selectNodeContents(n);
        if (![...range.getClientRects()].some(inView)) return '';
        const text = n.textContent.slice(0, Math.min(12000,budget)); budget -= text.length; return esc(text);
      }
      if (n.nodeType !== 1 || n.matches(skip)) return '';
      const style = getComputedStyle(n);
      if (style.display === 'none' || style.visibility !== 'visible' || +style.opacity === 0 || style.contentVisibility === 'hidden') return '';
      const tag = n.localName, bounds = n.getBoundingClientRect();
      if (bounds.height && bounds.width && !inView(bounds) && style.overflow !== 'visible') return '';
      const container = !group && (block.has(tag) || ['div','section','article','main','body','ul','ol','table','tbody'].includes(tag));
      let html = ''; const flush = () => { if (html.trim()) result.push(html.trim()); html = ''; };
      for (const child of n.childNodes) {
        if (container && !block.has(tag) && child.nodeType === 1 && (block.has(child.localName) || ['section','div','article','ul','ol','table'].includes(child.localName))) flush();
        html += read(child, group || block.has(tag));
      }
      if (html.trim() && tags.has(tag)) {
        const url = tag === 'a' && clean(n.href,doc.baseURI);
        html = `<${tag}${url ? ` href="${esc(url)}"` : ''}>${html.trim()}</${tag}>`;
      }
      if (container) { flush(); return ''; }
      return html;
    }
    const tail = read(root,false); if (tail.trim()) result.push(tail); return result;
  }
  function click(event,doc) {
    const target = event.composedPath().find(n=>n?.nodeType===1);
    if (!target || target.closest(controls) || target.closest('[hidden],[aria-hidden="true"]')) return null;
    const el = target.closest('a,button,[role="button"]');
    const url = el?.matches('a[href]') ? clean(el.href,doc.baseURI) : null;
    // Do not copy labels from an editable descendant or hidden/accessibility-only text.
    const label = el && !el.querySelector(controls) ? el.innerText?.trim().slice(0,160) : null;
    return {at:Date.now(), ...(label ? {label}:{}), ...(url ? {url}:{})};
  }
  return {clean,sensitive,parts,click};
})();
