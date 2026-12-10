const MAX_BYTES = 8 * 1024 * 1024;
const MAX_VOICE_MS = 60_000;
const VOICE_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
const $ = id => document.getElementById(id);

export function createPostcards({ client, getSession, mode = 'route' }) {
  const section = $('postcard'), note = $('postcard-note'), media = $('postcard-media');
  const form = $('postcard-form'), input = $('postcard-file'), record = $('record-voice');
  const status = $('postcard-status'), submit = form.querySelector('[type=submit]');
  const canRecord = !!(globalThis.MediaRecorder && navigator.mediaDevices?.getUserMedia);
  let room, seq = 0, epoch = 0, mediaKey, recording, voice, sending;

  const say = (text, bad) => { status.textContent = text; status.classList.toggle('bad', !!bad); };

  function stopRecording() {
    if (!recording) return;
    const { rec, stream, timer } = recording;
    recording = undefined;
    clearTimeout(timer);
    rec.onstop = null; // discard: finishRecording only runs for a user-requested stop
    if (rec.state !== 'inactive') rec.stop();
    stream.getTracks().forEach(track => track.stop());
    record.textContent = 'Record voice note';
    submit.disabled = !!sending;
  }

  function reset() {
    seq++; epoch++;
    stopRecording();
    room = mediaKey = voice = undefined;
    media.replaceChildren();
    note.textContent = '';
    form.reset();
    form.hidden = true;
    say('');
  }

  function render({ pilot, can_post: canPost, path, type }) {
    section.hidden = false;
    if (path) {
      stopRecording();
      voice = undefined;
      form.hidden = true;
      note.textContent = `${pilot} won yesterday’s board and left a postcard.`;
      const key = `${path}|${type}`;
      if (key === mediaKey) return; // keep a playing element untouched across refreshes
      mediaKey = key;
      const url = client.storage.from('rift-postcards').getPublicUrl(path).data.publicUrl;
      const kind = String(type).split('/')[0];
      let el;
      if (kind === 'image') { el = new Image(); el.alt = `Postcard from ${pilot}`; el.loading = 'lazy'; }
      else if (kind === 'audio' || kind === 'video') { el = document.createElement(kind); el.controls = true; el.preload = kind === 'audio' ? 'none' : 'metadata'; el.playsInline = true; }
      else { el = document.createElement('a'); el.href = url; el.rel = 'noopener'; el.textContent = 'Open postcard'; }
      if ('src' in el) el.src = url;
      media.replaceChildren(el);
      return;
    }
    mediaKey = undefined;
    media.replaceChildren();
    form.hidden = !canPost;
    record.hidden = !canRecord;
    note.textContent = canPost
      ? 'You won yesterday’s board. Send your friends a photo, voice note, or short video.'
      : `${pilot} won yesterday’s board and can send a postcard. Check back later.`;
    if (!canPost) { stopRecording(); voice = undefined; }
  }

  async function show(next) {
    if (!next || next === 'global') { reset(); section.hidden = true; return; }
    if (next !== room) { reset(); room = next; }
    const mine = ++seq;
    try { await getSession(); } catch { /* public postcards are still readable without a session */ }
    const { data, error } = await client.rpc(mode === 'battle' ? 'battle_postcard' : 'rift_postcard', { p_room: next });
    if (mine !== seq || next !== room) return; // superseded by a newer call or a room switch
    if (error) { if (!mediaKey && section.hidden) return; say('Could not refresh the postcard. Retrying soon.', true); return; }
    if (!data) { stopRecording(); section.hidden = true; return; }
    if (status.classList.contains('bad') && !sending) say('');
    render(data);
  }

  async function startRecording() {
    const mine = epoch;
    say('Asking for microphone access…');
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch (e) {
      say(e?.name === 'NotAllowedError' ? 'Microphone access was blocked. Allow it in your browser settings, or choose a file instead.'
        : e?.name === 'NotFoundError' ? 'No microphone found. Choose a file instead.' : 'Could not start the microphone. Choose a file instead.', true);
      return;
    }
    if (mine !== epoch || !room) { stream.getTracks().forEach(t => t.stop()); return; }
    try {
      const mimeType = VOICE_TYPES.find(t => MediaRecorder.isTypeSupported(t));
      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks = [];
      rec.ondataavailable = e => e.data.size && chunks.push(e.data);
      rec.onstop = () => finishRecording(chunks, rec.mimeType || mimeType || 'audio/webm');
      recording = { rec, stream, timer: setTimeout(() => recording?.rec.stop(), MAX_VOICE_MS) };
      rec.start();
      record.textContent = 'Stop recording';
      submit.disabled = true;
      input.value = '';
      voice = undefined;
      say('Recording… tap Stop when you are done (60 seconds max).');
    } catch {
      stream.getTracks().forEach(t => t.stop());
      recording = undefined;
      say('This browser cannot record audio. Choose a file instead.', true);
    }
  }

  function finishRecording(chunks, type) {
    const { stream } = recording;
    recording = undefined;
    stream.getTracks().forEach(track => track.stop());
    record.textContent = 'Record voice note';
    submit.disabled = !!sending;
    const base = type.split(';')[0];
    const blob = new Blob(chunks, { type: base });
    if (!blob.size) return say('Nothing was recorded. Try again.', true);
    if (blob.size > MAX_BYTES) return say('That recording is over 8 MB. Record a shorter note.', true);
    voice = new File([blob], `voice-note.${base.split('/')[1]}`, { type: base });
    say('Voice note ready. Tap Send postcard, or record again.');
  }

  record.addEventListener('click', () => { if (recording) recording.rec.stop(); else void startRecording(); });
  input.addEventListener('change', () => { voice = undefined; say(''); });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (sending || recording) return;
    const file = voice ?? input.files?.[0];
    if (!file) return say('Choose a file or record a voice note first.', true);
    if (file.size > MAX_BYTES) return say('That file is over 8 MB. Choose a smaller one.', true);
    const target = room, body = new FormData();
    body.set('room', target);
    body.set('file', file);
    if (mode === 'battle') body.set('mode', mode);
    sending = true;
    submit.disabled = true;
    say('Sending postcard…');
    try {
      await getSession();
      const { error } = await client.functions.invoke('relay', { body });
      if (target !== room) return;
      if (error) {
        const response = await error.context?.json?.().catch(() => null);
        throw Error(response?.error ?? 'Could not send the postcard. Try again.');
      }
      voice = undefined;
      form.reset();
      say('Postcard sent!');
      void show(target);
    } catch (e) {
      if (target === room) say(e.message || 'Could not send the postcard. Try again.', true);
    } finally {
      sending = false;
      submit.disabled = !!recording;
    }
  });

  return { show };
}
