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
const markerId='youtube-embed-pending';
const sessions=new Map();
const defaults={cover:true,subject:true,title:false,desc:true,width:560};
function parse(body){return new DOMParser().parseFromString(body,'text/html');}
async function changeMarker(s,html,subject){
  const current=await browser.compose.getComposeDetails(s.tabId);
  if(current.isPlainText)return false;
  const doc=parse(current.body);const node=doc.getElementById(markerId);
  if(!node||node.getAttribute('href')!==s.url)return false;
  const t=doc.createElement('template');t.innerHTML=html;node.replaceWith(t.content);
  const changes={body:doc.documentElement.outerHTML};
  if(subject&& !current.subject?.trim())changes.subject=subject;
  await browser.compose.setComposeDetails(s.tabId,changes);return true;
}
function state(s){return {id:s.id,url:s.url,title:s.title,cover:s.cover,description:s.description,status:s.status,options:s.options};}
async function notify(s){try{await browser.runtime.sendMessage({kind:'share-update',token:s.token,state:state(s)});}catch{}}
async function finish(s,options=null){
  if(s.finishing)return false;s.finishing=true;
  try{
    const html=options?renderSelection(s,options):`<a href="${esc(s.url)}">${esc(s.url)}</a>`;
    const ok=await changeMarker(s,html,options?.subject?s.title:null);
    if(options)try{await browser.storage.local.set({shareOptions:{cover:options.cover,subject:options.subject,title:options.title,desc:options.desc,width:options.width}});}catch{}
    return ok;
  }catch(e){console.error(e);return false;}
  finally{s.controller.abort();sessions.delete(s.token);active.delete(s.tabId);if(s.windowId!=null)try{await browser.windows.remove(s.windowId);}catch{}}
}
async function load(s,key){
  if(s.status[key]==='loading'||s.status[key]==='ready')return;
  s.status[key]='loading';await notify(s);
  const controller=new AbortController();const abort=()=>controller.abort();s.controller.signal.addEventListener('abort',abort,{once:true});if(s.controller.signal.aborted)abort();
  const timer=setTimeout(abort,20000);
  try{
    if(key==='cover')s.cover=await bestThumbnail(s.id,controller.signal,async name=>{s.status.stage=name;await notify(s);});
    if(key==='desc')s.description=await getDescription(s.id,controller.signal);
    if(key==='title'){s.title=await getTitle(s.id,controller.signal);if(!s.title)throw Error('标题获取失败');}
    s.status[key]='ready';
  }catch(e){s.status[key]='error';console.debug(key,e);}
  finally{clearTimeout(timer);s.controller.signal.removeEventListener('abort',abort);if(!s.finishing)await notify(s);}
}
async function convert(tabId,startupText){
  if(handled.has(tabId))return;handled.add(tabId);
  let s;
  try{
    const initial=await browser.compose.getComposeDetails(tabId);
    if(initial.type!=='new'||initial.isPlainText||['to','cc','bcc'].some(k=>initial[k]?.length))return;
    const match=findShare(initial.body||'');if(!match||match.value!==startupText)return;
    const saved=await browser.storage.local.get('shareOptions');
    const latest=await browser.compose.getComposeDetails(tabId);if(latest.body!==initial.body)return;
    s={token:crypto.randomUUID(),tabId,id:match.id,url:match.value,title:null,cover:null,description:null,controller:new AbortController(),options:{...defaults,...saved.shareOptions},status:{cover:'idle',desc:'idle',title:'idle',stage:''}};
    sessions.set(s.token,s);active.set(tabId,s);
    const {doc}=match,root=doc.body;
    const signatures=[...root.querySelectorAll('.moz-signature')].filter(n=>!n.parentElement.closest('.moz-signature'));signatures.forEach(n=>n.remove());
    const p=doc.createElement('p'),a=doc.createElement('a');a.id=markerId;a.href=s.url;a.textContent='YouTube · 正在配置分享内容…';a.style.color='#b91c1c';p.append(a);
    const blank=doc.createElement('p');blank.append(doc.createElement('br'));root.replaceChildren(p,blank,...signatures);
    await browser.compose.setComposeDetails(tabId,{body:doc.documentElement.outerHTML});
    const win=await browser.windows.create({url:browser.runtime.getURL('share.html')+'?token='+s.token,type:'popup',width:1000,height:760});s.windowId=win.id;
    if(s.finishing){try{await browser.windows.remove(win.id);}catch{}return;}
  }catch(e){console.error(e);if(s)await finish(s);}
}
browser.runtime.onMessage.addListener((m,sender)=>{
  if(m?.kind==='youtube-initial-compose'&&Number.isInteger(sender.tab?.id))return convert(sender.tab.id,m.startupText);
  if(!m?.token||sender.url?.split('?')[0]!==browser.runtime.getURL('share.html'))return;
  const s=sessions.get(m.token);if(!s)return;
  if(m.kind==='share-get')return Promise.resolve(state(s));
  if(m.kind==='share-load'&&['cover','desc','title'].includes(m.key)){load(s,m.key);return Promise.resolve(true);}
  if(m.kind==='share-cancel')return finish(s);
  if(m.kind==='share-insert'){
    const o=m.options;if(!o||s.finishing)return Promise.resolve(false);
    const options={cover:!!o.cover,subject:!!o.subject,title:!!o.title,desc:!!o.desc,width:[480,560,640,1280].includes(o.width)?o.width:560,text:typeof o.text==='string'?o.text:''};
    return finish(s,options);
  }
});
browser.windows.onRemoved.addListener(id=>{for(const s of sessions.values())if(s.windowId===id)finish(s);});
browser.tabs.onRemoved.addListener(id=>{const s=active.get(id);if(s)finish(s);handled.delete(id);});
browser.compose.onBeforeSend.addListener((tab,details)=>{
  if(active.has(tab.id))return {cancel:true};
  if(details.isPlainText||!details.body?.includes(markerId))return;
  const doc=parse(details.body),node=doc.getElementById(markerId);if(!node)return;
  const url=node.getAttribute('href')||'';if(!videoId(url))return {cancel:true};node.replaceWith(doc.createTextNode(url));return {details:{body:doc.documentElement.outerHTML}};
});
browser.composeScripts.register({js:[{file:'compose-init.js'}]}).catch(console.error);
