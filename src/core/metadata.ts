import { truncate } from './bytes';
import type { Container } from './containers';
import type { ExifInfo } from './exif';
import type { Evidence, TextEntry } from './types';

const AI_SOFTWARE =
  /midjourney|dall[\s·.-]?e|openai|chatgpt|stable.?diffusion|stability|novelai|firefly|imagen|gemini|google ai|black forest|flux|ideogram|leonardo|recraft|seedream|titan image|nova canvas|image playground|galaxy ai|hunyuan|tongyi|magic media|freepik|krea|grok|runway|comfyui|automatic1111|invokeai|fooocus|draw things|niji|bing image creator|microsoft designer|adobe express \(ai\)|ai[- ]generated/i;

function xmpAttr(xmp: string, name: string): string | undefined {
  const re = new RegExp(
    `${name}\\s*=\\s*"([^"]*)"|<${name}[^>]*>\\s*(?:<rdf:(?:Alt|Seq|Bag)>\\s*<rdf:li[^>]*>)?([^<]*)`,
    'i',
  );
  const m = re.exec(xmp);
  return (m?.[1] ?? m?.[2])?.trim() || undefined;
}

export function collectMetadata(c: Container, exif: ExifInfo | undefined): TextEntry[] {
  const out: TextEntry[] = [...c.texts];
  if (exif) {
    const add = (key: string, v?: string) => v && out.push({ source: 'EXIF', key, value: v });
    add('Make', exif.make);
    add('Model', exif.model);
    add('LensModel', exif.lensModel);
    add('Software', exif.software);
    add('Artist', exif.artist);
    add('ImageDescription', exif.imageDescription);
    add('UserComment', exif.userComment);
    add('DateTimeOriginal', exif.dateTimeOriginal);
  }

  for (const text of [
    ...c.xmp,
    ...c.texts.map((t) => `${t.key}=${t.value}`),
    exif?.userComment ?? '',
    exif?.imageDescription ?? '',
  ]) {
    const m = /AIGC(?:&quot;|["'])?\s*(?:[:=]|>)\s*(?:&quot;|["'])?(\{[^}]*Label[^}]*\})/i.exec(
      text,
    );
    if (m) {
      out.push({ source: 'AIGC 標識', key: 'AIGC', value: m[1].replace(/&quot;/g, '"') });
      break;
    }
  }
  for (const x of c.xmp) {
    for (const name of [
      'Iptc4xmpExt:DigitalSourceType',
      'photoshop:Credit',
      'xmp:CreatorTool',
      'dc:description',
      'dc:creator',
      'xmpMM:DigitalImageGUID',
      'tiff:Software',
    ]) {
      const v = xmpAttr(x, name);
      if (v) out.push({ source: 'XMP', key: name, value: v });
    }
  }
  return out;
}

export function metadataEvidence(entries: TextEntry[], exif: ExifInfo | undefined): Evidence[] {
  const ev: Evidence[] = [];
  const get = (key: string) =>
    entries.find((e) => e.key.toLowerCase() === key.toLowerCase())?.value;
  const push = (
    id: string,
    title: string,
    detail: string,
    raw?: string,
    strength: Evidence['strength'] = 'definitive',
    direction: Evidence['direction'] = 'ai',
  ) => ev.push({ id, category: 'metadata', title, detail, strength, direction, raw });

  const params = get('parameters');
  const userComment = get('UserComment');
  const a1111 = [params, userComment].find(
    (v) => v && /Steps:\s*\d+/.test(v) && /(Sampler|CFG scale|Seed):/i.test(v),
  );
  if (a1111) {
    push(
      'meta-a1111',
      '生成パラメータ (Stable Diffusion WebUI 形式)',
      'AUTOMATIC1111 / Forge 系 WebUI が書き込むプロンプト・Steps・Sampler・Seed が埋め込まれています。',
      a1111,
    );
  } else if (params && /^\s*\{/.test(params) && /"(prompt|base_model|sampler)"/.test(params)) {
    push(
      'meta-fooocus',
      '生成パラメータ (Fooocus 形式)',
      'Fooocus 形式の JSON 生成パラメータが埋め込まれています。',
      params,
    );
  }
  const prompt = get('prompt');
  const workflow = get('workflow');
  if ((prompt && /"class_type"/.test(prompt)) || (workflow && /"nodes"/.test(workflow))) {
    push(
      'meta-comfy',
      'ComfyUI ワークフロー',
      'ComfyUI のノードグラフ (prompt / workflow) が埋め込まれています。',
      prompt ?? workflow,
    );
  }
  if (get('Software') === 'NovelAI' || /NovelAI/i.test(get('Source') ?? '')) {
    push(
      'meta-novelai',
      'NovelAI のメタデータ',
      `Software/Source に NovelAI が記録されています (${get('Source') ?? 'NovelAI'})。`,
      get('Comment') ?? get('Description'),
    );
  }
  const invoke =
    get('invokeai_metadata') ?? get('sd-metadata') ?? get('invokeai_graph') ?? get('Dream');
  if (invoke)
    push(
      'meta-invoke',
      'InvokeAI のメタデータ',
      'InvokeAI が書き込む生成メタデータが埋め込まれています。',
      invoke,
    );

  const desc = [get('Description'), get('dc:description'), get('ImageDescription')].find(
    (v) => v && /Job ID:\s*[0-9a-f-]{36}/i.test(v),
  );
  if (
    desc ||
    /midjourney/i.test(get('Author') ?? '') ||
    /midjourney/i.test(get('dc:creator') ?? '')
  ) {
    push(
      'meta-mj',
      'Midjourney のメタデータ',
      'Midjourney が書き込む Job ID / Author が見つかりました。',
      desc,
    );
  }

  const dst = get('Iptc4xmpExt:DigitalSourceType');
  if (dst && /compositeWithTrainedAlgorithmicMedia/i.test(dst)) {
    push(
      'meta-dst-composite',
      'IPTC: AI 生成要素を含む合成',
      `DigitalSourceType = ${dst}`,
      undefined,
      'strong',
      'ai-edit',
    );
  } else if (dst && /trainedAlgorithmicMedia|algorithmicMedia/i.test(dst)) {
    push(
      'meta-dst',
      'IPTC: 「AI が生成したメディア」と明記',
      `XMP の DigitalSourceType = ${dst}。Google・OpenAI・Meta などが AI 生成画像に付与する標準ラベルです。`,
    );
  } else if (dst && /digitalCapture/i.test(dst)) {
    push(
      'meta-dst-capture',
      'IPTC: カメラで撮影と記録',
      `DigitalSourceType = ${dst}`,
      undefined,
      'weak',
      'real',
    );
  }
  const credit = get('photoshop:Credit');
  if (credit && /made with .*ai|google ai|ai[- ]generated|imagen|dall|openai/i.test(credit)) {
    push(
      'meta-credit',
      `IPTC Credit: "${truncate(credit, 60)}"`,
      'Credit 欄に AI 生成を示す表記があります (Google の Gemini / Imagen は "Made with Google AI" を付与します)。',
      undefined,
      'strong',
    );
  } else if (credit && /edited with .*ai/i.test(credit)) {
    push(
      'meta-credit-edit',
      `IPTC Credit: "${truncate(credit, 60)}"`,
      'Credit 欄に AI 編集を示す表記があります。',
      undefined,
      'strong',
      'ai-edit',
    );
  }

  const aigc = get('AIGC');
  if (aigc) {
    const label = /Label["']?\s*:\s*["']?(\d)/i.exec(aigc)?.[1];
    const producer = /ContentProducer["']?\s*:\s*["']?([^"',}]+)/i.exec(aigc)?.[1];
    const kind =
      label === '1'
        ? 'AI 生成'
        : label === '2'
          ? 'AI 生成の可能性あり'
          : label === '3'
            ? 'AI 生成の疑い'
            : '不明';
    push(
      'meta-aigc',
      `AIGC 標識 (中国 GB 45438-2025): ${kind}`,
      `中国の AI 生成コンテンツ標識制度が義務づける暗黙ラベルがメタデータにあります${producer ? ` (生成サービスコード: ${producer})` : ''}。`,
      aigc,
      label === '1' ? 'definitive' : 'strong',
    );
  }

  if (get('Software') === 'Picasa' || get('xmp:CreatorTool') === 'Picasa') {
    push(
      'meta-google-served',
      'Google のサーバーを経由した画像 (Software = Picasa)',
      'Google の画像配信基盤 (Gemini アプリ・Google フォトなど) から保存した画像に付く値です。AI 生成の根拠にはなりませんが、Gemini 由来なら Gemini アプリで SynthID を確認できます。',
      undefined,
      'info',
      'neutral',
    );
  }

  const soft = [
    get('Software'),
    get('xmp:CreatorTool'),
    get('tiff:Software'),
    get('Make'),
    get('Artist'),
  ].filter((v): v is string => !!v);
  const hit = soft.find((s) => AI_SOFTWARE.test(s));
  if (hit && !ev.some((e) => e.direction === 'ai' && e.strength === 'definitive')) {
    push(
      'meta-software',
      `作成ソフトウェア: ${truncate(hit, 60)}`,
      'Software / CreatorTool 欄に画像生成 AI の名前が記録されています。',
      undefined,
      'strong',
    );
  }

  if (exif?.make && exif.model && exif.hasExposure && !AI_SOFTWARE.test(exif.make)) {
    push(
      'meta-camera',
      `カメラの撮影情報あり: ${truncate(`${exif.make} ${exif.model}`, 60)}`,
      'メーカー・機種・露出情報を含む EXIF があります。実写の傍証ですが、EXIF は容易に偽装・コピーできます。',
      undefined,
      'weak',
      'real',
    );
  }
  return ev;
}
