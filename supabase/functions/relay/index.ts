import { createClient } from 'npm:@supabase/supabase-js@2.110.2';
import { validateRoute, VERSION } from '../../../site/engine.mjs';
import { validateBattle, BATTLE_VERSION, MAX_ACTIONS } from '../../../site/battle.mjs';

const url = Deno.env.get('SUPABASE_URL')!;
const adminKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default;
const api = createClient(url, adminKey, { auth: { persistSession: false, autoRefreshToken: false } });
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (data: unknown, status = 200) => Response.json(data, { status, headers });
const maxMediaSize = 8 * 1024 * 1024;

async function mediaType(file: File) {
  const prefix = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const text = (start: number, end: number) => String.fromCharCode(...prefix.slice(start, end));
  const has = (...bytes: number[]) => bytes.every((byte, i) => prefix[i] === byte);
  const type = file.type.split(';', 1)[0];
  switch (type) {
    case 'image/jpeg': return has(255, 216, 255) ? type : null;
    case 'image/png': return has(137, 80, 78, 71, 13, 10, 26, 10) ? type : null;
    case 'image/webp': return text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP' ? type : null;
    case 'audio/mpeg': return text(0, 3) === 'ID3' || (prefix[0] === 255 && (prefix[1] & 224) === 224) ? type : null;
    case 'audio/ogg': return text(0, 4) === 'OggS' ? type : null;
    case 'audio/webm':
    case 'video/webm': return has(26, 69, 223, 163) ? type : null;
    case 'audio/mp4':
    case 'video/mp4':
    case 'video/quicktime': return ['ftyp', 'moov', 'mdat', 'wide'].includes(text(4, 8)) ? type : null;
    default: return null;
  }
}

async function bankPostcard(form: FormData, user: string) {
  const room = form.get('room');
  const file = form.get('file');
  if (typeof room !== 'string' || !/^[a-z0-9]{12}$/.test(room) || !(file instanceof File) || file.size === 0) {
    return reply({ error: 'Choose a media file for your friend room.' }, 400);
  }
  if (file.size > maxMediaSize) return reply({ error: 'Postcards must be under 8 MB.' }, 413);
  const { data: path, error: winnerError } = await api.rpc(form.get('mode') === 'battle' ? 'battle_postcard_target' : 'rift_postcard_target', { p_room: room, p_user: user });
  if (winnerError) return reply({ error: 'Winner could not be verified. Try again.' }, 503);
  if (!path) return reply({ error: 'Only yesterday’s winning pilot can send a postcard.' }, 403);
  const type = await mediaType(file);
  if (!type) return reply({ error: 'Choose a JPEG, PNG, WebP, MP3, OGG, MP4, MOV or WebM file.' }, 415);
  const { error } = await api.storage.from('rift-postcards').upload(path, file, { contentType: type, upsert: false });
  if (error?.statusCode === '409' || /already exists/i.test(error?.message ?? '')) return reply({ error: 'A postcard was already sent for this win.' }, 409);
  if (error) return reply({ error: 'Could not upload the postcard. Try again.' }, 503);
  return reply({ sent: true });
}

function dunkDenied(result: string) {
  if (result === 'not-first') return reply({ error: 'Only the current first-place player can post a dunk.' }, 403);
  if (result === 'already') return reply({ error: 'You already posted a dunk in this room today.' }, 409);
  if (result === 'day') return reply({ error: 'The daily board has reset. Standings have changed.' }, 409);
  return reply({ error: 'Could not verify the dunk. Try again.' }, 503);
}

