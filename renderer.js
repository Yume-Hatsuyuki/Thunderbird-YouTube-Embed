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
