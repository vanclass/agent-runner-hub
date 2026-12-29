import { PreviewViewer } from './preview-viewer.mjs';


export class GeneratedImages {
  constructor(dom) {
    this.dom = dom;
    this.viewer = new PreviewViewer(dom);
  }

  async openGallery(imageId) {
    await this.dom.browser.waitUntil(() => this.dom.browser.execute(() => !!document.querySelector('.gallery-entry')));
    await this.dom.click('.gallery-entry');
    this.tile = '.gallery-tile[data-image-id="' + imageId + '"]';
    await this.dom.browser.waitUntil(() => this.dom.browser.execute(selector => {
      const tile = document.querySelector(selector);
      tile?.scrollIntoView({ block: 'nearest' });
      return !!tile?.querySelector('img')?.naturalWidth;
    }, this.tile));
  }

  openPreview() {
    return this.dom.click(this.tile + ' button');
  }

  // Read-only provenance observations for a caller-verified owning PTY.
  list(session) {
    return this.dom.browser.execute(id => window.__TAURI_INTERNALS__.invoke('runner_images_list', { id }), session);
  }

  read(session, imageId) {
    return this.dom.browser.execute(args => window.__TAURI_INTERNALS__.invoke('runner_image_read', args),
      { id: session, imageId });
  }
}
