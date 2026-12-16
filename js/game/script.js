// VAELREACH — story script. Every line id maps to voice/<id>.mp3, generated with
// VoiceStudio / OmniVoice voice design (github.com/debpalash/voicestudio, k2-fsa/OmniVoice).
// `voice` strings use OmniVoice's instruct taxonomy (gender, age, pitch, accent, whisper).

export const SPEAKERS = {
  ROOK:     { name: 'Rook',              color: '#ffd38a', voice: 'female, young adult, moderate pitch, british accent' },
  ILSA:     { name: 'Old Ilsa',          color: '#b8e0a8', voice: 'female, elderly, low pitch, british accent' },
  JAX:      { name: 'Jax',               color: '#8ad0ff', voice: 'male, young adult, high pitch, australian accent' },
  MARA:     { name: 'Mara',              color: '#f4b0d8', voice: 'female, middle-aged, moderate pitch, canadian accent' },
  CORVANE:  { name: 'Magistrate Corvane', color: '#ff8a7a', voice: 'male, middle-aged, very low pitch, british accent' },
  VOSS:     { name: 'Captain Voss',      color: '#ffb36a', voice: 'male, middle-aged, low pitch, russian accent' },
  GUARD:    { name: 'Ashguard',          color: '#d0c0a0', voice: 'male, young adult, low pitch, american accent' },
  VILLAGER: { name: 'Villager',          color: '#c8c8c8', voice: 'male, elderly, moderate pitch, british accent' },
  SEREN:    { name: 'Seren',             color: '#9af7ff', voice: 'female, middle-aged, low pitch, whisper' },
  TAMSIN:   { name: 'Tamsin Reyes',      color: '#ffb0a0', voice: 'female, young adult, low pitch, irish accent' },
  BRASK:    { name: 'Foreman Brask',     color: '#c8b48a', voice: 'male, middle-aged, very low pitch, scottish accent' },
  THORNE:   { name: 'Director Thorne',   color: '#d8c8ff', voice: 'male, elderly, moderate pitch, british accent' },
  WARDEN:   { name: 'Ironwarden',        color: '#ff9a7a', voice: 'female, young adult, low pitch, american accent' },
};

