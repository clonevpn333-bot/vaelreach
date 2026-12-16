#!/usr/bin/env python3
r"""VAELREACH voice lines — VoiceStudio / OmniVoice (k2-fsa/OmniVoice) voice design + cloning.

1. Each character gets a designed voice from OmniVoice's instruct taxonomy (fixed seed),
   rendered once as a reference clip.
2. Every line is then cloned from that reference, so a character sounds the same in every line.
Highest quality: num_step=64 (the VoiceStudio slider maximum), guidance 2.0.

Setup on Windows with an NVIDIA RTX 50-series card (Python 3.11 or 3.12):
    py -3.12 -m venv venv
    venv\Scripts\activate
    pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu128
    pip install omnivoice
    python make_voices.py
Output: voices\<line_id>.wav (24 kHz mono). Zip the voices folder and send it back.
OmniVoice weights are CC-BY-NC 4.0: fine for a free, non-commercial game.
"""
import argparse, json, os, random, sys, time

DATA = json.loads(r"""{"speakers": {"ROOK": "female, young adult, moderate pitch, british accent", "ILSA": "female, elderly, low pitch, british accent", "JAX": "male, young adult, high pitch, australian accent", "MARA": "female, middle-aged, moderate pitch, canadian accent", "CORVANE": "male, middle-aged, very low pitch, british accent", "VOSS": "male, middle-aged, low pitch, russian accent", "GUARD": "male, young adult, low pitch, american accent", "VILLAGER": "male, elderly, moderate pitch, british accent", "SEREN": "female, middle-aged, low pitch, whisper"}, "lines": {"p_wake1": ["ROOK", "Ugh... salt, sand, and a headache. Where in the drowned world am I?"], "p_ilsa1": ["ILSA", "Vaelreach, child. The sea spits up all sorts, but rarely anything breathing. Come up to my hut before the tide changes its mind."], "p_ilsa2": ["ILSA", "You carry a wyrm-mark on your wrist. I have not seen one of those since the dragons went quiet."], "p_ilsa3": ["ILSA", "Corvane rules this island from Ashguard. He woke the stone giant Grothmaw to keep us afraid, and broke the Wyrm Flute so no one could call the dragon back."], "p_rook1": ["ROOK", "A flute, a dragon, and a tyrant. Fine. Where do I start?"], "p_ilsa4": ["ILSA", "The village, past the river. Find Jax. That boy knows every road and every secret, and he never stops talking about either."], "c1_jax1": ["JAX", "Oi, shipwreck! Nobody gets my secrets for free. Beat me round the canyon loop and I will tell you anything."], "c1_rook1": ["ROOK", "You are on. Try not to cry when you lose."], "c1_go": ["JAX", "Three laps! Mind the river crossing, it bites!"], "c1_jaxlead": ["JAX", "See ya at the finish, mate!"], "c1_jaxbehind": ["JAX", "Oh, come on! Where did you learn to drive like that?"], "c1_win": ["JAX", "Alright, alright. A deal is a deal. The flute pieces are hidden in three houses in the village. The elders keep them for Corvane."], "c1_lose": ["JAX", "Ha! Not bad for a fish. Go again, I have got all day."], "c2_mara1": ["MARA", "If you are going to rob the elders, do it at night, and keep low. They sleep light and they shout loud."], "c2_rook1": ["ROOK", "Crouch, stay in the shadows, grab the pieces. Easy."], "c2_piece1": ["ROOK", "One piece. It is warm, like it is breathing."], "c2_piece2": ["ROOK", "Two down. One to go."], "c2_piece3": ["ROOK", "That is all three. Now to get out without waking the whole village."], "c2_spot1": ["VILLAGER", "Thief! Thief in the house! Somebody fetch the guard!"], "c2_spot2": ["VILLAGER", "Who is there? Show yourself!"], "c2_lost": ["VILLAGER", "Hm. Must have been the wind."], "c3_corv1": ["CORVANE", "So the sea has sent me a little thief. Captain Voss, bring me that flute, and bring me her hands with it."], "c3_voss1": ["VOSS", "Spread out! She runs toward the gorge. Shoot to stop, not to kill. The Magistrate wants her alive."], "c3_guard1": ["GUARD", "Target spotted! Over by the rocks!"], "c3_guard2": ["GUARD", "Reloading! Cover me!"], "c3_guard3": ["GUARD", "Lost her. Check the trees."], "c3_rook1": ["ROOK", "Guns. Of course they have guns. Keep moving, keep moving!"], "c3_voss2": ["VOSS", "She is heading for the gorge. Let the giant have her."], "c4_rook1": ["ROOK", "The ground is shaking. Oh no. Oh, that is big."], "c4_corv1": ["CORVANE", "Grothmaw! Grind her into the mountain!"], "c4_rook2": ["ROOK", "Up the gorge, up the gorge! Do not look back!"], "c4_rook3": ["ROOK", "The shrine! If this flute works, now would be a lovely time."], "c5_ilsa1": ["ILSA", "Play it, child. Play it where the water falls, and let the old song wake her."], "c5_seren1": ["SEREN", "Three hundred years of silence... and a small, stubborn human calls my name."], "c5_rook1": ["ROOK", "You are Seren. You are... enormous. Please do not eat me."], "c5_seren2": ["SEREN", "You bear the wyrm-mark. You are my rider, whether you like it or not. Climb on."], "c6_seren1": ["SEREN", "Fly through the rings of mist above the falls. Learn how I move."], "c6_seren2": ["SEREN", "Good. Now, the towers of Ashguard. Burn them."], "c6_voss1": ["VOSS", "Dragon! Everyone to the guns! Shoot it down!"], "c6_seren3": ["SEREN", "The giant wakes again. Its heart is the glowing stone in its chest. Strike there."], "c6_corv1": ["CORVANE", "No! You cannot! This island is mine!"], "c6_win": ["SEREN", "It is done. The stone sleeps, and the island breathes again."], "e_ilsa1": ["ILSA", "The sea sent us something worth keeping, after all."], "e_jax1": ["JAX", "Rematch? Me in the buggy, you on the dragon. Totally fair."], "e_rook1": ["ROOK", "Vaelreach. I think I will stay a while."]}}""")
REF_TEXT = "The tide brought me here, and I am not leaving until this island is free."


