# Starter prompt

Paste the block below into a new Claude Code session opened in a fresh clone of this repository.
It assumes nothing from an earlier session.

```text
You are picking up work in this repository, gltf-rendering-qa. Read README.md first, then
issues/scene-atmosphere/GAPS.md and issues/scene-atmosphere/README.md.

What this repository is
- A public QA project for deck.gl, luma.gl and loaders.gl run from source ahead of the v10
  release. It reproduces rendering bugs and holds the fixes as patches.
- Two pages. index.html runs the glTF cases in cases/ before and after each patch. scene.html
  is an outdoor scene: Google Photorealistic 3D Tiles under luma.gl's atmosphere sky, with haze
  and clouds.

Set up
1. Node 24, git 2.44 or newer, ImageMagick 7, Google Chrome.
2. npm install, npm run upstream, npm run models.
3. For scene.html, copy .env.example to .env and ask me for a Google Maps key with the Map Tiles
   API enabled. Never print the key, commit it, or put it in a URL you log.
4. Check the setup with: npm run qa -- --case luma-mirrored-node-front-face
   and: npm run scene:stills -- tuned="look=sky,sun,haze"

Where things stand
- Filed for the scene: visgl/luma.gl#4230 (horizon band, dark default exposure),
  visgl/luma.gl#4231 (no shared exposure), visgl/luma.gl#4232 (clouds at far depth, grey),
  visgl/deck.gl-community#1166 (haze has no WebGPU path). All four are linked from the
  luma.gl v10.1 tracker, visgl/luma.gl#4224. None has a fix or an after image.
- GAPS.md gaps 2, 5, 7, 8 and 9 are not filed.
- The glTF fixes are in issues/filed.json and issues/pulls.json. Those files can be stale, so
  read the live state of each pull request with gh before you report on it.

First task
Prototype the fix for visgl/luma.gl#4230 in the luma.gl checkout under upstream/, in
modules/shaders/src/modules/lighting/atmosphere/atmosphere.ts. Distribute the view samples by
density instead of evenly, in GLSL and WGSL. Capture before and after with npm run scene:stills
on both backends, build a figure with npm run scene:figures, and show me the result before
anything is posted. If sampling alone does not remove the band, say so and say what does.

Rules
- This repository is public. Keep it free of anything proprietary: no private models, textures,
  telemetry, screenshots or names from any other project, and no absolute home paths.
- Images may show Google 3D Tiles with the attribution visible. Use Khronos sample models only
  when a model is needed.
- Never install @deck.gl/*, @luma.gl/* or @loaders.gl/* from npm. They run from upstream/.
  Never switch the branch of a master clone under upstream/. Use a worktree.
- Ask me before any new outward action: a new issue, a new pull request, or a comment. Never
  enable auto-merge, and do not poll CI.
- Public text uses whole sentences, "pull request" in full, American spelling, and no dashes or
  parentheses as asides. Open every reply to me with the finding and its number.
- State what you measured and what you did not check.
```
