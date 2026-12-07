import { getCurrentWindow } from '@tauri-apps/api/window';
import { mountedRunner } from '../webdriver/mounted-runner.mjs';

const initial = 'LEFT|RIGHT';
const prefix = 'LEFT';
const runnerLine = 'RunnerDrag';
const dom = { execute: (fn, ...args) => fn(...args) };
const runner = (operation, argument) => mountedRunner(dom, operation, argument);
const find = selector => document.querySelector(selector);
const composer = () => find('textarea[data-instruction]');
const runnerSourceArmed = () => !!find('.terminal-host .xterm-screen[draggable]');
const events = [];
const nativeDrops = [];
let startupError;
let listening = false;
let created = false;
let tab;
let trial;
let imageCalls;
let sourceArmedAtStart;
let connectedImage;

const sourceHit = target => target instanceof Element && !!target.closest('.terminal-host .xterm-screen');

window.addEventListener('dragstart', event => {
  if (!trial || !event.isTrusted || !sourceHit(event.target) || !event.dataTransfer) return;
  sourceArmedAtStart = runnerSourceArmed();
  const transfer = event.dataTransfer;
  const setDragImage = transfer.setDragImage;
  transfer.setDragImage = function (image, x, y) {
    const suppressed = trial === 'runner-default';
    if (!suppressed) {
      image.setAttribute('aria-hidden', 'true');
      Object.assign(image.style, { position: 'fixed', zIndex: '1000', pointerEvents: 'none',
        left: Math.max(0, Math.min(event.clientX - x, innerWidth - image.width)) + 'px',
        top: Math.max(0, Math.min(event.clientY - y, innerHeight - image.height)) + 'px' });
      document.body.append(image);
      connectedImage = image;
    }
    imageCalls.push({ suppressed, connected: image.isConnected, tag: image.tagName });
    if (!suppressed) setDragImage.call(this, image, x, y);
  };
}, { capture: true });
window.addEventListener('dragend', () => {
  connectedImage?.remove();
  connectedImage = undefined;
}, { capture: true });

getCurrentWindow().onDragDropEvent(event => {
  if (event.payload.type === 'drop') nativeDrops.push(event.payload);
}).then(() => { listening = true; }, error => { startupError = String(error); });
for (const type of ['pointerdown', 'pointermove', 'pointerup', 'dragstart', 'dragover', 'drop', 'dragend', 'input']) {
  document.addEventListener(type, event => {
    const editor = event.target === composer();
    if (!trial || !event.isTrusted || (type === 'input' && !editor) || (type === 'pointermove' && !event.buttons)) return;
    // Keep first and last positions per surface, including input delivered outside the editor.
    if (type === 'dragover' || type === 'pointermove') {
      const sameSurface = item => item?.type === type && item.editor === editor;
      if (sameSurface(events.at(-1)) && sameSurface(events.at(-2))) events.pop();
    }
    events.push({ type, editor, observedAt: Date.now(), x: event.clientX, y: event.clientY, inputType: event.inputType,
      dropEffect: event.dataTransfer?.dropEffect, types: [...(event.dataTransfer?.types ?? [])],
      ...(type === 'pointerdown' ? {
        button: event.button, buttons: event.buttons,
        modified: event.ctrlKey || event.shiftKey || event.altKey || event.metaKey, sourceHit: sourceHit(event.target),
      } : {}),
      ...(type === 'dragstart' || type === 'drop' ? { text: event.dataTransfer.getData('text/plain') } : {}),
      ...(type === 'dragstart' ? { sourceHit: sourceHit(event.target), sourceArmedAtStart, imageCalls: [...imageCalls],
        defaultPrevented: event.defaultPrevented } : {}) });
  });
}

