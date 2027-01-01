// Synthetic landscape frames for the controlled media clock in video-editor.spec.
export function landscapeFrames() {
  window.clipLength = 4800;
  window.fastPoints = Array.from({ length: 4801 }, (_, i) => 7 + i);
  window.previewPoints = Array.from({ length: 19201 }, (_, i) => 7 + i / 4);
  window.samples = [];
  const frame = (ctx, time) => {
    const phase = time * .77;
    const shift = Math.sin(phase);
    ctx.save();
    ctx.scale(ctx.canvas.width / 960, ctx.canvas.height / 540);
    const sky = ctx.createLinearGradient(0, 0, 0, 375);
    sky.addColorStop(0, '#23699b');
    sky.addColorStop(.52, shift > 0 ? '#8eced7' : '#e29c86');
    sky.addColorStop(1, '#ffe3ac');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 960, 540);
    ctx.fillStyle = '#fff2c5';
    ctx.beginPath();
    ctx.arc(600 + 160 * shift, 170 + 50 * Math.cos(phase), 54, 0, Math.PI * 2);
    ctx.fill();
    for (let j = 0; j < 4; j++) {
      ctx.fillStyle = ['#8089a9', '#4d7392', '#265370', '#123649'][j];
      ctx.beginPath();
      ctx.moveTo(0, 390);
      for (let x = 0; x <= 960; x++) {
        const k = x + 280 * j + shift * 90;
        const ridge = 56 * Math.sin(.011 * k) + 18 * Math.cos(.032 * k)
          + 6 * Math.sin(.13 * k) + 2 * Math.sin(k);
        ctx.lineTo(x, 215 + j * 49 + ridge * (1 - j * .14));
      }
      ctx.lineTo(960, 390);
      ctx.fill();
    }
    const lake = ctx.createLinearGradient(0, 381, 0, 540);
    lake.addColorStop(0, '#86babc');
    lake.addColorStop(1, '#16516a');
    ctx.fillStyle = lake;
    ctx.fillRect(0, 381, 960, 159);
    for (let i = 0; i < 700; i++) {
      ctx.fillStyle = i % 3 ? '#fffacd44' : '#19395344';
      ctx.fillRect((i * 193 + Math.cos(i + phase) * 24) % 960, 381 + (i * 71 % 158), 8 + i % 26, 1);
    }
    ctx.translate(320 + 240 * Math.sin(phase * .6), 431 + Math.cos(phase) * 22);
    for (const [color, points] of [
      ['#132534', [-42, 0, 48, 0, 32, 10, -28, 10]],
      ['#ffeed6', [-4, -112, -4, -6, -36, -6]],
      ['#f57e4d', [0, -91, 0, -6, 39, -6]],
    ]) {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (let i = 0; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
      ctx.fill();
    }
    ctx.restore();
  };
  Object.defineProperties(HTMLVideoElement.prototype, {
    videoWidth: { get: () => 960 }, videoHeight: { get: () => 540 },
  });
  HTMLVideoElement.prototype.requestVideoFrameCallback = function(callback) {
    if (!this.isConnected) queueMicrotask(() => {
      const mediaTime = Math.floor(this.currentTime * 4) / 4;
      window.samples.push(mediaTime);
      callback(performance.now(), { mediaTime });
    });
    return 1;
  };
  window.renderedSamples = new Map();
  const encode = HTMLCanvasElement.prototype.toDataURL;
  HTMLCanvasElement.prototype.toDataURL = function(...args) {
    const image = encode.apply(this, args);
    if (this.sample !== undefined) window.renderedSamples.set(image, this.sample);
    return image;
  };
  CanvasRenderingContext2D.prototype.drawImage = function(video) {
    this.canvas.sample = Math.floor(video.currentTime * 4) / 4;
    frame(this, this.canvas.sample);
  };
  const poster = document.createElement('canvas');
  poster.width = 960;
  poster.height = 540;
  window.showFrame = () => {
    const video = document.querySelector('.video-editor-stage video');
    frame(poster.getContext('2d'), video.currentTime);
    video.poster = poster.toDataURL();
  };
}
