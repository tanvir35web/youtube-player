// Turns anything that looks like a YouTube link into { id, list, start, vertical }, or null.

const ID = /^[\w-]{11}$/;
const LIST = /^[\w-]{10,64}$/;

function parseTime(t) {
  if (!t) return 0;
  if (/^\d+s?$/.test(t)) return parseInt(t, 10);
  const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
}

function parseYouTube(text) {
  if (typeof text !== 'string') return null;
  text = text.trim();
  if (ID.test(text)) return { id: text, list: null, start: 0, vertical: false };

  let u;
  try {
    u = new URL(/^https?:\/\//i.test(text) ? text : 'https://' + text);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  const parts = u.pathname.split('/').filter(Boolean);
  let id = null;
  let vertical = false;

  if (host === 'youtu.be') {
    id = parts[0];
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (parts[0] === 'watch') id = u.searchParams.get('v');
    else if (['embed', 'shorts', 'live', 'v'].includes(parts[0])) {
      id = parts[1];
      vertical = parts[0] === 'shorts';
    }
  } else {
    return null;
  }

  id = id && ID.test(id) ? id : null;
  const list = u.searchParams.get('list');
  const validList = list && LIST.test(list) ? list : null;
  if (!id && !validList) return null;

  return {
    id,
    list: validList,
    start: parseTime(u.searchParams.get('t') || u.searchParams.get('start')),
    vertical,
  };
}

function embedUrl(v) {
  const p = new URLSearchParams({
    autoplay: '1',
    rel: '0',
    playsinline: '1',
    iv_load_policy: '3',
    fs: '1',
  });
  if (v.start) p.set('start', String(v.start));
  if (v.list) p.set('list', v.list);
  return `https://www.youtube.com/embed/${v.id || 'videoseries'}?${p}`;
}

module.exports = { parseYouTube, embedUrl };
