// Talking to townsfolk: every villager and Ironhaven pedestrian has a name, a trade and something to say.
// Choices: hear the word on the street, ask the way (sets a waypoint), pay a witness to forget you, rob them,
// plus whatever the story adds for special characters.
const FIRST_F = ['Edda', 'Maren', 'Tilde', 'Orla', 'Brigid', 'Nessa', 'Ysolde', 'Hanne', 'Wren', 'Corra', 'Liesl', 'Agna', 'Rosin', 'Kestrel'];
const FIRST_M = ['Aldo', 'Bram', 'Cedric', 'Dorran', 'Emrys', 'Fenn', 'Gideon', 'Hollis', 'Ivo', 'Jory', 'Kasimir', 'Lorne', 'Matthias', 'Osric'];
const LAST = ['Kessler', 'Ashby', 'Holloway', 'Vance', 'Thatch', 'Merrow', 'Coldwell', 'Brannock', 'Ferrier', 'Slate', 'Duskin', 'Harrow', 'Pellam', 'Quill', 'Rookwood', 'Tanner'];
const JOBS = { worker: 'foundry hand', clerk: 'Guild clerk', vendor: 'street vendor', drifter: 'drifter', villager: 'villager', guard: 'guard' };

const GREET = {
  worker: ['Shift starts in ten. Make it quick.', 'Mind the puddles. Half of them are oil.', 'You are not from the works. I would remember a face that clean.', 'If the Wardens ask, I was never here.'],
  clerk: ['I have a ledger due at the Guild Hall. What is it?', 'Yes? I am already late.', 'Please do not drip on the paperwork.'],
  vendor: ['Hot chestnuts, two copper. No? Then what can I do you for?', 'Best pies on the avenue. Ask anyone. Well, ask my mother.'],
  drifter: ['Spare a coin for an old furnace hand?', 'Everyone wants something from me today. Go on, then.'],
  villager: ['Morning, stranger.', 'Do not see many new faces round here.', 'You look like you have walked a long way.', 'Something I can help you with?'],
};
const RUMOURS = {
  city: [
    'Foundry Seven has run double shifts since the Ashguard towers burned. Whatever the Guild is smelting, they want a lot of it.',
    'They say Director Thorne has not left the Guild Hall in a month. Sleeps under the clock and eats off silver plates.',
    'My cousin hauls wyrmcoal up from the quarry. Says the stones stay warm in midwinter. Says sometimes they hum.',
    'The power station stacks are eighty-eight metres tall. My grandad laid those bricks. Lost two fingers to the mortar.',
    'Rain again. It always rains in Ironhaven. All that soot has to come down somewhere.',
    'If you are going to drive like that, use the south highway. The Wardens watch the avenues.',
    'There is a scrapyard out west, Rustmarch. You can buy anything there, as long as you do not ask where it came from.',
    'Tamsin Reyes? Keep your voice down. The night shift would walk into a furnace for her.',
    'The Wardens dragged a man off the tram yesterday for humming the old dragon songs. Humming!',
    'That crane on the building site has not moved in weeks. Either the money ran out or the foreman did.',
    'Wait for the green man at the crossings. The lorry drivers here do not brake for anybody.',
    'The gas holder out east groans at night when it cools. The kids say it is a giant snoring.',
  ],
  country: [
    'Corvane\'s men came through last week and took the grain tax twice. Twice!',
    'Old Ilsa on the cliff reads the tides like a book. She reads people the same way.',
    'Jax races the canyon loop every evening. Never lost, he says. Never raced anyone good, I say.',
    'There is a stone giant asleep in the ash gorge. Do not go waking it.',
    'If you hear horns in the hills, that is bandits. Their camps are all over the Dustgate mesas.',
    'Up north, past the great falls, a dragon used to drink from the high lake. My gran swore she saw it.',
    'Ironhaven buys everything we grow and sends back smoke. Good trade, that.',
    'Storm\'s coming in. You can smell it on the wind before the sky goes grey.',
  ],
  after: [
    'They say a girl rode a dragon through the rain and the Ashguard towers burned like candles.',
    'Seren is back. My mother cried when she saw her over the hills. She remembers the old songs.',
  ],
};
const ROB_OK = ['Take it! Take it, just do not hurt me!', 'All right! It is all I have, I swear!', 'You will hang for this. Here. Take it.'];
const BRIBE_OK = ['Saw what? I did not see a thing.', 'Never seen you before in my life. Lovely weather.', 'For that much, I will forget my own name.'];

function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
const pick = (L, r = Math.random()) => L[Math.floor(r * L.length) % L.length];

