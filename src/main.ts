import './styles/tokens.css';
import './styles/base.css';
import './styles/hero.css';
import './styles/report.css';
import './styles/sections.css';

import { Analyzer } from './analysis';
import { finalizeAnalysis, wantsDeep } from './core/analyze';
import { KNOWN_WATERMARKS, encodeDwtDct } from './core/dwtdct';
import type { AnalysisResult } from './core/types';
import { LANGS, type Lang, applyStatic, onLangChange, setLang, t } from './i18n';
import { type DeepPanel, createDeep } from './ui/deep';
import { type ForensicPanel, createForensics } from './ui/forensics';
import { renderBusy, renderFailure, renderReport } from './ui/report';
import type { WorkerResponse } from './worker';

type Shown =
  | { kind: 'busy'; file: Blob; name: string }
  | { kind: 'failure'; message?: string }
  | {
      kind: 'report';
      file: Blob;
      name: string;
      response: WorkerResponse;
      result: AnalysisResult;
      deep?: DeepPanel;
      forensics?: ForensicPanel;
    };

document.documentElement.dataset.app = 'ready';
applyStatic();

const drop = document.getElementById('drop') as HTMLElement;
const fileInput = document.getElementById('file') as HTMLInputElement;
const demoButton = document.getElementById('demo') as HTMLButtonElement;
const report = document.getElementById('result') as HTMLElement;

const analyzer = new Analyzer();
let sequence = 0;
let shown: Shown | undefined;

function backToTop(): void {
  drop.scrollIntoView({ behavior: 'smooth', block: 'center' });
  drop.focus({ preventScroll: true });
}

function show(next: Shown): void {
  shown = next;

  if (next.kind === 'busy') {
    renderBusy(report, next.file, next.name);
    return;
  }

  if (next.kind === 'failure') {
    renderFailure(report, next.message ?? t.report.unknownError, backToTop);
    return;
  }

  const { file, name, response, result, deep, forensics } = next;
  const view = renderReport(report, {
    file,
    name,
    response: { ...response, result },
    onAgain: backToTop,
  });

  deep?.attach(view.deepSlot);
  forensics?.attach(view.forensicSlot);
}

function deepFor(id: number, file: Blob, response: WorkerResponse): DeepPanel | undefined {
  const { result, parts } = response;
  if (!result || !parts || response.pixelNote || !wantsDeep(result)) return undefined;

  return createDeep({
    autoByDefault: analyzer.autoDeepByDefault,
    cancel: () => analyzer.cancelDeep(),
    start: async (onStage) => {
      const part = await analyzer.deep(id, file, onStage);
      if (id !== sequence || shown?.kind !== 'report') return false;

      show({ ...shown, result: finalizeAnalysis([...parts, part], result.elapsedMs) });

      return part.chunks.some((chunk) => chunk.evidence.some((e) => e.category === 'watermark'));
    },
  });
}

async function analyze(file: Blob, name: string): Promise<void> {
  const id = ++sequence;

  show({ kind: 'busy', file, name });
  report.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const response = await analyzer.analyze(id, file, name);
  if (id !== sequence) return;

  if (!response.result) {
    show({ kind: 'failure', message: response.error });
    return;
  }

  show({
    kind: 'report',
    file,
    name,
    response,
    result: response.result,
    deep: deepFor(id, file, response),
    forensics: response.pixelNote
      ? undefined
      : createForensics(file, (useModels) => analyzer.forensics(id, file, useModels)),
  });
}

async function demo(): Promise<void> {
  const size = 768;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const gradient = ctx.createLinearGradient(0, 0, size, size);
  gradient.addColorStop(0, '#1b2a6b');
  gradient.addColorStop(0.5, '#c2477f');
  gradient.addColorStop(1, '#f6c667');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = `hsla(${(i * 47) % 360}, 70%, ${35 + ((i * 13) % 40)}%, 0.35)`;
    ctx.beginPath();
    ctx.arc((i * 197) % size, (i * 331) % size, 30 + ((i * 53) % 110), 0, Math.PI * 2);
    ctx.fill();
  }

  const marked = encodeDwtDct(ctx.getImageData(0, 0, size, size), KNOWN_WATERMARKS[0].bits);
  ctx.putImageData(new ImageData(new Uint8ClampedArray(marked.data), size, size), 0, 0);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (blob) void analyze(blob, t.drop.sampleName);
}

function firstImage(files: FileList | undefined | null): File | undefined {
  return [...(files ?? [])].find((file) => file.type.startsWith('image/'));
}

drop.addEventListener('click', (event) => {
  if (event.target !== demoButton) fileInput.click();
});

drop.addEventListener('keydown', (event) => {
  if (event.target !== drop || (event.key !== 'Enter' && event.key !== ' ')) return;

  event.preventDefault();
  fileInput.click();
});

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file) void analyze(file, file.name);

  fileInput.value = '';
});

demoButton.addEventListener('click', () => void demo());

for (const type of ['dragenter', 'dragover'] as const) {
  window.addEventListener(type, (event) => {
    event.preventDefault();
    drop.classList.add('is-over');
  });
}

window.addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) drop.classList.remove('is-over');
});

window.addEventListener('drop', (event) => {
  event.preventDefault();
  drop.classList.remove('is-over');

  const file = event.dataTransfer?.files[0];
  if (file) void analyze(file, file.name);
});

window.addEventListener('paste', (event) => {
  const file = firstImage(event.clipboardData?.files);
  if (file) void analyze(file, file.name || t.drop.pastedName);
});

for (const button of document.querySelectorAll<HTMLElement>('[data-lang]')) {
  button.addEventListener('click', () => {
    const lang = button.dataset.lang as Lang;
    if (LANGS.includes(lang)) setLang(lang);
  });
}

onLangChange(() => {
  if (shown) show(shown);
});

if (location.protocol !== 'file:') {
  if ('requestIdleCallback' in window)
    requestIdleCallback(() => analyzer.warmUp(), { timeout: 3000 });
  else setTimeout(() => analyzer.warmUp(), 1500);
}
