const handled = new Set();
const active = new Map();

// Only a single standalone YouTube URL, optionally followed by a standard
// Thunderbird signature. Reject other text, images, quoted mail and rich cards.
function findShare(body) {
  const doc = new DOMParser().parseFromString(body, 'text/html');
  const root = doc.body;
  if (root.querySelector('blockquote,.moz-cite-prefix')) return null;
  const copy = root.cloneNode(true);
  copy.querySelectorAll('.moz-signature').forEach(n => n.remove());
  if (copy.querySelector('img,iframe,table,object,video,hr')) return null;
  const value = copy.textContent.trim();
  if (!/^https?:\/\/[^\s<>]+$/i.test(value)) return null;
  const id = videoId(value);
  if (!id) return null;
  const anchors = [...copy.querySelectorAll('a')];
  if (anchors.length > 1 || anchors.some(a => videoId(a.getAttribute('href') || '') !== id)) return null;
  return {doc, id, value};
}
function replaceShare(body, cover) {
  const match = findShare(body);
  if (!match || match.id !== cover.id) return null;
  const {doc} = match;
  const root = doc.body;
  // Preserve signature nodes and their content; replace only the URL-only payload.
  const signatures = [...root.querySelectorAll('.moz-signature')].filter(n => !n.parentElement.closest('.moz-signature'));
  signatures.forEach(n => n.remove());
  const template = doc.createElement('template');
  template.innerHTML = `<p>${renderCard(cover)}</p><p><br></p>`;
  root.replaceChildren(template.content, ...signatures);
  return doc.documentElement.outerHTML;
}
// Keep the original URL in the temporary marker so failure is reversible.
const markerId = 'youtube-embed-pending';
function pendingNode(doc, url, label) {
  const node = doc.createElement('a');
  node.id = markerId;
  node.href = url;
  node.setAttribute('style','display:block;color:#b91c1c;text-decoration:none;padding:12px;border:1px solid #dddddd;border-radius:4px;');
  node.textContent = label;
  return node;
}
function parse(body) {return new DOMParser().parseFromString(body,'text/html');}
async function updateMarker(tabId, url, label, cover = null) {
  const current = await browser.compose.getComposeDetails(tabId);
  if (current.isPlainText) return false;
  const doc = parse(current.body);
  const node = doc.getElementById(markerId);
  if (!node || node.getAttribute('href') !== url) return false;
  if (cover) {
    const template = doc.createElement('template');
    template.innerHTML = renderCard(cover);
    node.replaceWith(template.content);
  } else if (label === null) {
    node.replaceWith(doc.createTextNode(url));
  } else {
    node.textContent = label;
  }
  const changes = {body:doc.documentElement.outerHTML};
  if (cover?.videoTitle && !current.subject?.trim()) changes.subject = cover.videoTitle;
  await browser.compose.setComposeDetails(tabId,changes);
  return true;
}
async function convert(tabId, startupText) {
  if (handled.has(tabId)) return;
  handled.add(tabId);
  const controller = new AbortController();
  active.set(tabId, controller);
  const timer = setTimeout(() => controller.abort(), 20000);
  let url = null, completed = false;
  try {
    const initial = await browser.compose.getComposeDetails(tabId);
    if (initial.type !== 'new' || initial.isPlainText) return;
    if (['to','cc','bcc'].some(k => initial[k]?.length)) return;
    const match = findShare(initial.body || '');
    if (!match || match.value !== startupText) return;
    url = match.value;
    const {doc} = match;
    const root = doc.body;
    const signatures = [...root.querySelectorAll('.moz-signature')].filter(n => !n.parentElement.closest('.moz-signature'));
    signatures.forEach(n => n.remove());
    const p = doc.createElement('p'); p.append(pendingNode(doc,url,'YouTube · 正在解析视频…'));
    const blank = doc.createElement('p'); blank.append(doc.createElement('br'));
    root.replaceChildren(p,blank,...signatures);
    await browser.compose.setComposeDetails(tabId,{body:doc.documentElement.outerHTML});
    const stages = {maxresdefault:'高清 1280px',sddefault:'备用 640px',hqdefault:'备用 480px',mqdefault:'备用 320px'};
    const titlePromise = getTitle(match.id,controller.signal);
    const cover = await bestThumbnail(match.id,controller.signal,async name => {
      if (!await updateMarker(tabId,url,`YouTube · 正在下载封面（${stages[name]}）…`)) controller.abort();
      if (controller.signal.aborted) throw new Error('cancelled');
    });
    if (controller.signal.aborted) return;
    if (!await updateMarker(tabId,url,'YouTube · 正在获取视频标题并嵌入图片…')) return;
    const videoTitle = await titlePromise;
    if (controller.signal.aborted) return;
    completed = await updateMarker(tabId,url,null,{...cover,id:match.id,videoTitle,title:videoTitle || initial.subject?.trim() || 'YouTube'});
  } catch(e) { console.debug('YouTube automatic conversion skipped:',e); }
  finally {
    clearTimeout(timer); controller.abort();
    if (url && !completed) {try {await updateMarker(tabId,url,null);} catch(e) {console.debug(e);}}
    active.delete(tabId);
  }
}
// Never send the temporary status marker, even if a draft retained it.
browser.compose.onBeforeSend.addListener((tab, details) => {
  if (active.has(tab.id)) return {cancel:true};
  if (details.isPlainText || !details.body?.includes(markerId)) return;
  const doc = parse(details.body);
  const node = doc.getElementById(markerId);
  if (!node) return;
  const url = node.getAttribute('href') || '';
  if (!videoId(url)) return {cancel:true};
  node.replaceWith(doc.createTextNode(url));
  return {details:{body:doc.documentElement.outerHTML}};
});
browser.runtime.onMessage.addListener((message,sender) => {
  if (message?.kind === 'youtube-initial-compose' && Number.isInteger(sender.tab?.id)) return convert(sender.tab.id, message.startupText);
});
browser.tabs.onRemoved.addListener(id => {active.get(id)?.abort(); handled.delete(id);});
browser.composeScripts.register({js:[{file:'compose-init.js'}]}).catch(console.error);