export function identity(n) {
  if (!n.ident) {
    const r = Math.random(), r2 = Math.random();
    n.ident = { first: n.male ? pick(FIRST_M, r) : pick(FIRST_F, r), last: pick(LAST, r2), job: JOBS[n.job || (n.role === 'guard' ? 'guard' : 'villager')] || 'villager' };
  }
  return n.ident;
}
function compass(dx, dz) { const a = (Math.atan2(dx, -dz) * 180 / Math.PI + 360) % 360; return ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(a / 45) % 8]; }

export function talkTo(g, n) {
  const id = identity(n), P = g.player.position, city = !!n.city;
  const job = n.job || 'villager';
  const prev = n.state; n.state = 'chat'; g.talkingTo = n; if (n.agent?.resetMoveTarget) n.agent.resetMoveTarget();
  const done = () => { if (n.state === 'chat') n.state = prev === 'chat' ? 'walk' : prev || 'walk'; if (!n.city && n.state === 'chat') n.state = 'wander'; };
  const name = `${id.first} ${id.last}`, color = city ? '#d8e4f0' : '#e8dcc0';
  const heard = (g._heard ||= new Set());
  const story = g.story?.talkOptions?.(n) || [];
  const page = (text) => ({ name, role: id.job, color, text, onClose: done, options: menu() });
  const menu = () => [
    ...story.map(o => ({ ...o, label: o.label })),
    { label: 'What is the word around here?', run: () => {
      const pool = [...(city ? RUMOURS.city : RUMOURS.country), ...(g.flags?.dragon ? RUMOURS.after : [])];
      const fresh = pool.filter(t => !heard.has(t)); const t = pick(fresh.length ? fresh : pool, (hashStr(name) % 97) / 97 * 0.3 + Math.random() * 0.7);
      heard.add(t); return page(t);
    } },
    { label: 'Which way to…', run: () => directions() },
    ...(g.state.wanted > 0 ? [{ label: 'You never saw me. (25 gold)', disabled: g.state.gold < 25, note: g.state.gold < 25 ? 'not enough gold' : 'lowers wanted', run: () => {
      g.state.gold -= 25; g.state.wanted = Math.max(0, g.state.wanted - 1); g.audio.play('coins', n.pos, 0.5); g.hud.toast('Witness paid off'); return page(pick(BRIBE_OK));
    } }] : [{ label: 'Here, for your trouble. (5 gold)', disabled: g.state.gold < 5, run: () => {
      g.state.gold -= 5; n.friendly = true; g.audio.play('coins', n.pos, 0.4); return page(job === 'drifter' ? 'Bless you. Truly. The Wardens never give a copper, only boots.' : 'That is kind of you. Mind yourself out there.');
    } }]),
    { label: 'Your purse. Now.', note: 'crime', run: () => {
      const gold = 8 + Math.floor(Math.random() * (job === 'clerk' ? 60 : 30)); g.state.gold += gold; g.audio.play('coins', n.pos, 0.6);
      g.hud.toast(`Robbed ${gold} gold`); n.pickpocketed = true; n.alerted = true; g.raiseWanted(1, 'Robbery reported');
      g.hud.say(name, pick(ROB_OK), color, 2.4); return null;
    } },
    { label: 'Goodbye.', run: () => null },
  ];
  const directions = () => {
    const pois = (g.world.pois || []).filter(p => p.name && p.type !== 'cache');
    const towns = g.world.towns.map(t => ({ name: t.name, x: t.x, z: t.z }));
    const all = [...pois, ...towns].map(p => ({ ...p, d: Math.hypot(p.x - P.x, p.z - P.z) })).filter(p => p.d > 40).sort((a, b) => a.d - b.d).slice(0, 5);
    return { name, role: id.job, color, text: 'Where are you headed?', onClose: done, options: [
      ...all.map(p => ({ label: p.name, note: `${Math.round(p.d / 10) * 10} m`, run: () => {
        g.hud.waypoint = { x: p.x, z: p.z }; g.hud.toast(`Waypoint: ${p.name}`);
        const far = p.d > 900 ? 'A long way. Take a car, or something with wings.' : p.d > 300 ? 'Not far by car.' : 'You could walk it.';
        return page(`${p.name}? Head ${compass(p.x - P.x, p.z - P.z)}, about ${Math.round(p.d / 50) * 50} metres. ${far}`);
      } })),
      { label: 'Never mind.', run: () => page('Suit yourself.') },
    ] };
  };
  const greet = g.state.wanted > 1 ? pick(['You are the one the Wardens are after... I did not see anything, all right?', 'Keep your distance. I have got children.']) : pick(GREET[job] || GREET.villager);
  g.dialog.show(page(greet));
}
