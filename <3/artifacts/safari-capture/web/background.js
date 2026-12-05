// Only our isolated top-frame content script speaks this protocol. No web-accessible resources.
browser.runtime.onMessage.addListener(async (message, sender) => {
  if (sender.id !== browser.runtime.id || sender.frameId !== 0 || sender.tab?.incognito !== false) return {ok:false};
  if (!['probe','save','discard'].includes(message?.action)) return {ok:false};
  if (message.action === 'probe' && !sender.tab.active) return {ok:false};
  try { return await browser.runtime.sendNativeMessage('com.koopuluri.StreamBrowsing', message); }
  catch { return {ok:false}; }
});
