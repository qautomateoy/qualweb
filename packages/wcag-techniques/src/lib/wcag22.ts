import { Test, Verdict } from '@qualweb/core/evaluation';
import type { Assertion, Level } from '@qualweb/core/evaluation';
import type { ModuleTranslator } from '@qualweb/core/locale';
import { QWElement } from '@qualweb/qw-element';
import { Technique } from './Technique.object';

type Result = 'P1' | 'W1' | 'W2' | 'F1';
type RecordResult = (element: Element, result: Result, evidence?: string) => void;
type Check = (record: RecordResult) => void;
type Definition = {
  criterion: string;
  level: Level;
  name: string;
  slug: string;
  check: Check;
  messages: Partial<Record<Result, string>>;
};

function visible(element: Element): boolean {
  const style = getComputedStyle(element);
  return !element.closest('[inert]') && !element.matches(':disabled') && style.visibility === 'visible' &&
    element.getClientRects().length > 0;
}

type ClipBounds = { left: number; right: number; top: number; bottom: number; uncertain: boolean };

function clipBounds(element: Element, cache: Map<Element, ClipBounds>): ClipBounds {
  const known = cache.get(element);
  if (known !== undefined) return known;
  const style = getComputedStyle(element);
  const bounds = element.parentElement ? { ...clipBounds(element.parentElement, cache) } :
    { left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity, uncertain: false };
  bounds.uncertain ||= style.clipPath !== 'none' || style.clip !== 'auto';
  const clipsX = ['hidden', 'clip'].includes(style.overflowX);
  const clipsY = ['hidden', 'clip'].includes(style.overflowY);
  if (clipsX || clipsY) {
    const rect = element.getBoundingClientRect();
    if (clipsX) {
      const left = rect.left + element.clientLeft;
      bounds.left = Math.max(bounds.left, left);
      bounds.right = Math.min(bounds.right, left + element.clientWidth);
    }
    if (clipsY) {
      const top = rect.top + element.clientTop;
      bounds.top = Math.max(bounds.top, top);
      bounds.bottom = Math.min(bounds.bottom, top + element.clientHeight);
    }
  }
  cache.set(element, bounds);
  return bounds;
}

function targets(record: RecordResult): void {
  const clipping = new Map<Element, ClipBounds>();
  const selector = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=menuitem]';
  const items = Array.from(document.querySelectorAll(selector)).filter(element =>
    visible(element) && getComputedStyle(element).pointerEvents !== 'none').map(element => {
    const rect = element.getBoundingClientRect();
    const radius = rect.width < 24 || rect.height < 24 ? 12 : 0;
    const style = getComputedStyle(element);
    const bounds = element.parentElement && clipBounds(element.parentElement, clipping);
    const clipped = style.clipPath !== 'none' || style.clip !== 'auto' || (bounds !== null &&
      (bounds.uncertain || rect.left < bounds.left || rect.right > bounds.right || rect.top < bounds.top || rect.bottom > bounds.bottom));
    return { element, rect, radius, clipped,
      centerX: rect.left + rect.width / 2, centerY: rect.top + rect.height / 2 };
  }).filter(item => item.rect.width > 0 && item.rect.height > 0);
  items.sort((first, second) => first.rect.top - second.rect.top);
  const largeLinks = new Set(items.flatMap(item =>
    !item.clipped && !item.radius && item.element instanceof HTMLAnchorElement ? [item.element.href] : []));
  let firstCandidate = 0;
  for (const item of items) {
    const { element, centerX, centerY, radius } = item;
    if (item.clipped) {
      record(element, 'W1');
      continue;
    }
    if (!radius) {
      record(element, 'P1');
      continue;
    }
    let collision = false;
    let uncertain = false;
    while (items[firstCandidate].rect.bottom < item.rect.top - 24) firstCandidate++;
    for (let index = firstCandidate; index < items.length; index++) {
      const other = items[index];
      if (other.rect.top > centerY + 24) break;
      if (other === item || other.rect.bottom < centerY - 24 || element.contains(other.element) ||
          other.element.contains(element)) continue;
      const horizontal = Math.max(other.rect.left - centerX, 0, centerX - other.rect.right);
      const vertical = Math.max(other.rect.top - centerY, 0, centerY - other.rect.bottom);
      const distance = Math.hypot(horizontal, vertical);
      if (other.clipped) {
        if (distance < 24) uncertain = true;
        continue;
      }
      if (distance < radius || (other.radius &&
          Math.hypot(centerX - other.centerX, centerY - other.centerY) < 24)) {
        collision = true;
        break;
      }
    }
    const style = getComputedStyle(element);
    const exceptionPossible = style.display === 'inline' || element.matches('input, select, textarea, summary') ||
      element.getClientRects().length !== 1 || element.closest('svg, [contenteditable=true]') ||
      (element instanceof HTMLAnchorElement && largeLinks.has(element.href));
    if (collision) record(element, exceptionPossible ? 'W1' : 'F1');
    else record(element, uncertain ? 'W1' : 'P1');
  }
}

