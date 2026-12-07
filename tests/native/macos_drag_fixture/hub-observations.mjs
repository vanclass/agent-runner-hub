import { getCurrentWindow } from '@tauri-apps/api/window';
import { mountedRunner } from '../webdriver/mounted-runner.mjs';

const initial = 'LEFT|RIGHT';
const prefix = 'LEFT';
const runnerLine = 'RunnerDrag';
const dom = { execute: (fn, ...args) => fn(...args) };
const runner = (operation, argument) => mountedRunner(dom, operation, argument);
const find = selector => document.querySelector(selector);
const composer = () => find('textarea[data-instruction]');
const events = [];
const nativeDrops = [];
let startupError;
let listening = false;
let surface;
let created = false;
let tab;

getCurrentWindow().onDragDropEvent(event => {
  if (event.payload.type === 'drop') nativeDrops.push(event.payload);
}).then(() => { listening = true; }, error => { startupError = String(error); });
for (const type of ['pointerdown', 'dragstart', 'dragover', 'drop', 'dragend', 'input']) {
  document.addEventListener(type, event => {
    const editor = event.target === composer();
    if (!event.isTrusted || ((type === 'dragover' || type === 'input') && !editor)) return;
    // Keep the last hover coordinates without flooding the retained trace.
    if (type === 'dragover' && events.at(-1)?.type === type) events.pop();
    events.push({ type, editor, x: event.clientX, y: event.clientY, inputType: event.inputType,
      dropEffect: event.dataTransfer?.dropEffect, types: [...(event.dataTransfer?.types ?? [])],
      ...(type === 'dragstart' || type === 'drop' ? { text: event.dataTransfer.getData('text/plain') } : {}) });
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

function selection() {
  return surface === 'runner' ? runner('drag-selection') : getSelection().toString();
}

const selectSurface = name => (name === 'runner'
  ? find(`.runner-row[data-runner-id="${CSS.escape(tab)}"] .nav-row`)
  : find('.single-entry')).click();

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
  selectSurface,
  target: () => caret(composer()),
  prepare(name) {
    surface = name;
    const editor = composer();
    const host = find(name === 'runner' ? '.runner-composer textarea' : '.hub-log-records');
    if (find('dialog[open]')) return { pending: 'a Hub dialog is blocking the composer' };
    if (!editor || editor.disabled || editor.readOnly) return { pending: 'the composer is not writable' };
    if (!host) return { pending: 'the log surface is not mounted' };
    if (!editor.value) {
      editor.focus();
      document.execCommand('insertText', false, initial);
    }
    if (editor.value !== initial) throw new Error('Could not seed the live composer');
    const geometry = caret(editor);
    let source, text;
    if (name === 'runner') {
      text = runner('drag-selection', runnerLine);
      const box = find('.terminal-host .xterm-selection > div')?.getBoundingClientRect();
      if (text !== runnerLine) return { pending: 'fixture output is not selectable in the Runner viewport' };
      if (!box) return { pending: 'Runner selection geometry is unavailable' };
      source = point(box);
      if (!hit(source, '.terminal-host .xterm-screen')) return { pending: 'Runner selection is outside the drag surface' };
    } else {
      const message = [...host.querySelectorAll('.hub-log-message')].reverse().find(node => {
        const box = node.getBoundingClientRect();
        return node.firstChild?.nodeType === Node.TEXT_NODE && node.firstChild.length >= 6
          && hit({ x: box.left + 1, y: box.top + box.height / 2 }, '.hub-log-message');
      });
      if (!message) return { pending: 'no visible Hub log message is available for selection' };
      const range = document.createRange();
      range.setStart(message.firstChild, 0);
      range.setEnd(message.firstChild, 6);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      text = getSelection().toString();
      source = point(range.getClientRects()[0]);
      if (!text.trim() || !hit(source, '.hub-log-message')) return { pending: 'Hub log selection is outside the drag surface' };
    }
    events.length = 0;
    nativeDrops.length = 0;
    return { source, geometry, text, initial, expected: prefix + text + initial.slice(prefix.length) };
  },
  state() {
    const editor = composer();
    return { value: editor.value, caret: [editor.selectionStart, editor.selectionEnd],
      focused: document.activeElement === editor, selection: selection(),
      owner: find('.runner-row.active')?.dataset.runnerId ?? 'single-entry',
      paths: [...document.querySelectorAll('.attachment-composer .attachment-open')].map(button => button.title),
      nativeDrops: [...nativeDrops], events: [...events] };
  },
};
