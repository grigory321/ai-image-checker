import { CONTENT_CREDENTIALS_URL, SYNTHID_DETECTOR_URL } from '../official/links';
import { type OfficialCheck, OfficialError, checkOpenAiProvenance } from '../official/openai';
import { fill, t } from '../i18n';
import { h } from './dom';

const KEY_STORE = 'aic.openaiKey';

function savedKey(): string {
  try {
    return sessionStorage.getItem(KEY_STORE) ?? '';
  } catch {
    return '';
  }
}

function saveKey(key: string): void {
  try {
    sessionStorage.setItem(KEY_STORE, key);
  } catch {
    return;
  }
}

function link(href: string, label: string): HTMLElement {
  return h('a', { class: 'button', href, target: '_blank', rel: 'noopener noreferrer' }, label);
}

function line(name: string, check: NonNullable<OfficialCheck['synthid' | 'c2pa']>): string {
  if (check.outcome !== 'detected') return `${name}: ${t.official.notDetected}`;

  const issuer = 'issuer' in check ? check.issuer : undefined;
  const when = check.generatedAt
    ? fill(t.official.generated, { date: check.generatedAt.slice(0, 10) })
    : undefined;
  const facts = [issuer, check.model, when].filter(Boolean).join(', ');

  return `${name}: ${t.official.detected}${facts ? ` (${facts})` : ''}`;
}

function describe(check: OfficialCheck): string {
  const lines = [
    check.synthid && line('SynthID', check.synthid),
    check.c2pa && line(t.official.record, check.c2pa),
  ].filter(Boolean);

  return lines.join(' / ') || t.official.empty;
}

function apiCheck(file: Blob, name: string): HTMLElement {
  const input = h('input', {
    type: 'password',
    placeholder: 'sk-…',
    autocomplete: 'off',
    'aria-label': t.official.keyLabel,
  });
  const send = h('button', { class: 'button', type: 'button' }, t.official.send);
  const outcome = h('p', { class: 'outcome', hidden: '' });

  input.value = savedKey();

  send.addEventListener('click', async () => {
    const key = input.value.trim();
    if (!key) return;

    saveKey(key);
    send.disabled = true;
    outcome.hidden = false;
    outcome.classList.remove('is-error');
    outcome.textContent = t.official.asking;

    try {
      outcome.textContent = describe(await checkOpenAiProvenance(file, name, key));
    } catch (error) {
      outcome.classList.add('is-error');
      outcome.textContent =
        error instanceof OfficialError ? t.official.errors[error.kind] : t.official.failed;
    } finally {
      send.disabled = false;
    }
  });

  return h(
    'details',
    { class: 'more' },
    h('summary', {}, t.official.apiSummary),
    h(
      'div',
      { class: 'more__body' },
      h('p', {}, t.official.apiAbout),
      h('div', { class: 'field' }, input, send),
      outcome,
    ),
  );
}

export function officialPanel(file: Blob, name: string): HTMLElement {
  return h(
    'section',
    { class: 'panel' },
    h('h3', { class: 'panel__title' }, t.official.title),
    h(
      'div',
      { class: 'panel__body' },
      h('p', {}, t.official.about),
      h(
        'div',
        { class: 'panel__actions' },
        link(SYNTHID_DETECTOR_URL, t.official.synthid),
        link(CONTENT_CREDENTIALS_URL, t.official.credentials),
      ),
      apiCheck(file, name),
    ),
  );
}
