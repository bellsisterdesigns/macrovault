import { Html5Qrcode } from 'html5-qrcode';

let scanner = null;

export async function startScanner(elementId, onScan) {
  await stopScanner();
  scanner = new Html5Qrcode(elementId, { verbose: false });
  const cameras = await Html5Qrcode.getCameras();
  const back = cameras.find((camera) => /back|rear|environment/i.test(camera.label)) || cameras[cameras.length - 1];
  const cameraId = back?.id || { facingMode: 'environment' };

  await scanner.start(
    cameraId,
    {
      fps: 8,
      qrbox: (viewWidth, viewHeight) => {
        const edge = Math.floor(Math.min(viewWidth, viewHeight) * 0.72);
        return { width: edge, height: Math.floor(edge * 0.62) };
      },
      aspectRatio: 1.333,
    },
    (decoded) => {
      onScan(decoded);
    },
    () => {},
  );
}

export async function stopScanner() {
  if (!scanner) return;
  try {
    const state = scanner.getState?.();
    if (state === 2 || state === 3) {
      await scanner.stop();
    }
  } catch {
    // Camera may already be stopped.
  }
  try {
    await scanner.clear();
  } catch {
    // Ignore clear errors when the node is gone.
  }
  scanner = null;
}
