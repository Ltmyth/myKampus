/**
 * Lightweight, zero-dependency browser proctoring vision analyzer.
 * Detects:
 *  1. Camera inactive / stream muted or ended (`camera_off`)
 *  2. Camera lens blocked / obstructed (masking tape, privacy cover, finger, pitch-black frame) (`camera_blocked`)
 *  3. Candidate face not visible / camera turned away from face (`face_not_visible`)
 *
 * Designed to work reliably across all skin tones (including deeply melanated skin)
 * and across Chrome, Edge, Firefox, and Safari on both Windows and Ubuntu without external CDN models.
 */

let cachedFaceDetector = undefined;

function getNativeFaceDetector() {
  if (cachedFaceDetector !== undefined) return cachedFaceDetector;
  if (typeof window !== 'undefined' && 'FaceDetector' in window) {
    try {
      cachedFaceDetector = new window.FaceDetector({ fastMode: true, maxDetectedFaces: 3 });
    } catch (_) {
      cachedFaceDetector = null;
    }
  } else {
    cachedFaceDetector = null;
  }
  return cachedFaceDetector;
}

/**
 * Analyzes a single video frame on a small 160x120 offscreen canvas.
 * @param {HTMLVideoElement} videoEl
 * @param {HTMLCanvasElement} analysisCanvasEl
 * @returns {Promise<{status: 'camera_on'|'camera_off'|'camera_blocked'|'face_not_visible', reason: string, metrics: object}>}
 */