async function bankDunk(form: FormData, user: string) {
  const room = form.get('room'), day = form.get('day'), file = form.get('file');
  const raw = form.get('message');
  const message = typeof raw === 'string' ? raw.trim() : '';
  if (typeof room !== 'string' || !/^[a-z0-9]{12}$/.test(room) || typeof day !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    return reply({ error: 'Choose today’s friend board to post a dunk.' }, 400);
  }
  if (day !== new Date().toISOString().slice(0, 10)) return dunkDenied('day');
  if (raw instanceof File || (file !== null && !(file instanceof File)) ||
      message.length > 360 || [...message].length > 180 || message.includes('\0') || (!message && !file)) {
    return reply({ error: 'Write up to 180 characters or choose a video.' }, 400);
  }
  const id = crypto.randomUUID();
  const args = { p_room: room, p_day: day, p_user: user };
  const bucket = api.storage.from('rift-postcards');
  let path;
  if (file instanceof File) {
    if (!file.size || file.size > maxMediaSize) return reply({ error: 'Choose a video up to 8 MB.' }, 413);
    const type = await mediaType(file);
    if (!type?.startsWith('video/')) return reply({ error: 'Choose an MP4, MOV, or WebM video.' }, 415);
    const { data, error } = await api.rpc('battle_dunk_check', args);
    if (error || data !== 'ok') return dunkDenied(data);
    path = `dunks/${room}/${id}`;
    const uploaded = await bucket.upload(path, file, { contentType: type, upsert: false });
    if (uploaded.error) return reply({ error: 'Could not upload the video. Try again.' }, 503);
  }
  const { data, error } = await api.rpc('battle_dunk_publish', { ...args, p_id: id, p_message: message, p_has_video: !!path });
  if (error) {
    console.error('Dunk publication failed', error.message);
    return dunkDenied('');
  }
  if (data !== 'ok') {
    if (path) await bucket.remove([path]);
    return dunkDenied(data);
  }
  return reply({ sent: true });
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return reply({ error: 'Method not allowed.' }, 405);
  const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return reply({ error: 'Pilot session required.' }, 401);
  const { data: { user }, error: authError } = await api.auth.getUser(token);
  if (authError || !user) return reply({ error: 'Pilot session expired. Reload to reconnect.' }, 401);
  if (request.headers.get('content-type')?.startsWith('multipart/form-data;')) {
    if (Number(request.headers.get('content-length')) > maxMediaSize + 4096) return reply({ error: 'Media must be under 8 MB.' }, 413);
    let form;
    try { form = await request.formData(); }
    catch { return reply({ error: 'Invalid media upload.' }, 400); }
    return form.get('mode') === 'dunk' ? bankDunk(form, user.id) : bankPostcard(form, user.id);
  }
  if (Number(request.headers.get('content-length')) > 4_096) return reply({ error: 'Run is too large.' }, 413);
  let input;
  let body = '';
  try {
    body = await request.text();
    if (body.length > 4_096) return reply({ error: 'Run is too large.' }, 413);
    input = JSON.parse(body);
  } catch { return body.length > 1_024 ? reply({ error: 'Run is too large.' }, 413) : reply({ error: 'Invalid run payload.' }, 400); }
  if (!input || typeof input !== 'object') return reply({ error: 'Invalid run payload.' }, 400);
  const battle = input.mode === 'battle';
  if (!battle && body.length > 1_024) return reply({ error: 'Run is too large.' }, 413);

  const { id, pilot, room, route } = input;
  const day = new Date().toISOString().slice(0, 10);
  if (input.day !== day) return reply({ error: 'UTC midnight has passed. Close this dialog to load the new map.' }, 409);
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) ||
      typeof pilot !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N} _.-]{0,19}$/u.test(pilot) || pilot !== pilot.trim() ||
      typeof room !== 'string' || !/^(global|[a-z0-9]{12})$/.test(room)) {
    return reply({ error: 'Invalid pilot, room or run ID.' }, 400);
  }
  let score: number | null;
  let identity: unknown[];
  let finish: (replayId: string) => Record<string, unknown>;
  if (battle) {
    const { hero, actions } = input;
    if (input.seed || typeof hero !== 'string' || hero.length > 32 || !Array.isArray(actions) || actions.length > MAX_ACTIONS ||
        actions.some(action => typeof action !== 'string' || action.length > 5)) {
      return reply({ error: 'Invalid battle payload.' }, 400);
    }
    try { score = validateBattle(day, hero, actions); } catch { score = null; }
    if (!Number.isInteger(score) || score! < 0 || score! > 1000) return reply({ error: 'Battle must be a complete, valid run.' }, 422);
    // The version is part of the ID so a rescored engine never reuses a replay stored with an older score.
    identity = [user.id, day, 'battle', room, pilot, hero, actions, id, BATTLE_VERSION];
    finish = replayId => ({ id: replayId, day, pilot, hero, actions, score, version: BATTLE_VERSION, mode: 'battle' });
  } else {
    score = validateRoute(day, route);
    if (score === null) return reply({ error: 'Routes must use four to eight adjacent, unrepeated tiles.' }, 422);
    identity = [user.id, day, room, pilot, route, id];
    finish = replayId => ({ id: replayId, pilot, day, route, score, version: VERSION });
  }

  // Namespace the public replay ID by the signed-in pilot; a retry can never overwrite another pilot's replay.
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(identity))));
  const hex = Array.from(digest.slice(0, 16), value => value.toString(16).padStart(2, '0')).join('');
  const replayId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  const run = finish(replayId);
  const json = JSON.stringify(run);
  if (new TextEncoder().encode(json).length > 4_096) return reply({ error: 'Run is too large.' }, 413);
  const bucket = api.storage.from('rift-replays');
  const { error: replayError } = await bucket.upload(`${replayId}.json`, json, {
    contentType: 'application/json', cacheControl: '86400', upsert: false,
  });
  if (replayError && !(replayError.statusCode === '409' || replayError.statusCode === '400' && /already exists/i.test(replayError.message))) {
    console.error('Replay upload failed', replayError.message);
    return reply({ error: 'The replay could not be stored. Try banking again.' }, 503);
  }
  const { error } = await api.rpc(battle ? 'battle_bank' : 'rift_bank', { p_id: replayId, p_pilot_id: user.id, p_day: day, p_room: room, p_pilot: pilot, p_score: score });
  if (error) {
    if (error.code === '22023') return reply({ error: 'UTC midnight has passed. Close this dialog to load the new map.' }, 409);
    console.error('Score write failed', error.message);
    return reply({ error: 'The score could not be saved. Try banking again.' }, 503);
  }
  return reply(run);
});
