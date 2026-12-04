import {
  type ForensicReport,
  type Group,
  MEASURES,
  type MeasureId,
  type Reading,
  type Unit,
} from '../core/forensics';
import { fill, t } from '../i18n';
import { h } from './dom';
import { preview } from './report';

const GROUPS: Group[] = [
  'geometry',
  'light',
  'frequency',
  'sensor',
  'reconstruction',
  'local',
  'statistics',
  'learned',
];
const MODELS_STORE = 'aic.models';
const LEAN = 0.15;
const HEAT_FLOOR = 96;
const HEAT_CELL = 8;
const LINE_CANVAS = 960;
const FAMILY_COLOURS = ['#ff5d8f', '#2f6bff', '#18a058'];
const OTHER_COLOUR = '#151515';

const FORMATS: Record<Unit, (value: number) => string> = {
  plain: (value) => value.toFixed(2),
  db: (value) => `${value.toFixed(1)} dB`,
  degrees: (value) => `${value.toFixed(1)}°`,
  percent: (value) => `${Math.round(value * 100)}%`,
  bits: (value) => `${value.toFixed(2)} bit`,
};

type State = { kind: 'running' } | { kind: 'done'; report: ForensicReport } | { kind: 'failed' };

export interface ForensicPanel {
  attach(slot: HTMLElement): void;
}

function heatLayer(report: ForensicReport): HTMLCanvasElement | undefined {
  const map = report.heatmap;
  if (!map) return undefined;

  const canvas = h('canvas', {
    class: 'forensic__layer',
    width: String(map.cols * HEAT_CELL),
    height: String(map.rows * HEAT_CELL),
  });
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;

  map.values.forEach((value, index) => {
    if (value < HEAT_FLOOR) return;

    ctx.fillStyle = `rgb(255 93 143 / ${(value / 255) * 0.8})`;
    ctx.fillRect(
      (index % map.cols) * HEAT_CELL,
      Math.floor(index / map.cols) * HEAT_CELL,
      HEAT_CELL,
      HEAT_CELL,
    );
  });

  return canvas;
}

function lineLayer(report: ForensicReport): HTMLCanvasElement | undefined {
  if (report.segments.length === 0) return undefined;

  const width = LINE_CANVAS;
  const height = Math.round((LINE_CANVAS * report.height) / report.width);
  const canvas = h('canvas', {
    class: 'forensic__layer',
    width: String(width),
    height: String(height),
  });
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;

  ctx.lineWidth = 3;

  for (const segment of report.segments) {
    ctx.strokeStyle = FAMILY_COLOURS[segment.family] ?? OTHER_COLOUR;
    ctx.globalAlpha = segment.family < 0 ? 0.35 : 1;
    ctx.beginPath();
    ctx.moveTo(segment.x1 * width, segment.y1 * height);
    ctx.lineTo(segment.x2 * width, segment.y2 * height);
    ctx.stroke();
  }

  return canvas;
}

function toggle(label: string, layer: HTMLElement): HTMLElement {
  const box = h('input', { type: 'checkbox' });

  layer.hidden = true;
  box.addEventListener('change', () => {
    layer.hidden = !box.checked;
  });

  return h('label', { class: 'check' }, box, label);
}

function figure(file: Blob, report: ForensicReport): HTMLElement | undefined {
  const layers = [
    [t.forensics.heatmap, heatLayer(report)],
    [t.forensics.lines, lineLayer(report)],
  ].filter((entry): entry is [string, HTMLCanvasElement] => entry[1] !== undefined);
  if (layers.length === 0) return undefined;

  return h(
    'figure',
    { class: 'forensic__figure' },
    h(
      'div',
      { class: 'forensic__frame' },
      h('img', { src: preview(file), alt: '' }),
      ...layers.map(([, layer]) => layer),
    ),
    h('figcaption', {}, ...layers.map(([label, layer]) => toggle(label, layer))),
  );
}

function leanLabel(reading: Reading, traces: readonly MeasureId[]): string {
  if (traces.includes(reading.id)) return t.forensics.lean.trace;
  if (reading.lean > LEAN) return t.forensics.lean.synthetic;
  if (reading.lean < -LEAN) return t.forensics.lean.camera;

  return '';
}

