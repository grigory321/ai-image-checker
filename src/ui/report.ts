import type { AnalysisResult, Evidence } from '../core/types';
import type { WorkerResponse } from '../worker';
import { currentLang, fill, localName, t } from '../i18n';
import { formatBytes, formatSeconds, h } from './dom';
import { officialPanel } from './official';
import { plainEvidence, plainVerdict, strengthLabel, synthIdLabel, toneOf } from './plain';

const TICKS = 48;
const RAW_LIMIT = 6000;

export interface ReportView {
  deepSlot: HTMLElement;
  forensicSlot: HTMLElement;
  update(result: AnalysisResult): void;
}

interface ReportInput {
  file: Blob;
  name: string;
  response: WorkerResponse;
  onAgain(): void;
}

let shown: { file: Blob; url: string } | undefined;
let busyTimer: number | undefined;

export function preview(file: Blob): string {
  if (shown?.file === file) return shown.url;
  if (shown) URL.revokeObjectURL(shown.url);

  shown = { file, url: URL.createObjectURL(file) };

  return shown.url;
}

function stopBusy(): void {
  window.clearInterval(busyTimer);
  busyTimer = undefined;
}

function sheetHead(facts: string, onAgain?: () => void): HTMLElement {
  const again = h('button', { class: 'button', type: 'button' }, t.report.again);
  if (onAgain) again.addEventListener('click', onAgain);

  return h(
    'header',
    { class: 'sheet__head' },
    h('p', { class: 'sheet__facts' }, facts),
    onAgain && again,
  );
}

function localMap(result: AnalysisResult): HTMLElement | undefined {
  const map = result.localMap;
  if (!map || !result.width || !result.height) return undefined;

  const hits = map.flags.filter(Boolean).length;
  if (hits === 0 || hits >= map.flags.length * 0.9) return undefined;

  const box = h('div', { class: 'specimen__map', 'aria-hidden': 'true' });
  const cell = { w: (map.block * 100) / result.width, h: (map.block * 100) / result.height };

  map.flags.forEach((on, index) => {
    if (!on) return;

    const left = (index % map.cols) * cell.w;
    const top = Math.floor(index / map.cols) * cell.h;
    const style = `left:${left}%;top:${top}%;width:${cell.w}%;height:${cell.h}%`;
    box.append(h('span', { style }));
  });

  return box;
}

function specimen(url: string, caption: string, overlay?: HTMLElement): HTMLElement {
  return h(
    'figure',
    { class: 'specimen' },
    h('div', { class: 'specimen__frame' }, h('img', { src: url, alt: t.report.imageAlt }), overlay),
    h('figcaption', {}, caption),
  );
}

function meter(score: number): HTMLElement {
  const on = Math.round((score / 100) * TICKS);
  const bar = h('div', {
    class: 'meter',
    role: 'meter',
    'aria-valuemin': '0',
    'aria-valuemax': '100',
    'aria-valuenow': String(score),
    'aria-label': t.report.meter,
  });

  for (let i = 0; i < TICKS; i++) {
    bar.append(h('i', { class: i < on ? 'is-on' : '', style: `--i:${i}` }));
  }

  return bar;
}

function verdict(response: WorkerResponse): HTMLElement {
  const result = response.result!;
  const { verdict: v, synthid } = result;
  const plain = plainVerdict(v);
  const source = v.source?.split(' / ').map(localName).join(' / ');

  return h(
    'div',
    { class: `verdict verdict--${toneOf(v)}` },
    h('p', { class: 'verdict__kicker' }, t.report.kicker),
    h('h2', { class: 'verdict__label' }, plain.headline),
    h('p', { class: 'verdict__summary' }, plain.note),
    response.pixelNote && h('p', { class: 'verdict__summary' }, t.report.pixelNote),
    response.keyNote && h('p', { class: 'verdict__summary' }, t.report.keyNote),
    h(
      'dl',
      { class: 'verdict__facts' },
      h('div', {}, h('dt', {}, t.report.source), h('dd', {}, source ?? t.report.sourceNone)),
      h('div', {}, h('dt', {}, t.report.synthid), h('dd', {}, synthIdLabel(synthid))),
    ),
    h(
      'details',
      { class: 'more' },
      h('summary', {}, t.report.synthidAbout),
      h(
        'div',
        { class: 'more__body' },
        h('p', {}, t.report.synthidNote),
        currentLang() === 'ja' && h('p', {}, synthid.note),
      ),
    ),
    meter(v.score),
    h(
      'p',
      { class: 'meter__note' },
      h('span', {}, t.report.meterNote),
      h('b', {}, `${v.score} / 100`),
    ),
  );
}

function finding(e: Evidence): HTMLElement {
  const plain = plainEvidence(e);
  const tone = e.direction === 'neutral' || e.direction === 'real' ? 'info' : e.strength;
  const raw = e.raw && e.raw.length > RAW_LIMIT ? `${e.raw.slice(0, RAW_LIMIT)}\n…` : e.raw;

  return h(
    'li',
    { class: `finding finding--${tone}` },
    h(
      'div',
      { class: 'finding__body' },
      h('h4', { class: 'finding__headline' }, plain.headline),
      plain.note && h('p', { class: 'finding__note' }, plain.note),
      h(
        'details',
        { class: 'more' },
        h('summary', {}, t.report.more),
        h(
          'div',
          { class: 'more__body', lang: 'ja' },
          t.report.detailNote &&
            h('p', { class: 'more__note', lang: currentLang() }, t.report.detailNote),
          h('strong', {}, e.title),
          h('p', {}, e.detail),
          raw && h('pre', {}, raw),
        ),
      ),
    ),
    h('span', { class: 'finding__tag' }, strengthLabel(e)),
  );
}

