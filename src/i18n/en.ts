import type { Messages } from './ja';

export const en: Messages = {
  meta: {
    name: 'AI Image Checker',
    title: 'AI Image Checker | Was this image made by AI?',
    description:
      'Checks an image for watermarks, embedded records and subtle pixel patterns to tell whether it was made by AI, and with which service. Everything runs in your browser. Your image is never uploaded.',
    skip: 'Skip to image selection',
    language: 'Language',
  },

  nav: {
    label: 'On this page',
    how: 'How it works',
    scope: 'What it can find',
    notes: 'Good to know',
    faq: 'Questions',
  },

  hero: {
    title: 'Was this image made by AI?',
    lead: 'We look for watermarks, embedded records and subtle patterns in the pixels, then tell you whether the image was made by AI, and with which service.',
  },

  drop: {
    label: 'Choose an image to check',
    title: 'Drop an image here',
    hint: 'You can also click to choose one, or paste it.',
    hintTouch: 'Tap to choose an image.',
    choose: 'Choose image',
    sample: 'Try a sample',
    privacy: 'Your image is checked on this device only. It is never uploaded.',
    sampleName: 'sample.png',
    pastedName: 'Pasted image',
  },

  how: {
    title: 'How it works',
    step1: {
      title: 'Read the file',
      text: 'Image files often keep a record of the app that made them. We read that first.',
    },
    step2: {
      title: 'Look at the pixels',
      text: 'AI images carry an invisible pattern that sits in the same place whatever the picture shows. We check whether that pattern is there.',
    },
    step3: {
      title: 'Show the reasons',
      text: 'You see every clue we found, strongest first. Weak clues alone are never enough for us to call an image AI.',
    },
  },

  scope: {
    title: 'What it can find',
    google: {
      name: 'Google',
      also: 'Gemini, Imagen',
      what: 'Pixel pattern, corner logo, file records',
      when: 'Even after re-saving, resizing, cropping or rotating',
    },
    openai: {
      name: 'OpenAI',
      also: 'ChatGPT, gpt-image',
      what: 'Pixel pattern, file records',
      when: 'Even after re-saving, resizing, cropping or rotating',
    },
    open: {
      name: 'FLUX, Stable Diffusion',
      also: 'Midjourney, Seedream',
      what: 'Fine texture left when the image is rendered, file records',
      when: 'On original files at their original size',
    },
    tile: {
      name: 'Runway Frames',
      also: 'FLUX 1.1 pro',
      what: 'Fine texture that survives re-saving',
      when: 'On images that have not been resized',
    },
    other: {
      name: 'Others',
      also: 'Adobe Firefly, Microsoft and more',
      what: 'File records, published watermarks',
      when: 'When the record is still in the file',
    },
  },

  notes: {
    title: 'Good to know',
    note1: {
      title: 'Finding nothing does not<br />make it a photo.',
      text: 'Some AI tools leave no trace. Heavy compression, shrinking, or redrawing with another AI can also erase the clues.',
    },
    note2: {
      title: 'The original file<br />gives the best answer.',
      text: 'Screenshots and images from social media lose their records, and the pixel clues get weaker. Use the original file whenever you can.',
    },
    note3: {
      title: 'We would rather miss an AI image<br />than accuse a photo.',
      text: 'A clue only counts once it passes a bar we tested on thousands of real photos. The price is that some AI images slip through.',
    },
    aside:
      'The watermark Google and OpenAI embed (SynthID) can only be read by their own tools. Before an important decision, check with <a href="https://synthid.com/" target="_blank" rel="noopener noreferrer">SynthID Detector</a> as well.',
  },

  faq: {
    title: 'Questions',
    q1: {
      q: 'Is my image sent anywhere?',
      a: 'No. Everything is checked inside your browser. The one exception is “Send to OpenAI and check”, which sends the image to OpenAI using your own API key.',
    },
    q2: {
      q: 'Which images can I check?',
      a: 'Anything your browser can display: PNG, JPEG, WebP, AVIF, GIF and more. Original files that have not been re-saved give the most accurate result.',
    },
    q3: {
      q: 'What is the difference between “Made with” and “Possibly”?',
      a: 'The strength of the clues. We say “Made with” when the file carries a record of how it was made, or when a pattern matches far more strongly than chance allows. Weaker matches are shown as “Probably” or “Possibly”.',
    },
    q4: {
      q: 'What does “Look closer” do?',
      a: 'When the normal check finds nothing, it takes more time and checks again, assuming the image may have been rotated, distorted, or pasted into another picture. It takes between 30 and 90 seconds.',
    },
    q5: {
      q: 'What if the result looks wrong?',
      a: 'Open “Clues found” to see what was detected. This tool looks for the traces AI images leave behind. For a final answer, use the official tools as well.',
    },
  },

  foot: {
    top: 'Back to top',
    privacy: 'Every image is checked inside your browser.',
    fonts: 'Typefaces: Zen Maru Gothic, Nunito (SIL Open Font License)',
  },

  report: {
    again: 'Check another image',
    busy: 'Checking',
    busySteps: [
      'Reading the file records',
      'Looking at the pixel patterns',
      'Checking for crops and resizing',
      'Putting the result together',
    ],
    failure: 'This image could not be checked ({reason}).',
    unknownError: 'unknown reason',
    imageAlt: 'The image that was checked',
    busyAlt: 'The image being checked',
    kicker: 'Result',
    source: 'Made with',
    sourceNone: 'Unknown',
    synthid: 'SynthID watermark',
    synthidAbout: 'About SynthID',
    synthidNote:
      'SynthID is an invisible watermark that Google and OpenAI embed in AI images. The watermark itself can only be read by their official tools.',
    meter: 'Strength of the clues',
    meterNote: 'Strength of the clues (not the probability that it is AI)',
    findings: 'Clues found',
    count: '{n}',
    findingsEmpty: 'No watermark and no record of how the image was made.',
    findingsExtra: 'Other things we checked ({n})',
    more: 'Details',
    detailNote: 'Technical details are available in Japanese only.',
    rawData: 'Records stored in the file ({n})',
    spectrum: 'Distribution of fine detail by frequency',
    mapCaption: 'The outlined area carries a pattern found in AI images.',
    pixelNote: 'The picture could not be decoded, so only the file records were checked.',
    keyNote:
      'Some of the detection data could not be loaded, so Google and OpenAI images may be missed. Please reload the page.',
    seconds: '{n} s',
  },

  verdict: {
    reworked: 'Made with {first}, then edited with {last}',
    made: 'Made with {maker}',
    madeUnnamed: 'Made by AI',
    likely: 'Probably made with {maker}',
    likelyUnnamed: 'Probably made by AI',
    part: 'Part of this image was made with {maker}',
    partUnnamed: 'Part of this image was made by AI',
    edited: 'Edited with AI',
    possible: 'Possibly made by AI',
    camera: 'No trace of AI found',
    weak: 'No reliable trace found',
    none: 'No trace of AI found',
  },

  summary: {
    reworked:
      'We found the pattern left by {first} and the pattern left by {last}. The image was most likely made with {first} and then edited with {last}.',
    made: 'File records, a watermark or a pattern in the pixels confirm that this image was made by AI.',
    likely: 'We found a clear clue that AI images have in common.',
    part: 'Part of the image carries a pattern found in AI images. It may be a collage that includes an AI image, or editing may have erased the clues elsewhere. The whole image is not necessarily AI.',
    edited:
      'The file records say part of the image was edited with AI. The whole image is not necessarily AI.',
    possible: 'Some clues resemble an AI image, but they are not strong enough to be sure.',
    camera:
      'The file records say it was taken with a camera, and we found no sign of AI. Keep in mind that records can be rewritten.',
    weak: 'We found nothing we can rely on. That does not prove it is a photo.',
    none: 'No watermark, no record and no pixel pattern. Re-saving or taking a screenshot erases these clues, so this does not prove it is a photo.',
    statistical: 'There is a faint sign, but it also appears in a few percent of real photos.',
    named: 'The file name follows an AI service’s naming, but names are easy to change.',
    processed: 'The image looks heavily processed, which may have erased the clues.',
  },

  synthid: {
    provenance: 'Present (recorded)',
    inferred: 'Probably present',
    absent: 'Probably absent',
    unknown: 'Unknown',
    official: 'Needs an official tool to confirm',
  },

  strength: {
    definitive: 'Certain',
    strong: 'Strong',
    moderate: 'Medium',
    weak: 'Weak',
    info: 'For reference',
    real: 'Points to a photo',
  },

  names: {
    ai: 'AI',
    family: 'a {name} model',
    other: 'another AI service',
    local: 'local',
    decoder: 'decoder',
    standard: 'default ',
    etc: ' and more',
    separator: ', ',
  },

  evidence: {
    recordAi: {
      headline: 'The file records say “generated by AI”',
      note: 'This comes from the creation record attached to the file (such as Content Credentials).',
    },
    recordEdit: {
      headline: 'The file records say “edited with AI”',
      note: 'This comes from the creation record attached to the file (such as Content Credentials).',
    },
    recordCamera: {
      headline: 'The file records say it was taken with a camera',
      note: 'Written by the device that took the picture.',
    },
    recordWatermark: {
      headline: 'The file records say a watermark was added',
      note: 'The creation record mentions an invisible watermark.',
    },
    record: {
      headline: 'The file has a creation record (Content Credentials)',
      note: 'It shows who made the image, and with which tool.',
    },
    generator: {
      headline: 'The settings of the app that made the image are still in the file',
      note: 'Written by {maker}.',
    },
    label: {
      headline: 'The file is labelled “AI-generated”',
      note: 'A label written into the file by the service.',
    },
    credit: {
      headline: 'The credit field names an AI service',
      note: 'Author information written into the file.',
    },
    software: {
      headline: 'The file names the software that made it',
      note: 'Written into the file. It can be rewritten.',
    },
    cameraInfo: {
      headline: 'The file contains camera information',
      note: 'The camera model and settings. It can be rewritten.',
    },
    deepNone: {
      headline: 'A closer look found no matching pattern either',
      note: 'We checked again, allowing for rotation, distortion and pasting.',
    },
    none: {
      headline: 'No match with the known patterns',
      note: 'We compared the image with the patterns left by Google and OpenAI.',
    },
    hint: {
      headline: 'A faint pattern resembling {maker}',
      note: 'Too weak to count. On its own it does not mean the image is AI.',
    },
    part: {
      headline: 'Part of the image was made with {maker}',
      note: 'The pattern matched in a tiled or pasted area.',
    },
    pattern: {
      headline: 'We found the invisible pattern left by {maker}',
      note: 'It sits in the same place every time, whatever the picture shows.',
    },
    tile: {
      headline: 'We found the fine texture left by {maker}',
      note: 'A very faint, regular texture left when the image is rendered.',
    },
    geminiLogo: {
      headline: 'The Gemini logo (a star in the corner) is visible',
      note: 'The Gemini app places it in the corner of the image.',
    },
    dalleMark: {
      headline: 'The DALL·E mark (a colour bar) is visible',
      note: 'DALL·E 2 used to place it in the corner of the image.',
    },
    filename: {
      headline: 'The file name follows the naming used by {maker}',
      note: 'Names are easy to change, so this is a weak clue.',
    },
    size: {
      headline: 'The size is one AI tools often use',
      note: 'Photos can have the same size. For reference only.',
    },
    lattice: {
      headline: 'There is a fine, regular pattern',
      note: 'Upscaling and print screens produce it too. For reference only.',
    },
    watermark: {
      headline: 'We found a watermark from {maker}',
      note: 'An invisible mark embedded in the image.',
    },
    metadata: {
      headline: 'The file records say it was made with AI',
      note: '',
    },
    other: {
      headline: 'Other information',
      note: '',
    },
  },

  deep: {
    title: 'A closer look',
    about:
      'Takes more time and checks again, assuming the image may have been rotated, distorted, or pasted into another picture. It takes between 30 and 90 seconds.',
    start: 'Look closer',
    stop: 'Stop',
    auto: 'Look closer automatically when nothing is found',
    preparing: 'Getting ready',
    stopped: 'Stopped.',
    failed: 'The check could not be finished. Please try again.',
    found: 'We found a clue and updated the result above ({n} s).',
    notFound: 'A closer look found nothing either ({n} s).',
    stages: {
      tilt: 'Checking for a large rotation',
      panels: 'Checking for images placed side by side',
      embedded: 'Checking for a small pasted image',
      warp: 'Undoing distortion and checking',
      turn: 'Trying other orientations and rotations',
      carrier: 'Checking the tilt of the pattern',
      crops: 'Trying other orientations and crops',
    },
  },

  official: {
    title: 'Check with the official tools',
    about:
      'The watermark Google and OpenAI embed (SynthID) can only be read by their own tools. Before an important decision, check there as well.',
    synthid: 'Open SynthID Detector',
    credentials: 'Verify the creation record',
    apiSummary: 'If you have an OpenAI API key',
    apiAbout:
      'Sends the image to OpenAI’s official API and checks for OpenAI’s watermark and creation record. Running it uploads this image to OpenAI. The key is forgotten when you close this tab.',
    keyLabel: 'OpenAI API key',
    send: 'Send to OpenAI and check',
    asking: 'Asking OpenAI…',
    failed: 'The check failed.',
    detected: 'found',
    notDetected: 'not found',
    record: 'Creation record (C2PA)',
    generated: 'generated {date}',
    empty: 'No result was returned.',
    errors: {
      auth: 'The API key is wrong, or it is not allowed to use this feature.',
      rate: 'The usage limit was reached. Please wait a little and try again.',
      network: 'Could not reach OpenAI. Please check your connection.',
      http: 'OpenAI returned an error.',
      format: 'The reply from OpenAI could not be read.',
    },
  },

  forensics: {
    title: 'Feature analysis (for reference)',
    about:
      'Measures geometry, frequency, noise and other features, and combines them against measurements of real photos and AI images. This is for reference only and does not change the result above.',
    running: 'Analysing features',
    failed: 'The feature analysis could not be finished.',
    gauge: 'Resemblance to AI images',
    accuracy:
      'On the validation images ({photos} photos, {synthetic} AI images), {photoHits} photos and {syntheticHits} AI images leaned the right way, {photoErrors} photos and {syntheticErrors} AI images the wrong way, and the rest could not be determined. Recent smartphone photos have not been tested.',
    heatmap: 'Show areas that differ from their surroundings',
    lines: 'Show detected lines',
    models:
      'Also use trained models (about 50 MB is loaded the first time; your image is not uploaded)',
    traces: 'Camera traces',
    state: {
      synthetic: 'The statistics resemble an AI image',
      camera: 'The statistics resemble a camera photo',
      undetermined: 'Cannot be determined',
    },
    doubt: {
      small: 'The image is too small to measure the features reliably.',
      flat: 'There are too few flat or detailed areas to measure.',
      mixed: 'Photo-like and AI-like features are mixed.',
      conflict: 'Camera traces are present, so the AI-like result is not adopted.',
    },
    lean: {
      synthetic: 'AI-like',
      camera: 'Photo-like',
      trace: 'Camera trace',
    },
    groups: {
      geometry: {
        name: 'Geometry',
        about: 'Detects straight lines and checks vanishing points and perspective.',
        empty: 'Not applicable: too few straight lines.',
      },
      light: {
        name: 'Light and reflections',
        about: 'Checks whether a reflection on water or a floor agrees with the scene.',
        empty: 'Not applicable: no reflection was found.',
      },
      frequency: {
        name: 'Frequency',
        about: 'Looks at the statistics of fine detail with FFT, DCT and wavelets.',
        empty: 'Not applicable: the image is too small.',
      },
      sensor: {
        name: 'Sensor noise',
        about: 'Looks for traces of the sensor, the lens and in-camera processing.',
        empty: 'Not applicable: too few flat areas.',
      },
      reconstruction: {
        name: 'Reconstruction error',
        about: 'Measures the information lost by prediction and by shrinking and restoring.',
        empty: 'Not applicable: the image is too small.',
      },
      local: {
        name: 'Local regions',
        about: 'Checks block by block and marks areas that differ from their surroundings.',
        empty: 'Not applicable: too few detailed blocks.',
      },
      statistics: {
        name: 'Statistical features',
        about:
          'Puts about 600 statistics of frequency, neighbouring pixels and colour through a formula tuned on real photos and AI images.',
        empty: 'Not applicable.',
      },
      learned: {
        name: 'Trained-model analysis',
        about:
          'Uses small trained models (DINOv2-small, TAESD) to measure feature stability and reconstruction error.',
        empty: 'Runs when “Also use trained models” is selected.',
      },
    },
    measures: {
      spectrumSlope: { name: 'Spectrum slope', about: 'How quickly finer detail gets weaker.' },
      spectrumTail: {
        name: 'High-frequency excess',
        about: 'Whether the finest detail is above or below what the slope predicts.',
      },
      spectrumPeak: {
        name: 'Periodic peak',
        about: 'A frequency that stands out. Upscaling and generator grids produce it.',
      },
      spectrumAnisotropy: {
        name: 'Directional bias',
        about: 'How much fine detail differs between axis-aligned and diagonal directions.',
      },
      dctKurtosis: {
        name: 'DCT coefficient distribution',
        about: 'Tail weight of the frequency components of 8×8 blocks.',
      },
      waveletKurtosis: {
        name: 'Wavelet coefficient distribution',
        about: 'Tail weight of local fine detail.',
      },
      waveletScale: {
        name: 'Detail scale ratio',
        about: 'Energy of the finest level relative to the next one.',
      },
      waveletParent: {
        name: 'Cross-scale coupling',
        about: 'How closely fine detail follows coarser edges.',
      },
      autocorrPeak: {
        name: 'Autocorrelation peak',
        about: 'How strongly the noise repeats at a fixed spacing.',
      },
      gradientKurtosis: {
        name: 'Gradient distribution',
        about: 'Tail weight of brightness changes.',
      },
      edgeSharpness: {
        name: 'Edge sharpness',
        about: 'How often strong edges rise within one or two pixels.',
      },
      noiseLevel: {
        name: 'Noise level',
        about: 'Size of the noise left in flat areas (logarithmic).',
      },
      noiseUniformity: {
        name: 'Noise unevenness',
        about: 'How much the noise level varies from place to place.',
      },
      noiseSlope: {
        name: 'Noise versus brightness',
        about: 'On a sensor, brighter areas carry more noise (rank correlation).',
      },
      noiseKurtosis: { name: 'Noise distribution', about: 'Tail weight of the noise.' },
      noiseCorrelation: {
        name: 'Neighbouring noise correlation',
        about: 'Coupling between adjacent pixels caused by interpolation and processing.',
      },
      cfaTrace: {
        name: 'Two-pixel checkerboard',
        about:
          'Regularity left by colour-filter (CFA) interpolation. Some generators show it too, so it is for reference only.',
      },
      aberration: {
        name: 'Lateral chromatic aberration',
        about: 'Whether the red–blue shift grows steadily from the centre outwards (t value).',
      },
      codingCost: {
        name: 'Predictive coding cost',
        about: 'Information per pixel when each pixel is predicted from its neighbours.',
      },
      codingScale: {
        name: 'Coding cost across scales',
        about: 'Difference in information between full and half resolution.',
      },
      resampleError: {
        name: 'Reconstruction error',
        about: 'Share of detail lost by halving and restoring the image (logarithmic).',
      },
      vanishingSupport: {
        name: 'Lines explained by vanishing points',
        about: 'Share of detected lines that head for up to three vanishing points.',
      },
      vanishingResidual: {
        name: 'Deviation from vanishing points',
        about: 'Average angle by which lines miss their vanishing point.',
      },
      perspectiveConflict: {
        name: 'Perspective disagreement',
        about: 'Difference between the vanishing directions found in each half of the image.',
      },
      cameraConsistency: {
        name: 'Camera consistency',
        about:
          'Disagreement between focal lengths derived from three vanishing points (0 is consistent).',
      },
      mirrorStrength: {
        name: 'Mirror agreement',
        about: 'How well the image matches itself when folded on a horizontal axis.',
      },
      mirrorShift: {
        name: 'Mirror offset',
        about: 'Sideways offset between a reflection and the scene (share of the width).',
      },
      localOutliers: {
        name: 'Blocks that differ',
        about:
          'Share of blocks whose detail differs strongly from the rest. Focus differences cause it too.',
      },
      statisticsProbe: {
        name: 'Classification by statistics',
        about:
          'A classification of the frequency profile, differences between neighbouring pixels, DCT coefficients and colour statistics. Larger means more AI-like.',
      },
      rigidStability: {
        name: 'Feature stability (RIGID)',
        about:
          'How little the patch features of a vision model change when slight noise is added (mean cosine similarity).',
      },
      featureProbe: {
        name: 'Classification in feature space (UnivFD-style)',
        about:
          'Output of a small classifier on the features of a vision model. Larger means more AI-like.',
      },
      autoencoderError: {
        name: 'Autoencoder reconstruction error (AEROBLADE-style)',
        about:
          'Error after compressing and restoring the image with a small latent-diffusion autoencoder (logarithmic).',
      },
      autoencoderSimilarity: {
        name: 'Feature similarity after reconstruction (AEROBLADE-style)',
        about:
          'Similarity, in the features of a vision model, between the image and its autoencoder reconstruction. Higher means it is reproduced better.',
      },
      cornealMismatch: {
        name: 'Mismatch of eye reflections',
        about:
          'Difference between the positions of the light reflections in the two eyes (share of the distance between the eyes). Measured only for faces, with trained models enabled.',
      },
    },
  },
};