function hasVisibleOpacity(element: Element): boolean {
  for (let current: Element | null = element; current; current = current.parentElement) {
    if (getComputedStyle(current).opacity === '0') return false;
  }
  return true;
}

function pseudoOverlay(host: Element, pseudo: '::before' | '::after'): DOMRect | null {
  const style = getComputedStyle(host, pseudo);
  if (style.content === 'none' || style.content === 'normal' || style.display === 'none' ||
      style.visibility !== 'visible' || style.opacity === '0' || style.pointerEvents !== 'none' ||
      !['fixed', 'absolute'].includes(style.position) || !hasVisibleOpacity(host)) return null;
  if (style.backgroundColor === 'rgba(0, 0, 0, 0)' && style.backgroundImage === 'none' &&
      style.boxShadow === 'none' && style.content === '""') return null;
  let left = parseFloat(style.left) + parseFloat(style.marginLeft);
  let top = parseFloat(style.top) + parseFloat(style.marginTop);
  if (style.position === 'absolute') {
    let parent: Element | null = host;
    while (parent && getComputedStyle(parent).position === 'static') parent = parent.parentElement;
    const box = parent?.getBoundingClientRect();
    left += box && parent ? box.left + parent.clientLeft - parent.scrollLeft : -window.scrollX;
    top += box && parent ? box.top + parent.clientTop - parent.scrollTop : -window.scrollY;
  }
  const width = parseFloat(style.width);
  const height = parseFloat(style.height);
  if (![left, top, width, height].every(Number.isFinite) || style.transform !== 'none') {
    return new DOMRect(0, 0, window.innerWidth, window.innerHeight);
  }
  return new DOMRect(left, top, width, height);
}

function potentialOverlays(element: Element, rect: DOMRect): DOMRect[] {
  const overlays: DOMRect[] = [];
  for (const layer of Array.from(document.querySelectorAll('*'))) {
    for (const pseudo of ['::before', '::after'] as const) {
      const box = pseudoOverlay(layer, pseudo);
      if (box && box.right > rect.left && box.left < rect.right && box.bottom > rect.top && box.top < rect.bottom) {
        overlays.push(box);
      }
    }
    if (element.contains(layer) || layer.contains(element)) continue;
    const style = getComputedStyle(layer);
    if (style.pointerEvents !== 'none' || style.visibility !== 'visible') continue;
    const box = layer.getBoundingClientRect();
    if (box.right > rect.left && box.left < rect.right && box.bottom > rect.top && box.top < rect.bottom &&
        hasVisibleOpacity(layer)) overlays.push(box);
  }
  return overlays;
}

