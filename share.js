const token=new URLSearchParams(location.search).get('token');
const $=id=>document.getElementById(id);
const fields=['subject','cover','title','desc'];
let s=null, edited=false, initialized=false, busy=false;
const send=(kind,extra={})=>browser.runtime.sendMessage({kind,token,...extra});
function opts(){return {...Object.fromEntries(fields.map(k=>[k,$(k).checked])),width:Number($('width').value),text:$('description').value};}
function request(key){if(s?.status[key]==='idle'){s.status[key]='loading';send('share-load',{key}).catch(console.error);}}
function refresh(){if(!s)return;const o=opts();if(o.cover)request('cover');if(o.desc)request('desc');if(o.cover||o.subject||o.title)request('title');
  $('subjectPreview').textContent=o.subject?'Subject: '+(s.title||'…'):'';
  $('preview').innerHTML=renderSelection(s,o);
  $('width').disabled=!o.cover&&!o.desc&&!o.title;
  $('edit').disabled=!o.desc||!s.description;
  $('descStatus').textContent=!o.desc?'不插入简介':s.status.desc==='loading'?'正在流式读取视频简介…':s.status.desc==='error'?'简介获取失败，可重试或仅插入封面。':s.description?`${s.description.text.length} 字符 · 保留原始换行和链接`:'等待解析';
  $('retry').hidden=!o.desc||s.status.desc!=='error';
  if(!o.desc){$('description').hidden=true;$('restore').hidden=true;}
  const pending=(o.cover&&s.status.cover==='loading')||(o.desc&&s.status.desc==='loading')||((o.cover||o.subject||o.title)&&s.status.title==='loading');
  $('status').textContent=pending?`正在获取${o.cover&&s.status.cover==='loading'?'封面 '+(s.status.stage||''):''}${o.desc&&s.status.desc==='loading'?' · 简介':''}${s.status.title==='loading'?' · 标题':''}`:'视频信息已处理';
  $('quality').textContent=s.cover?`${s.cover.width} × ${s.cover.height} · ${(s.cover.bytes/1024).toFixed(1)} KB · 原始画质`:s.status.cover==='error'?'封面获取失败，将保留链接':'原始画质 · 内嵌图片';
  $('insert').disabled=busy||pending||!fields.some(k=>o[k]);
}
function receive(next){if(!next)return;s=next;if(!initialized){for(const k of fields)$(k).checked=!!s.options[k];$('width').value=String(s.options.width);initialized=true;}if(!edited&&s.description)$('description').value=s.description.text;refresh();}
browser.runtime.onMessage.addListener(m=>{if(m.kind==='share-update'&&m.token===token)receive(m.state);});
for(const k of fields)$(k).addEventListener('change',refresh);$('width').addEventListener('change',refresh);
$('description').addEventListener('input',()=>{edited=true;refresh();});$('edit').onclick=()=>{$('description').hidden=!$('description').hidden;$('restore').hidden=$('description').hidden;};
$('restore').onclick=()=>{edited=false;$('description').value=s.description?.text||'';refresh();};
$('retry').onclick=()=>{s.status.desc='idle';refresh();};
$('reset').onclick=()=>{for(const k of fields)$(k).checked=k!=='title';$('width').value='560';edited=false;$('description').value=s.description?.text||'';refresh();};
$('cancel').onclick=()=>{busy=true;send('share-cancel').catch(console.error);};
$('insert').onclick=async()=>{busy=true;refresh();try{const ok=await send('share-insert',{options:opts()});if(ok===false){$('status').textContent='正文已变化，未插入';}}catch(e){$('status').textContent=String(e);busy=false;refresh();}};
send('share-get').then(receive).catch(e=>{$('status').textContent=String(e);});
