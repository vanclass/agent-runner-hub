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
let control;
let imageCalls;
let sourceArmedAtStart;

const sourceSelector = () => trial.startsWith('runner-') ? '.terminal-host .xterm-screen' : '#drag-source-control';
const sourceHit = target => target instanceof Element && !!target.closest(sourceSelector());

window.addEventListener('dragstart', event => {
  if (!trial || !event.isTrusted || !sourceHit(event.target) || !event.dataTransfer) return;
  sourceArmedAtStart = runnerSourceArmed();
  const transfer = event.dataTransfer;
  const setDragImage = transfer.setDragImage;
  transfer.setDragImage = function (image, x, y) {
    const suppressed = trial === 'runner-default';
    imageCalls.push({ suppressed, tag: image.tagName, width: image.width, height: image.height });
    if (!suppressed) setDragImage.call(this, image, x, y);
  };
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

function controlSource(name, box, text) {
  const node = document.createElement('div');
  node.id = 'drag-source-control';
  node.style.cssText = 'position:fixed;z-index:999;display:grid;place-items:center;user-select:text;'
    + '-webkit-user-select:text;color:white;background:#242830;font:13px system-ui';
  Object.assign(node.style, { left: box.left + 'px', top: box.top + 'px',
    width: box.width + 'px', height: box.height + 'px' });
  const label = document.createElement('span');
  label.textContent = text;
  node.append(label);
  document.body.append(node);
  if (name === 'selection-default') {
    const range = document.createRange();
    range.selectNodeContents(label);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    return node;
  }
  node.draggable = true;
  node.addEventListener('dragstart', event => {
    event.dataTransfer.setData('text/plain', text);
    event.dataTransfer.effectAllowed = 'copy';
    if (name === 'html-custom') event.dataTransfer.setDragImage(controlPreview(text), 6, 6);
  });
  return node;
}

function controlPreview(text) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  context.font = '13px system-ui';
  canvas.width = Math.ceil(context.measureText(text).width) + 20;
  canvas.height = 38;
  context.fillStyle = '#242830';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.font = '13px system-ui';
  context.fillStyle = 'white';
  context.textBaseline = 'top';
  context.fillText(text, 10, 10);
  return canvas;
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
    control?.remove();
    control = undefined;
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
    if (!name.startsWith('runner-')) {
      control = controlSource(name, box, text);
      if (!hit(source, '#drag-source-control')) throw new Error('Control is outside the drag surface');
    }
    trial = name;
    imageCalls = [];
    sourceArmedAtStart = false;
    events.length = 0;
    nativeDrops.length = 0;
    return { source, geometry, text, initial, expected: prefix + text + initial.slice(prefix.length) };
  },
  state() {
    const editor = composer();
    return { value: editor.value, caret: [editor.selectionStart, editor.selectionEnd],
      focused: document.activeElement === editor,
      selection: trial.startsWith('runner-') ? runner('drag-selection') : window.getSelection().toString(),
      sourceArmed: runnerSourceArmed(),
      owner: find('.runner-row.active')?.dataset.runnerId ?? 'single-entry',
      paths: [...document.querySelectorAll('.attachment-composer .attachment-open')].map(button => button.title),
      nativeDrops: [...nativeDrops], events: [...events] };
  },
};