function focusCheck(mode: 'minimum' | 'enhanced' | 'appearance'): Check {
  return record => {
    const element = document.activeElement;
    if (!element || element.matches('body, html, iframe') || !element.matches(':focus-visible') || !visible(element)) return;
    if (mode === 'appearance') {
      const style = getComputedStyle(element);
      const outline = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2;
      record(element, outline ? 'W1' : 'W2');
      return;
    }
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const overlays = potentialOverlays(element, rect);
    let covered = 0;
    let sampled = 0;
    for (const horizontal of [0.02, 0.5, 0.98]) {
      for (const vertical of [0.02, 0.5, 0.98]) {
        const left = rect.left + horizontal * rect.width;
        const top = rect.top + vertical * rect.height;
        const stack = document.elementsFromPoint(left, top);
        if (!stack.length) continue;
        const hit = stack.find(hasVisibleOpacity);
        sampled++;
        if (!hit || !element.contains(hit) || overlays.some(box =>
          left >= box.left && left < box.right && top >= box.top && top < box.bottom)) covered++;
      }
    }
    if (sampled !== 9) record(element, 'W2');
    else if (mode === 'minimum' ? covered === 9 : covered > 0) record(element, 'W1');
    else record(element, 'P1');
  };
}

function dragging(record: RecordResult): void {
  const selector = '[draggable=true], [ondragstart], [ondrop], [role=slider], input[type=range], [aria-grabbed]';
  for (const element of Array.from(document.querySelectorAll(selector)).filter(visible)) {
    record(element, 'W1');
  }
}

function help(record: RecordResult): void {
  for (const element of Array.from(document.querySelectorAll('a[href], [role=link], button, [role=button]')).filter(visible)) {
    const label = element.getAttribute('aria-label') || element.textContent || '';
    const href = element.getAttribute('href') || '';
    const kind = /^tel:/i.test(href) ? 'phone' : /^mailto:/i.test(href) ? 'email' :
      /\b(chat|chatbot)\b/i.test(label) ? 'chat' :
      /(?:^|[^\p{L}\p{N}_])(?:help|support|contact|faq|ohje(?:et)?|tuki|yhteystiedot|ota\s+yhteyttä|hjälp|kontakt|hilfe)(?![\p{L}\p{N}_])/iu.test(label) ? 'help' : '';
    if (kind) {
      const region = element.closest('header, footer, nav, main, aside, [role=banner], [role=contentinfo]');
      record(element, 'W1', `${kind}:${region?.tagName.toLowerCase() ?? 'body'}`);
    }
  }
}

function repeatedEntry(record: RecordResult): void {
  const seen = new Set<string>();
  for (const field of Array.from(document.querySelectorAll('input[autocomplete], select[autocomplete], textarea[autocomplete]')).filter(visible)) {
    const parts = field.getAttribute('autocomplete')?.toLowerCase().trim().split(/\s+/) ?? [];
    const token = parts.pop();
    if (!token || !/^(name|given-name|family-name|email|tel|street-address|address-line[123]|postal-code|country|organization)$/.test(token)) continue;
    if (field.matches('[readonly]')) continue;
    const scope = parts.find(part => part === 'billing' || part === 'shipping');
    const key = scope ? `${scope}:${token}` : token;
    if ((field as HTMLInputElement).value) {
      seen.add(key);
      record(field, 'W1', `filled:${key}`);
      continue;
    }
    record(field, seen.has(key) ? 'W2' : 'W1', key);
    seen.add(key);
  }
}

function authentication(record: RecordResult): void {
  const selector = 'input[type=password], input[autocomplete~=one-time-code], input[autocomplete~=username], iframe[title*="captcha" i], [data-sitekey]';
  for (const field of Array.from(document.querySelectorAll(selector)).filter(visible)) {
    record(field, field.closest('[onpaste]') || field.matches('[autocomplete=off]') ? 'W2' : 'W1');
  }
}

