# Vaelreach

An open-world, story-driven action game that runs in the browser. Race canyon roads, raid villages, outrun a stone colossus, fight bandits in their forts, and fly the dragon Seren over the falls. There is a full story campaign and an open Explore mode for playing together.

Built with three.js (WebGL), Jolt Physics, Recast navigation, FastNoiseLite and ez-tree. No build step: it is plain ES modules.

## Play locally

```bash
python3 -m http.server 8123
```

Then open http://localhost:8123 in Chrome, Edge or Firefox. Add `#low` or `#high` to the address to choose graphics quality (low suits Chromebooks).

Multiplayer (Explore together) is peer-to-peer: players connect directly over WebRTC, using public Nostr relays only to find each other (via [Trystero](https://github.com/dmotz/trystero), MIT). Everyone who picks the same room name plays together. In the Claude artifact build it uses the artifact room service instead.

## Controls

| Key | Action |
| --- | --- |
| WASD | Move / drive |
| Mouse | Look |
| Left click | Shoot |
| E | Use, talk to people, enter or steal a car |
| Y | Cycle weather (auto, clear, rain, storm) |
| G | Call Seren the dragon |
| T | Chat (multiplayer) |
| M | Map |
| H | Help |

## Layout

- `index.html`, `css/`: page, HUD and title screen
- `js/main.js`: boot, loading and the game loop
- `js/world/`: terrain, rivers and roads, towns, forests (with baked tree impostors), forts and shrines, and the industrial city of Ironhaven (`city.js`: street grid, 3D facades, signals, power station)
- `js/core/weather.js`, `js/core/mirror.js`: rain, storms and lightning; planar reflections on wet city streets
- `js/game/`: player, cars, traffic (with signalled city junctions), city pedestrians (`citylife.js`), conversations (`talk.js`), dragon, monsters, bandits, races, story director (`story.js`) and dialogue (`script.js`)
- `js/net/multi.js`: serverless multiplayer
- `lib/`: vendored three.js, postprocessing, N8AO, Jolt, Recast and Effekseer builds
- `models/`, `assets/`: 3D models, textures and sky
- `tools/`: asset pipeline scripts (glTF-Transform LODs, ez-tree baking, fort kit)

## Credits

3D models from Sketchfab, used under Creative Commons Attribution 4.0:

- [Animated Dragon Three Motion Loops](https://sketchfab.com/3d-models/animated-dragon-three-motion-loops-eca98cf6cd084c1596cecf716e110c29) by LasquetiSpice, CC Attribution 4.0
- [Muscle Car Concept](https://sketchfab.com/3d-models/muscle-car-concept-aa5dbdc7d492478ababfd4d385b8339f) by ViktorKom, CC Attribution 4.0
- [Stilized house](https://sketchfab.com/3d-models/stilized-house-191a15100a9a487fa39540a208bed857) by D.Milekhin, CC Attribution 4.0
- [Medieval Tudor Cottage](https://sketchfab.com/3d-models/medieval-tudor-cottage-82cbf472edfc4814a8824fcd14d30848) by Mutasim, CC Attribution 4.0
- [FREE 1975 Porsche 911 (930) Turbo](https://sketchfab.com/3d-models/free-1975-porsche-911-930-turbo-8568d9d14a994b9cae59499f0dbed21e) by Lionsharp Studios, CC Attribution 4.0
- [[FREE] BMW M3 E30](https://sketchfab.com/3d-models/free-bmw-m3-e30-ac3c7013434e403e8faff87948caf422) by Martin Trafas, CC Attribution 4.0
- [Porsche 911 (930) Turbo 1975](https://sketchfab.com/3d-models/porsche-911-930-turbo-1975-de1ffd344c41481892511f7fd332c136) by Lexyc16, CC Attribution 4.0
- [Mercedes-Benz 300 SL Gullwing](https://sketchfab.com/3d-models/mercedes-benz-300-sl-gullwing-505241c829c540a4921533000736904e) by Lexyc16, CC Attribution 4.0
- [Honda NSX 1990](https://sketchfab.com/3d-models/honda-nsx-1990-1cc15628a00a4739a6b6c01128927c8d) by Lexyc16, CC Attribution 4.0
- [Triumph Spitfire MKIII](https://sketchfab.com/3d-models/triumph-spitfire-mkiii-9c5c1a73f65046459051f9d0bf1132a0) by Yakpower, CC Attribution 4.0
- [F1 2021 McLaren MCL35M](https://sketchfab.com/3d-models/f1-2021-mclaren-mcl35m-967ecec37468412083c40c62b3d7234d) by Excalibur, CC Attribution 4.0
- [Porsche 911 GT3](https://sketchfab.com/3d-models/porsche-911-gt3-78d5c47ab2554c2592b7e499179a0792) by ChevroletSS, CC Attribution 4.0
- [2019 Chevrolet Corvette C8 Stingray](https://sketchfab.com/3d-models/2019-chevrolet-corvette-c8-stingray-790c40ccff6843eab0b7b4bd18421ff8) by Hari Prasath R, CC Attribution 4.0
- [McLaren Spider](https://sketchfab.com/3d-models/mclaren-spider-10b474f26b2643be82ee26417ca78a0a) by SINNIK, CC Attribution 4.0
- [Mazda RX-7 FC3S ("Akagi's White Comet") [remake]](https://sketchfab.com/3d-models/mazda-rx-7-fc3s-akagis-white-comet-remake-de2dd3c49fc8467aa8af0ec934a40c15) by Myedsu, CC Attribution 4.0
- [2017 Aston Martin DB11 [5.2L Twin-Turbo V12]](https://sketchfab.com/3d-models/2017-aston-martin-db11-52l-twin-turbo-v12-936854ba7dde46f09a47d355d433808c) by Hari Prasath R, CC Attribution 4.0
- [Lamborghini Gallardo 2010](https://sketchfab.com/3d-models/lamborghini-gallardo-2010-ff0eb2242d0e42eb8b7034b4db639e56) by Artem P, CC Attribution 4.0
- [Koenigsegg One:1](https://sketchfab.com/3d-models/koenigsegg-one1-b4e5a4c5fa5d4d45acd6715d3325254f) by iSteven, CC Attribution 4.0
- [Lamborghini - Ferzor](https://sketchfab.com/3d-models/lamborghini-ferzor-3f415397029e4633a8f2c0fc583d7c6b) by SINNIK, CC Attribution 4.0
- [Audi RS5](https://sketchfab.com/3d-models/audi-rs5-75d636ab26b1423ca61ffd0fd758fd0a) by WillisChiejina, CC Attribution 4.0
- [Porsche 911 GT2 RS With Angle Eyes](https://sketchfab.com/3d-models/porsche-911-gt2-rs-with-angle-eyes-41419345868e406eaec8a271e33de3c1) by COOL601, CC Attribution 4.0
- [Mclaren MP4-12C Ultimate](https://sketchfab.com/3d-models/mclaren-mp4-12c-ultimate-80f19f7f5aac428985356987769538fe) by COOL601, CC Attribution 4.0
- [1982 Mercedes W201](https://sketchfab.com/3d-models/1982-mercedes-w201-9b2ea34482654173a7f421aab8f1b287) by Dave Love SketchFab, CC Attribution 4.0
- [Medieval Fantasy Tavern](https://sketchfab.com/3d-models/medieval-fantasy-tavern-ee98f729279141f4a61b62c6ee0fa9e7) by Mutasim, CC Attribution 4.0
- [Medieval Tudor Townhouse](https://sketchfab.com/3d-models/medieval-tudor-townhouse-ed3e9151c5114a7088fa9c6222dd6a28) by Mutasim, CC Attribution 4.0
- [Medieval Fantasy Gatehouse](https://sketchfab.com/3d-models/medieval-fantasy-gatehouse-c64f5e01dd7348f7977d0ebb11b33747) by Mutasim, CC Attribution 4.0
- [Medieval Countryside Windmill & Cottage](https://sketchfab.com/3d-models/medieval-countryside-windmill-cottage-9b3dd17c668f40758a3e2a07b7af22fd) by Mutasim, CC Attribution 4.0
- [Medieval Food Stall](https://sketchfab.com/3d-models/medieval-food-stall-7d9b2922dd0941dab820c4763078c789) by SpatialNeglect, CC Attribution 4.0
- [Medieval Market Stall Asset Model 1/4](https://sketchfab.com/3d-models/medieval-market-stall-asset-model-14-ee541c999b8a419ebc540d9461b2f693) by Uğur Yakışık, CC Attribution 4.0
- [Medieval Market Stall Assets 3/4](https://sketchfab.com/3d-models/medieval-market-stall-assets-34-15bcb394d60e4e12991ccad82bb8214a) by Uğur Yakışık, CC Attribution 4.0
- [Medieval Market Stall Asset 4/4](https://sketchfab.com/3d-models/medieval-market-stall-asset-44-cb20f7fb78f84347a1bb3b72403c9944) by Uğur Yakışık, CC Attribution 4.0
- [Medieval Wooden Well](https://sketchfab.com/3d-models/medieval-wooden-well-c364167420164db3bc837f351551ba1c) by LucasPresoto, CC Attribution 4.0
- [Medieval Lamp Post](https://sketchfab.com/3d-models/medieval-lamp-post-93a1c8554ff44ca1b8bac2436da2ce42) by Daan van Leeuwen, CC Attribution 4.0
- [Infernal Magma Hound - Free Lava Creature Asset](https://sketchfab.com/3d-models/infernal-magma-hound-free-lava-creature-asset-bd8290074df34eb99f174edb176fcc46) by Yury Misiyuk, CC Attribution 4.0
- [Maw of the Void - Free Creature Asset](https://sketchfab.com/3d-models/maw-of-the-void-free-creature-asset-402848d2da654330bc9c3f23ec06cf8d) by Yury Misiyuk, CC Attribution 4.0
- [Troll](https://sketchfab.com/3d-models/troll-bceb1cb47186457c8571a23e6aff1b8e) by SJunior3d, CC Attribution 4.0

- Rook and Johnny character models from [Wicked Engine](https://github.com/turanszkij/WickedEngine) (MIT)
- Rocks, statue, props, plants, terrain textures and sky from [Poly Haven](https://polyhaven.com) (CC0)
- Trees generated with [ez-tree](https://github.com/dgreenheck/ez-tree) (MIT)

Libraries: [three.js](https://github.com/mrdoob/three.js) (MIT), [postprocessing](https://github.com/pmndrs/postprocessing) (Zlib), [N8AO](https://github.com/N8python/n8ao) (ISC), [JoltPhysics.js](https://github.com/jrouwe/JoltPhysics.js) (MIT), [recast-navigation-js](https://github.com/isaac-mason/recast-navigation-js) (MIT, Recast is Zlib), [Effekseer](https://github.com/effekseer/Effekseer) (MIT), [FastNoiseLite](https://github.com/Auburn/FastNoiseLite) (MIT).

Each asset keeps its own licence. The vehicle models are fan-made recreations of real cars; the car names and designs belong to their makers.
