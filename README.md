# Enikk — NIKKE 3D Chibi Rig Studio

![Enikk NIKKE 3D Chibi Rig Studio](./public/assets/chibi-studio-banner.png)

A client-side 3D **Goddess of Victory: NIKKE** Chibi Rig, Animation & Export Studio styled after [Enikk](https://enikk.wolfies.org) and powered directly in the browser by [NKAS](https://nkas.einkk.moe).

Every chibi model, animation pack, thumbnail, gallery stage backdrop, and Jukebox track streams straight from NKAS into your browser and caches locally in IndexedDB — no backend proxy or asset server required.

## Features

- **411+ NIKKE Chibi Variants (Direct Browser Loading)**: Streams NKAS `SDP1` 3D glTF 2.0 + 30 FPS animation packs straight to the browser with live byte progress and a 500 MiB LRU IndexedDB cache.
- **Cross-Character Retargeting & 7-Region Body Mixer**: Pair any NIKKE body (`Actor A`) with any other NIKKE's animations (`Motion B`), mix `Head`, `Face`, `Left Arm`, `Right Arm`, `Torso`, `Legs`, and `Weapon` independently, and chain combat sequences.
- **3D Rigging, Skeleton FK Posing & Secondary Physics**: X-ray `Bip001` skeleton overlay with clickable joint picking, per-bone source remapping, Rest Lock, X/Y/Z FK rotation offsets, sagittal `L↔R` mirroring, 3D `TransformControls` gizmos (`W`/`E`/`R`), interactive Pick-Up drag, and 120 Hz spring physics for un-animated secondary hair/skirt chains.
- **5-Slot Squad Staging & Canonical Squads**: Stage up to 5 NIKKE chibis simultaneously with squad formation presets (`Solo`, `Duo`, `Trio`, `5-Squad V`, `Cover Line`, `Circle`) and 1-click loading for all 65 canonical NIKKE squads.
- **Weapon / Accessory Borrowing & Custom `.glb` Import**: Swap weapons and accessories from any donor NIKKE, extract and mount meshes onto any bone or attachment socket, or drag-and-drop local `.glb`/`.gltf` models and `.json` poses/scenes.
- **Shading Pipelines, Official Stage Gallery & Jukebox**: Switch between `Unlit`, `Soft Lit`, `Anime Cel` (with lighting sliders), `Wireframe`, and smooth-normal outlines; apply any of 97 official NIKKE gallery albums as a 3D backdrop; stream 960 official NIKKE Jukebox tracks with Web Audio mixing.
- **Export Window for Loops and Scenes**: Preview the exact frame, name the file and see its estimated size, then save an **MP4**, **WebM** (can be transparent), **GIF** (colour count, blending, how often it plays), **PNG picture**, **PNG frames in a ZIP**, or the scene's **sound as WAV**. A single character gets transparent backgrounds and repeats; a Director scene gets the whole timeline or a part of it, following your camera cuts. Each keeps its own settings. Poses and scenes also save as JSON or a share link.
- **Director: Animation Clips**: Opening Director keeps the current idle or dance looping and shows it as a clip. Drag its ends, or set a length in the Adjust panel, to choose how long it lasts; it repeats to fill the time and pushes later clips along. Dances and motions you add become clips too, which you can split, duplicate, speed up or hold on the last pose.
- **Director: Multiple Cameras, Lights & Overlays**: Add as many cameras as you like from the current view, look through any of them, and cut or glide between them on the Live row. Click a camera, light, screen, prop or character in the viewport to select and move it. Cameras can track a character or object, ride along with it, shake, and run ready-made moves (push in, orbit, crane, dolly zoom). Place spotlights, point lights and suns, put text, pictures and videos over the picture or on the stage, add sounds, and load MMD (`.vmd`) camera motions. Everything can be keyframed.
- **Enikk Tactical Dual Theme**: Authentic NIKKE `Black` (default) and `Light` themes with bundled `DIN Next LT Pro`, `NIKKE Inter`, and `Industry Book` typography.

## Development

```bash
bun install
bun run dev
```

## Production Build

```bash
bun run typecheck
bun run build
bun run preview
```

## Credits

- Built for [enikk.wolfies.org](https://enikk.wolfies.org)
- Chibi packs, metadata, gallery scenes, and Jukebox audio streamed directly from [NKAS](https://nkas.einkk.moe)
- *Goddess of Victory: NIKKE* assets © SHIFT UP (unofficial fan tool)