export const LINES = {
  // ── Prologue: Wake ──────────────────────────────────────────────
  p_wake1:   { who: 'ROOK',  text: 'Ugh... salt, sand, and a headache. Where in the drowned world am I?', emo: 'groggy, confused, dry humour' },
  p_ilsa1:   { who: 'ILSA',  text: 'Vaelreach, child. The sea spits up all sorts, but rarely anything breathing. Come up to my hut before the tide changes its mind.', emo: 'warm, wry, unhurried' },
  p_ilsa2:   { who: 'ILSA',  text: 'You carry a wyrm-mark on your wrist. I have not seen one of those since the dragons went quiet.', emo: 'hushed, intrigued' },
  p_ilsa3:   { who: 'ILSA',  text: 'Corvane rules this island from Ashguard. He woke the stone giant Grothmaw to keep us afraid, and broke the Wyrm Flute so no one could call the dragon back.', emo: 'grave, bitter, storytelling' },
  p_rook1:   { who: 'ROOK',  text: 'A flute, a dragon, and a tyrant. Fine. Where do I start?', emo: 'sardonic, determined' },
  p_ilsa4:   { who: 'ILSA',  text: 'The village, past the river. Find Jax. That boy knows every road and every secret, and he never stops talking about either.', emo: 'fond, amused' },

  // ── Chapter 1: Canyon Run ───────────────────────────────────────
  c1_jax1:   { who: 'JAX',   text: 'Oi, shipwreck! Nobody gets my secrets for free. Beat me round the canyon loop and I will tell you anything.', emo: 'cocky, playful, calling out' },
  c1_rook1:  { who: 'ROOK',  text: 'You are on. Try not to cry when you lose.', emo: 'confident, teasing' },
  c1_go:     { who: 'JAX',   text: 'Three laps! Mind the river crossing, it bites!', emo: 'excited, shouting' },
  c1_jaxlead:{ who: 'JAX',   text: 'See ya at the finish, mate!', emo: 'gloating, shouting' },
  c1_jaxbehind:{ who: 'JAX', text: 'Oh, come on! Where did you learn to drive like that?', emo: 'frustrated, shouting' },
  c1_win:    { who: 'JAX',   text: 'Alright, alright. A deal is a deal. The flute pieces are hidden in three houses in the village. The elders keep them for Corvane.', emo: 'reluctant, conceding' },
  c1_lose:   { who: 'JAX',   text: 'Ha! Not bad for a fish. Go again, I have got all day.', emo: 'laughing, teasing' },

  // ── Chapter 2: Lightfingers ─────────────────────────────────────
  c2_mara1:  { who: 'MARA',  text: 'If you are going to rob the elders, do it at night, and keep low. They sleep light and they shout loud.', emo: 'low voice, conspiratorial' },
  c2_rook1:  { who: 'ROOK',  text: 'Crouch, stay in the shadows, grab the pieces. Easy.', emo: 'quiet, focused, whispering' },
  c2_piece1: { who: 'ROOK',  text: 'One piece. It is warm, like it is breathing.', emo: 'whispering, awed' },
  c2_piece2: { who: 'ROOK',  text: 'Two down. One to go.', emo: 'whispering, pleased' },
  c2_piece3: { who: 'ROOK',  text: 'That is all three. Now to get out without waking the whole village.', emo: 'whispering, tense' },
  c2_spot1:  { who: 'VILLAGER', text: 'Thief! Thief in the house! Somebody fetch the guard!', emo: 'panicked, shouting' },
  c2_spot2:  { who: 'VILLAGER', text: 'Who is there? Show yourself!', emo: 'nervous, suspicious, calling out' },
  c2_lost:   { who: 'VILLAGER', text: 'Hm. Must have been the wind.', emo: 'muttering, relieved' },

  // ── Chapter 3: Ashguard ─────────────────────────────────────────
  c3_corv1:  { who: 'CORVANE', text: 'So the sea has sent me a little thief. Captain Voss, bring me that flute, and bring me her hands with it.', emo: 'cold, menacing, theatrical' },
  c3_voss1:  { who: 'VOSS',  text: 'Spread out! She runs toward the gorge. Shoot to stop, not to kill. The Magistrate wants her alive.', emo: 'angry, shouting an order' },
  c3_guard1: { who: 'GUARD', text: 'Target spotted! Over by the rocks!', emo: 'urgent, shouting' },
  c3_guard2: { who: 'GUARD', text: 'Reloading! Cover me!', emo: 'urgent, shouting' },
  c3_guard3: { who: 'GUARD', text: 'Lost her. Check the trees.', emo: 'frustrated, calling out' },
  c3_rook1:  { who: 'ROOK',  text: 'Guns. Of course they have guns. Keep moving, keep moving!', emo: 'breathless, panicked, running' },
  c3_voss2:  { who: 'VOSS',  text: 'She is heading for the gorge. Let the giant have her.', emo: 'grim, satisfied' },

  // ── Chapter 4: The Colossus ─────────────────────────────────────
  c4_rook1:  { who: 'ROOK',  text: 'The ground is shaking. Oh no. Oh, that is big.', emo: 'scared, breathless' },
  c4_corv1:  { who: 'CORVANE', text: 'Grothmaw! Grind her into the mountain!', emo: 'furious, commanding, shouting' },
  c4_rook2:  { who: 'ROOK',  text: 'Up the gorge, up the gorge! Do not look back!', emo: 'terrified, shouting, running' },
  c4_rook3:  { who: 'ROOK',  text: 'The shrine! If this flute works, now would be a lovely time.', emo: 'breathless, hopeful' },

  // ── Chapter 5: Wyrmsong ─────────────────────────────────────────
  c5_ilsa1:  { who: 'ILSA',  text: 'Play it, child. Play it where the water falls, and let the old song wake her.', emo: 'solemn, gentle' },
  c5_seren1: { who: 'SEREN', text: 'Three hundred years of silence... and a small, stubborn human calls my name.', emo: 'ancient, slow, majestic' },
  c5_rook1:  { who: 'ROOK',  text: 'You are Seren. You are... enormous. Please do not eat me.', emo: 'awed, nervous' },
  c5_seren2: { who: 'SEREN', text: 'You bear the wyrm-mark. You are my rider, whether you like it or not. Climb on.', emo: 'regal, amused' },

  // ── Chapter 6: Skyborne ─────────────────────────────────────────
  c6_seren1: { who: 'SEREN', text: 'Fly through the rings of mist above the falls. Learn how I move.', emo: 'calm, commanding' },
  c6_seren2: { who: 'SEREN', text: 'Good. Now, the towers of Ashguard. Burn them.', emo: 'fierce, commanding' },
  c6_voss1:  { who: 'VOSS',  text: 'Dragon! Everyone to the guns! Shoot it down!', emo: 'alarmed, shouting an order' },
  c6_seren3: { who: 'SEREN', text: 'The giant wakes again. Its heart is the glowing stone in its chest. Strike there.', emo: 'urgent, focused' },
  c6_corv1:  { who: 'CORVANE', text: 'No! You cannot! This island is mine!', emo: 'desperate, furious, shouting' },
  c6_win:    { who: 'SEREN', text: 'It is done. The stone sleeps, and the island breathes again.', emo: 'peaceful, relieved' },

  // ── Chapter 7: Ironhaven ────────────────────────────────────────
  c7_seren1: { who: 'SEREN', text: 'Ash still in my teeth, and yet the wind tastes wrong. East, past the hills, the sky is stained. Something there burns the bones of my kind.', emo: 'ancient, uneasy, smelling the air' },
  c7_rook1:  { who: 'ROOK',  text: 'That is Ironhaven. Ilsa says the smoke never stops. Nobody goes there unless they have to.', emo: 'wary, grim' },
  c7_seren2: { who: 'SEREN', text: 'Then you will have to. Their guns would shred my wings. Walk their streets for me, rider. Find what feeds those fires.', emo: 'low, commanding, tender underneath' },
  c7_arrive: { who: 'ROOK',  text: 'Rain, soot and traffic lights. Smells like a forge that never learned to sleep.', emo: 'dry humour, taking it in' },
  c7_tam1:   { who: 'TAMSIN', text: 'You are the one who rode a dragon over Ashguard. Half this city thinks you are a myth. The other half wants the bounty.', emo: 'guarded, sizing her up' },
  c7_rook2:  { who: 'ROOK',  text: 'And which half are you?', emo: 'wry, testing' },
  c7_tam2:   { who: 'TAMSIN', text: 'The half that pours the iron. Tamsin Reyes, Foundry Seven, welding shift. Mara sent word you would come.', emo: 'warmer, a tired smile' },
  c7_tam3:   { who: 'TAMSIN', text: 'Corvane never ran this island. He kept everyone scared while the Guild dug. Our furnaces do not burn coal, Rook. They burn wyrmcoal.', emo: 'low, urgent, glancing around' },
  c7_rook3:  { who: 'ROOK',  text: 'Wyrmcoal?', emo: 'uneasy' },
  c7_tam4:   { who: 'TAMSIN', text: 'Dragon hearts, gone to stone. Three hundred years of them, quarried from under this city. That is why the dragons went quiet. We have been burning them.', emo: 'heavy, ashamed, quiet' },
  c7_rook4:  { who: 'ROOK',  text: 'Seren is out there waiting for me. She thinks her brood is sleeping.', emo: 'stunned, quiet' },
  c7_tam5:   { who: 'TAMSIN', text: 'Then bring her proof, not a story. Director Thorne keeps the quarry ledgers in Foundry Seven. The night gate takes a Guild seal, and Foreman Brask carries one on his rounds.', emo: 'decisive, conspiratorial' },
  c7_brask1: { who: 'BRASK', text: 'Keep walking, sparrow. Guild business only on this avenue.', emo: 'gruff, dismissive' },
  c7_brask2: { who: 'BRASK', text: 'Forty? Hm. You never saw me, and I never had a seal. Do not get yourself cooked in there.', emo: 'grudging, pocketing coins' },
  c7_brask3: { who: 'BRASK', text: 'All right, all right! Take it! The Wardens will have your head on a spike for this!', emo: 'scared, angry, shouting' },
  c7_brask4: { who: 'BRASK', text: 'Hey! My seal! Thief! Wardens, over here!', emo: 'furious, shouting' },
  c7_rook5:  { who: 'ROOK',  text: 'One Guild seal. Foundry Seven, here I come.', emo: 'pleased, quiet' },
  c7_gate:   { who: 'ROOK',  text: 'The seal works. Of course the lock trusts a lump of brass more than people.', emo: 'whispering, wry' },
  c7_rook6:  { who: 'ROOK',  text: 'Quarry ledger. Tonnage, dates... names. They are not numbered stones. Every heart has a name.', emo: 'whispering, horrified' },
  c7_warden1:{ who: 'WARDEN', text: 'Intruder in Seven! Seal the yard! Shoot on sight!', emo: 'urgent, shouting over an alarm' },
  c7_thorne1:{ who: 'THORNE', text: 'Citizens of Ironhaven, this is Director Thorne. A thief has stolen from your furnaces. Without the fires your homes go cold and your children go hungry. Find her.', emo: 'calm, persuasive, public address' },
  c7_rook7:  { who: 'ROOK',  text: 'Get out of the city. Get the ledger to Seren. Do not stop for anything.', emo: 'breathless, driving hard' },
  c7_tam6:   { who: 'TAMSIN', text: 'You made it out? Good. I read the copy you left on the press. By morning every shift in Ironhaven will know what we have been shovelling into the fires.', emo: 'fierce, relieved, over a crackling line' },

  // ── Chapter 8: Heartfire ────────────────────────────────────────
  c8_seren1: { who: 'SEREN', text: 'You smell of smoke and grief, rider. Show me.', emo: 'quiet, dreading' },
  c8_rook1:  { who: 'ROOK',  text: 'I am sorry. They are all in here. Your brood. They have been feeding the furnaces for three hundred years.', emo: 'gentle, heartbroken' },
  c8_seren2: { who: 'SEREN', text: 'Then tonight Ironhaven learns what a dragon\'s grief looks like.', emo: 'cold fury, very slow' },
  c8_rook2:  { who: 'ROOK',  text: 'Not the city, Seren. The people there did not choose this. The power station. Bring down the four stacks and the Guild\'s furnaces die with them.', emo: 'pleading, firm' },
  c8_seren3: { who: 'SEREN', text: 'You ask mercy of me for the children of thieves. Very well, rider. The stacks. Only the stacks.', emo: 'reluctant, regal, controlled' },
  c8_thorne1:{ who: 'THORNE', text: 'Turn every gun on that lizard! I will not lose this city to a beast and a drowned girl!', emo: 'losing composure, shouting' },
  c8_stack:  { who: 'SEREN', text: 'One falls. Again.', emo: 'fierce, focused' },
  c8_thorne2:{ who: 'THORNE', text: 'The furnaces are cooling. Do you understand what you have done? Nothing else burns like they did. Nothing.', emo: 'hollow, defeated, almost a whisper' },
  c8_tam1:   { who: 'TAMSIN', text: 'There is the sun, Director. Wind on the ridge and water in the falls. We will learn. We were always going to have to.', emo: 'steady, defiant, hopeful' },
  c8_seren4: { who: 'SEREN', text: 'Listen. Deep beneath the city, one heart still beats. One they never reached. I can hear it calling.', emo: 'awed, hopeful, hushed' },
  c8_rook3:  { who: 'ROOK',  text: 'Then we go and get it. Together.', emo: 'certain, warm' },

  // ── Epilogue ────────────────────────────────────────────────────
  e_ilsa1:   { who: 'ILSA',  text: 'The sea sent us something worth keeping, after all.', emo: 'warm, content' },
  e_jax1:    { who: 'JAX',   text: 'Rematch? Me in the buggy, you on the dragon. Totally fair.', emo: 'cheeky, laughing' },
  e_rook1:   { who: 'ROOK',  text: 'Vaelreach. I think I will stay a while.', emo: 'peaceful, content' },
};

export const CHAPTERS = [
  { id: 'prologue', title: 'Prologue', name: 'Wake' },
  { id: 'c1', title: 'Chapter I', name: 'Canyon Run' },
  { id: 'c2', title: 'Chapter II', name: 'Lightfingers' },
  { id: 'c3', title: 'Chapter III', name: 'Ashguard' },
  { id: 'c4', title: 'Chapter IV', name: 'The Colossus' },
  { id: 'c5', title: 'Chapter V', name: 'Wyrmsong' },
  { id: 'c6', title: 'Chapter VI', name: 'Skyborne' },
  { id: 'c7', title: 'Chapter VII', name: 'Ironhaven' },
  { id: 'c8', title: 'Chapter VIII', name: 'Heartfire' },
  { id: 'epilogue', title: 'Epilogue', name: 'Free Roam' },
];