export async function analyzeWebcamFrame(videoEl, analysisCanvasEl) {
  if (!videoEl || !analysisCanvasEl) {
    return { status: 'camera_off', reason: 'Webcam element not initialized.', metrics: {} };
  }

  const stream = videoEl.srcObject;
  if (!stream || typeof stream.getVideoTracks !== 'function') {
    return { status: 'camera_off', reason: 'No active webcam stream detected.', metrics: {} };
  }

  const videoTracks = stream.getVideoTracks();
  const activeTrack = videoTracks.find((t) => t.readyState === 'live' && t.enabled && !t.muted);
  if (!activeTrack) {
    return {
      status: 'camera_off',
      reason: 'Webcam stream is muted, disabled, or disconnected.',
      metrics: { trackCount: videoTracks.length },
    };
  }

  if (videoEl.readyState < 2 || !videoEl.videoWidth || !videoEl.videoHeight) {
    return { status: 'camera_on', reason: 'Warming up webcam stream.', metrics: { warmingUp: true } };
  }

  const W = 160;
  const H = 120;
  analysisCanvasEl.width = W;
  analysisCanvasEl.height = H;
  const ctx = analysisCanvasEl.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return { status: 'camera_on', reason: 'Canvas context unavailable.', metrics: {} };
  }

  ctx.drawImage(videoEl, 0, 0, W, H);
  let imageData;
  try {
    imageData = ctx.getImageData(0, 0, W, H);
  } catch (_) {
    return { status: 'camera_on', reason: 'Unable to read frame pixels.', metrics: {} };
  }

  const data = imageData.data;
  const totalPixels = W * H;

  // 1. Compute luminance statistics, edge energy, quadrant uniformity, and YCbCr skin/foreground presence
  let sumY = 0;
  let sumY2 = 0;
  let edgeSum = 0;
  let edgeSamples = 0;

  let centerPixels = 0;
  let centerSkinPixels = 0;
  let centerSumY = 0;
  let centerSumY2 = 0;
  let borderSumY = 0;
  let borderPixels = 0;
  let centerEdgeSum = 0;
  let centerEdgeCount = 0;

  // Quadrant means to detect flat masking tape / paper / solid obstructions
  const qSum = [0, 0, 0, 0];
  const qCount = [0, 0, 0, 0];

  const lumaGrid = new Float32Array(totalPixels);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const idx = y * W + x;
      const p = idx * 4;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];

      const Y = 0.299 * r + 0.587 * g + 0.114 * b;
      lumaGrid[idx] = Y;
      sumY += Y;
      sumY2 += Y * Y;

      const qIdx = (y < H / 2 ? 0 : 2) + (x < W / 2 ? 0 : 1);
      qSum[qIdx] += Y;
      qCount[qIdx] += 1;

      // Central head/face region: x in [20%..80%], y in [8%..88%]
      const inCenter = x >= W * 0.2 && x <= W * 0.8 && y >= H * 0.08 && y <= H * 0.88;
      if (inCenter) {
        centerPixels++;
        centerSumY += Y;
        centerSumY2 += Y * Y;

        // Inclusive YCbCr skin chrominance detection (calibrated for light, medium, and deeply melanated skin)
        const Cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
        const Cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
        const isSkinYCbCr = Y >= 28 && Cb >= 72 && Cb <= 133 && Cr >= 129 && Cr <= 178 && r >= b * 0.95;
        if (isSkinYCbCr) {
          centerSkinPixels++;
        }
      } else {
        borderPixels++;
        borderSumY += Y;
      }

      // Compute spatial gradient (edge energy) every 2nd pixel
      if (x > 0 && y > 0 && (x & 1) === 0 && (y & 1) === 0) {
        const dx = Math.abs(Y - lumaGrid[idx - 1]);
        const dy = Math.abs(Y - lumaGrid[idx - W]);
        const grad = dx + dy;
        edgeSum += grad;
        edgeSamples++;
        if (inCenter) {
          centerEdgeSum += grad;
          centerEdgeCount++;
        }
      }
    }
  }

  const meanLuma = sumY / totalPixels;
  const variance = Math.max(0, sumY2 / totalPixels - meanLuma * meanLuma);
  const stdLuma = Math.sqrt(variance);
  const edgeEnergy = edgeSamples > 0 ? edgeSum / edgeSamples : 0;

  const centerMeanY = centerPixels > 0 ? centerSumY / centerPixels : meanLuma;
  const centerStdY = centerPixels > 0 ? Math.sqrt(Math.max(0, centerSumY2 / centerPixels - centerMeanY * centerMeanY)) : stdLuma;
  const borderMeanY = borderPixels > 0 ? borderSumY / borderPixels : meanLuma;
  const centerEdgeEnergy = centerEdgeCount > 0 ? centerEdgeSum / centerEdgeCount : edgeEnergy;
  const centerSkinRatio = centerPixels > 0 ? centerSkinPixels / centerPixels : 0;

  const qMeans = qSum.map((s, i) => (qCount[i] > 0 ? s / qCount[i] : meanLuma));
  const maxQDiff = Math.max(...qMeans) - Math.min(...qMeans);

  const metrics = {
    meanLuma: Number(meanLuma.toFixed(1)),
    stdLuma: Number(stdLuma.toFixed(1)),
    edgeEnergy: Number(edgeEnergy.toFixed(2)),
    centerSkinRatio: Number(centerSkinRatio.toFixed(3)),
    centerStdY: Number(centerStdY.toFixed(1)),
    centerEdgeEnergy: Number(centerEdgeEnergy.toFixed(2)),
    maxQDiff: Number(maxQDiff.toFixed(1)),
  };

  // --- CHECK 1: BLOCKED / OBSTRUCTED CAMERA ---
  // Case A: Pitch dark lens (privacy shutter, black electrical tape, covered lens)
  const isPitchDarkBlocked = meanLuma < 18 && stdLuma < 14;
  // Case B: Translucent cover (masking tape, paper, finger over lens) -> blurred/flat, near-zero edges & flat variance
  const isTranslucentBlocked = edgeEnergy < 2.6 && stdLuma < 17 && maxQDiff < 24;
  // Case C: Completely solid flat frame (virtual dummy frame or flat cover)
  const isSolidFlatBlocked = stdLuma < 7.5 && edgeEnergy < 1.8;

  if (isPitchDarkBlocked || isTranslucentBlocked || isSolidFlatBlocked) {
    return {
      status: 'camera_blocked',
      reason: isPitchDarkBlocked
        ? 'Camera lens appears completely dark or covered (privacy shutter or tape detected).'
        : 'Camera lens appears obstructed or covered (e.g. masking tape, paper, or finger blocking view).',
      metrics,
    };
  }

  // --- CHECK 2: FACE VISIBILITY / CAMERA TURNED AWAY ---
  // Try browser-native FaceDetector first if supported
  const nativeDetector = getNativeFaceDetector();
  if (nativeDetector) {
    try {
      const faces = await nativeDetector.detect(analysisCanvasEl);
      if (Array.isArray(faces) && faces.length > 0) {
        return {
          status: 'camera_on',
          reason: `Candidate face detected (${faces.length}).`,
          metrics: { ...metrics, nativeFaces: faces.length },
        };
      }
      // If native FaceDetector found 0 faces AND our visual heuristic also sees no face/foreground presence, flag face_not_visible
      if (centerSkinRatio < 0.035 && centerEdgeEnergy < 8.5) {
        return {
          status: 'face_not_visible',
          reason: 'Candidate face is not visible in the webcam view (camera may be turned away or candidate left view).',
          metrics: { ...metrics, nativeFaces: 0 },
        };
      }
    } catch (_) {
      // Fall through to universal heuristic below
    }
  }

  // Universal cross-browser heuristic for ceiling/wall/desk/turned-away/empty-frame detection:
  // A visible person sitting in front of the camera has either:
  //  - Meaningful skin-tone pixels in the center region (centerSkinRatio >= 0.025), OR
  //  - Strong head-and-shoulders foreground contrast & facial feature edges in center vs background
  const hasSkinPresence = centerSkinRatio >= 0.025;
  const hasStrongCenterFeatures = centerEdgeEnergy >= 7.0 && centerStdY >= 24 && Math.abs(centerMeanY - borderMeanY) >= 8;
  const looksLikeBlankWallOrCeiling = centerSkinRatio < 0.015 && (centerEdgeEnergy < 5.2 || centerStdY < 20);

  if (looksLikeBlankWallOrCeiling || (!hasSkinPresence && !hasStrongCenterFeatures)) {
    return {
      status: 'face_not_visible',
      reason: 'Candidate face not visible in webcam frame (camera appears pointed away or candidate is out of camera view).',
      metrics,
    };
  }

  return {
    status: 'camera_on',
    reason: 'Camera active and candidate visible.',
    metrics,
  };
}

/**
 * Captures a compressed JPEG data URL from the live video element.
 */
export function captureSnapshotDataUrl(videoEl, canvasEl, quality = 0.55) {
  if (!videoEl || !canvasEl || videoEl.readyState < 2 || !videoEl.videoWidth) {
    return '';
  }
  canvasEl.width = 320;
  canvasEl.height = 240;
  const ctx = canvasEl.getContext('2d');
  if (!ctx) return '';
  ctx.drawImage(videoEl, 0, 0, 320, 240);
  try {
    return canvasEl.toDataURL('image/jpeg', quality);
  } catch (_) {
    return '';
  }
}
