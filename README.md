# AI Image Checker

**English** | [日本語](./README.ja.md) | [Русский](./README.ru.md)

![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)
![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white)
![Runtime dependencies: optional](https://img.shields.io/badge/runtime%20dependencies-optional-brightgreen)
![Runs in the browser](https://img.shields.io/badge/runs%20in-browser-8A2BE2)

A web app that tells you whether an image was made by AI — and **which service made it** — entirely inside your browser.
It reads watermarks, provenance records (C2PA, IPTC) and the fixed patterns that generators leave in the pixels.

![AI Image Checker](./assets/readme/top-en.png)

- **Runs on your device.** Analysis happens in Web Workers; images are never uploaded.
- **Shows its reasons.** Every clue is listed strongest-first, with the measured value next to the verdict.
- **Careful about false accusations.** Only statistics with a computable chance of coincidence decide the verdict; weaker matches are shown as "weak matches" and nothing more.
- **Survives editing.** Google and OpenAI images are still detected after re-saving, resizing, cropping, rotating, flipping, adding borders and taking screenshots.
- **Three languages.** Japanese, English and Russian, switchable with `?lang=` in the URL.
- **No dependencies for the core.** TypeScript and Web Workers only; the analysis core also runs in Node. Only the optional trained-model analysis loads ONNX Runtime Web, and only when you select it.

This README is self-contained: the verdicts, the mechanism, the validation numbers and the limits are all here.

## Table of contents

- [Quick start](#quick-start)
- [Reading the verdict](#reading-the-verdict)
- [How it works](#how-it-works-plain-language)
  - [Three kinds of evidence](#three-kinds-of-evidence)
  - [1. Records inside the file](#1-records-inside-the-file)
  - [2. Watermarks](#2-watermarks)
  - [3. Pixel fingerprints](#3-pixel-fingerprints)
  - [4. Supporting signals](#4-supporting-signals)
  - [5. Feature analysis (for reference)](#5-feature-analysis-for-reference)
  - [The pipeline](#the-pipeline)
  - [Why editing does not hide it](#why-editing-does-not-hide-it)
  - [Avoiding false positives](#avoiding-false-positives)
  - [A closer look](#a-closer-look)
  - [Speed](#speed)
- [What it detects](#what-it-detects)
- [Validation](#validation)
- [Known limits](#known-limits)
- [Privacy](#privacy)
- [Repository layout](#repository-layout)
- [Development](#development)
- [Glossary](#glossary)
- [FAQ](#faq)
- [License and fonts](#license-and-fonts)

## Quick start

### GitHub Pages

`.github/workflows/pages.yml` builds the app from source and deploys it to GitHub Pages on every push to `main`. No build output is committed.

1. Open **Settings → Pages**
2. Set **Source** to **GitHub Actions**
3. Push to `main` (or run the workflow manually)

> [!NOTE]
> The app uses Web Workers and `fetch`, so opening `index.html` via `file://` will not work. Serve it over http/https.
> The `.bin` keys in `assets/` (about 9 MB) must be served, otherwise pixel-fingerprint matching cannot run.

### From source

```sh
git clone <this repository>
cd ai-image-checker
npm install
npm run dev       # development server
```

Node.js 20 or newer is required.

## Reading the verdict

| Display | Meaning |
|---|---|
| "Made with OpenAI" / "Made with Google" | Provenance record present (C2PA / IPTC), or the fingerprint matches far more strongly than any control (normalized-coordinate pattern at ≥9σ, OpenAI per-size noise at ≥12σ, …) |
| "Probably made with …" | Strong fingerprint match (chance coincidence below a few hundred-thousandths) |
| "Possibly made by AI" | Fingerprint meets the decision threshold (below a few ten-thousandths). Candidate sources are listed with the evidence |
| "Part of this image was made with …" | Fingerprints or a visible watermark in only part of the image (comparison images / collages, compositing or inpainting, or partial erasure by editing) |
| "No reliable trace found" | Nothing usable for a verdict; only sub-threshold matches, statistical signs, or a generator-style file name |
| "No trace of AI found" | No evidence. **Not proof of a photograph.** If processing that erases traces is detected, it is noted |

**SynthID field:** "Present (recorded)" when provenance says so; "Probably present" when the fingerprint identifies Google or OpenAI (2026-05+); "Probably absent" for OpenAI generations before SynthID (up to 2026-04); otherwise "Unknown".
For OpenAI's 2026 images, "Probably present" appears only when the size-independent component (believed to be SynthID's fixed component) is confirmed.
For FLUX / Stable Diffusion / Midjourney / Seedream the field stays "Unknown", with a note that these do not use SynthID.

> [!IMPORTANT]
> "No trace of AI found" does not prove that an image is a photograph. Some generators leave no trace, and heavy processing can erase the clues.
> The SynthID watermark itself can only be read by the official detectors from Google and OpenAI.

## How it works (plain language)

This section explains, top to bottom, why an AI-generated image can be recognised at all.

### Three kinds of evidence

AI-generated images carry three different kinds of trace. The app examines each separately and combines them at the end.

| Evidence | Analogy | What is examined | How easily it disappears |
|---|---|---|---|
| **Records** (C2PA, IPTC, metadata) | A "made in" label attached to the product | Stated generator and tool, written inside the file | Medium (tools can strip it; social platforms usually do) |
| **Watermarks** (visible and invisible) | The watermark in paper | A signal embedded in the image, or a logo overlay | Hard to medium (weakens under heavy processing) |
| **Pixel fingerprints** (fixed patterns) | Camera sensor identification — the same body leaves the same quirk | The tiny, repeatable unevenness that a generator's rendering stage leaves at fixed positions | Hard (survives resizing and recompression; dies under heavy processing) |

**Records are a self-declaration; fingerprints are physical evidence.** Records can be edited or deleted, but fingerprints are part of the pixels themselves, so they are still there when the record is gone. Fingerprints, in turn, are weak signals that heavy processing can destroy. That is why both are checked.

### 1. Records inside the file

PNG, JPEG, WebP, GIF and AVIF files carry metadata areas separate from the pixels. The app reads them.

- **C2PA (Content Credentials)** — the JUMBF payload in a PNG `caBX` chunk, a JPEG APP11 segment or a WebP `C2PA` chunk is parsed down to CBOR. It states that the image is `trainedAlgorithmicMedia`, which service produced it, who signed it, and whether a watermark was applied (`c2pa.watermarked`).
- **IPTC / XMP** — `DigitalSourceType`, `Credit: Made with Google AI` and similar fields.
- **Generation parameters** — prompts and model names left by A1111 / Forge, ComfyUI, NovelAI, InvokeAI, Fooocus and Midjourney.
- **AIGC label** — the implicit label required by China's GB 45438-2025 (`AIGC={"Label":…}`).
- **Saved file names** — the naming conventions of 15 services (Gemini app, ChatGPT, DALL·E, Midjourney, Adobe Firefly, …). Names are trivially editable, so they are **displayed only and never decide the verdict**.

> [!NOTE]
> C2PA **signatures (certificate chains) are not verified**. The manifest is read, not authenticated, so a carefully forged manifest would not be caught. Treat records as strong evidence, not as absolute truth.

### 2. Watermarks

Signals embedded in the image, some visible, some not.

- **Visible watermark (Gemini sparkle)** — the star the Gemini app overlays bottom-right. Even after scaling, its shape, opacity, edge step and placement are checked. It is treated as **"strong" evidence at most, never definitive**, because it can be removed or added. On near-white backgrounds the star is invisible, and it is absent when the corner is cropped.
- **DALL·E 2 colour bar** — the strip older DALL·E 2 output carried.
- **invisible-watermark** — the scheme common in Stable Diffusion tooling (`dwtDct` / `dwtDctSvd`), which embeds bits in the wavelet frequency domain. Known patterns for SD v1 / v2 / SDXL and FLUX, plus unknown payloads.
- **Stealth PNG info** — steganography in the alpha / RGB least-significant bits, used by NovelAI and others.
- **SynthID** — the watermark used by Google and OpenAI. **Only the official detectors can read its payload.** This tool estimates its presence from the fixed pattern shared by that vendor's images; it does not decode SynthID itself.

### 3. Pixel fingerprints

This is the core of the tool. While generating an image, a model leaves **the same microscopic unevenness at the same positions every time**. Humans cannot see it, but statistics can pull it out. There are four kinds, each covering different ground.

#### (a) Fixed pattern in normalized coordinates — the workhorse

**The idea:** whatever the image size or aspect ratio, if the frame is stretched to a single square ("normalized coordinates"), the pattern should land in the same place every time.
And indeed, Google's 2048×2048, 1696×2528 and 1856×2304 outputs all matched **one key**, as did OpenAI's 880×1168 to 1254×1254 outputs.

**How it is measured:**

1. Remove the 16px-period component aligned to the pixel grid (JPEG block lattice, 16px tiles) from the luminance.
2. Resize the whole image to 1536×1536 (ignoring aspect ratio).
3. Take the difference against a Gaussian blur (σ=2) and **clamp at ±0.25 levels**. The pattern is far smaller than one level; a wider clamp lets the picture dominate.
4. Take the inner product with the key in 32px blocks and self-normalize: `z = Σs / √Σs²`. If one block happens to resemble the key, it also grows the denominator, so z does not rise.

A **key** is built only from the residual of flat areas of reference images, so **the reference pictures themselves do not leak into the key** (verified by rendering the key as an image).

**Inside Google's key** there are two independent components.

| Component | Content | Value on unseen images |
|---|---|---|
| Carrier | 7 sine waves at (horizontal ∓14, vertical 98 + 28k) cycles per frame | 17–29σ |
| Broadband component | Spread over 96–256 cycles per frame, no fixed period | 11–20σ |

The carrier is a staircase of diagonal stripes: a 14-cycle horizontal stripe shifted a quarter cycle every 1/56 of the frame height. It survives JPEG, WebP and noise better than the broadband part. OpenAI's key has no carrier, only broadband.

**Thresholds** (frame intact):

| Display | z |
|---|---|
| "Made with …" | ≥ 9 |
| "Probably made with …" | ≥ 7.5 |
| "Possibly made by AI" | ≥ 6 |
| Weak match (never decides) | ≥ 4.5 |

Flips, 90° rotations and negatives are tried by permuting (sign-flipping) the residual. Because that multiplies the hypotheses by 16, the threshold rises by 0.5σ and weak matches are not shown.

**Crops, borders and screenshots: the carrier is used to recover the original frame.**

1. **Scale** — for each hypothesis "this image is sx × sy of the original frame", measure the power at the seven carrier frequencies and keep the maximum (sx from 0.45 to 1.33 in steps of 0.02).
2. **Position** — measure each carrier's phase at that scale and find the offset where it lines up with the key (the position is ambiguous by the carrier period, so candidates form a lattice).
3. **Confirmation** — restore the original frame resolution and correlate the **broadband component** (carrier removed) with the key, only at the candidate positions from step 2.

The carrier alone never decides: it is simple geometry and can be imitated. A control photo of a chessboard produced all seven carriers at Google-like power, with matching phase. The app therefore also requires the mirror-image power ratio (≤0.2), phase coherence (≥0.9) and broadband agreement. The chessboard fails on two of them: it has equal power in the mirror image, and no broadband match.

#### (b) Per-output-size fixed noise — OpenAI's 2025 generation

GPT-4o (from March 2025) and gpt-image-1 carry **fixed noise, per output size, at the same pixel positions every time**.

- Separate patterns for 1024×1024, 1024×1536 and 1536×1024, anchored to pixel positions, so they do not match across sizes in normalized coordinates.
- No carrier and no period (16px tiles do not catch it). The amplitude is far larger than Google's: at the right offset the correlation is 250–430× the standard deviation of the correlation surface.
- With the frame intact only the key for the matching aspect ratio is used. For crops, borders and screenshots, an FFT gives the correlation at all positions at once and the scale is brute-forced from 0.45 to 1.6 in 0.8% steps (about 3 s for 1 megapixel).
- The statistic is "peak ÷ standard deviation of the whole surface": **8σ suspected, 10σ very likely, 12σ definitive**. On an image with no pattern, the maximum over all positions and scales stays around 7.
- This generation predates SynthID, so the SynthID field reads "Probably absent".

#### (c) 16px tile fingerprints — strongest against crops

Because a generator's internal processing runs on 16×16 pixel grids, a **pattern repeating every 16 pixels** is left aligned to that grid.

- **OpenAI (ChatGPT / gpt-image)**: strong against crops, partial pastes and enlargement; the grid phase can be searched, so cropped images still match.
- **Google (Gemini 2K class / Nano Banana Pro and others)**: a 16px pattern on the pixel grid; native size, resizing, flipping, 90° rotation and light cropping.

Matching brute-forces "scale × offset" hypotheses, so **the threshold rises with the number of hypotheses tried**. The 16px tile covers what the normalized key cannot: OpenAI crops.

#### (d) Decoder fingerprints — FLUX, SD, Midjourney, Seedream

A generator turns a latent representation back into pixels through a **decoder (VAE)**. That decoder leaves an **8px-periodic fixed pattern**.

- Identifies FLUX.1 / FLUX.2, Stable Diffusion 1.x / 1.5 / 2.x / 3, Midjourney (v6.1, V7, niji 6) and Seedream 4.0 / 4.5 **even with metadata stripped**.
- Only **lossless (PNG / lossless WebP) originals at native size**. JPEG, resizing and social uploads destroy it (Seedream is matched on luminance only, so API JPEGs still work).
- Survives cropping, flipping, 90° rotation and colour adjustment.
- Tiles were built from 1,127 reference images, and 58 outputs from running public decoder weights in-house confirmed that the pattern really comes from the decoder.

#### Choosing between them

| Fingerprint | Strong against | Weak against |
|---|---|---|
| Normalized coordinates (a) | Resizing, aspect changes, recompression, blur, crops (Google), rotation, flips | Heavy downscale + strong JPEG, tiny images, OpenAI crops |
| Per-size noise (b) | Recompression, resizing, cropping and screenshots while the frame remains | Crops below 25% of the frame, heavy downscale + JPEG, oblique rotation |
| 16px tile (c) | Crops, partial pastes, enlargement | Downscale combined with cropping |
| Decoder (d) | Lossless images at native size | JPEG, resizing, social uploads |

### 4. Supporting signals

Displayed but never decisive on their own.

- **Statistical signs** — 16px lattice components, 8px lattice in lossless formats, typical resolutions, sub-threshold fingerprint matches.
- **Processing traces** — estimated JPEG quality, flattened colour areas (vectorisation, posterisation), very small images, AI-upsampler lattice noise.
- **Panel matching** — seams in comparison images and collages are detected and each panel is matched for keys and sparkles. Only straight, pixel-aligned seams work; diagonally stacked collages and blurred composites cannot be split.
- **Official detector cross-check (optional)** — sends the image to OpenAI's content provenance API (`/v1/content_provenance_checks`) with the user's key and shows the C2PA / SynthID results side by side.

### 5. Feature analysis (for reference)

Apart from watermarks and fingerprints, the app measures statistical, geometric and optical features of the picture itself and shows them under the result as "Feature analysis (for reference)". **This analysis never changes the verdict**, because, although it separates the validation images well, errors become more frequent on kinds of images that were not in the training data (see the validation below).

| Analysis | What is measured |
|---|---|
| Geometry | Line detection and vanishing-point estimation (RANSAC): share of lines explained by vanishing points, deviation from them, disagreement between the vanishing points found in each half of the image, consistency of the focal length derived from three vanishing points |
| Light and reflections | Agreement and sideways offset of a reflection on water or a floor (mirror image about a horizontal axis) |
| Frequency | FFT (spectrum slope, high-frequency excess, periodic peaks, directional bias), DCT coefficient distribution, wavelet coefficient distribution and cross-scale relations, autocorrelation peaks, gradient distribution, edge sharpness |
| Sensor noise | Level, unevenness, distribution and neighbour correlation of the noise residual, noise versus brightness, the two-pixel checkerboard left by CFA interpolation, lateral chromatic aberration |
| Reconstruction error | Predictive coding cost (MED predictor), coding cost across scales, error after shrinking and restoring |
| Local regions | Compares the detail of each block and shows areas that differ from their surroundings as a heat map |
| Statistical features | 620 values (frequency profile, co-occurrence of differences between neighbouring pixels, spread of DCT coefficients, colour statistics) passed through a small classifier that is built into the app and needs no extra download |

**Fusion and confidence correction**

- The image is first brought to a long side of 1024 pixels and the equivalent of JPEG quality 90, so that file format and resolution influence the result as little as possible.
- Each measurement is converted to a rank against the distributions of real photos and AI images and combined by logistic regression into one value (resemblance to AI images). The weights are produced by `scripts/train-forensics.ts` and stored in `src/core/forensics/model.ts`.
- The classifier for the statistical features is trained with `scripts/train-probe.py`; its weights are in `src/core/forensics/weights.ts`.
- "Resembles an AI image" or "resembles a camera photo" is shown only beyond the 99th percentile of the opposite class on the training images; everything in between is reported as **cannot be determined**. Small images, flat images and a conflict with camera traces (lateral chromatic aberration) are also reported as undeterminable.

**Validation**

The thresholds were set on 742 real photos (camera originals and COCO photos) and 684 images from 20 generators, measured after processing that imitates web distribution (resizing to a long side of 900–2400 pixels and JPEG quality 72–95). The classifier for the statistical features was trained on about 3,500 real photos (adding Open Images and DIV2K) and about 3,250 AI images from 21 sources. Results on the 30% not used for training (classifier values come from a classifier trained without the image in question):

| | Items | Right side | Wrong side | Undetermined |
|---|---|---|---|---|
| Real photos | 322 | 135 | 3 | 184 |
| AI images | 322 | 115 | 6 | 201 |

- Overall discrimination is AUC 0.942. Before the classifier for the statistical features was added it was 0.766, and only about 5% leaned to the right side.
- **Errors are more frequent on kinds of images that were not in the training data.** Retraining that classifier with one source of real photos left out, 2–16% of those photos leaned to the AI side. With one generator left out, 0–15% of its images leaned to the photo side and 2–47% to the AI side.
- Lateral chromatic aberration exceeded the threshold in 79 of 258 unprocessed real photos and in 4 of 1,814 AI items.
- The checkerboard left by CFA interpolation also appears in Seedream and gpt-image-1.5 images, so it is not used as camera evidence.
- Recent smartphone photos have not been tested.

**Trained-model analysis (optional)**

Selecting "Also use trained models" loads small trained models and adds them to the analysis. Nothing is loaded unless you select it. The models are served from the same site, and your image is never uploaded.

| Analysis | Model | What is measured |
|---|---|---|
| Feature stability (RIGID) | DINOv2 ViT-S/14 (quantized, 24 MB) | How little the feature of each patch changes when slight noise is added (mean cosine similarity) |
| Classification in feature space (UnivFD-style) | Same model, plus a classifier trained for this purpose (0.8 MB) | Output of a small neural network on the features of three crops and of the whole image. Trained on about 3,500 real photos (Open Images, DIV2K, COCO, camera originals) and about 3,250 AI images from 21 sources, each processed in two ways |
| Autoencoder reconstruction (AEROBLADE-style) | TAESD (10 MB) and the DINOv2 above | Pixel error after compressing and restoring the image with a small latent-diffusion autoencoder, and the similarity of the features before and after |
| Mismatch of eye reflections (corneal highlights) | YuNet (0.2 MB) | Detects a face and compares where the light source is reflected in the two eyes |

They run on ONNX Runtime Web (WebAssembly, 15 MB). About 50 MB is loaded the first time, and the analysis takes roughly 10–20 seconds longer per image.

Results with the trained models, on the 30% not used for training (classifier values come from a classifier trained without the image in question):

| | Items | Right side | Wrong side | Undetermined |
|---|---|---|---|---|
| Real photos | 322 | 227 | 2 | 93 |
| AI images | 318 | 217 | 3 | 98 |

- Discrimination is AUC 0.986, almost entirely from the classifier in feature space (0.980 on its own). On their own, RIGID reaches 0.65, reconstruction error 0.61 and feature similarity after reconstruction 0.66.
- RIGID and the AEROBLADE-style measures topped out at about 0.70 across the variants tried: noise strength, whole image versus crops, four small autoencoders, and a larger DINOv2 (90 MB). Reaching the level of the original papers needs large models (DINOv2 ViT-L, the autoencoder of Stable Diffusion itself) and unprocessed images.
- **Generalisation to unseen generators is uneven.** Retraining the classifier with one generator left out, 27–82% of that generator's images leaned to the AI side for most of them, but only 5% for gpt-image-2 (API), where 49% leaned to the photo side. One more source (a Rapidata comparison set) gave 20% and 12%.
- Leaving out one source of real photos, 1–11% of those photos leaned to the AI side. The classifier may be relying on subject matter or image quality, so **on kinds of images it has not seen, errors are more frequent than in the table above.**
- Eye reflections could be measured on only 47 items and showed no difference between photos and AI images. Treat the value as a reference.
- For these reasons the trained models **never change the verdict** either.

**Methods that are not included**

| Method | Reason |
|---|---|
| DIRE | Needs a full diffusion model (hundreds of megabytes or more) and dozens of inversion and reconstruction steps, which is not practical in a browser. The related reconstruction error is measured AEROBLADE-style |
| ZED | Needs a lossless coding model trained on real images, and no small published weights could be obtained. The training-free predictive coding cost is measured under "Reconstruction error" |
| Depth and scale analysis | Needs a monocular depth model (27 MB or more), and there is no validated decision rule |

Generator fingerprinting is what section 3 (pixel fingerprints) does.

### The pipeline

```
load image
   │
   ├─ 1. parse container ── C2PA / EXIF / XMP / IPTC / generation params / AIGC label / file name
   ├─ 2. read provenance ── trainedAlgorithmicMedia, generator, signer, watermark declaration
   ├─ 3. decode watermarks ── invisible-watermark / Stealth PNG / visible watermark
   ├─ 4. match fingerprints ── normalized coords, per-size noise, 16px tiles, decoders
   ├─ 5. supporting signs ── lattices, resolution, JPEG quality, flattening, upsampler noise
   ├─ 6. verdict ─────────── rank evidence, decide from the strongest and their agreement
   ├─ 7. a closer look ─────── only when nothing matched: brute-force warps, perspective, panels
   └─ 8. feature analysis ──── runs in a separate Worker after the result is shown (never changes the verdict)
```

Steps 1–5 include three heavy, mutually independent jobs, so they run in three Web Workers and are combined before step 6.

### Why editing does not hide it

| Edit | How it is handled |
|---|---|
| **Re-saving (JPEG / WebP)** | The normalized pattern and the carrier survive recompression; clamping and self-normalization keep compression noise from drowning them |
| **Resizing, aspect change** | Normalized coordinates match at any size; the scale factor is read from lattice components left in the image |
| **Cropping** | Google recovers the original frame from the carrier. OpenAI correlates at all positions via FFT and brute-forces the scale. The 16px tile searches the grid phase |
| **Rotation (0.2°–15°)** | The rotation angle is read from the periodic components (Google's carrier, OpenAI's 16px lattice), then the image is turned back before matching |
| **Flips, 90° rotations** | The residual is permuted; the threshold rises to pay for the extra hypotheses |
| **Borders, screenshots** | The image is folded over the frame size before correlating; images more than 4× the frame area are out of scope |
| **Shear, perspective (photographed at an angle)** | Brute-forced in the closer look, for a single warp applied to the whole frame (up to 10% warp, 12° rotation) |
| **Photographed paper or screen** | The quadrilateral frame is detected, flattened and re-matched; not possible when fine texture fills the print |
| **Collages, comparison images** | Seams are detected and panels matched, reported as "Part of this image was made with …" |
| **AI upscaling (Real-ESRGAN etc.)** | Lattice noise with the wrong phase is reported as "learned upsampler lattice noise" and never mistaken for OpenAI |

### Avoiding false positives

Accusing a real photograph is the worst failure mode, so the decision rules are built around it.

1. **Only statistics with a computable coincidence probability decide.** Tile correlation is dominated by a few strong components, so phase coherence is mandatory and tile correlation only supports.
2. **The threshold rises with the number of hypotheses tried.** Searching 64×64 offsets multiplies the chance of a coincidence by dozens. The tail was measured with phase-randomized simulations on control-image weights (220,000 runs × 3 conditions): ≥5.0σ once in 80,000, ≥5.5σ once in 1,000,000.
3. **Compare against decoys.** Sixteen fake templates with the same amplitude but random phase are searched identically, and the real one must beat them significantly.
4. **Build the noise yardstick from the image itself** (Google). JPEG quantization noise and uneven pixels per cell distort the null distribution, so the spread of sign-flipped band decoys is used to normalize it.
5. **Weak matches never decide.** Values around one in a few thousand are displayed as "weak match" only.
6. **Keys ship only after passing validation.** Every key is checked by leave-one-out (rebuild the key without the image, then measure that image), and only keys with a confirmed common pattern are bundled.

Representative thresholds:

| Path | Threshold | Chance of exceeding by accident |
|---|---|---|
| OpenAI unedited / enlarged | 4.5σ (fixed offset) | 1 in 150,000 to 1 in 40,000 |
| OpenAI crop | 5.5σ (offset search) | 1 in 250,000 to 1 in 60,000 |
| OpenAI resize + crop | 5.25σ | 1 in 40,000 |
| Google native (2K class) | Lc 5.0 and Sc 3.2 | 1 in 50,000 |
| Normalized key (frame intact) | z 6 | ≤1 in 1,000,000 per key |
| Normalized key (crop / border) | 4 carrier conditions + broadband z 6.5 | ≤1 in 50,000 |

In total, an image with no fingerprint is labelled "Possibly made by AI" with probability about **1 in 10,000**, and "Probably made with …" with about **1 in several hundred thousand**.
Measured on controls (real photos, other vendors' AI images): **0 out of 2,408** runs for OpenAI matching (2 weak matches shown), **0 out of 3,434** images for Google matching (7 weak matches).

### A closer look

Images with no match get a brute-force pass in a dedicated Worker after the result is shown (30 s to 1.5 min).

- Shear, perspective, large-angle rotation (polar correlation about the centre), photographed paper/screen frames, collages.
- It works at coarse resolution, so heavily downscaled or compressed images never become candidates. It stops at the first match and is cancelled when another image is loaded.

### Speed

Measured on a 3-megapixel (2016×1512) photo, 4 cores. The heavy work splits into three independent jobs.

| Work | Time |
|---|---|
| OpenAI 16px tile matching (scale and offset search) | ≈6.6 s |
| Key matching (position/scale search, per-panel matching) | ≈5 s (13 keys) |
| Everything else (Google tile, watermarks, visible watermark, statistics) | ≈3 s |

Run in three Web Workers, **about 7 s of waiting time**; sequentially in one Worker takes about 15 s. Devices with two cores or fewer fall back to one Worker.

- The keys (about 9.2 MB) and the position-search preparation (≈2.4 s for 21 keys) are prepared during idle time after the page opens.
- Images with seams (screenshots, collages) take longer: up to 10 panels are matched one at a time (5–12 s for a phone-screen mock-up, 12 s for a desktop-screen mock-up).
- About 0.3 megapixels takes about 3 s. Decoder matching runs only on lossless images and takes ≈0.7 s at 3 megapixels.

## What it detects

### By source

| Source | Main clues | Robustness / conditions |
|---|---|---|
| **Google** (Gemini image models, Imagen 4) | Fixed pattern in normalized coordinates, 16px tile, bottom-right sparkle, C2PA / IPTC | Detected after re-saving, resizing, cropping, rotation, flipping, borders and screenshots. Crops must retain ≥45% of the original frame |
| **OpenAI** (ChatGPT, gpt-image-1 / 1.5 / 2) | Per-output-size fixed noise, size-independent component, 16px tile, C2PA | The 2026-05+ generation is robust to shrinking, cropping, rotation and flipping. The 2025 generation is strong while much of the frame remains |
| **FLUX, Stable Diffusion, Midjourney, Seedream** | Decoder (VAE) 8px fingerprint, generation metadata | Lossless originals at native size. Survives cropping, flipping, 90° rotation and colour adjustments |
| **Runway Frames, FLUX 1.1 pro** | 16px-period fingerprint | Images that have not been resized (survives re-saving) |
| **Adobe Firefly, Microsoft and others** | C2PA, metadata, published watermarks | Files that still carry the record |

### By clue

| Kind | What it reads | Strength |
|---|---|---|
| C2PA (Content Credentials) | JUMBF parsed to CBOR: `trainedAlgorithmicMedia`, generator, signer, `c2pa.watermarked`. Soft-binding names matched against the official list (79 entries) | Definitive–strong |
| IPTC / XMP | `DigitalSourceType`, `Credit: Made with Google AI`, etc. | Definitive–strong |
| Fixed pattern in normalized coordinates | Tiny pattern anchored to the frame; matches at any size, survives resizing, recompression, blur, flips, 90° rotation and negatives | Definitive–medium |
| Per-output-size fixed noise | OpenAI's three generations; frame matching by aspect-ratio key, crops/borders/screenshots by position and scale search | Definitive–medium |
| 16px tile (OpenAI) | Periodic pattern on the internal grid; strong against crops, partial pastes, enlargement | Definitive–medium |
| 16px tile (Google) | 16px pattern on the pixel grid of Gemini 2K-class output | Definitive–medium |
| Decoder fingerprint | 8px pattern from the VAE; FLUX.1 / FLUX.2, SD 1.x / 1.5 / 2.x / 3, Midjourney (v6.1, V7, niji 6), Seedream 4.0 / 4.5 | Strong–medium |
| Generation parameters | A1111 / Forge, ComfyUI, NovelAI, InvokeAI, Fooocus, Midjourney | Definitive |
| AIGC label | GB 45438-2025 implicit label (`AIGC={"Label":…}`) | Definitive–strong |
| invisible-watermark | dwtDct / dwtDctSvd; known SD v1 / v2 / SDXL and FLUX patterns, unknown payloads | Definitive–medium |
| Stealth PNG info | NovelAI-style alpha / RGB LSB steganography | Definitive |
| Visible watermark | Gemini sparkle, DALL·E 2 colour bar | Strong–medium |
| Panel matching | Seams detected, keys and sparkles matched per panel | Strength of the per-panel match |
| Saved file names | 15 services' naming conventions | Weak (never decides alone) |
| Statistical signs | Lattice components, typical resolutions, sub-threshold matches | Weak (never decides alone) |
| Processing traces | JPEG quality, flattening, tiny images, upsampler noise | Informational |
| Official detector cross-check (optional) | OpenAI content provenance API with the user's key | The official result |

![Result screen](./assets/readme/result-en.png)

## Validation

### 120 transformations ("destruction test")

One image went through 120 transformations (recompression, resizing, cropping, rotation, flipping, warping, blur, noise, colour, compositing, social-media presets, screenshot presets, combinations), and each output file was reloaded and judged.

| Category | OpenAI image | Google image |
|---|---|---|
| Total | **113 / 120** | **115 / 119** |
| Recompression | 16 / 17 | 16 / 17 |
| Resizing | 15 / 16 | 15 / 15 |
| Cropping | 10 / 10 | 10 / 10 |
| Rotation / flip / warp | 11 / 11 | 11 / 11 |
| Blur / sharpen / denoise | 9 / 9 | 9 / 9 |
| Noise | 7 / 7 | 7 / 7 |
| Colour / tone | 17 / 17 | 17 / 17 |
| Compositing / partial editing | 10 / 11 | 11 / 11 |
| Social media / messengers | 6 / 7 | 6 / 7 |
| Screenshot presets | 3 / 4 | 4 / 4 |
| Combined | 8 / 10 | 8 / 10 |

The first version (16px tile only) scored OpenAI 74/120 and Google 71/119. The closer look (rotation, shear, perspective, pasted-in images) raised OpenAI from 108 to 113 and Google from 113 to 115.

### Full-size images (metadata stripped)

| Transformation | OpenAI (12) | Google 2K class (14) |
|---|---|---|
| Untouched | 12 / 12 | 14 / 14 |
| JPEG quality 75 | 12 / 12 | 14 / 14 |
| Crop (odd offset) | 12 / 12 | 14 / 14 |
| 0.75× + JPEG 85 (social media) | 4 / 12 | 14 / 14 |
| Crop + 0.7× (screenshot) | 6 / 12 | 14 / 14 |
| AI upscaling (Real-ESRGAN) | 12 / 12 | — |
| SVG conversion (default) → raster | 5 / 12 | — |

Across 1,936 judgements of controls (real photos, other vendors' images) and the opposite vendor's images, there were **zero false verdicts**.

### Main public data used

| Data | Images | Purpose |
|---|---|---|
| [awesome-nano-banana-images](https://github.com/PicoTrex/Awesome-Nano-Banana-images) (Apache-2.0) | 256 | Strengthening and cross-validating Google keys |
| [awesome-gpt4o-images](https://github.com/jamez-bondos/awesome-gpt4o-images) (CC BY 4.0) | 169 | Keys for 2025 GPT-4o / gpt-image-1 |
| [ComfyUI_examples](https://comfyanonymous.github.io/ComfyUI_examples/) | 34 | Cross-vendor confusion checks |
| scikit-image / OpenCV samples, [metadata-extractor-images](https://github.com/drewnoakes/metadata-extractor-images) | 52 + 325 | Real-photo controls |
| DiffusionDB (CC0), public Midjourney / FLUX.2 / SDXL sets | 1,127 | Decoder fingerprint construction and validation |

The real-photo controls are mostly 2000s–2010s camera and phone photos; recent smartphone photos and HEIC-derived images are not included.

## Known limits

- **Some Gemini outputs carry no fingerprint.** 55 of 154 public examples were undetectable by fingerprint, visible watermark or panel matching. Originals of the same size share no pattern; only the official detector can check them.
- **Visible watermarks can be removed or added.** The sparkle is "strong" evidence at most, never definitive. It is invisible on near-white backgrounds and absent when the corner is cropped.
- **The SynthID payload cannot be read.** Only Google and OpenAI hold the detector and keys. The tool estimates presence from the vendor's fixed pattern, and the nature of that pattern (watermark carrier or rendering quirk) is unknown.
- **Heavy processing wins.** Extreme JPEG (quality 10), 512px thumbnails, screen re-photography, print scans and stacked edits are not detected. OpenAI is also weaker on 0.5× + JPEG 70 and similar.
- **Small images are weak.** Images with a short side below 320px are out of scope for normalized matching.
- **New generations need new keys.** OpenAI changed its fixed pattern three times in about a year; images from 2026-08 onward are unverified.
- **Imagen 3 cannot be detected.** No usable fixed pattern was found. The Imagen 4 key applies only to square images.
- **Images edited by another generator may be attributed to the original.** A Google image edited with FLUX.2 is reported as both when lossless, but shows only "Made with Google" once JPEG erases the editing side's trace.
- **C2PA signatures are not verified.** Manifests are read, not authenticated; forgeries are not caught.
- **Services sharing the same watermark cannot be distinguished.** An unverified model could carry the same fixed pattern as Google or OpenAI.

## Privacy

- Images are **never uploaded**. All analysis runs in Web Workers on your device.
- There is no server-side code; the built site is fully static.
- The only outbound traffic is the **official-detector links** you click and the **optional OpenAI provenance API call** (only with your own key).
- No external CDNs are used (fonts and the optional trained models are served from the same site).

## Repository layout

```
.
├── index.html                 page skeleton (text lives in data-i18n keys)
├── src/
│   ├── main.ts                entry point: image intake and UI bridge
│   ├── analysis.ts            Web Worker orchestration (3 parallel + closer look)
│   ├── worker.ts              image decode and analysis
│   ├── canvaskeys.ts          loading the bundled keys
│   ├── models.ts              loading and running the trained models (optional)
│   ├── core/                  analysis core (DOM-free, runs in Node)
│   ├── ui/                    result view, wording, closer look, official tools
│   ├── i18n/                  Japanese / English / Russian dictionaries
│   ├── official/              OpenAI content provenance API client
│   ├── styles/                styles
│   └── assets/                keys (.bin) and fonts
├── test/                      unit tests on synthetic data (vitest)
├── scripts/subset-fonts.mjs   font subsetting
├── scripts/train-forensics.ts fits the fusion weights of the feature analysis
├── public/                    files served as-is (icon, licences, trained models)
├── assets/readme/             images used by this README
└── .github/workflows/         CI and GitHub Pages
```

The analysis core is split into 36 files:

| Files | Role |
|---|---|
| `analyze.ts` / `verdict.ts` / `provider.ts` | Pipeline, verdict, source identification |
| `containers.ts` / `c2pa.ts` / `cbor.ts` / `exif.ts` / `metadata.ts` / `softbinding.ts` / `filename.ts` | Containers, provenance, metadata, file names |
| `canvaskey.ts` / `canvascrop.ts` / `canvasevidence.ts` | Normalized-coordinate keys; crops and rotation |
| `pixellock.ts` / `openaitile.ts` / `oaiphasedata.ts` | OpenAI fixed noise and 16px tile |
| `googletile.ts` / `goophasedata.ts` | Google 16px tile |
| `centerturn.ts` / `warpscan.ts` / `quad.ts` / `panels.ts` | Rotation, shear, perspective, photographed paper/screens, panels |
| `vaetile.ts` / `vaetiledata.ts` / `tile16.ts` / `tile16data.ts` | Decoder fingerprints and 16px-period fingerprints |
| `dwtdct.ts` / `stealth.ts` / `visible.ts` | Decodable and visible watermarks |
| `spectral.ts` / `lattice.ts` / `processing.ts` | Statistical signs and processing traces |
| `fft.ts` / `phasetest.ts` / `bytes.ts` / `types.ts` | Shared maths and types |
| `forensics/` | Feature analysis (geometry, reflections, frequency, sensor noise, reconstruction error, local regions, trained models) and fusion |

## Development

```sh
npm install
npm run dev           # development server (Vite)
npm test              # unit tests (vitest)
npm run build         # type-check + emit to dist/
npm run preview       # serve dist/ locally
npm run format        # format (Prettier)
npm run format:check  # formatting check (used by CI)
```

- Development dependencies are TypeScript, Vite, Vitest and Prettier. The only runtime dependency is ONNX Runtime Web, loaded only when the trained-model analysis is selected.
- CI (`.github/workflows/ci.yml`) runs `npm ci` → `format:check` → `build` → `test` on Node.js 22.
- The analysis core (`src/core/`) is DOM-free and can be tested directly from Node.
- All UI text lives in `src/i18n/`. `ja.ts` is the source of truth; `en.ts` and `ru.ts` implement the same `Messages` type, so a missing key fails the type check.
- Comments are kept minimal on purpose: the reasoning lives in this README.

### Rebuilding the fonts

Headings use Zen Maru Gothic (Japanese) and Nunito (English/Russian), subset to the characters the page uses and stored in `src/assets/fonts/`.

```sh
npm install --no-save subset-font @expo-google-fonts/zen-maru-gothic @expo-google-fonts/nunito
node scripts/subset-fonts.mjs \
  node_modules/@expo-google-fonts/zen-maru-gothic/900Black/ZenMaruGothic_900Black.ttf \
  node_modules/@expo-google-fonts/nunito/900Black/Nunito_900Black.ttf \
  src/assets/fonts
```

## Glossary

| Term | Meaning |
|---|---|
| **C2PA / Content Credentials** | Standard for writing provenance into the file; stored as CBOR inside a JUMBF container |
| **JUMBF** | JPEG Universal Metadata Box Format — the box C2PA lives in |
| **trainedAlgorithmicMedia** | IPTC term for "produced by a trained model", also written into C2PA manifests |
| **SynthID** | The watermark used by Google and OpenAI; only their detectors can decide it |
| **Normalized coordinates** | The frame stretched to a fixed square, ignoring size and aspect ratio |
| **Key** | Data representing a generator's fixed pattern, built by averaging the residual of flat areas |
| **Carrier** | The seven sine waves inside Google's pattern, used to recover crop scale and position |
| **σ (sigma)** | Standard deviation; the scale of "how unlikely by chance". 6σ is roughly one in a billion for a normal distribution |
| **Decoy** | A fake template with random phase, used to prove the real match is not accidental |
| **Leave-one-out** | Rebuilding the key without the image under test, to avoid grading on the training data |
| **VAE (decoder)** | The network that turns latents back into pixels; leaves an 8px-periodic pattern |
| **16px tile** | Periodic pattern aligned to the generator's 16×16 internal grid |
| **Lc / Sc** | Google matching statistics: Lc from the matched filter, Sc from phase coherence |

## FAQ

**Are my images sent anywhere?**
No. Analysis runs in your browser's Web Workers. The only outbound traffic is official-detector links you click and the optional OpenAI provenance API call with your own key.

**Does "No trace of AI found" mean it is a real photo?**
No. Some generators leave no trace, and heavy processing can erase the clues. The app says so plainly when it cannot decide.

**Why are OpenAI and Google analysed in such detail?**
Their outputs share fixed patterns that can be learned from many reference images. FLUX, Stable Diffusion, Midjourney and Seedream are identified at family level by decoder fingerprints. Imagen 3 and fingerprint-less Gemini outputs cannot be detected.

**What is a key for?**
A key records the unevenness that recurs across one generator's images. The app looks for the same shape of unevenness in the image, and if it matches far too strongly to be chance, attributes the image to that generator.

**Why show σ values?**
They express how unlikely a match is by chance. The larger σ, the stronger the evidence. Thresholds differ per path because each path tries a different number of hypotheses.

**Is it free?**
The app is MIT-licensed and free. Only the optional OpenAI provenance API uses your key and is billed by OpenAI.

**Can I use the result as proof?**
It is useful supporting evidence, but not enough to declare "AI-generated" on its own. For consequential decisions, combine it with official detectors (Google's SynthID Detector, the Gemini app, OpenAI's API) and provenance data.

## License and fonts

[MIT](./LICENSE).

Headings use [Zen Maru Gothic](https://github.com/googlefonts/zen-marugothic) (Japanese) and [Nunito](https://github.com/googlefonts/nunito) (English and Russian), both under the SIL Open Font License 1.1. The licence texts are in [`public/licenses/`](./public/licenses/) and ship with the built site.

Validation relied on many public datasets and example galleries; sources and licences are listed under [Validation](#validation).

The trained models used by the optional analysis (DINOv2 under the Apache License 2.0, TAESD and YuNet under the MIT License) are listed with their sources in [`public/licenses/MODELS.txt`](./public/licenses/MODELS.txt).
