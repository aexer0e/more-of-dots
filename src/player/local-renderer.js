import { Renderer as NativeRenderer } from "./native-renderer.js";
import { zoomView } from "./view.js";

// Playback reuses decoded sprites in a worker-owned canvas. The maintained native
// renderer remains the source of recording frames and reference snapshots.
export class Renderer extends NativeRenderer {
  constructor(canvas) {
    super(canvas);
    this.view = { zoom: 1, x: 0, y: 0 };
  }
  zoomAt(x, y, factor) {
    if (!this.mapSize) return;
    const [mw, mh] = this.mapSize;
    const scale = Math.min(this.canvas.width / mw, this.canvas.height / mh);
    const vw = mw * scale, vh = mh * scale;
    const anchor = [
      (x * this.canvas.width - (this.canvas.width - vw) / 2) / vw,
      (y * this.canvas.height - (this.canvas.height - vh) / 2) / vh,
    ].map(value => Math.max(0, Math.min(1, value)));
    this.view = zoomView(this.view, anchor, factor);
  }
  drawText(draw, ox, oy, vw, vh) {
    const ctx = this.context;
    ctx.save();
    // Rasterize glyphs directly at the output resolution. HUD text stays fixed
    // in the fitted viewport while the map zooms beneath it.
    if (draw.world) {
      // Territory labels zoom with the map.
      const { zoom, x, y } = this.view;
      ctx.setTransform((vw / 1920) * zoom, 0, 0, (vh / 1080) * zoom, ox + x * vw, oy + y * vh);
    } else ctx.setTransform(vw / 1920, 0, 0, vh / 1080, ox, oy);
    ctx.font = `${draw.fontSize}px "Arial Narrow", Arial, sans-serif`;
    ctx.textBaseline = "middle";
    ctx.textAlign = draw.fix === "right" ? "right" : draw.fix === "left" ? "left" : "center";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#000";
    ctx.lineWidth = draw.outline * 2;
    ctx.fillStyle = `rgb(${draw.color.slice(0, 3).join(",")})`;
    let tx = draw.position[0] * 1920;
    const ty = (1 - draw.position[1]) * 1080,
      icon = draw.icon && this.sources.get(draw.icon);
    if (icon) {
      const [iw, ih] = draw.iconSize,
        gap = iw * 0.2,
        width = ctx.measureText(draw.text).width + draw.outline * 2,
        left = tx - (iw + gap + width) / 2;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(icon, left, ty - ih / 2, iw, ih);
      ctx.textAlign = "left";
      tx = left + iw + gap + draw.outline;
    }
    ctx.strokeText(draw.text, tx, ty);
    ctx.fillText(draw.text, tx, ty);
    ctx.restore();
  }
  drawHud(draw, ox, oy, vw, vh) {
    const ctx = this.context,
      [r, g, b, a = 1] = draw.color,
      color = `rgba(${r},${g},${b},${a})`;
    ctx.save();
    ctx.setTransform(vw / 1920, 0, 0, vh / 1080, ox, oy);
    ctx.globalAlpha = 1;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    if (draw.type === "huddot") {
      ctx.beginPath();
      ctx.arc(...draw.position, draw.radius, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#000";
      ctx.stroke();
    } else {
      ctx.setLineDash(draw.dash || []);
      const path = () => {
        ctx.beginPath();
        draw.points.forEach((point, index) => (index ? ctx.lineTo(...point) : ctx.moveTo(...point)));
      };
      if (draw.outline) {
        path();
        ctx.strokeStyle = "#000";
        ctx.lineWidth = draw.width + draw.outline * 2;
        ctx.stroke();
      }
      ctx.lineWidth = draw.width;
      if (draw.colors) {
        // Each segment blends between its ends' colors; the dash pattern carries
        // on from segment to segment.
        const css = ([r, g, b, a = 1]) => `rgba(${r},${g},${b},${a})`;
        let along = 0;
        for (let i = 1; i < draw.points.length; i++) {
          const [x0, y0] = draw.points[i - 1],
            [x1, y1] = draw.points[i],
            gradient = ctx.createLinearGradient(x0, y0, x1, y1);
          gradient.addColorStop(0, css(draw.colors[i - 1]));
          gradient.addColorStop(1, css(draw.colors[i]));
          ctx.lineDashOffset = along;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.strokeStyle = gradient;
          ctx.stroke();
          along += Math.hypot(x1 - x0, y1 - y0);
        }
      } else {
        path();
        ctx.strokeStyle = color;
        ctx.stroke();
      }
    }
    ctx.restore();
  }
  drawLocal() {
    const ctx = this.context,
      [mw, mh] = this.mapSize;
    const width = this.canvas.width,
      height = this.canvas.height;
    const scale = Math.min(width / mw, height / mh);
    const lineScale = Math.min(mw, 1920) / 1920;
    const vw = Math.trunc(mw * scale),
      vh = Math.trunc(mh * scale);
    const ox = Math.trunc((width - vw) / 2),
      oy = Math.trunc((height - vh) / 2);
    ctx.resetTransform();
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, width, height);
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, oy, vw, vh);
    ctx.clip();
    const { zoom, x, y } = this.view;
    ctx.setTransform(vw / mw * zoom, 0, 0, vh / mh * zoom, ox + x * vw, oy + y * vh);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "low";
    for (const draw of this.draws) {
      if (draw.type === "draft-land") {
        ctx.beginPath();
        for (const polygon of draw.polygons) {
          polygon.forEach(([x,y],i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
          ctx.closePath();
        }
        ctx.fillStyle = draw.team === 0 ? "rgba(30,80,255,.35)" : "rgba(255,35,35,.35)";
        ctx.fill("evenodd");
      } else if (draw.type === "text") {
        this.drawText(draw, ox, oy, vw, vh);
      } else if (draw.type === "hudline" || draw.type === "huddot") {
        this.drawHud(draw, ox, oy, vw, vh);
      } else if (draw.type === "image") {
        let image,
          position = [...draw.position],
          size;
        image = this.sources.get(draw.name);
        size = draw.size;
        if (!image) continue;
        const [dx, dy] = draw.direction || [1, 0];
        ctx.save();
        if (draw.screen) ctx.resetTransform();
        ctx.translate(...position);
        ctx.transform(dx, dy, -dy, dx, 0, 0);
        if (draw.flipY) ctx.scale(1, -1);
        ctx.globalAlpha = draw.alpha ?? 1;
        // The game's maps are pixel art; smoothing would blur their hard edges.
        ctx.imageSmoothingEnabled = draw.name !== "map";
        ctx.drawImage(image, -size[0] / 2, -size[1] / 2, ...size);
        ctx.restore();
      } else {
        const [r, g, b, a] = draw.color;
        ctx.fillStyle =
          ctx.strokeStyle = `rgba(${r * 255},${g * 255},${b * 255},${a})`;
        ctx.beginPath();
        if (draw.type === "circle") {
          ctx.arc(...draw.position, draw.radius, 0, Math.PI * 2);
          ctx.fill();
        } else {
          draw.points.forEach((point, index) =>
            index ? ctx.lineTo(...point) : ctx.moveTo(...point),
          );
          if (draw.type === "polygon") {
            ctx.closePath();
            ctx.fill();
          } else {
            // Widths use the native renderer's 1920-pixel reference viewport.
            // Keep them proportional to the map when resizing or zooming.
            // A larger map (the site's big maps) keeps the lines' width beside the units
            // as on a 1920 map.
            ctx.lineWidth = Math.max(draw.width, 1) * lineScale;
            ctx.lineJoin = "round";
            if (draw.type === "allied-border") {
              ctx.save();
              ctx.lineCap = "round";
              ctx.setLineDash([0, draw.spacing * lineScale]);
              ctx.stroke();
              ctx.restore();
            } else ctx.stroke();
          }
        }
      }
    }
    ctx.restore();
  }
  async finish() {
    if (this.recording) return super.finish();
    const started = performance.now();
    this.lastRequest = {
      kind: "render",
      width: this.canvas.width,
      height: this.canvas.height,
      mapSize: this.mapSize,
      draws: this.draws,
      record: false,
      present: true,
    };
    this.drawLocal();
    this.renderMs = performance.now() - started;
  }
  async referenceSnapshot() {
    await this.pending;
    const draws = this.draws;
    const canvas = this.canvas,
      context = this.context;
    const surface = new OffscreenCanvas(canvas.width, canvas.height);
    this.canvas = surface;
    this.context = surface.getContext("2d", { alpha: false });
    try {
      this.draws = draws;
      await super.finish();
      return new FileReaderSync().readAsDataURL(
        await surface.convertToBlob({ type: "image/png" }),
      );
    } finally {
      this.canvas = canvas;
      this.context = context;
    }
  }
}
