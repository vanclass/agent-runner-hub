import type { Terminal } from '@xterm/xterm';

type Cell = [number, number] | undefined;
type RenderService = {
  _isPaused: boolean;
  _needsFullRefresh: boolean;
  _needsSelectionRefresh: boolean;
  _selectionState: { start: Cell; end: Cell; columnSelectMode: boolean };
  _handleIntersectionChange(entry: { isIntersecting: boolean }): void;
  handleSelectionChanged(start: Cell, end: Cell, columnSelectMode: boolean): void;
};

// Keep xterm 6's private render service here. xterm already defers row updates
// while its element is off screen. A terminal behind another log needs the same.
export class TerminalRendering {
  private readonly service?: RenderService;
  private visible = true;

  constructor(terminal: Terminal) {
    const service = (terminal as unknown as { _core?: { _renderService?: RenderService } })._core?._renderService;
    if (typeof service?._isPaused !== 'boolean' || typeof service._handleIntersectionChange !== 'function'
      || typeof service.handleSelectionChanged !== 'function') return;
    this.service = service;
    const observe = service._handleIntersectionChange.bind(service);
    service._handleIntersectionChange = entry => observe(this.visible ? entry : { isIntersecting: false });
    this.limitSelectionRedraws(service);
  }

  // The observer reports a returning terminal only after a frame was painted.
  // Resume here so that the first visible frame already has the current rows.
  setVisible(visible: boolean) {
    this.visible = visible;
    if (this.service?._isPaused === visible) this.service._handleIntersectionChange({ isIntersecting: visible });
  }

  // xterm redraws the selection after every scroll. Its DOM renderer rebuilds
  // all rows for that, even without a selection or while rendering is paused.
  private limitSelectionRedraws(service: RenderService) {
    const redraw = service.handleSelectionChanged.bind(service);
    let drawn = false;
    service.handleSelectionChanged = (start, end, columnSelectMode) => {
      const selected = !!start && !!end;
      // The ordinary row refresh already covers scrolled content.
      if (!selected && !drawn) return;
      drawn = selected;
      if (!service._isPaused) {
        redraw(start, end, columnSelectMode);
        return;
      }
      // The first refresh after a pause draws the latest selection.
      service._selectionState = { start, end, columnSelectMode };
      service._needsSelectionRefresh = service._needsFullRefresh = true;
    };
  }
}