function point(rect) {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

function hit({ x, y }, selector) {
  return !!document.elementFromPoint(x, y)?.closest(selector);
}

function caret(editor) {
  const rect = editor.getBoundingClientRect();
  const style = getComputedStyle(editor);
  const canvas = document.createElement('canvas').getContext('2d');
  canvas.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const pixels = key => parseFloat(style[key]) || 0;
  const lineHeight = pixels('lineHeight');
  const client = {
    x: rect.left + editor.clientLeft + pixels('paddingLeft') + canvas.measureText(prefix).width
      + prefix.length * pixels('letterSpacing') - editor.scrollLeft,
    y: rect.top + editor.clientTop + pixels('paddingTop') + lineHeight / 2 - editor.scrollTop,
  };
  if (!lineHeight || !hit(client, 'textarea[data-instruction]')) throw new Error('Text-line target is outside the composer');
  const { width, height, offsetLeft, offsetTop, scale } = visualViewport;
  return { client, rect: rect.toJSON(), lineHeight, font: canvas.font,
    viewport: { width, height, offsetLeft, offsetTop, scale, innerWidth, innerHeight, dpr: devicePixelRatio } };
}

window.hubDragObservation = {
  ready() {
    if (startupError) return { error: 'Tauri drop listener: ' + startupError };
    if (!listening) return { pending: 'Tauri drop listener registration' };
    if (find('dialog[open]')) return { pending: 'a Hub dialog is blocking Runner setup' };
    const add = find('.add-runner:not(:disabled)');
    if (!created) {
      if (!add) return { pending: 'Runner Add is unavailable' };
      created = true;
      add.click();
    }
    const identity = runner('identity');
    if (!identity?.session) return { pending: 'the selected Runner has no mounted PTY session' };
    const { session } = identity;
    tab = identity.tab;
    window.__nativeFixture.emit(session, '\r\n' + runnerLine + ' trailing text\r\n');
    return { ready: true, tab, session, transport: 'Runner fixture; native Tauri drag and Hub log' };
  },
  selectRunner: () => find(`.runner-row[data-runner-id="${CSS.escape(tab)}"] .nav-row`).click(),
  prepareCase(name) {
    trial = undefined;
    connectedImage?.remove();
    connectedImage = undefined;
    const editor = composer();
    if (find('dialog[open]')) return { pending: 'a Hub dialog is blocking the composer' };
    if (!editor || editor.disabled || editor.readOnly) return { pending: 'the composer is not writable' };
    if (!find('.runner-composer textarea')) return { pending: 'the Runner composer is not mounted' };
    if (editor.value !== initial) {
      editor.focus();
      editor.select();
      document.execCommand('insertText', false, initial);
    }
    if (editor.value !== initial) throw new Error('Could not seed the live composer');
    const geometry = caret(editor);
    const text = runner('drag-selection', runnerLine);
    const box = find('.terminal-host .xterm-selection > div')?.getBoundingClientRect();
    if (text !== runnerLine) return { pending: 'fixture output is not selectable in the Runner viewport' };
    if (!box) return { pending: 'Runner selection geometry is unavailable' };
    const source = point(box);
    if (!hit(source, '.terminal-host .xterm-screen')) return { pending: 'Runner selection is outside the drag surface' };
    const screen = find('.terminal-host .xterm-screen').getBoundingClientRect();
    const forbidden = { x: source.x, y: screen.top + screen.height / 2 };
    if (!hit(forbidden, '.terminal-host .xterm-screen') || (box.top <= forbidden.y && forbidden.y <= box.bottom)) {
      throw new Error('Forbidden hover point must be outside the selected text');
    }
    trial = name;
    imageCalls = [];
    sourceArmedAtStart = false;
    events.length = 0;
    nativeDrops.length = 0;
    return { source, forbidden, geometry, text, initial, expected: prefix + text + initial.slice(prefix.length) };
  },
  state() {
    const editor = composer();
    return { value: editor.value, caret: [editor.selectionStart, editor.selectionEnd],
      focused: document.activeElement === editor,
      selection: runner('drag-selection'),
      sourceArmed: runnerSourceArmed(),
      connectedImage: !!connectedImage?.isConnected,
      owner: find('.runner-row.active')?.dataset.runnerId ?? 'single-entry',
      paths: [...document.querySelectorAll('.attachment-composer .attachment-open')].map(button => button.title),
      nativeDrops: [...nativeDrops], events: [...events] };
  },
};
