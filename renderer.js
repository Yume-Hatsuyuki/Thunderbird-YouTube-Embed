function videoId(value) {
  value = value.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(value)) return value;
  if (/^<iframe\b/i.test(value)) {
    value = value.match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1]?.replace(/&amp;/g, '&') || '';
  }
  try {
    const u = new URL(value);
    if (!['https:', 'http:'].includes(u.protocol)) return null;
    let id;
    if (u.hostname === 'youtu.be') id = u.pathname.split('/')[1];
    else if (['youtube.com','www.youtube.com','m.youtube.com','music.youtube.com','www.youtube-nocookie.com','youtube-nocookie.com'].includes(u.hostname)) {
      id = u.searchParams.get('v') || u.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1];
    }
    return /^[A-Za-z0-9_-]{11}$/.test(id || '') ? id : null;
  } catch { return null; }
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const link = id => `https://www.youtube.com/watch?v=${id}`;
function dataURL(blob) {
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
async function bestThumbnail(id, signal, progress = async () => {}) {
  for (const [name,minWidth] of [['maxresdefault',1000],['sddefault',600],['hqdefault',450],['mqdefault',300]]) {
    try {
      await progress(name);
      const res = await fetch(`https://i.ytimg.com/vi/${id}/${name}.jpg`, {cache:'no-store',signal});
      if (!res.ok) continue;
      const blob = await res.blob();
      if (blob.type !== 'image/jpeg') continue;
      const bitmap = await createImageBitmap(blob);
      const width = bitmap.width, height = bitmap.height;
      bitmap.close();
      if (width < minWidth || height < 150) continue;
      return {data:await dataURL(blob),width,height,bytes:blob.size,name};
    } catch (e) { if (signal.aborted) throw e; }
  }
  throw new Error('无法获取有效视频封面');
}
async function getTitle(id,signal) {
  try {
    const res = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(link(id))}&format=json`,{signal,cache:'no-store'});
    if (res.ok) {const obj=await res.json(); if(typeof obj.title==='string' && obj.title.trim()) return obj.title.trim();}
  } catch {}
  return null;
}

function renderCard(cover, requestedWidth = 560) {
  const width = Math.min(requestedWidth, cover.width);
  return `<a href="${link(cover.id)}" title="${esc(cover.title)}" style="text-decoration:none;border:0;"><img src="${cover.data}" moz-do-not-send="false" alt="${esc(cover.title)}" width="${width}" style="display:block;max-width:100%;height:auto;border:0;"></a>`;
}

// Read one balanced JSON object without executing page scripts.
function descriptionObject(html) {
  const re = /"(?:attributedDescription|attributedDescriptionBodyText)"\s*:\s*\{/g;
  for (const m of html.matchAll(re)) {
    const start=m.index+m[0].length-1;
    let depth=0, quoted=false, escaped=false;
    for(let i=start;i<html.length;i++) {
      const c=html[i];
      if(quoted){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quoted=false;continue;}
      if(c==='"')quoted=true;
      else if(c==='{')depth++;
      else if(c==='}' && --depth===0){
        try {const d=JSON.parse(html.slice(start,i+1));if(typeof d.content==='string')return d;}catch{} break;
      }
    }
  }
  return null;
}
function safeURL(raw) {
  if(!raw)return null;
  try {let u=new URL(raw,'https://www.youtube.com');
    if(u.hostname==='www.youtube.com' && u.pathname==='/redirect')u=new URL(u.searchParams.get('q')||'');
    return ['https:','http:'].includes(u.protocol)?u.href:null;
  }catch{return null;}
}
function normalizeDescription(d){
  const links=[];
  for(const r of d.commandRuns||[]){
    const c=r.onTap?.innertubeCommand;
    const url=safeURL(c?.urlEndpoint?.url||c?.commandMetadata?.webCommandMetadata?.url||c?.browseEndpoint?.canonicalBaseUrl);
    const start=r.startIndex,end=start+r.length;
    if(url&&Number.isInteger(start)&&Number.isInteger(end)&&start>=0&&end>start&&end<=d.content.length)links.push({start,end,url,label:d.content.slice(start,end)});
  }
  return {text:d.content,links};
}
async function getDescription(id,signal){
  const res=await fetch(link(id),{signal,cache:'no-store',credentials:'omit'});
  if(!res.ok)throw Error('HTTP '+res.status);
  const reader=res.body.getReader(), decoder=new TextDecoder();let html='';
  try{while(true){const {done,value}=await reader.read();if(done){html+=decoder.decode();break;}html+=decoder.decode(value,{stream:true});const d=descriptionObject(html);if(d)return normalizeDescription(d);if(html.length>8*1024*1024)throw Error('HTML too large');}
    const d=descriptionObject(html);if(d)return normalizeDescription(d);throw Error('未找到视频简介');
  }finally{try{await reader.cancel();}catch{}reader.releaseLock();}
}
function descriptionHTML(text, original){
  // Reuse original link offsets only if text has not been edited. For edited
  // text, restore unique unchanged labels and detect explicit complete URLs.
  const ranges=[];
  for(const r of original?.links||[]){
    let start=r.start;
    if(text!==original.text){start=text.indexOf(r.label);if(start<0||text.indexOf(r.label,start+r.label.length)>=0)continue;}
    const url=safeURL(r.url);if(url)ranges.push({start,end:start+r.label.length,url});
  }
  for(const m of text.matchAll(/https?:\/\/[^\s<>"（）]+/g)){
    const label=m[0].replace(/[),.，。]+$/,'');if(/(?:\.\.\.|…)$/u.test(m[0]))continue;
    const start=m.index,end=start+label.length,url=safeURL(label);if(url&&!ranges.some(r=>start<r.end&&end>r.start))ranges.push({start,end,url});
  }
  ranges.sort((a,b)=>a.start-b.start);let out='',pos=0;
  const plain=s=>esc(s).replace(/\r\n|\r|\n/g,'<br>');
  for(const r of ranges){if(r.start<pos||r.end>text.length)continue;out+=plain(text.slice(pos,r.start))+`<a href="${esc(r.url)}" style="color:#065fd4;overflow-wrap:anywhere;">${plain(text.slice(r.start,r.end))}</a>`;pos=r.end;}
  return out+plain(text.slice(pos));
}
function renderSelection(s,options){
  const width=options.cover&&s.cover?Math.min(options.width,s.cover.width):options.width;
  const title=s.title||'YouTube';let parts=[];
  if(options.cover&&s.cover)parts.push(renderCard({...s.cover,id:s.id,title},width));
  if(options.title)parts.push(`<div style="font-size:16px;font-weight:bold;margin:12px 0;"><a href="${link(s.id)}" style="color:inherit;text-decoration:none;">${esc(title)}</a></div>`);
  if(options.desc&&s.description&&options.text.trim())parts.push(`<div style="margin-top:12px;background-color:#f2f2f2;color:#202124;border-radius:12px;padding:16px;font-family:Arial,sans-serif;font-size:14px;line-height:1.6;overflow-wrap:anywhere;word-wrap:break-word;"><div style="font-size:11px;color:#606060;font-weight:bold;margin-bottom:10px;">DESCRIPTION</div>${descriptionHTML(options.text,s.description)}</div>`);
  return parts.length?`<div style="width:${width}px;max-width:100%;">${parts.join('')}</div>`:`<a href="${link(s.id)}">${esc(s.url||link(s.id))}</a>`;
}
