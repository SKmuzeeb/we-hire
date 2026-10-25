# interviewer.glb

- **Source:** `avatars/mpfb.glb` from [met4citizen/TalkingHead](https://github.com/met4citizen/TalkingHead), created with Blender and the MPFB (MakeHuman) extension.
- **Licence:** **CC0 1.0**, public domain. It is free to use, modify and ship, including commercially, with no attribution required. Credit is given here anyway.
- **Changes made for web delivery** (36.8 MB → 16 MB, about 10 MB with gzip):
  - The eyebrow and eyelash meshes keep only their eye and brow blendshapes. Their mouth, jaw and cheek shapes, which barely move them, were removed.
  - Textures were resized: face 2048 px; suit, hair and normal map 1024 px; eyes, teeth and tongue 512 px. Opaque textures were re-encoded as JPEG.
  - The face, teeth and tongue keep every ARKit and Oculus viseme blendshape, so lip-sync and expressions are unchanged.
