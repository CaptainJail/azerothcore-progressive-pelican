import { Vector3 } from "three";
import type { Viewer } from "@roboto_/wotlk-viewer-core";

const RETRY_DELAYS_MS = [250, 500];

export const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

export function webgl2Available(): boolean {
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2");
    if (!context) return false;
    const extension = (context as WebGLRenderingContext).getExtension("WEBGL_lose_context");
    extension?.loseContext();
    return true;
  } catch {
    return false;
  }
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Comprueba que el PNG no salió transparente o casi vacío. */
export async function hasVisiblePixels(blob: Blob): Promise<boolean> {
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, 160 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return true;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let opaque = 0;
    for (let offset = 3; offset < pixels.length; offset += 4) {
      if (pixels[offset] > 8) opaque += 1;
    }
    return opaque > canvas.width * canvas.height * 0.01;
  } catch {
    return true;
  } finally {
    bitmap?.close();
  }
}

export interface AlphaBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface ReframeConfig {
  /** Cobertura objetivo sobre el lado más restrictivo del lienzo. */
  coverage: number;
  minCoverage: number;
  maxCoverage: number;
  /** Tolerancia de centrado como fracción del lienzo. */
  centerTolerance: number;
  /** Escala aplicada al acercar cuando el modelo toca un borde. */
  edgeScale: number;
  minScale: number;
  maxScale: number;
}

export interface CapturePose {
  frameSeconds: number;
  azimuthDeg: number;
  elevationDeg: number;
  /** Pose de reposo del personaje (el visor la usa como orientación base). */
  facing?: number;
  /** Fracción mínima de píxeles opacos para considerar el render no vacío. */
  minOpaqueRatio: number;
  reframe: ReframeConfig;
  /** Comprobación extra del PNG antes de aceptarlo. */
  acceptBlob?: (blob: Blob) => Promise<boolean>;
}

/** Mide el rectángulo visible real en el canvas; null si salió vacío o transparente. */
function measureAlphaBounds(canvas: HTMLCanvasElement, minOpaqueRatio: number): AlphaBounds | null {
  const width = canvas.width;
  const height = canvas.height;
  const probe = document.createElement("canvas");
  probe.width = width;
  probe.height = height;
  const context = probe.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(canvas, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height).data;
  let minX = width, minY = height, maxX = -1, maxY = -1, opaque = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (pixels[(y * width + x) * 4 + 3] > 8) {
        opaque += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (opaque < width * height * minOpaqueRatio) return null;
  return { minX, minY, maxX, maxY };
}

function touchesEdge(bounds: AlphaBounds, width: number, height: number): boolean {
  return bounds.minX <= 1 || bounds.minY <= 1 || bounds.maxX >= width - 2 || bounds.maxY >= height - 2;
}

function needsReframe(bounds: AlphaBounds, width: number, height: number, config: ReframeConfig): boolean {
  if (touchesEdge(bounds, width, height)) return true;
  const coverage = Math.max((bounds.maxX - bounds.minX + 1) / width, (bounds.maxY - bounds.minY + 1) / height);
  if (coverage < config.minCoverage || coverage > config.maxCoverage) return true;
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;
  return Math.abs(centerX - (width - 1) / 2) > width * config.centerTolerance || Math.abs(centerY - (height - 1) / 2) > height * config.centerTolerance;
}

/**
 * Corrige cámara y distancia para centrar el rectángulo visible y llevarlo a COVERAGE.
 * El bounding box de geometría no siempre coincide con la pose animada o las piezas adjuntas.
 * El paso de acercamiento se limita para que la perspectiva no haga oscilar el encuadre.
 */
function reframeOnBounds(viewer: Viewer, bounds: AlphaBounds, config: ReframeConfig): void {
  const canvas = viewer.canvas;
  const width = canvas.width;
  const height = canvas.height;
  const camera = viewer.camera;
  const target = viewer.controls.target;
  const distance = camera.position.distanceTo(target);
  if (!Number.isFinite(distance) || distance <= 0) return;
  const boxWidth = bounds.maxX - bounds.minX + 1;
  const boxHeight = bounds.maxY - bounds.minY + 1;
  let scale = Math.min((width * config.coverage) / boxWidth, (height * config.coverage) / boxHeight);
  if (touchesEdge(bounds, width, height)) scale = Math.min(scale, config.edgeScale);
  scale = Math.max(config.minScale, Math.min(config.maxScale, scale));
  if (!Number.isFinite(scale) || scale <= 0) return;
  camera.updateMatrixWorld();
  const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const up = new Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  const worldPerPixel = (2 * distance * Math.tan((camera.fov * Math.PI) / 360)) / height;
  const shift = right.multiplyScalar(((bounds.minX + bounds.maxX) / 2 - width / 2) * worldPerPixel);
  shift.addScaledVector(up, -((bounds.minY + bounds.maxY) / 2 - height / 2) * worldPerPixel);
  target.add(shift);
  camera.position.add(shift);
  const direction = camera.position.clone().sub(target).normalize();
  camera.position.copy(target).addScaledVector(direction, Math.max(camera.near * 4, distance / scale));
  camera.lookAt(target);
  viewer.controls.update();
}

/**
 * Encuadra el modelo en la pose pedida con autoencuadre por píxeles y devuelve un PNG transparente.
 * Reintenta si el primer frame sale vacío (compilación de shaders o texturas que terminan de decodificarse).
 */
export async function captureFramedImage(viewer: Viewer, pose: CapturePose): Promise<string | null> {
  if (viewer.instances.length === 0) return null;
  viewer.timeScale = 0;
  if (pose.facing !== undefined) viewer.facing = pose.facing;
  viewer.frame(pose.frameSeconds);
  const target = viewer.controls.target;
  const distance = viewer.camera.position.distanceTo(target);
  if (!Number.isFinite(distance) || distance <= 0) return null;
  const azimuth = (pose.azimuthDeg * Math.PI) / 180;
  const elevation = (pose.elevationDeg * Math.PI) / 180;
  const horizontal = distance * Math.cos(elevation);
  viewer.camera.position.set(
    target.x + horizontal * Math.cos(azimuth),
    target.y + distance * Math.sin(elevation),
    target.z + horizontal * Math.sin(azimuth),
  );
  viewer.camera.lookAt(target);
  viewer.controls.update();
  let emptyRetries = 0;
  for (let iteration = 0; iteration < 16; iteration += 1) {
    viewer.render(0);
    const canvas = viewer.canvas;
    const bounds = measureAlphaBounds(canvas, pose.minOpaqueRatio);
    if (!bounds) {
      if (emptyRetries >= RETRY_DELAYS_MS.length) return null;
      await sleep(RETRY_DELAYS_MS[emptyRetries]);
      emptyRetries += 1;
      continue;
    }
    if (needsReframe(bounds, canvas.width, canvas.height, pose.reframe)) {
      reframeOnBounds(viewer, bounds, pose.reframe);
      continue;
    }
    const blob = await canvasToPng(canvas);
    if (blob && blob.size >= 64 && (!pose.acceptBlob || (await pose.acceptBlob(blob)))) {
      return await blobToDataUrl(blob);
    }
    await sleep(150);
  }
  return null;
}
