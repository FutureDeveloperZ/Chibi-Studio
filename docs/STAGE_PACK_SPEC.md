# Enikk Chibi Studio — 3D Stage Pack Specification (`v1`)

Enikk Chibi Studio loads arbitrary **3D stages** completely client-side in your browser — supporting:
- Standalone **`.glb`**, **`.gltf`**, **`.fbx`**, and **`.obj`** scenes (from Blender, Sketchfab, Unity, Unreal, Source, or any game) with automatic cm→m scaling, origin centering, and floor grounding.
- Self-contained **Stage Pack** archives (**`.zip`** or **`.chibistage`**) containing `stage.json` + `stage.glb` + optional equirectangular skybox (`sky.webp` / `sky.png` / `sky.jpg`).

This spec is designed so future **NIKKE Unity stage extractors** (or extractors for any other game) can export clean web-ready packs that drop straight into the studio with spawns, skybox, fog, and walkable floor detection working out of the box.

---

## 1. Archive Layout (`.chibistage` / `.zip`)

```text
my-stage.chibistage (standard ZIP)
├── stage.json        # Stage3DPackMeta manifest (schemaVersion: 1)
├── stage.glb         # glTF 2.0 binary scene (Draco / Meshopt / WebP supported)
└── sky.webp          # Optional 2048x1024 equirectangular skybox
```

## 2. Coordinate System Contract

- **Up axis:** `+Y` up, **Right-Handed** (standard glTF 2.0)
- **Units:** **Metres** (`1.0` unit = `1 m`; NIKKE chibis are ~`1.65 m` tall with hips around `0.75 m`)
- **Default spawn:** `(0, 0, 0)` with walkable floor at **`y = 0`**, camera looking toward `-Z`, character facing **`+Z`**

## 3. `stage.json` Schema

```json
{
  "schemaVersion": 1,
  "id": "nikke-outpost-plaza",
  "name": "Outpost Plaza",
  "game": "NIKKE",
  "credit": "Shift Up / Extracted locally",
  "glb": "stage.glb",
  "scale": 1.0,
  "spawns": [
    {
      "id": "center",
      "name": "Center Courtyard",
      "pos": [0, 0, 0],
      "facingDeg": 0,
      "cameraMaxDist": 9
    },
    {
      "id": "steps",
      "name": "Command Steps",
      "pos": [3.5, 0.45, -2.2],
      "facingDeg": 180
    }
  ],
  "bounds": {
    "walkRadius": 40,
    "ceilingY": 6.0,
    "far": 500
  },
  "lighting": {
    "mode": "unlit",
    "night": false,
    "exposure": 1.0,
    "characterTint": [1.0, 1.0, 1.0],
    "sunDir": [0.35, 0.85, 0.4],
    "ambient": [0.65, 0.68, 0.75]
  },
  "fog": {
    "enabled": true,
    "color": "#1a2334",
    "near": 22,
    "far": 140
  },
  "skybox": {
    "type": "equirect",
    "file": "sky.webp"
  },
  "grounding": {
    "walkableNames": ["floor", "ground", "deck", "road"],
    "ignoreNames": ["skydome", "skybox", "fx_", "collider"],
    "maxSlopeDeg": 45
  }
}
```

---

## 4. Unity → glTF Stage Extraction Guide (for Future NIKKE Stage Extractor)

NIKKE uses Unity (Left-Handed `+Y` up). When extracting Unity AssetBundles / scenes via `UnityPy` into `stage.glb`:

1. **Coordinate conversion (LH → RH):** Mirror X via $S = \operatorname{diag}(-1, 1, 1, 1)$:
   - Positions & normals: `x = -x`
   - World matrices: `M_gltf = S @ M_unity @ S`
   - Triangle winding: flip `(i0, i1, i2) -> (i0, i2, i1)` (and flip again if `det(M[:3,:3]) < 0`)
   - Quaternions: `(x, -y, -z, w)`
   - UVs: `v = 1.0 - v` (apply Unity `m_Scale` and `m_Offset` before flipping)
2. **Mesh & hierarchy filtering:**
   - Keep **LOD0 only** when `LODGroup` is present.
   - Respect Unity static batching (`m_StaticBatchInfo.firstSubMesh` / `subMeshCount`) to avoid duplicating batched submeshes.
   - Skip non-visual objects (`collider`, `trigger`, `navmesh`, `occlud`, `shadowproxy`, `vfx`, `particles`, `camera`).
3. **Materials & textures:**
   - For baked/stylized anime scenes (like NIKKE Outpost or combat arenas), set **`KHR_materials_unlit`** so baked lighting renders cleanly without washing out.
   - Map Unity `_ALPHATEST_ON` → glTF `alphaMode: "MASK"` and `_ALPHABLEND_ON` → `"BLEND"`.
   - Convert textures to **WebP** (`512px–1024px`, q=82) and optionally compress geometry with **Meshopt** or **Draco** — `StageManager` enables both decoders automatically.
4. **Walkable floor & clear zone:**
   - Translate the chosen spawn point to `(0, 0, 0)` with walkable ground at `y = 0` so Chibis and Path Walking ground immediately with zero offset.