const definitions: Definition[] = [
  { criterion: '2.4.11', level: 'AA', name: 'Focus Not Obscured (Minimum)', slug: 'focus-not-obscured-minimum',
    check: focusCheck('minimum'), messages: { P1: 'Some sampled points of this focused component are exposed.', W1: 'All sampled points are covered. Check for complete obstruction by author content.', W2: 'Check the focused component outside the sampled viewport.' } },
  { criterion: '2.4.12', level: 'AAA', name: 'Focus Not Obscured (Enhanced)', slug: 'focus-not-obscured-enhanced',
    check: focusCheck('enhanced'), messages: { P1: 'All sampled focus points are exposed.', W1: 'Check whether any part of the focused component is obscured.', W2: 'Check the focused component outside the sampled viewport.' } },
  { criterion: '2.4.13', level: 'AAA', name: 'Focus Appearance', slug: 'focus-appearance', check: focusCheck('appearance'),
    messages: { W1: 'Check the changed focus indicator area and 3:1 contrast between states.', W2: 'No 2px outline detected. Check other indicators, area, contrast and browser exceptions.' } },
  { criterion: '2.5.7', level: 'AA', name: 'Dragging Movements', slug: 'dragging-movements', check: dragging,
    messages: { W1: 'Check for a single-pointer alternative without dragging, or an applicable exception.' } },
  { criterion: '2.5.8', level: 'AA', name: 'Target Size (Minimum)', slug: 'target-size-minimum', check: targets,
    messages: { P1: 'The target meets the measured size or spacing threshold.', W1: 'Check the clickable area, spacing and any inline, equivalent, user-agent or essential exceptions.', F1: 'The target is smaller than 24 by 24 CSS pixels and fails the spacing test. Verify equivalent and essential exceptions.' } },
  { criterion: '3.2.6', level: 'A', name: 'Consistent Help', slug: 'consistent-help', check: help,
    messages: { W1: 'Compare the relative order of repeated help mechanisms across related pages.', W2: 'The relative position of help changed. Check page grouping and user preferences.' } },
  { criterion: '3.3.7', level: 'A', name: 'Redundant Entry', slug: 'redundant-entry', check: repeatedEntry,
    messages: { W1: 'Check prior steps for previously entered information and a selection or autofill option.', W2: 'A field type repeats. Check whether the same information must be re-entered and whether an exception applies.' } },
  { criterion: '3.3.8', level: 'AA', name: 'Accessible Authentication (Minimum)', slug: 'accessible-authentication-minimum', check: authentication,
    messages: { W1: 'Check cognitive tests, alternatives, assistance and permitted recognition exceptions.', W2: 'Check whether paste or password manager assistance is blocked and whether alternatives exist.' } },
  { criterion: '3.3.9', level: 'AAA', name: 'Accessible Authentication (Enhanced)', slug: 'accessible-authentication-enhanced', check: authentication,
    messages: { W1: 'Verify an alternative or assistance without relying on object or personal content recognition.', W2: 'Check paste and password manager support. Recognition alone is not an exception at AAA.' } }
];

export class Technique22 extends Technique {
  public constructor(translator: ModuleTranslator, private readonly definition: Definition) {
    const { criterion, level, name, slug } = definition;
    const url = `https://www.w3.org/WAI/WCAG22/Understanding/${slug}.html`;
    const assertion: Assertion = {
      name, description: name, code: `QW-WCAG-22-${criterion.replace(/\./g, '')}`, mapping: criterion, results: [],
      metadata: {
        target: {}, related: [], url, description: '', outcome: Verdict.INAPPLICABLE,
        passed: 0, warning: 0, failed: 0, inapplicable: 0,
        results: { passed: 0, warning: 0, failed: 0, inapplicable: 0 },
        'success-criteria': [{ name: criterion, level, principle: criterion.startsWith('2') ? 'Operable' : 'Understandable', url }]
      }
    };
    super(translator, assertion);
  }

  public execute(): void {
    this.definition.check((element, code, evidence) => {
      const verdict = code === 'P1' ? Verdict.PASSED : code === 'F1' ? Verdict.FAILED : Verdict.WARNING;
      const test = new Test(verdict, this.translate(code) || this.definition.messages[code], code);
      const pointer = new QWElement(element).getElementSelector();
      test.elements.push({ pointer, htmlCode: `<${element.tagName.toLowerCase()}>` });
      if (evidence) test.attributes.push(evidence);
      this.addTestResult(test);
    });
  }
}

export function createTechniques22(translator: ModuleTranslator): Technique22[] {
  return definitions.map(definition => new Technique22(translator, definition));
}
