(() => {
  if (window !== top || browser.extension?.inIncognitoContext) return;
  const send = m => browser.runtime.sendMessage(m).catch(()=>({ok:false}));
  let visit, seen, bytes, href, blocked = false, busy = false, generation = 0, last = 0, timer, dirty = true;
  let pending = [], draining = false, persistedAt = 0;
  async function drain() {
    if (draining) return;
    draining = true;
    try { while (pending.length) {
      const result = await send(pending.shift());
      if (!result?.ok) console.warn('Stream Browsing: local write unavailable');
    } } finally { draining = false; }
  }
  const encoder = new TextEncoder();
  function persist(action, value) {
    const message = {action, record:structuredClone(value)};
    const previous = pending.at(-1);
    if (previous?.record.id === value.id && previous.action === 'save') pending.pop();
    pending.push(message); void drain();
  }
  function save() { if (visit) { persistedAt = Date.now(); persist('save',visit); } }
  function end(discard=false) {
    generation++;
    if (visit) {
      if (discard) persist('discard',{id:visit.id,start:visit.start});
      else { const gap = Date.now()-last; if (gap <= 5000) visit.foregroundMs += Math.min(2000, Math.max(0,gap)); save(); }
    }
    visit = seen = undefined; last = 0; dirty = true;
  }
  function eligible() {
    if (href !== location.href) { end(); href = location.href; blocked = false; }
    if (!Trail.clean(href) || Trail.sensitive(document)) { if (!blocked) end(true); blocked = true; }
    return !blocked && !document.hidden && document.hasFocus();
  }
  function extract() {
    for (const html of Trail.parts(document)) {
      if (seen.has(html)) continue;
      const size = encoder.encode(html).length;
      if (bytes + size > 480000 || visit.blocks.length >= 5000) { visit.truncated = true; break; }
      seen.add(html); bytes += size; visit.blocks.push(html);
    }
    dirty = false;
  }
  async function tick() {
    if (!eligible()) { if (visit) end(); return; }
    if (busy) return;
    busy = true; const gen = generation;
    try {
      const r = await send({action:'probe'});
      if (gen !== generation || !eligible()) return;
      if (!r?.ok) { if (visit) end(); return; }
      const now = Date.now();
      if (visit && now-last > 5000) end(); // never count a suspended/sleeping interval
      if (!visit) {
        visit = {id:crypto.randomUUID ? crypto.randomUUID() : uuid(), start:now, url:Trail.clean(href),foregroundMs:0, blocks:[], clicks:[], truncated:false};
        last = now; persistedAt = 0; bytes = 0; seen = new Set(); dirty = true;
      }
      visit.foregroundMs += Math.min(2500, Math.max(0,now-last)); last = now;
      const before = seen.size; if (dirty) extract();
      if (before!==seen.size || now-persistedAt >= 10000) save();
    } finally { busy = false; }
  }
  function uuid() { const a = crypto.getRandomValues(new Uint8Array(16)); a[6]=a[6]&15|64; a[8]=a[8]&63|128; return Array.from(a,(v,i)=>([4,6,8,10].includes(i)?'-':'')+v.toString(16).padStart(2,'0')).join(''); }
  function schedule() { dirty = true; if (!timer) timer=setTimeout(()=>{timer=0; void tick();},160); }
  function leave() { eligible(); end(); }
  addEventListener('focus',schedule); addEventListener('blur',leave);
  addEventListener('pagehide',leave); addEventListener('pageshow',schedule);
  document.addEventListener('visibilitychange',()=>document.hidden ? leave() : schedule());
  addEventListener('scroll',schedule,{passive:true,capture:true}); addEventListener('popstate',schedule);
  new MutationObserver(() => { if (visit && Trail.sensitive(document)) { end(true); blocked=true; } schedule(); })
    .observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['type','autocomplete','hidden']});
  document.addEventListener('click',e=>{
    if (!e.isTrusted || !eligible() || !visit) return;
    const click = Trail.click(e,document);
    if (click && visit.clicks.length < 1000) { visit.clicks.push(click); save(); }
    else if (click) visit.truncated=true;
  },{capture:true,passive:true});
  setInterval(()=>void tick(),2000); void tick();
})();
