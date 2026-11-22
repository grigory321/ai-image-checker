import { DEEP_STAGES } from '../core/canvasevidence';
import { type Messages, fill, t } from '../i18n';
import { h } from './dom';

const AUTO_STORE = 'aic.autoDeep';

type StageKey = keyof Messages['deep']['stages'];

type State =
  | { kind: 'idle'; message: 'about' | 'stopped' | 'failed' }
  | { kind: 'running'; stage?: StageKey }
  | { kind: 'finished'; found: boolean; seconds: number };

export interface DeepControls {
  autoByDefault: boolean;
  start(onStage: (stage: string) => void): Promise<boolean>;
  cancel(): void;
}

export interface DeepPanel {
  attach(slot: HTMLElement): void;
}

const STAGE_KEYS = new Map<string, StageKey>(
  (Object.keys(DEEP_STAGES) as StageKey[]).map((key) => [DEEP_STAGES[key], key]),
);

function autoEnabled(byDefault: boolean): boolean {
  try {
    const saved = localStorage.getItem(AUTO_STORE);

    return saved === null ? byDefault : saved === '1';
  } catch {
    return byDefault;
  }
}

function autoToggle(byDefault: boolean): HTMLElement {
  const box = h('input', { type: 'checkbox' });
  box.checked = autoEnabled(byDefault);

  box.addEventListener('change', () => {
    try {
      localStorage.setItem(AUTO_STORE, box.checked ? '1' : '0');
    } catch {
      return;
    }
  });

  return h('label', { class: 'check' }, box, t.deep.auto);
}

export function createDeep(controls: DeepControls): DeepPanel {
  let slot: HTMLElement | undefined;
  let state: State = { kind: 'idle', message: 'about' };
  let runs = 0;

  const set = (next: State): void => {
    state = next;
    render();
  };

  const start = async (): Promise<void> => {
    const started = performance.now();
    const run = ++runs;

    set({ kind: 'running' });

    try {
      const found = await controls.start((name) => {
        if (run === runs) set({ kind: 'running', stage: STAGE_KEYS.get(name) });
      });

      if (run !== runs) return;

      set({ kind: 'finished', found, seconds: Math.round((performance.now() - started) / 1000) });
    } catch {
      if (run === runs) set({ kind: 'idle', message: 'failed' });
    }
  };

  const stop = (): void => {
    runs++;
    controls.cancel();
    set({ kind: 'idle', message: 'stopped' });
  };

  const button = (label: string, action: () => void): HTMLElement => {
    const el = h('button', { class: 'button', type: 'button' }, label);
    el.addEventListener('click', action);

    return h('div', { class: 'panel__actions' }, el);
  };

  const body = (): (HTMLElement | false)[] => {
    const toggle = autoToggle(controls.autoByDefault);

    if (state.kind === 'idle') {
      return [h('p', {}, t.deep[state.message]), button(t.deep.start, () => void start()), toggle];
    }

    if (state.kind === 'finished') {
      const message = state.found ? t.deep.found : t.deep.notFound;

      return [h('p', {}, fill(message, { n: state.seconds })), toggle];
    }

    return [
      h('p', {}, t.deep.about),
      h(
        'p',
        { class: 'deep__stage' },
        h('span', { class: 'dot', 'aria-hidden': 'true' }),
        h('span', {}, state.stage ? t.deep.stages[state.stage] : t.deep.preparing),
      ),
      h('div', { class: 'deep__bar', 'aria-hidden': 'true' }),
      button(t.deep.stop, stop),
      toggle,
    ];
  };

  function render(): void {
    if (!slot) return;

    slot.replaceChildren(
      h('h3', { class: 'panel__title' }, t.deep.title),
      h('div', { class: 'panel__body' }, ...body()),
    );
    slot.hidden = false;
  }

  if (autoEnabled(controls.autoByDefault)) void start();

  return {
    attach(next: HTMLElement): void {
      slot = next;
      render();
    },
  };
}
