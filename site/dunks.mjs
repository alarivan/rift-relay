const $ = id => document.getElementById(id);
const MAX_VIDEO = 8 * 1024 * 1024;

export function createDunks({ client, getSession }) {
  const panel = $('dunk'), form = $('dunk-form'), message = $('dunk-message'), file = $('dunk-video');
  const submit = $('send-dunk'), hint = $('dunk-hint'), status = $('dunk-status'), media = $('dunk-media');
  let activeRoom, day, videoPath, sequence = 0, posting = false;

  function setVideo(path) {
    if (path === videoPath) return;
    videoPath = path;
    media.replaceChildren();
    if (!path) return;
    const video = document.createElement('video');
    video.controls = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.setAttribute('aria-label', 'First-place victory video');
    video.src = client.storage.from('rift-postcards').getPublicUrl(path).data.publicUrl;
    const link = document.createElement('a');
    link.textContent = 'Open video';
    link.href = video.src;
    media.append(video, link);
  }

  async function show(room) {
    const n = ++sequence;
    if (room !== activeRoom) {
      activeRoom = room;
      hint.textContent = 'Loading the victory dunk…';
      day = undefined;
      form.reset();
      form.hidden = true;
      status.textContent = $('dunk-text').textContent = '';
      setVideo(undefined);
    }
    panel.hidden = room === 'global';
    if (panel.hidden) return;
    try { await getSession(); } catch { /* The unlisted board can still be viewed. */ }
    if (n !== sequence) return;
    const { data, error } = await client.rpc('battle_dunk', { p_room: room });
    if (n !== sequence) return;
    if (error || !data) {
      form.hidden = true;
      hint.textContent = 'Could not load the dunk. Retrying soon.';
      return;
    }
    if (day && day !== data.day) { form.reset(); status.textContent = ''; }
    day = data.day;
    const hasDunk = !!(data.message || data.video_path);
    hint.textContent = data.can_post ? 'You’re in first. You get one dunk in this room today.'
      : hasDunk ? `From ${data.leader}, today’s #1.`
      : 'Take first place to leave your friends a victory message or video.';
    $('dunk-text').textContent = data.message ?? '';
    form.hidden = !data.can_post;
    submit.disabled = posting;
    setVideo(data.video_path);
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (form.hidden || posting) return;
    const target = activeRoom;
    const text = message.value.trim();
    const clip = file.files[0];
    if (!text && !clip) { status.textContent = 'Write a message or pick a video first.'; return; }
    if (clip && (!clip.size || clip.size > MAX_VIDEO)) { status.textContent = 'Choose a video up to 8 MB.'; return; }
    const body = new FormData();
    body.set('mode', 'dunk');
    body.set('room', target);
    body.set('day', day);
    body.set('message', text);
    if (clip) body.set('file', clip);
    posting = submit.disabled = true;
    status.textContent = 'Posting…';
    try {
      const { error } = await client.functions.invoke('relay', { body });
      if (target !== activeRoom) return;
      if (error) {
        const response = await error.context?.json?.().catch(() => null);
        throw Error(response?.error ?? 'Could not post the dunk. Try again.');
      }
      form.reset();
      form.hidden = true;
      status.textContent = 'Dunk posted.';
    } catch (error) {
      if (target === activeRoom) status.textContent = error.message;
    } finally {
      posting = submit.disabled = false;
      if (target === activeRoom) void show(target);
    }
  });
  return { show };
}
