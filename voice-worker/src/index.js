import { AccessToken } from 'livekit-server-sdk';
import { RoomConfiguration, TrackSource } from '@livekit/protocol';

const MAX_ROOM_SIZE = 8;

function json(body, status = 200, origin = '*') {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': 'authorization, content-type',
      'vary': 'Origin',
      'cache-control': 'no-store',
    },
  });
}

function value(field) {
  if (!field) return null;
  if ('stringValue' in field) return field.stringValue;
  if ('booleanValue' in field) return field.booleanValue;
  if ('mapValue' in field) return Object.fromEntries(Object.entries(field.mapValue.fields || {}).map(([k, v]) => [k, value(v)]));
  return null;
}

async function readDoc(project, path, idToken) {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(project)}/databases/(default)/documents/${path}`;
  const response = await fetch(url, { headers: { authorization: `Bearer ${idToken}` } });
  if (response.status === 404) return null;
  if (response.status === 429) throw new Error('firebase-quota');
  if (!response.ok) throw new Error(response.status === 403 ? 'permission-denied' : 'firebase-unavailable');
  return response.json();
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('origin') || '';
    const allowedOrigin = env.ALLOWED_ORIGIN || '';
    if (origin !== allowedOrigin) return json({ error: 'origin-denied' }, 403, allowedOrigin);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: {
      'access-control-allow-origin': allowedOrigin,
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': 'authorization, content-type',
      'vary': 'Origin',
    } });
    if (request.method !== 'POST') return json({ error: 'method-not-allowed' }, 405, allowedOrigin);
    if (!env.FIREBASE_API_KEY || !env.LIVEKIT_API_KEY || !env.LIVEKIT_API_SECRET || !env.LIVEKIT_URL) {
      return json({ error: 'voice-not-configured' }, 503, allowedOrigin);
    }

    let stage = 'firebase-auth';
    try {
      const idToken = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') || '')?.[1];
      if (!idToken) return json({ error: 'sign-in-required' }, 401, allowedOrigin);

      // Firebase Identity Toolkit validates the ID token and returns its UID.
      const verify = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_API_KEY)}`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ idToken }),
      });
      const verified = verify.ok ? await verify.json() : null;
      const uid = verified?.users?.[0]?.localId;
      if (!uid) return json({ error: 'invalid-sign-in' }, 401, allowedOrigin);

      stage = 'request-body';
      const body = await request.json();
      const serverId = String(body.serverId || '');
      const callId = String(body.callId || '');
      const channelId = String(body.channelId || '__voice__');
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(serverId) || !/^[A-Za-z0-9-]{1,64}$/.test(callId) || !/^[A-Za-z0-9_-]{1,128}$/.test(channelId)) {
        return json({ error: 'invalid-call' }, 400, allowedOrigin);
      }

      stage = 'read-server';
      const server = await readDoc(env.FIREBASE_PROJECT_ID, `servers/${encodeURIComponent(serverId)}`, idToken);
      if (!server) return json({ error: 'server-not-found' }, 404, allowedOrigin);
      const serverFields = server.fields || {};
      const members = value(serverFields.members) || {};
      if (value(serverFields.ownerId) !== uid && !members[uid]) return json({ error: 'server-membership-required' }, 403, allowedOrigin);

      if (channelId !== '__voice__') {
        stage = 'read-voice-channel';
        const channel = await readDoc(env.FIREBASE_PROJECT_ID, `servers/${encodeURIComponent(serverId)}/channels/${encodeURIComponent(channelId)}`, idToken);
        if (!channel || value(channel.fields?.type) !== 'voice') return json({ error: 'voice-channel-unavailable' }, 404, allowedOrigin);
      }

      stage = 'read-call';
      const call = await readDoc(env.FIREBASE_PROJECT_ID, `servers/${encodeURIComponent(serverId)}/voiceCalls/${encodeURIComponent(callId)}`, idToken);
      if (!call) return json({ error: 'call-not-found' }, 404, allowedOrigin);
      const fields = call.fields || {};
      const participants = value(fields.participants) || {};
      const roomName = value(fields.roomName);
      const expectedRoomName = `${serverId}_${callId}`;
      const callChannelId = value(fields.channelId) || '__voice__';
      if (callChannelId !== channelId || value(fields.active) !== true || participants[uid] !== true || roomName !== expectedRoomName) return json({ error: 'call-access-denied' }, 403, allowedOrigin);
      const size = Object.values(participants).filter(Boolean).length;
      if (size > MAX_ROOM_SIZE) return json({ error: 'room-full' }, 409, allowedOrigin);

      stage = 'mint-token';
      const token = new AccessToken(env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET, {
        identity: uid,
        ttl: '5m',
      });
      token.addGrant({
        roomJoin: true, room: roomName,
        canPublish: true, canSubscribe: true, canPublishData: false,
        canPublishSources: [TrackSource.MICROPHONE],
      });
      // This call is the first participant for a new room; LiveKit applies the
      // cap when it creates the room. Client-side reservations are also capped
      // by Firestore rules to close the normal concurrent join race.
      token.roomConfig = new RoomConfiguration({ name: roomName, maxParticipants: MAX_ROOM_SIZE });
      return json({ url: env.LIVEKIT_URL, token: await token.toJwt() }, 200, allowedOrigin);
    } catch (e) {
      const code = String(e?.message || '');
      const safeCode = /^[a-z0-9-]{1,40}$/.test(code) ? code : (e?.name || 'Error');
      console.error('voice-token-failure', { stage, code: safeCode });
      if (code === 'firebase-quota') return json({ error: 'firebase-quota' }, 429, allowedOrigin);
      if (code === 'permission-denied') return json({ error: 'server-membership-required' }, 403, allowedOrigin);
      if (code === 'room-full') return json({ error: 'room-full' }, 409, allowedOrigin);
      return json({ error: 'voice-service-unavailable' }, 503, allowedOrigin);
    }
  },
};
