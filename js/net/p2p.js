// Peer-to-peer room for builds hosted outside Claude (GitHub Pages, itch.io, a local server):
// players connect directly over WebRTC data channels (Trystero), and public Nostr relays are used only
// to find each other. It exposes the same small surface as the artifact `room` that multi.js was written
// against: presence(state), onPeers(cb), on(topic, cb), emit(topic, data), onConnection(cb).
const APP_ID = 'vaelreach.game/explore-v1';
const STALE_MS = 12000; // a peer that stops sending presence (tab frozen, dropped link) is removed after this

export async function joinP2P(roomName) {
  if (typeof RTCPeerConnection === 'undefined') return null;
  const { joinRoom } = await import('../../lib/trystero/trystero.mjs');
  const room = joinRoom({ appId: APP_ID, identity: 'none', maxUsers: 24 }, roomName);
  let selfId = 'self';
  try { selfId = (await room.getSelf()).peerId || selfId; } catch (e) { /* keep placeholder */ }

  const peers = new Map();            // peerId -> { presence, at }
  const peerCbs = [], connCbs = [], topicCbs = new Map();
  let mine = null;
  const fire = (ch) => { const c = { joined: [], left: [], updated: [], ...ch }; for (const cb of peerCbs) try { cb(c); } catch (e) { console.warn(e); } };

  const pres = room.makeAction('pres');
  pres.onMessage((data, { peerId }) => {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    const known = peers.has(peerId); peers.set(peerId, { presence: data, at: performance.now() });
    fire({ [known ? 'updated' : 'joined']: [{ peer: peerId, presence: data }] });
  });
  room.onPeerJoin(({ peerId }) => { if (mine) pres.send(mine, { target: peerId }).catch(() => {}); for (const cb of connCbs) cb(true); });
  room.onPeerLeave(({ peerId }) => { if (peers.delete(peerId)) fire({ left: [{ peer: peerId }] }); });
  const sweep = setInterval(() => {
    const now = performance.now(), gone = [];
    for (const [id, p] of peers) if (now - p.at > STALE_MS) { peers.delete(id); gone.push({ peer: id }); }
    if (gone.length) fire({ left: gone });
  }, 3000);

  const actions = new Map();
  const action = (topic) => {
    let a = actions.get(topic);
    if (!a) {
      a = room.makeAction(('t-' + topic).slice(0, 12)); actions.set(topic, a);
      a.onMessage((data, { peerId }) => { for (const cb of topicCbs.get(topic) || []) try { cb({ peer: peerId, data, sameTab: false }); } catch (e) { console.warn(e); } });
    }
    return a;
  };

  return {
    kind: 'p2p',
    presence(state) { mine = state; return peers.size || Object.keys(room.getPeers()).length ? pres.send(state) : Promise.resolve(); },
    onPeers(cb) { peerCbs.push(cb); cb({ joined: [{ peer: selfId, sameTab: true, presence: mine || {} }], left: [], updated: [] }); },
    on(topic, cb) { action(topic); if (!topicCbs.has(topic)) topicCbs.set(topic, []); topicCbs.get(topic).push(cb); },
    emit(topic, data) { return action(topic).send(data); },
    onConnection(cb) { connCbs.push(cb); },
    leave() { clearInterval(sweep); return room.leave(); },
  };
}