def pick_device(want):
    import torch
    if want != "auto":
        return want
    if torch.cuda.is_available():
        name = torch.cuda.get_device_name(0)
        cap = torch.cuda.get_device_capability(0)
        arch = f"sm_{cap[0]}{cap[1]}"
        print(f"GPU: {name} ({arch}), torch {torch.__version__}, CUDA {torch.version.cuda}")
        if arch not in torch.cuda.get_arch_list():
            sys.exit(f"This PyTorch build has no kernels for {arch}. Reinstall with:\n"
                     "  pip install --force-reinstall torch torchaudio --index-url https://download.pytorch.org/whl/cu128")
        return "cuda:0"
    print("No CUDA GPU found: running on CPU (slow). Check that you installed the cu128 PyTorch build.")
    return "cpu"


def seed_all(s):
    import numpy as np, torch
    random.seed(s); np.random.seed(s); torch.manual_seed(s)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(s)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--steps", type=int, default=64)
    ap.add_argument("--device", default="auto")
    ap.add_argument("--out", default="voices")
    ap.add_argument("--only", default="", help="comma-separated line ids")
    ap.add_argument("--redo", action="store_true", help="overwrite existing files")
    args = ap.parse_args()

    import numpy as np, soundfile as sf, torch
    from omnivoice import OmniVoice
    from omnivoice.models.omnivoice import OmniVoiceGenerationConfig

    device = pick_device(args.device)
    dtype = torch.float16 if device.startswith("cuda") else torch.float32
    t0 = time.time()
    model = OmniVoice.from_pretrained("k2-fsa/OmniVoice", device_map=device, dtype=dtype)
    sr = getattr(model, "sampling_rate", 24000)
    print(f"Model loaded in {time.time() - t0:.0f}s")
    cfg = OmniVoiceGenerationConfig(num_step=args.steps, guidance_scale=2.0)

    os.makedirs(os.path.join(args.out, "_ref"), exist_ok=True)
    only = set(filter(None, args.only.split(",")))
    lines = {k: v for k, v in DATA["lines"].items() if not only or k in only}
    needed = sorted({who for who, _ in lines.values()})

    prompts = {}
    for who in needed:
        ref = os.path.join(args.out, "_ref", f"{who}.wav")
        if args.redo or not os.path.exists(ref):
            seed_all(1000 + list(DATA["speakers"]).index(who) * 17)  # stable per character
            wav = model.generate(text=REF_TEXT, language="English", instruct=DATA["speakers"][who],
                                 generation_config=cfg)[0]
            sf.write(ref, np.asarray(wav, dtype=np.float32).reshape(-1), sr, subtype="PCM_16")
            print(f"  voice designed: {who:9s} <- {DATA['speakers'][who]}")
        prompts[who] = model.create_voice_clone_prompt(ref_audio=ref, ref_text=REF_TEXT)

    done = 0
    for lid, (who, text) in lines.items():
        path = os.path.join(args.out, f"{lid}.wav")
        if os.path.exists(path) and not args.redo:
            continue
        t = time.time()
        seed_all(42)
        wav = model.generate(text=text, language="English", voice_clone_prompt=prompts[who],
                             generation_config=cfg)[0]
        wav = np.asarray(wav, dtype=np.float32).reshape(-1)
        sf.write(path, wav, sr, subtype="PCM_16")
        done += 1
        print(f"[{done:2d}/{len(lines)}] {lid:13s} {who:9s} {len(wav) / sr:4.1f}s audio in {time.time() - t:5.1f}s")
    print(f"Done: {done} new lines in {time.time() - t0:.0f}s -> {os.path.abspath(args.out)}")


if __name__ == "__main__":
    main()
