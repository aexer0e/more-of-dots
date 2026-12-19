import { invoke } from "./worker-ipc.js";

const FRONT_WIDTH = 8;

// Drawing commands come exclusively from the independently simulated replay.
export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.context = canvas.getContext("2d", { alpha: false });
    this.textures = new Map();
    this.textureData = new Map();
    this.sources = new Map();
    this.uploads = [];
    this.sequence = 0;
    this.pending = Promise.resolve();
  }
  texture(name, source) {
    this.sources.set(name, source);
    const encoded =
      source instanceof OffscreenCanvas
        ? source
            .convertToBlob({ type: "image/png" })
            .then((blob) => new FileReaderSync().readAsDataURL(blob))
        : Promise.resolve(source.png);
    this.uploads.push(
      encoded.then((data) => {
        const texture = { kind: "texture", name, png: data.split(",")[1] };
        this.textureData.set(name, texture);
        return texture;
      }),
    );
    this.textures.set(name, true);
  }
  // Replay-specific images change between replays; shared artwork stays decoded.
  forget(names) {
    for (const name of names) {
      this.sources.get(name)?.close?.();
      this.sources.delete(name);
      this.textures.delete(name);
      this.textureData.delete(name);
    }
    // Opening a replay restarts the native renderer, which needs every texture again.
    this.nativeUploaded = false;
  }
  begin(mapSize) {
    this.mapSize = mapSize;
    this.draws = [];
  }
  image(
    name,
    position,
    size,
    alpha = 1,
    direction = [1, 0],
    screen = false,
    flipY = false,
  ) {
    if (this.textures.has(name))
      this.draws.push({
        type: "image",
        name,
        position,
        size,
        alpha,
        direction,
        screen,
        flipY,
      });
  }
  polygon(points, color) {
    this.draws.push({ type: "polygon", points, color });
  }
  circle(position, radius, color) {
    this.draws.push({ type: "circle", position, radius, color });
  }
  text(
    name,
    text,
    position,
    color,
    fix = "left",
    fontSize = 60,
    outline = 1.5,
    { world = false, icon = null, iconSize = null } = {},
  ) {
    // `world` text follows the map when the player zooms; `icon` is an image drawn
    // left of the text, the pair centred on the position.
    const draw = { type: "text", name, text, position, color, fix, fontSize, outline };
    if (world) draw.world = true;
    if (icon) Object.assign(draw, { icon, iconSize });
    this.draws.push(draw);
  }
  // HUD shapes are in 1920 by 1080 HUD pixels, like text, and ignore the map's
  // zoom. Colors are 0 to 255 with an optional alpha; `colors`, one per point,
  // blends the line from point to point instead. Only the browser canvas draws
  // them for now.
  hudLine(points, color, width, outline = 0, dash = null, colors = null) {
    if (points.length >= 2) this.draws.push({ type: "hudline", points, color, width, outline, dash, colors });
  }
  hudDot(position, radius, color) {
    this.draws.push({ type: "huddot", position, radius, color });
  }
  alliedBorder(points) {
    if (points.length < 2) return;
    this.draws.push({
      type: "allied-border", points, color: [0.03, 0.05, 0.1, 0.55],
      width: FRONT_WIDTH * 0.7, spacing: 11.7,
    });
  }
  line(points, color = [0, 0, 0, 1], width = FRONT_WIDTH, smooth = 1) {
    if (points.length < 2) return;
    for (let pass = 0; pass < smooth; pass++) {
      const refined = [points[0].map(Math.fround)];
      const blend = (a, b, weight) =>
        pass === 0
          ? Math.fround(a * weight + b * (1 - weight))
          : Math.fround(
              Math.fround(a * weight) + Math.fround(b * (1 - weight)),
            );
      for (let i = 0; i < points.length - 1; i++) {
        const a = points[i],
          b = points[i + 1];
        refined.push(
          [blend(a[0], b[0], 0.75), blend(a[1], b[1], 0.75)],
          [blend(a[0], b[0], 0.25), blend(a[1], b[1], 0.25)],
        );
      }
      refined.push(points.at(-1).map(Math.fround));
      points = refined;
    }
    this.draws.push({ type: "line", points, color, width });
  }
  async finish() {
    const sequence = ++this.sequence;
    const uploads = this.uploads.splice(0),
      request = {
        kind: "render",
        width: this.canvas.width,
        height: this.canvas.height,
        mapSize: this.mapSize,
        draws: this.draws.filter((draw) => !draw.type.startsWith("hud")),
      };
    this.pending = this.pending
      .catch(() => {})
      .then(async () => {
        await Promise.all(uploads);
        request.textures = this.nativeUploaded
          ? []
          : [...this.textureData.values()];
        this.lastRequest = {
          ...request,
          textures: [...this.textureData.values()],
        };
        const started = performance.now();
        const pixels = await invoke("render_frame", { request });
        this.nativeUploaded = true;
        this.renderMs = performance.now() - started;
        if (sequence !== this.sequence) return;
        const rgb = new Uint8Array(pixels);
        if (rgb.length !== request.width * request.height * 3)
          throw new Error("Incomplete replay image.");
        if (
          !this.imageData ||
          this.imageData.width !== request.width ||
          this.imageData.height !== request.height
        )
          this.imageData = new ImageData(request.width, request.height);
        const rgba = this.imageData.data;
        for (let src = 0, dst = 0; src < rgb.length; src += 3, dst += 4) {
          rgba[dst] = rgb[src];
          rgba[dst + 1] = rgb[src + 1];
          rgba[dst + 2] = rgb[src + 2];
          rgba[dst + 3] = 255;
        }
        this.context.putImageData(this.imageData, 0, 0);
      });
    return this.pending;
  }
}