function row(reading: Reading, traces: readonly MeasureId[]): HTMLElement {
  const text = t.forensics.measures[reading.id];
  const label = leanLabel(reading, traces);
  const tone = traces.includes(reading.id) || reading.lean < 0 ? 'camera' : 'synthetic';

  return h(
    'li',
    { class: 'reading' },
    h('div', {}, h('strong', {}, text.name), h('p', {}, text.about)),
    h('span', { class: 'reading__value' }, FORMATS[MEASURES[reading.id].unit](reading.value)),
    h('span', { class: label ? `reading__lean reading__lean--${tone}` : 'reading__lean' }, label),
  );
}

function group(id: Group, report: ForensicReport): HTMLElement {
  const text = t.forensics.groups[id];
  const readings = report.readings.filter((reading) => MEASURES[reading.id].group === id);

  return h(
    'section',
    { class: 'forensic__group' },
    h('h4', {}, text.name),
    h('p', {}, readings.length ? text.about : text.empty),
    readings.length > 0 &&
      h('ul', { class: 'forensic__readings' }, ...readings.map((r) => row(r, report.cameraTraces))),
  );
}

function summary(report: ForensicReport): HTMLElement {
  const measurable = !report.doubts.includes('small') && !report.doubts.includes('flat');
  const percent = Math.round(report.probability * 100);
  const traces = report.cameraTraces.map((id) => t.forensics.measures[id].name).join('、');

  return h(
    'div',
    { class: `forensic__summary forensic__summary--${report.state}` },
    h('strong', {}, t.forensics.state[report.state]),
    ...report.doubts.map((doubt) => h('p', {}, t.forensics.doubt[doubt])),
    traces && h('p', {}, `${t.forensics.traces}: ${traces}`),
    measurable &&
      h(
        'div',
        { class: 'gauge', role: 'img', 'aria-label': `${t.forensics.gauge} ${percent}%` },
        h('span', { class: 'gauge__bar' }, h('i', { style: `width:${percent}%` })),
        h('span', {}, `${t.forensics.gauge} ${percent}%`),
      ),
    h('p', { class: 'forensic__accuracy' }, fill(t.forensics.accuracy, { ...report.holdout })),
  );
}

function modelsEnabled(): boolean {
  try {
    return localStorage.getItem(MODELS_STORE) === '1';
  } catch {
    return false;
  }
}

export function createForensics(
  file: Blob,
  run: (useModels: boolean) => Promise<ForensicReport>,
): ForensicPanel {
  let slot: HTMLElement | undefined;
  let state: State = { kind: 'running' };
  let runs = 0;

  const start = (useModels: boolean): void => {
    const current = ++runs;

    state = { kind: 'running' };
    render();

    run(useModels).then(
      (report) => {
        if (current !== runs) return;

        state = { kind: 'done', report };
        render();
      },
      () => {
        if (current !== runs) return;

        state = { kind: 'failed' };
        render();
      },
    );
  };

  const modelsToggle = (): HTMLElement => {
    const box = h('input', { type: 'checkbox' });
    box.checked = modelsEnabled();

    box.addEventListener('change', () => {
      try {
        localStorage.setItem(MODELS_STORE, box.checked ? '1' : '0');
      } catch {
        return;
      } finally {
        start(box.checked);
      }
    });

    return h('label', { class: 'check' }, box, t.forensics.models);
  };

  const body = (): (HTMLElement | false | undefined)[] => {
    if (state.kind === 'failed') return [h('p', {}, t.forensics.failed)];

    if (state.kind === 'running') {
      return [
        h(
          'p',
          { class: 'deep__stage' },
          h('span', { class: 'dot', 'aria-hidden': 'true' }),
          h('span', {}, t.forensics.running),
        ),
        h('div', { class: 'deep__bar', 'aria-hidden': 'true' }),
      ];
    }

    const { report } = state;

    return [
      summary(report),
      figure(file, report),
      h(
        'details',
        { class: 'more' },
        h('summary', {}, t.report.more),
        h('div', { class: 'forensic__groups' }, ...GROUPS.map((id) => group(id, report))),
      ),
    ];
  };

  function render(): void {
    if (!slot) return;

    slot.replaceChildren(
      h('h3', { class: 'panel__title' }, t.forensics.title),
      h('div', { class: 'panel__body' }, h('p', {}, t.forensics.about), modelsToggle(), ...body()),
    );
    slot.hidden = false;
  }

  start(modelsEnabled());

  return {
    attach(next: HTMLElement): void {
      slot = next;
      render();
    },
  };
}
