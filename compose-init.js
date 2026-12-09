// Capture initial content only. Never listen to typing or paste events.
(() => {
  const body = document.body;
  if (!body) return;
  const copy = body.cloneNode(true);
  copy.querySelectorAll('.moz-signature').forEach(n => n.remove());
  if (copy.querySelector('blockquote,.moz-cite-prefix,img,iframe,table,object,video,hr')) return;
  const startupText = copy.textContent.trim();
  if (!/^https?:\/\/[^\s<>]+$/i.test(startupText)) return;
  browser.runtime.sendMessage({kind:'youtube-initial-compose',startupText}).catch(console.debug);
})();