function findings(result: AnalysisResult): HTMLElement {
  const main = result.evidence.filter((e) => e.direction !== 'neutral' || e.strength !== 'info');
  const extra = result.evidence.filter((e) => !main.includes(e));

  return h(
    'div',
    { class: 'findings' },
    h(
      'h3',
      { class: 'findings__title' },
      t.report.findings,
      h('span', {}, fill(t.report.count, { n: main.length })),
    ),
    main.length
      ? h('ol', { class: 'findings__list' }, ...main.map(finding))
      : h('p', { class: 'findings__empty' }, t.report.findingsEmpty),
    extra.length > 0 &&
      h(
        'details',
        { class: 'findings__extra' },
        h('summary', {}, fill(t.report.findingsExtra, { n: extra.length })),
        h('ol', { class: 'findings__list' }, ...extra.map(finding)),
      ),
  );
}

function spectrum(result: AnalysisResult): HTMLElement | undefined {
  if (!result.spectrum) return undefined;

  const { size, gray } = result.spectrum;
  const canvas = h('canvas', {
    class: 'spectrum',
    width: String(size),
    height: String(size),
    'aria-label': t.report.spectrum,
  });
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;

  const image = ctx.createImageData(size, size);

  for (let i = 0; i < gray.length; i++) {
    const v = gray[i];
    image.data.set([Math.min(255, v * 1.5), Math.max(0, (v - 110) * 1.4), v * 0.35, 255], i * 4);
  }

  ctx.putImageData(image, 0, 0);

  return canvas;
}

function rawData(result: AnalysisResult): HTMLElement {
  const rows = result.metadata.map((entry) =>
    h(
      'tr',
      {},
      h('th', {}, entry.source),
      h('td', {}, entry.key),
      h('td', {}, entry.value.length > 400 ? `${entry.value.slice(0, 400)}…` : entry.value),
    ),
  );

  return h(
    'details',
    { class: 'rawdata' },
    h('summary', {}, fill(t.report.rawData, { n: result.metadata.length })),
    rows.length > 0 && h('table', { class: 'rawdata__table' }, h('tbody', {}, ...rows)),
    spectrum(result),
  );
}

function facts(name: string, result: AnalysisResult): string {
  const size = result.width && result.height ? `${result.width}×${result.height}` : '';

  return [
    name,
    result.format.toUpperCase(),
    size,
    formatBytes(result.fileSize),
    formatSeconds(result.elapsedMs),
  ]
    .filter(Boolean)
    .join(' · ');
}

function mainArea(url: string, response: WorkerResponse): HTMLElement {
  const result = response.result!;
  const overlay = localMap(result);
  const caption = overlay ? t.report.mapCaption : '';

  return h(
    'div',
    { class: 'sheet__main' },
    specimen(url, caption, overlay),
    verdict(response),
    findings(result),
  );
}

export function renderBusy(root: HTMLElement, file: Blob, name: string): void {
  stopBusy();

  const steps = t.report.busySteps;
  const step = h('p', { class: 'busy__step' }, steps[0]);
  const frame = h(
    'div',
    { class: 'specimen__frame' },
    h('img', { src: preview(file), alt: t.report.busyAlt }),
    h('div', { class: 'specimen__scan', 'aria-hidden': 'true' }),
  );
  let index = 0;

  busyTimer = window.setInterval(() => {
    index = Math.min(index + 1, steps.length - 1);
    step.textContent = steps[index];
  }, 2600);

  root.hidden = false;
  root.replaceChildren(
    h(
      'div',
      { class: 'sheet' },
      sheetHead(name),
      h(
        'div',
        { class: 'busy' },
        h('figure', { class: 'specimen' }, frame),
        h('div', { class: 'busy__text' }, h('p', { class: 'busy__title' }, t.report.busy), step),
      ),
    ),
  );
}

export function renderFailure(root: HTMLElement, message: string, onAgain: () => void): void {
  stopBusy();

  root.hidden = false;
  root.replaceChildren(
    h(
      'div',
      { class: 'sheet' },
      sheetHead('', onAgain),
      h('p', { class: 'failure' }, fill(t.report.failure, { reason: message })),
    ),
  );
}

export function renderReport(root: HTMLElement, input: ReportInput): ReportView {
  stopBusy();

  const { file, name, response, onAgain } = input;
  const result = response.result!;
  const url = preview(file);
  const deepSlot = h('section', { class: 'panel', hidden: '' });
  const forensicSlot = h('section', { class: 'panel', hidden: '' });
  let main = mainArea(url, response);

  root.hidden = false;
  root.replaceChildren(
    h(
      'div',
      { class: 'sheet' },
      sheetHead(facts(name, result), onAgain),
      main,
      deepSlot,
      forensicSlot,
      officialPanel(file, name),
      rawData(result),
    ),
  );

  return {
    deepSlot,
    forensicSlot,
    update(next: AnalysisResult): void {
      const fresh = mainArea(url, { ...response, result: next });
      main.replaceWith(fresh);
      main = fresh;
    },
  };
}
