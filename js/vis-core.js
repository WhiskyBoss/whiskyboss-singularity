/* WhiskyBoss Singularity #1005 — Vision engine (vis)
   Copyright (c) WhiskyBoss, All Rights Reserved. Fingerprint: WHISKYBOSS-SINGULARITY-1005
   Image operations (convolution/edge/threshold/morphology), OCR template matching
   against a large glyph-variant catalog, Haar-like face detection and blob object
   detection on synthetic scenes (vis-data-p*.js, lazily read).
   Synthetic scenes are labelled 示意/模擬 in the UI. Canvas only inside open(). */
(function () {
'use strict';

/* ---------------- utilities ---------------- */
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function isNum(v) { return typeof v === 'number' && isFinite(v); }
function round4(v) { return Math.round(v * 10000) / 10000; }
function rng(seed) {
  var s = (seed >>> 0) || 1;
  return function () {
    s = (s + 0x6D2B79F5) >>> 0;
    var t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------- image container ----------------
   {w,h,channels:1|3,data:Uint8ClampedArray} row-major, channels interleaved. */
function makeImage(w, h, channels, fill) {
  channels = channels || 1;
  var data = new Uint8ClampedArray(w * h * channels);
  if (fill) data.fill(fill);
  return { w: w, h: h, channels: channels, data: data };
}
function cloneImage(img) {
  return {
    w: img.w, h: img.h, channels: img.channels,
    data: new Uint8ClampedArray(img.data)
  };
}
function idx(img, x, y, c) {
  return (y * img.w + x) * img.channels + (c || 0);
}
function getPixel(img, x, y, c) {
  x = clamp(Math.round(x), 0, img.w - 1);
  y = clamp(Math.round(y), 0, img.h - 1);
  return img.data[idx(img, x, y, c || 0)];
}
function setPixel(img, x, y, value, c) {
  x = Math.round(x); y = Math.round(y);
  if (x < 0 || y < 0 || x >= img.w || y >= img.h) return;
  if (img.channels === 3 && Array.isArray(value)) {
    var i = idx(img, x, y, 0);
    img.data[i] = value[0]; img.data[i + 1] = value[1]; img.data[i + 2] = value[2];
  } else {
    img.data[idx(img, x, y, c || 0)] = value;
  }
}
function toGray(img) {
  if (img.channels === 1) return cloneImage(img);
  var out = makeImage(img.w, img.h, 1);
  for (var i = 0, j = 0; i < img.data.length; i += 3, j++) {
    out.data[j] = 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2];
  }
  return out;
}
function grayToColor(img) {
  var out = makeImage(img.w, img.h, 3);
  for (var i = 0, j = 0; j < img.data.length; i += 3, j++) {
    out.data[i] = img.data[j];
    out.data[i + 1] = img.data[j];
    out.data[i + 2] = img.data[j];
  }
  return out;
}
function imageStats(img) {
  var gray = img.channels === 1 ? img : toGray(img);
  var min = 255, max = 0, sum = 0, sum2 = 0;
  for (var i = 0; i < gray.data.length; i++) {
    var v = gray.data[i];
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v; sum2 += v * v;
  }
  var n = gray.data.length;
  var mean = sum / n;
  var variance = Math.max(0, sum2 / n - mean * mean);
  return {
    min: min, max: max, mean: round4(mean),
    std: round4(Math.sqrt(variance)), pixels: n
  };
}
function histogram(img) {
  var gray = img.channels === 1 ? img : toGray(img);
  var hist = new Array(256).fill(0);
  for (var i = 0; i < gray.data.length; i++) hist[gray.data[i]]++;
  return hist;
}
function mapPixels(img, fn) {
  var gray = img.channels === 1 ? img : toGray(img);
  var out = makeImage(gray.w, gray.h, 1);
  for (var i = 0; i < gray.data.length; i++) out.data[i] = fn(gray.data[i], i);
  return out;
}
function invert(img) { return mapPixels(img, function (v) { return 255 - v; }); }
function adjustBrightnessContrast(img, brightness, contrast) {
  return mapPixels(img, function (v) {
    return clamp((v - 128) * contrast + 128 + brightness, 0, 255);
  });
}
function gammaCorrect(img, gamma) {
  var lut = [];
  for (var i = 0; i < 256; i++) lut.push(255 * Math.pow(i / 255, gamma));
  return mapPixels(img, function (v) { return lut[v]; });
}
function addNoise(img, amount, seed) {
  var rand = rng(seed || 42);
  return mapPixels(img, function (v) {
    return clamp(v + (rand() - 0.5) * 2 * amount, 0, 255);
  });
}
function equalizeHistogram(img) {
  var gray = img.channels === 1 ? img : toGray(img);
  var hist = histogram(gray);
  var cdf = [], running = 0;
  for (var i = 0; i < 256; i++) { running += hist[i]; cdf.push(running); }
  var total = gray.data.length;
  var cdfMin = cdf.find(function (v) { return v > 0; }) || 0;
  var lut = cdf.map(function (v) {
    return total > cdfMin ? Math.round((v - cdfMin) / (total - cdfMin) * 255) : 0;
  });
  return mapPixels(gray, function (v) { return lut[v]; });
}

/* ---------------- drawing (synthetic scenes) ---------------- */
function fillRect(img, x, y, w, h, value) {
  for (var yy = Math.round(y); yy < Math.round(y + h); yy++) {
    for (var xx = Math.round(x); xx < Math.round(x + w); xx++) {
      setPixel(img, xx, yy, value);
    }
  }
}
function fillCircle(img, cx, cy, r, value) {
  for (var yy = Math.floor(cy - r); yy <= Math.ceil(cy + r); yy++) {
    for (var xx = Math.floor(cx - r); xx <= Math.ceil(cx + r); xx++) {
      var dx = xx - cx, dy = yy - cy;
      if (dx * dx + dy * dy <= r * r) setPixel(img, xx, yy, value);
    }
  }
}
function fillEllipse(img, cx, cy, rx, ry, value) {
  for (var yy = Math.floor(cy - ry); yy <= Math.ceil(cy + ry); yy++) {
    for (var xx = Math.floor(cx - rx); xx <= Math.ceil(cx + rx); xx++) {
      var dx = (xx - cx) / rx, dy = (yy - cy) / ry;
      if (dx * dx + dy * dy <= 1) setPixel(img, xx, yy, value);
    }
  }
}
function drawLine(img, x0, y0, x1, y1, value, thickness) {
  var steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1) * 2;
  var t = thickness || 1;
  for (var i = 0; i <= steps; i++) {
    var x = x0 + (x1 - x0) * i / steps;
    var y = y0 + (y1 - y0) * i / steps;
    if (t <= 1) setPixel(img, x, y, value);
    else fillCircle(img, x, y, t / 2, value);
  }
}
function fillTriangle(img, x0, y0, x1, y1, x2, y2, value) {
  var minX = Math.floor(Math.min(x0, x1, x2)), maxX = Math.ceil(Math.max(x0, x1, x2));
  var minY = Math.floor(Math.min(y0, y1, y2)), maxY = Math.ceil(Math.max(y0, y1, y2));
  var den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
  if (Math.abs(den) < 1e-9) return;
  for (var y = minY; y <= maxY; y++) {
    for (var x = minX; x <= maxX; x++) {
      var a = ((y1 - y2) * (x - x2) + (x2 - x1) * (y - y2)) / den;
      var b = ((y2 - y0) * (x - x2) + (x0 - x2) * (y - y2)) / den;
      var c = 1 - a - b;
      if (a >= 0 && b >= 0 && c >= 0) setPixel(img, x, y, value);
    }
  }
}
function strokeRect(img, x, y, w, h, value, thickness) {
  var t = thickness || 2;
  fillRect(img, x, y, w, t, value);
  fillRect(img, x, y + h - t, w, t, value);
  fillRect(img, x, y, t, h, value);
  fillRect(img, x + w - t, y, t, h, value);
}

/* ---------------- thresholding ---------------- */
function threshold(img, value, invertFlag) {
  return mapPixels(img, function (v) {
    var on = v > value;
    if (invertFlag) on = !on;
    return on ? 255 : 0;
  });
}
function otsuThreshold(img) {
  var hist = histogram(img);
  var total = hist.reduce(function (a, b) { return a + b; }, 0);
  var sumAll = 0;
  for (var i = 0; i < 256; i++) sumAll += i * hist[i];
  var sumB = 0, weightB = 0, best = 0, bestVar = -1;
  for (var t = 0; t < 256; t++) {
    weightB += hist[t];
    if (weightB === 0) continue;
    var weightF = total - weightB;
    if (weightF === 0) break;
    sumB += t * hist[t];
    var meanB = sumB / weightB;
    var meanF = (sumAll - sumB) / weightF;
    var between = weightB * weightF * (meanB - meanF) * (meanB - meanF);
    if (between > bestVar) { bestVar = between; best = t; }
  }
  return best;
}
function otsuBinarize(img, invertFlag) {
  return threshold(img, otsuThreshold(img), invertFlag);
}
/* Adaptive mean threshold using an integral image (window radius, offset C). */
function adaptiveThreshold(img, radius, c, invertFlag) {
  var gray = img.channels === 1 ? img : toGray(img);
  radius = radius || 8;
  c = isNum(c) ? c : 5;
  var integral = integralImage(gray);
  var out = makeImage(gray.w, gray.h, 1);
  for (var y = 0; y < gray.h; y++) {
    for (var x = 0; x < gray.w; x++) {
      var x0 = Math.max(0, x - radius), x1 = Math.min(gray.w - 1, x + radius);
      var y0 = Math.max(0, y - radius), y1 = Math.min(gray.h - 1, y + radius);
      var sum = rectSum(integral, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
      var mean = sum / ((x1 - x0 + 1) * (y1 - y0 + 1));
      var on = gray.data[y * gray.w + x] > mean - c;
      if (invertFlag) on = !on;
      out.data[y * gray.w + x] = on ? 255 : 0;
    }
  }
  return out;
}

/* ---------------- integral image ---------------- */
function integralImage(img) {
  var gray = img.channels === 1 ? img : toGray(img);
  var w = gray.w + 1, h = gray.h + 1;
  var data = new Float64Array(w * h);
  for (var y = 0; y < gray.h; y++) {
    var rowSum = 0;
    for (var x = 0; x < gray.w; x++) {
      rowSum += gray.data[y * gray.w + x];
      data[(y + 1) * w + (x + 1)] = data[y * w + (x + 1)] + rowSum;
    }
  }
  return { w: w, h: h, data: data, srcW: gray.w, srcH: gray.h };
}
function rectSum(integral, x, y, w, h) {
  var x2 = clamp(Math.round(x + w), 0, integral.srcW);
  var y2 = clamp(Math.round(y + h), 0, integral.srcH);
  x = clamp(Math.round(x), 0, integral.srcW);
  y = clamp(Math.round(y), 0, integral.srcH);
  var stride = integral.w;
  var d = integral.data;
  return d[y2 * stride + x2] - d[y * stride + x2] -
    d[y2 * stride + x] + d[y * stride + x];
}
function rectMean(integral, x, y, w, h) {
  /* Area must match rectSum's rounded/clamped bounds, otherwise fractional
     Haar windows get biased means and uniform images score as faces. */
  var x0 = clamp(Math.round(x), 0, integral.srcW);
  var y0 = clamp(Math.round(y), 0, integral.srcH);
  var x1 = clamp(Math.round(x + w), 0, integral.srcW);
  var y1 = clamp(Math.round(y + h), 0, integral.srcH);
  var area = Math.max(1, (x1 - x0) * (y1 - y0));
  return rectSum(integral, x, y, w, h) / area;
}

/* ---------------- convolution & kernels ---------------- */
var KERNEL_KINDS = ['gaussian', 'box', 'sharpen', 'sobel-x', 'sobel-y',
  'laplacian', 'emboss', 'prewitt-x', 'prewitt-y', 'edge-detect'];
/* Build a kernel by kind code (catalog schema) or name. Returns
   {size, weights:[row-major], sum, center, energy}. */
function makeKernel(kind, param, size) {
  var code = typeof kind === 'string' ? KERNEL_KINDS.indexOf(kind) : kind;
  param = isNum(param) ? param : 1;
  size = size || 3;
  if (size % 2 === 0) size += 1;
  var weights = new Array(size * size).fill(0);
  var half = Math.floor(size / 2);
  var x, y;
  if (code === 0) { /* gaussian, param = sigma */
    var sigma = Math.max(0.2, param);
    var total = 0;
    for (y = -half; y <= half; y++) {
      for (x = -half; x <= half; x++) {
        var v = Math.exp(-(x * x + y * y) / (2 * sigma * sigma));
        weights[(y + half) * size + (x + half)] = v;
        total += v;
      }
    }
    weights = weights.map(function (w) { return w / total; });
  } else if (code === 1) { /* box */
    weights = weights.map(function () { return 1 / (size * size); });
  } else if (code === 2) { /* sharpen, param = amount */
    size = 3;
    weights = [0, -param, 0, -param, 1 + 4 * param, -param, 0, -param, 0];
  } else if (code === 3) { /* sobel-x */
    size = 3;
    weights = [-1, 0, 1, -2, 0, 2, -1, 0, 1].map(function (w) { return w * param; });
  } else if (code === 4) { /* sobel-y */
    size = 3;
    weights = [-1, -2, -1, 0, 0, 0, 1, 2, 1].map(function (w) { return w * param; });
  } else if (code === 5) { /* laplacian */
    size = 3;
    weights = [0, 1, 0, 1, -4, 1, 0, 1, 0].map(function (w) { return w * param; });
  } else if (code === 6) { /* emboss */
    size = 3;
    weights = [-2, -1, 0, -1, 1, 1, 0, 1, 2].map(function (w) { return w * param; });
  } else if (code === 7) { /* prewitt-x */
    size = 3;
    weights = [-1, 0, 1, -1, 0, 1, -1, 0, 1].map(function (w) { return w * param; });
  } else if (code === 8) { /* prewitt-y */
    size = 3;
    weights = [-1, -1, -1, 0, 0, 0, 1, 1, 1].map(function (w) { return w * param; });
  } else { /* edge-detect (all neighbours) */
    size = 3;
    weights = [-1, -1, -1, -1, 8, -1, -1, -1, -1].map(function (w) { return w * param; });
  }
  var sum = weights.reduce(function (a, b) { return a + b; }, 0);
  var energy = weights.reduce(function (a, b) { return a + b * b; }, 0);
  return {
    kind: KERNEL_KINDS[code] || 'unknown', kindCode: code,
    size: size, weights: weights, sum: sum,
    center: weights[Math.floor(weights.length / 2)], energy: energy
  };
}
function convolve(img, kernel, opts) {
  opts = opts || {};
  var gray = img.channels === 1 ? img : toGray(img);
  var size = kernel.size || Math.round(Math.sqrt(kernel.weights.length));
  var half = Math.floor(size / 2);
  var divisor = isNum(opts.divisor) ? opts.divisor : 1;
  var offset = opts.offset || 0;
  var out = makeImage(gray.w, gray.h, 1);
  for (var y = 0; y < gray.h; y++) {
    for (var x = 0; x < gray.w; x++) {
      var acc = 0;
      for (var ky = -half; ky <= half; ky++) {
        var sy = clamp(y + ky, 0, gray.h - 1);
        for (var kx = -half; kx <= half; kx++) {
          var sx = clamp(x + kx, 0, gray.w - 1);
          acc += gray.data[sy * gray.w + sx] *
            kernel.weights[(ky + half) * size + (kx + half)];
        }
      }
      out.data[y * gray.w + x] = clamp(acc / divisor + offset, 0, 255);
    }
  }
  return out;
}
function boxBlur(img, radius) {
  radius = radius || 1;
  return convolve(img, makeKernel(1, 1, radius * 2 + 1));
}
function gaussianBlur(img, sigma) {
  sigma = sigma || 1;
  var size = Math.max(3, Math.ceil(sigma * 3) * 2 + 1);
  return convolve(img, makeKernel(0, sigma, size));
}
function medianFilter(img) {
  var gray = img.channels === 1 ? img : toGray(img);
  var out = makeImage(gray.w, gray.h, 1);
  var windowVals = new Array(9);
  for (var y = 0; y < gray.h; y++) {
    for (var x = 0; x < gray.w; x++) {
      var n = 0;
      for (var dy = -1; dy <= 1; dy++) {
        for (var dx = -1; dx <= 1; dx++) {
          windowVals[n++] = getPixel(gray, x + dx, y + dy);
        }
      }
      windowVals.sort(function (a, b) { return a - b; });
      out.data[y * gray.w + x] = windowVals[4];
    }
  }
  return out;
}
function unsharpMask(img, amount, sigma) {
  var gray = img.channels === 1 ? img : toGray(img);
  var blurred = gaussianBlur(gray, sigma || 1);
  var out = makeImage(gray.w, gray.h, 1);
  for (var i = 0; i < gray.data.length; i++) {
    out.data[i] = clamp(gray.data[i] + amount * (gray.data[i] - blurred.data[i]), 0, 255);
  }
  return out;
}

/* ---------------- gradients & edges ---------------- */
function sobel(img) {
  var gray = img.channels === 1 ? img : toGray(img);
  var gx = makeImage(gray.w, gray.h, 1);
  var gy = makeImage(gray.w, gray.h, 1);
  var mag = makeImage(gray.w, gray.h, 1);
  var dir = new Float32Array(gray.w * gray.h);
  var kx = makeKernel(3, 1).weights;
  var ky = makeKernel(4, 1).weights;
  for (var y = 0; y < gray.h; y++) {
    for (var x = 0; x < gray.w; x++) {
      var sx = 0, sy = 0;
      for (var dy = -1; dy <= 1; dy++) {
        for (var dx = -1; dx <= 1; dx++) {
          var v = getPixel(gray, x + dx, y + dy);
          var ki = (dy + 1) * 3 + (dx + 1);
          sx += v * kx[ki];
          sy += v * ky[ki];
        }
      }
      var i = y * gray.w + x;
      gx.data[i] = clamp(Math.abs(sx), 0, 255);
      gy.data[i] = clamp(Math.abs(sy), 0, 255);
      mag.data[i] = clamp(Math.sqrt(sx * sx + sy * sy), 0, 255);
      dir[i] = Math.atan2(sy, sx);
    }
  }
  return { gx: gx, gy: gy, magnitude: mag, direction: dir };
}
function edgeDensity(edgeImg, thresholdValue) {
  var t = isNum(thresholdValue) ? thresholdValue : 60;
  var count = 0;
  for (var i = 0; i < edgeImg.data.length; i++) {
    if (edgeImg.data[i] > t) count++;
  }
  return count / Math.max(1, edgeImg.data.length);
}
/* Canny: gaussian blur -> sobel -> non-maximum suppression -> hysteresis. */
function canny(img, low, high, sigma) {
  low = isNum(low) ? low : 40;
  high = isNum(high) ? high : 110;
  var blurred = gaussianBlur(img, sigma || 1);
  var grad = sobel(blurred);
  var w = blurred.w, h = blurred.h;
  var mag = grad.magnitude.data;
  var suppressed = new Float32Array(w * h);
  for (var y = 1; y < h - 1; y++) {
    for (var x = 1; x < w - 1; x++) {
      var i = y * w + x;
      var angle = grad.direction[i] * 180 / Math.PI;
      if (angle < 0) angle += 180;
      var n1, n2;
      if (angle < 22.5 || angle >= 157.5) { n1 = mag[i - 1]; n2 = mag[i + 1]; }
      else if (angle < 67.5) { n1 = mag[i - w + 1]; n2 = mag[i + w - 1]; }
      else if (angle < 112.5) { n1 = mag[i - w]; n2 = mag[i + w]; }
      else { n1 = mag[i - w - 1]; n2 = mag[i + w + 1]; }
      suppressed[i] = (mag[i] >= n1 && mag[i] >= n2) ? mag[i] : 0;
    }
  }
  var out = makeImage(w, h, 1);
  var stack = [];
  for (var k = 0; k < w * h; k++) {
    if (suppressed[k] >= high) { out.data[k] = 255; stack.push(k); }
  }
  while (stack.length) {
    var cur = stack.pop();
    var cx = cur % w, cy = Math.floor(cur / w);
    for (var dy = -1; dy <= 1; dy++) {
      for (var dx = -1; dx <= 1; dx++) {
        var nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        var ni = ny * w + nx;
        if (out.data[ni] === 0 && suppressed[ni] >= low) {
          out.data[ni] = 255;
          stack.push(ni);
        }
      }
    }
  }
  return out;
}

/* ---------------- morphology (binary/gray) ---------------- */
function morph(img, radius, mode) {
  var gray = img.channels === 1 ? img : toGray(img);
  radius = radius || 1;
  var out = makeImage(gray.w, gray.h, 1);
  for (var y = 0; y < gray.h; y++) {
    for (var x = 0; x < gray.w; x++) {
      var best = mode === 'erode' ? 255 : 0;
      for (var dy = -radius; dy <= radius; dy++) {
        for (var dx = -radius; dx <= radius; dx++) {
          var v = getPixel(gray, x + dx, y + dy);
          if (mode === 'erode') best = Math.min(best, v);
          else best = Math.max(best, v);
        }
      }
      out.data[y * gray.w + x] = best;
    }
  }
  return out;
}
function erode(img, radius) { return morph(img, radius, 'erode'); }
function dilate(img, radius) { return morph(img, radius, 'dilate'); }
function morphOpen(img, radius) { return dilate(erode(img, radius), radius); }
function morphClose(img, radius) { return erode(dilate(img, radius), radius); }
function morphGradient(img, radius) {
  var d = dilate(img, radius), e = erode(img, radius);
  var out = makeImage(d.w, d.h, 1);
  for (var i = 0; i < d.data.length; i++) out.data[i] = d.data[i] - e.data[i];
  return out;
}

/* ---------------- geometric transforms ---------------- */
function crop(img, x, y, w, h) {
  var out = makeImage(w, h, img.channels);
  for (var yy = 0; yy < h; yy++) {
    for (var xx = 0; xx < w; xx++) {
      for (var c = 0; c < img.channels; c++) {
        out.data[idx(out, xx, yy, c)] = getPixel(img, x + xx, y + yy, c);
      }
    }
  }
  return out;
}
function resize(img, newW, newH, bilinear) {
  var gray = img.channels === 1 ? img : toGray(img);
  var out = makeImage(newW, newH, 1);
  for (var y = 0; y < newH; y++) {
    for (var x = 0; x < newW; x++) {
      var sx = x * gray.w / newW;
      var sy = y * gray.h / newH;
      if (!bilinear) {
        out.data[y * newW + x] = getPixel(gray, Math.floor(sx), Math.floor(sy));
      } else {
        var x0 = Math.floor(sx), y0 = Math.floor(sy);
        var fx = sx - x0, fy = sy - y0;
        var v = getPixel(gray, x0, y0) * (1 - fx) * (1 - fy) +
          getPixel(gray, x0 + 1, y0) * fx * (1 - fy) +
          getPixel(gray, x0, y0 + 1) * (1 - fx) * fy +
          getPixel(gray, x0 + 1, y0 + 1) * fx * fy;
        out.data[y * newW + x] = v;
      }
    }
  }
  return out;
}
function flipHorizontal(img) {
  var out = makeImage(img.w, img.h, img.channels);
  for (var y = 0; y < img.h; y++) {
    for (var x = 0; x < img.w; x++) {
      for (var c = 0; c < img.channels; c++) {
        out.data[idx(out, img.w - 1 - x, y, c)] = img.data[idx(img, x, y, c)];
      }
    }
  }
  return out;
}
function rotate90(img, times) {
  var result = cloneImage(img);
  var n = ((times || 1) % 4 + 4) % 4;
  for (var t = 0; t < n; t++) {
    var out = makeImage(result.h, result.w, result.channels);
    for (var y = 0; y < result.h; y++) {
      for (var x = 0; x < result.w; x++) {
        for (var c = 0; c < result.channels; c++) {
          out.data[idx(out, result.h - 1 - y, x, c)] = result.data[idx(result, x, y, c)];
        }
      }
    }
    result = out;
  }
  return result;
}

/* ---------------- connected components & blobs ---------------- */
/* Binary image (nonzero = foreground). 4- or 8-connectivity flood fill. */
function connectedComponents(binary, connectivity) {
  var w = binary.w, h = binary.h;
  var labels = new Int32Array(w * h).fill(-1);
  var components = [];
  var dirs = connectivity === 4
    ? [[1, 0], [-1, 0], [0, 1], [0, -1]]
    : [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  for (var y = 0; y < h; y++) {
    for (var x = 0; x < w; x++) {
      var start = y * w + x;
      if (!binary.data[start] || labels[start] >= 0) continue;
      var id = components.length;
      var stack = [start];
      labels[start] = id;
      var pixels = [];
      var minX = x, maxX = x, minY = y, maxY = y, sumX = 0, sumY = 0;
      while (stack.length) {
        var cur = stack.pop();
        var cx = cur % w, cy = Math.floor(cur / w);
        pixels.push(cur);
        sumX += cx; sumY += cy;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        for (var d = 0; d < dirs.length; d++) {
          var nx = cx + dirs[d][0], ny = cy + dirs[d][1];
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          var ni = ny * w + nx;
          if (binary.data[ni] && labels[ni] < 0) {
            labels[ni] = id;
            stack.push(ni);
          }
        }
      }
      components.push({
        id: id, area: pixels.length, pixels: pixels,
        x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1,
        centroid: { x: sumX / pixels.length, y: sumY / pixels.length }
      });
    }
  }
  return { labels: labels, components: components };
}
function blobFeatures(comp) {
  var bboxArea = comp.w * comp.h;
  var fillRatio = comp.area / Math.max(1, bboxArea);
  var aspect = comp.w / Math.max(1, comp.h);
  /* perimeter estimate: boundary pixels */
  var perimeter = 2 * (comp.w + comp.h) * Math.sqrt(Math.max(0.05, fillRatio));
  var circularity = clamp(4 * Math.PI * comp.area / Math.max(1, perimeter * perimeter), 0, 1);
  return {
    area: comp.area, fillRatio: round4(fillRatio), aspect: round4(aspect),
    circularity: round4(circularity), perimeter: round4(perimeter)
  };
}
function classifyBlob(comp) {
  var f = blobFeatures(comp);
  if (f.fillRatio > 0.88) return 'rectangle';
  if (f.fillRatio > 0.68 && f.fillRatio < 0.86 && f.aspect > 0.75 && f.aspect < 1.35) return 'circle';
  if (f.fillRatio > 0.38 && f.fillRatio < 0.62) return 'triangle';
  if (f.aspect > 2.2 || f.aspect < 0.45) return 'bar';
  return 'blob';
}
/* Object detection on synthetic scenes: Otsu, invert if bg is bright,
   components filtered by area, classified by shape features. */
function detectObjects(img, opts) {
  opts = opts || {};
  var gray = img.channels === 1 ? img : toGray(img);
  var t = otsuThreshold(gray);
  var stats = imageStats(gray);
  /* foreground = minority side of the threshold */
  var above = 0;
  for (var i = 0; i < gray.data.length; i++) if (gray.data[i] > t) above++;
  var fgIsBright = above < gray.data.length / 2;
  var binary = threshold(gray, t, !fgIsBright);
  if (opts.open) binary = morphOpen(binary, 1);
  var result = connectedComponents(binary, 8);
  var minArea = opts.minArea || 60;
  var maxArea = opts.maxArea || gray.w * gray.h * 0.6;
  return result.components
    .filter(function (c) { return c.area >= minArea && c.area <= maxArea; })
    .map(function (c) {
      var f = blobFeatures(c);
      return {
        x: c.x, y: c.y, w: c.w, h: c.h, area: c.area,
        centroid: c.centroid, label: classifyBlob(c),
        fillRatio: f.fillRatio, aspect: f.aspect, circularity: f.circularity,
        meanIntensity: round4(meanInBox(gray, c.x, c.y, c.w, c.h))
      };
    })
    .sort(function (a, b) { return b.area - a.area; });
}
function meanInBox(img, x, y, w, h) {
  var sum = 0, n = 0;
  for (var yy = Math.max(0, y); yy < Math.min(img.h, y + h); yy++) {
    for (var xx = Math.max(0, x); xx < Math.min(img.w, x + w); xx++) {
      sum += img.data[yy * img.w + xx];
      n++;
    }
  }
  return n ? sum / n : 0;
}

/* ---------------- template matching ---------------- */
function iou(a, b) {
  var x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y);
  var x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h);
  if (x1 <= x0 || y1 <= y0) return 0;
  var inter = (x1 - x0) * (y1 - y0);
  return inter / (a.w * a.h + b.w * b.h - inter);
}
function nonMaxSuppression(boxes, iouThreshold) {
  var sorted = boxes.slice().sort(function (a, b) { return b.score - a.score; });
  var kept = [];
  sorted.forEach(function (box) {
    var suppressed = kept.some(function (k) { return iou(k, box) > (iouThreshold || 0.4); });
    if (!suppressed) kept.push(box);
  });
  return kept;
}
/* Normalized cross-correlation template matching. Returns best matches. */
function templateMatch(img, template, opts) {
  opts = opts || {};
  var gray = img.channels === 1 ? img : toGray(img);
  var tpl = template.channels === 1 ? template : toGray(template);
  var n = tpl.w * tpl.h;
  var tplMean = 0;
  for (var i = 0; i < n; i++) tplMean += tpl.data[i];
  tplMean /= n;
  var tplVar = 0;
  for (var j = 0; j < n; j++) tplVar += (tpl.data[j] - tplMean) * (tpl.data[j] - tplMean);
  var tplStd = Math.sqrt(tplVar) || 1;
  var integral = integralImage(gray);
  var results = [];
  var step = opts.step || 1;
  for (var y = 0; y + tpl.h <= gray.h; y += step) {
    for (var x = 0; x + tpl.w <= gray.w; x += step) {
      var mean = rectMean(integral, x, y, tpl.w, tpl.h);
      var num = 0, den = 0;
      for (var ty = 0; ty < tpl.h; ty++) {
        for (var tx = 0; tx < tpl.w; tx++) {
          var tv = tpl.data[ty * tpl.w + tx] - tplMean;
          var iv = gray.data[(y + ty) * gray.w + (x + tx)] - mean;
          num += tv * iv;
          den += iv * iv;
        }
      }
      var score = num / (tplStd * (Math.sqrt(den) || 1));
      results.push({ x: x, y: y, w: tpl.w, h: tpl.h, score: round4(score) });
    }
  }
  results.sort(function (a, b) { return b.score - a.score; });
  if (opts.topK) {
    return nonMaxSuppression(
      results.filter(function (r) { return r.score >= (opts.minScore || 0.5); }),
      0.3).slice(0, opts.topK);
  }
  return results.slice(0, 1);
}

/* ---------------- face detection (Haar-like, synthetic) ---------------- */
/* Draw a synthetic 示意 face: skin ellipse, dark eyes, nose, mouth. */
function drawFace(img, x, y, w, h, opts) {
  opts = opts || {};
  var skin = isNum(opts.skin) ? opts.skin : 205;
  var dark = isNum(opts.dark) ? opts.dark : 35;
  var eyeDist = (opts.eyeDistRatio || 0.42) * w;
  var eyeY = y + (opts.eyeYRatio || 0.38) * h;
  var cx = x + w / 2;
  fillEllipse(img, cx, y + h / 2, w / 2, h / 2, skin);
  var eyeR = Math.max(2, w * 0.055);
  fillCircle(img, cx - eyeDist / 2, eyeY, eyeR, dark);
  fillCircle(img, cx + eyeDist / 2, eyeY, eyeR, dark);
  /* brows */
  drawLine(img, cx - eyeDist / 2 - eyeR * 1.6, eyeY - eyeR * 2.2,
    cx - eyeDist / 2 + eyeR * 1.6, eyeY - eyeR * 2.2, dark + 30, Math.max(1, w * 0.02));
  drawLine(img, cx + eyeDist / 2 - eyeR * 1.6, eyeY - eyeR * 2.2,
    cx + eyeDist / 2 + eyeR * 1.6, eyeY - eyeR * 2.2, dark + 30, Math.max(1, w * 0.02));
  /* nose */
  var noseLen = (opts.noseLenRatio || 0.22) * h;
  drawLine(img, cx, eyeY + h * 0.06, cx, eyeY + noseLen, skin - 70, Math.max(1, w * 0.025));
  /* mouth */
  var mouthW = (opts.mouthWRatio || 0.36) * w;
  var mouthY = y + h * 0.78;
  drawLine(img, cx - mouthW / 2, mouthY, cx + mouthW / 2, mouthY,
    dark + 45, Math.max(1, h * 0.03));
  return { x: x, y: y, w: w, h: h, label: 'face' };
}
/* Haar-like score for a candidate window: eyes darker than cheeks/forehead,
   mouth darker than chin, left/right symmetry. Higher = more face-like. */
function faceWindowScore(integral, x, y, w, h) {
  function mean(fx, fy, fw, fh) {
    return rectMean(integral, x + fx * w, y + fy * h, fw * w, fh * h);
  }
  var forehead = mean(0.2, 0.06, 0.6, 0.16);
  var eyeBand = mean(0.14, 0.30, 0.72, 0.18);
  var leftEye = mean(0.16, 0.30, 0.24, 0.18);
  var rightEye = mean(0.60, 0.30, 0.24, 0.18);
  var noseBridge = mean(0.44, 0.30, 0.12, 0.30);
  var cheeks = mean(0.14, 0.52, 0.72, 0.16);
  var mouth = mean(0.28, 0.72, 0.44, 0.12);
  var chin = mean(0.28, 0.86, 0.44, 0.12);
  var leftHalf = mean(0.05, 0.1, 0.42, 0.8);
  var rightHalf = mean(0.53, 0.1, 0.42, 0.8);
  var eyeAvg = (leftEye + rightEye) / 2;
  var eyeBalance = 1 - Math.min(1, Math.abs(leftEye - rightEye) / 70);
  var asymmetry = Math.abs(leftHalf - rightHalf);
  /* Profile gating: a face needs BOTH forehead and cheeks brighter than the
     eye band, a brighter nose bridge between darker eyes, and a mouth darker
     than the chin. Violations are penalised, not just unrewarded, which
     suppresses small windows centred on a single eye or a dark blob. */
  /* Cap each positive term: true faces have moderate contrasts (~15-25 grey
     levels in synthetic scenes); huge gaps usually mean the window bottom
     fell off a dark object into bright background. Skin uniformity
     (forehead ~ cheeks ~ chin) is the other strong discriminator. */
  var skinRange = Math.max(forehead, cheeks, chin) -
    Math.min(forehead, cheeks, chin);
  var score =
    Math.min(30, Math.min(forehead - eyeBand, cheeks - eyeBand)) * 1.5 +
    Math.min(25, noseBridge - eyeAvg) * 0.9 +
    Math.min(28, chin - mouth) * 1.0 +
    eyeBalance * 6 -
    skinRange * 1.6 -
    asymmetry * 1.1 -
    Math.max(0, eyeBand - forehead) * 1.5 -
    Math.max(0, eyeBand - cheeks) * 1.5 -
    Math.max(0, mouth - chin) * 1.2;
  return score;
}
function detectFaces(img, opts) {
  opts = opts || {};
  var gray = img.channels === 1 ? img : toGray(img);
  var integral = integralImage(gray);
  var minSize = opts.minSize || 36;
  var maxSize = opts.maxSize || Math.min(gray.w, gray.h);
  var thresholdScore = isNum(opts.threshold) ? opts.threshold : 38;
  var candidates = [];
  for (var size = minSize; size <= maxSize; size = Math.round(size * 1.22) + 1) {
    var w = size, h = Math.round(size * 1.18);
    if (h > gray.h) break;
    var step = Math.max(3, Math.round(size * 0.09));
    for (var y = 0; y + h <= gray.h; y += step) {
      for (var x = 0; x + w <= gray.w; x += step) {
        var score = faceWindowScore(integral, x, y, w, h);
        if (score >= thresholdScore) {
          candidates.push({ x: x, y: y, w: w, h: h, score: round4(score), label: 'face' });
        }
      }
    }
  }
  /* Suppress duplicates across scales: IoU overlap OR centre inside a kept
     box (a small window inside a true face is the same detection). */
  var sorted = candidates.sort(function (a, b) { return b.score - a.score; });
  var kept = [];
  sorted.forEach(function (box) {
    var cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    var dup = kept.some(function (k) {
      return iou(k, box) > 0.22 ||
        (cx > k.x && cx < k.x + k.w && cy > k.y && cy < k.y + k.h);
    });
    if (!dup) kept.push(box);
  });
  return kept.slice(0, opts.maxFaces || 12);
}

/* ---------------- glyph font & OCR ----------------
   5x7 bitmap font. FONT[char] = 7 strings of 5 chars ('#' = ink).
   Bitmap integer encoding: bit (34 - (row*5+col)) — exact in JS doubles. */
var FONT = {
" ":[".....", ".....", ".....", ".....", ".....", ".....", "....."],
"!":["..#..", "..#..", "..#..", "..#..", "..#..", ".....", "..#.."],
"#":[".#.#.", ".#.#.", "#####", ".#.#.", "#####", ".#.#.", ".#.#."],
"$":["..#..", ".####", "#.#..", ".###.", "..#.#", "####.", "..#.."],
"%":["##..#", "#.#.#", "....#", "...#.", "..#..", ".#...", "#..##"],
"&":[".##..", "#..#.", "#.#..", ".#...", "#.#.#", "#..#.", ".##.#"],
"'":["..#..", "..#..", ".#...", ".....", ".....", ".....", "....."],
"(":["...#.", "..#..", ".#...", ".#...", ".#...", "..#..", "...#."],
")":[".#...", "..#..", "...#.", "...#.", "...#.", "..#..", ".#..."],
"*":[".....", ".#.#.", "..#..", "#####", "..#..", ".#.#.", "....."],
"+":[".....", "..#..", "..#..", "#####", "..#..", "..#..", "....."],
",":[".....", ".....", ".....", ".....", ".##..", ".##..", ".#..."],
"-":[".....", ".....", ".....", "#####", ".....", ".....", "....."],
".":[".....", ".....", ".....", ".....", ".....", ".##..", ".##.."],
"/":["....#", "....#", "...#.", "..#..", ".#...", "#....", "#...."],
"0":[".###.", "#..##", "#.#.#", "##..#", "#...#", "#...#", ".###."],
"1":["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
"2":[".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"],
"3":["#####", "...#.", "..#..", "...#.", "....#", "#...#", ".###."],
"4":["...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."],
"5":["#####", "#....", "####.", "....#", "....#", "#...#", ".###."],
"6":[".###.", "#....", "#....", "####.", "#...#", "#...#", ".###."],
"7":["#####", "....#", "...#.", "..#..", "..#..", "..#..", "..#.."],
"8":[".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."],
"9":[".###.", "#...#", "#...#", ".####", "....#", "....#", ".###."],
":":[".....", ".##..", ".##..", ".....", ".##..", ".##..", "....."],
"=":[".....", ".....", "#####", ".....", "#####", ".....", "....."],
"?":[".###.", "#...#", "....#", "...#.", "..#..", ".....", "..#.."],
"A":[".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
"B":["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
"C":[".####", "#....", "#....", "#....", "#....", "#....", ".####"],
"D":["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
"E":["#####", "#....", "#....", "####.", "#....", "#....", "#####"],
"F":["#####", "#....", "#....", "####.", "#....", "#....", "#...."],
"G":[".####", "#....", "#....", "#.###", "#...#", "#...#", ".###."],
"H":["#...#", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
"I":[".###.", "..#..", "..#..", "..#..", "..#..", "..#..", ".###."],
"J":["..###", "...#.", "...#.", "...#.", "...#.", "#..#.", ".##.."],
"K":["#...#", "#..#.", "#.#..", "##...", "#.#..", "#..#.", "#...#"],
"L":["#....", "#....", "#....", "#....", "#....", "#....", "#####"],
"M":["#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"],
"N":["#...#", "##..#", "##..#", "#.#.#", "#..##", "#..##", "#...#"],
"O":[".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
"P":["####.", "#...#", "#...#", "####.", "#....", "#....", "#...."],
"Q":[".###.", "#...#", "#...#", "#...#", "#.#.#", "#..#.", ".##.#"],
"R":["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"],
"S":[".####", "#....", "#....", ".###.", "....#", "....#", "####."],
"T":["#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."],
"U":["#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."],
"V":["#...#", "#...#", "#...#", "#...#", "#...#", ".#.#.", "..#.."],
"W":["#...#", "#...#", "#...#", "#.#.#", "#.#.#", "##.##", "#...#"],
"X":["#...#", ".#.#.", "..#..", "..#..", "..#..", ".#.#.", "#...#"],
"Y":["#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."],
"Z":["#####", "....#", "...#.", "..#..", ".#...", "#....", "#####"],
};
var GLYPH_W = 5, GLYPH_H = 7;
function encodeGlyph(rows) {
  var bits = 0;
  for (var r = 0; r < GLYPH_H; r++) {
    for (var c = 0; c < GLYPH_W; c++) {
      if (rows[r] && rows[r][c] === '#') bits += Math.pow(2, 34 - (r * GLYPH_W + c));
    }
  }
  return bits;
}
function decodeGlyph(bits) {
  var rows = [];
  for (var r = 0; r < GLYPH_H; r++) {
    var row = '';
    for (var c = 0; c < GLYPH_W; c++) {
      var place = Math.pow(2, 34 - (r * GLYPH_W + c));
      row += (Math.floor(bits / place) % 2 === 1) ? '#' : '.';
    }
    rows.push(row);
  }
  return rows;
}
function glyphInk(bits) {
  var rows = decodeGlyph(bits), ink = 0, sx = 0, sy = 0;
  rows.forEach(function (row, r) {
    for (var c = 0; c < GLYPH_W; c++) {
      if (row[c] === '#') { ink++; sx += c; sy += r; }
    }
  });
  return {
    ink: ink,
    centroidX: ink ? round4(sx / ink) : 0,
    centroidY: ink ? round4(sy / ink) : 0
  };
}
function glyphGrid(bits) {
  return decodeGlyph(bits).map(function (row) {
    return row.split('').map(function (ch) { return ch === '#' ? 1 : 0; });
  });
}
function gridToBits(grid) {
  var bits = 0;
  for (var r = 0; r < GLYPH_H; r++) {
    for (var c = 0; c < GLYPH_W; c++) {
      if (grid[r][c]) bits += Math.pow(2, 34 - (r * GLYPH_W + c));
    }
  }
  return bits;
}
/* Variant transforms used by the glyph catalog:
   0 base, 1 bold(dilate), 2 erode, 3 shift-left, 4 shift-right,
   5 shear(italic), 6 noisy, 7 bold+noisy, 8 erode+shear, 9 shift-up. */
var GLYPH_VARIANTS = ['base', 'bold', 'erode', 'shift-left', 'shift-right',
  'shear', 'noisy', 'bold-noisy', 'erode-shear', 'shift-up'];
function transformGlyph(bits, variant, seed) {
  var grid = glyphGrid(bits);
  var out = grid.map(function (row) { return row.slice(); });
  var r, c;
  function dilateGrid(g) {
    var o = g.map(function (row) { return row.slice(); });
    for (r = 0; r < GLYPH_H; r++) {
      for (c = 0; c < GLYPH_W; c++) {
        if (g[r][c]) {
          if (c + 1 < GLYPH_W) o[r][c + 1] = 1;
          if (r + 1 < GLYPH_H) o[r + 1][c] = 1;
        }
      }
    }
    return o;
  }
  function erodeGrid(g) {
    var o = g.map(function (row) { return row.slice(); });
    for (r = 0; r < GLYPH_H; r++) {
      for (c = 0; c < GLYPH_W; c++) {
        if (g[r][c] && ((c + 1 < GLYPH_W && !g[r][c + 1]) ||
            (r + 1 < GLYPH_H && !g[r + 1][c]))) o[r][c] = 0;
      }
    }
    return o;
  }
  function shearGrid(g) {
    var o = [];
    for (r = 0; r < GLYPH_H; r++) {
      var shift = r < 2 ? 1 : (r > 4 ? -0 : 0);
      var row = [0, 0, 0, 0, 0];
      for (c = 0; c < GLYPH_W; c++) {
        var nc = c + shift;
        if (nc >= 0 && nc < GLYPH_W) row[nc] = g[r][c];
      }
      o.push(row);
    }
    return o;
  }
  function addNoiseGrid(g, flips, sd) {
    var rand = rng(sd || 7);
    var o = g.map(function (row) { return row.slice(); });
    for (var i = 0; i < flips; i++) {
      var rr = Math.floor(rand() * GLYPH_H);
      var cc = Math.floor(rand() * GLYPH_W);
      o[rr][cc] = o[rr][cc] ? 0 : 1;
    }
    return o;
  }
  if (variant === 1) out = dilateGrid(grid);
  else if (variant === 2) out = erodeGrid(grid);
  else if (variant === 3) {
    out = grid.map(function (row) { return row.slice(1).concat([0]); });
  } else if (variant === 4) {
    out = grid.map(function (row) { return [0].concat(row.slice(0, 4)); });
  } else if (variant === 5) out = shearGrid(grid);
  else if (variant === 6) out = addNoiseGrid(grid, 3, seed);
  else if (variant === 7) out = addNoiseGrid(dilateGrid(grid), 2, seed);
  else if (variant === 8) out = shearGrid(erodeGrid(grid));
  else if (variant === 9) {
    out = grid.slice(1).concat([[0, 0, 0, 0, 0]]);
  }
  return gridToBits(out);
}
function baseGlyphBits(ch) {
  var rows = FONT[ch] || FONT[ch.toUpperCase()] || FONT['?'];
  return rows ? encodeGlyph(rows) : 0;
}
function hammingGlyph(a, b) {
  var dist = 0;
  for (var i = 0; i < 35; i++) {
    var place = Math.pow(2, 34 - i);
    if ((Math.floor(a / place) % 2) !== (Math.floor(b / place) % 2)) dist++;
  }
  return dist;
}
function renderGlyph(img, ch, x, y, scale, value) {
  var rows = FONT[ch] || FONT[ch.toUpperCase()];
  if (!rows) return;
  for (var r = 0; r < GLYPH_H; r++) {
    for (var c = 0; c < GLYPH_W; c++) {
      if (rows[r][c] === '#') {
        fillRect(img, x + c * scale, y + r * scale, scale, scale, value);
      }
    }
  }
}
function renderText(text, opts) {
  opts = opts || {};
  var scale = opts.scale || 4;
  var spacing = isNum(opts.spacing) ? opts.spacing : scale * 2;
  var pad = isNum(opts.pad) ? opts.pad : scale * 3;
  var fg = isNum(opts.fg) ? opts.fg : 25;
  var bg = isNum(opts.bg) ? opts.bg : 242;
  var charW = GLYPH_W * scale + spacing;
  var w = Math.ceil(pad * 2 + Math.max(1, text.length) * charW - spacing);
  var h = Math.ceil(pad * 2 + GLYPH_H * scale);
  var img = makeImage(w, h, 1, bg);
  for (var i = 0; i < text.length; i++) {
    if (text[i] !== ' ') renderGlyph(img, text[i], pad + i * charW, pad, scale, fg);
  }
  if (opts.noise) img = addNoise(img, opts.noise, opts.seed || 99);
  if (opts.blur) img = boxBlur(img, 1);
  return img;
}
/* Segment a single text line into glyph cells by column projection. */
function segmentGlyphs(img) {
  var gray = img.channels === 1 ? img : toGray(img);
  var t = otsuThreshold(gray);
  var colInk = new Array(gray.w).fill(0);
  var minY = gray.h, maxY = -1;
  for (var y = 0; y < gray.h; y++) {
    for (var x = 0; x < gray.w; x++) {
      if (gray.data[y * gray.w + x] <= t) {
        colInk[x]++;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxY < 0) return { cells: [], lineTop: 0, lineHeight: 0, threshold: t };
  var lineHeight = maxY - minY + 1;
  var scaleEst = lineHeight / GLYPH_H;
  var groups = [];
  var start = -1;
  for (var cx = 0; cx <= gray.w; cx++) {
    var has = cx < gray.w && colInk[cx] > 0;
    if (has && start < 0) start = cx;
    if (!has && start >= 0) {
      groups.push({ x0: start, x1: cx - 1 });
      start = -1;
    }
  }
  /* merge groups separated by <=1 column (broken strokes) */
  var merged = [];
  groups.forEach(function (g) {
    var last = merged[merged.length - 1];
    if (last && g.x0 - last.x1 <= 2) last.x1 = g.x1;
    else merged.push({ x0: g.x0, x1: g.x1 });
  });
  var cells = [];
  merged.forEach(function (g, i) {
    if (i > 0) {
      var gap = g.x0 - merged[i - 1].x1 - 1;
      if (gap > scaleEst * 4.2) cells.push({ space: true });
    }
    var groupW = g.x1 - g.x0 + 1;
    var cellW = Math.max(groupW, lineHeight * GLYPH_W / GLYPH_H);
    var cellX = g.x0 - (cellW - groupW) / 2;
    var bits = 0;
    for (var r = 0; r < GLYPH_H; r++) {
      for (var c = 0; c < GLYPH_W; c++) {
        var sx = Math.floor(cellX + (c + 0.5) * cellW / GLYPH_W);
        var sy = Math.floor(minY + (r + 0.5) * lineHeight / GLYPH_H);
        if (sx >= 0 && sx < gray.w && gray.data[sy * gray.w + sx] <= t) {
          bits += Math.pow(2, 34 - (r * GLYPH_W + c));
        }
      }
    }
    cells.push({
      space: false, bits: bits, x: g.x0, y: minY,
      w: groupW, h: lineHeight, ink: glyphInk(bits).ink
    });
  });
  return { cells: cells, lineTop: minY, lineHeight: lineHeight, threshold: t };
}
var glyphIndexCache = { length: -1, byInk: null };
var POPCOUNT = [];
for (var pci = 0; pci < 65536; pci++) {
  POPCOUNT.push((pci & 1) + (POPCOUNT[pci >> 1] || 0));
}
function popcount18(v) {
  return POPCOUNT[v & 65535] + POPCOUNT[(v >> 16) & 3];
}
function catalogGlyphIndex() {
  var rows = catalogByType(0);
  if (glyphIndexCache.length === rows.length && glyphIndexCache.byInk) {
    return glyphIndexCache.byInk;
  }
  var byInk = {};
  rows.forEach(function (row) {
    var ink = row[8];
    (byInk[ink] = byInk[ink] || []).push({
      row: row, hi: Math.floor(row[7] / 131072), lo: row[7] % 131072
    });
  });
  glyphIndexCache = { length: rows.length, byInk: byInk };
  return byInk;
}
function matchGlyph(bits, useCatalog) {
  var ink = glyphInk(bits).ink;
  var best = { char: '?', distance: 99, source: 'none' };
  var second = 99;
  Object.keys(FONT).forEach(function (ch) {
    if (ch === ' ') return;
    var d = hammingGlyph(bits, baseGlyphBits(ch));
    if (d < best.distance) {
      second = best.distance;
      best = { char: ch, distance: d, source: 'base-font' };
    } else if (d < second) second = d;
  });
  if (useCatalog && best.distance > 0) {
    /* Hamming distance >= |ink difference|, so only buckets whose ink is
       closer than the current best distance can possibly win. */
    var byInk = catalogGlyphIndex();
    var hi = Math.floor(bits / 131072), lo = bits % 131072;
    for (var delta = -(best.distance - 1); delta <= best.distance - 1; delta++) {
      var bucket = byInk[ink + delta];
      if (!bucket) continue;
      for (var i = 0; i < bucket.length; i++) {
        var entry = bucket[i];
        var d2 = popcount18(hi ^ entry.hi) + popcount18(lo ^ entry.lo);
        if (d2 < best.distance) {
          second = best.distance;
          best = {
            char: String.fromCharCode(entry.row[2]), distance: d2,
            source: 'catalog-variant-' + GLYPH_VARIANTS[entry.row[3]]
          };
          if (d2 === 0) break;
        }
      }
      if (best.distance === 0) break;
    }
  }
  best.score = round4(1 - best.distance / 35);
  best.margin = second - best.distance;
  return best;
}
function ocrImage(img, opts) {
  opts = opts || {};
  var seg = segmentGlyphs(img);
  var chars = [];
  var text = '';
  seg.cells.forEach(function (cell) {
    if (cell.space) {
      text += ' ';
      chars.push({ char: ' ', score: 1, space: true });
      return;
    }
    var match = matchGlyph(cell.bits, opts.useCatalog !== false);
    text += match.char;
    chars.push({
      char: match.char, score: match.score, distance: match.distance,
      margin: match.margin, source: match.source,
      x: cell.x, y: cell.y, w: cell.w, h: cell.h
    });
  });
  var scored = chars.filter(function (c) { return !c.space; });
  var meanScore = scored.length
    ? scored.reduce(function (a, c) { return a + c.score; }, 0) / scored.length
    : 0;
  return {
    text: text, chars: chars, meanScore: round4(meanScore),
    threshold: seg.threshold, lineHeight: seg.lineHeight
  };
}

/* ---------------- catalog (vis-data-p*.js) ----------------
   Row schemas (row[0] = type):
   0 glyph:  [0,id,charCode,variantCode,weight,skew,noise,bitmapInt,ink,centroidX,centroidY]
   1 scene:  [1,id,name,seed,objCount,bg,contrast,noise,blur,faceCount,difficulty,category]
   2 kernel: [2,id,name,kindCode,size,param,sum,center,energy]
   3 object: [3,id,name,shapeCode,w,h,aspect,area,perimeter,circularity,colorIdx]
   4 word:   [4,id,word,length,inkPixels,difficulty,fontVariant]
   5 filter: [5,id,name,opCode,paramA,paramB,contrastGain,costPerPixel]
   6 face:   [6,id,name,eyeDistRatio,eyeYRatio,noseLenRatio,mouthWRatio,skinTone,contrast,haarEstimate]
   Derived fields use the same formulas as this core. 示意/模擬 data. */
var SCENE_CATEGORIES = ['shapes', 'faces', 'mixed', 'clutter', 'low-contrast',
  'noisy', 'blurred', 'crowd'];
var OBJECT_SHAPES = ['rectangle', 'circle', 'triangle', 'ellipse'];
var FILTER_OPS = ['gaussian-blur', 'box-blur', 'sharpen', 'unsharp', 'sobel',
  'canny', 'otsu', 'adaptive-threshold', 'equalize', 'median', 'erode',
  'dilate', 'open', 'close', 'gamma', 'invert'];
var OBJECT_COLORS = [
  [232, 179, 75], [75, 179, 232], [232, 75, 106], [106, 232, 75],
  [180, 75, 232], [232, 122, 75], [75, 232, 200], [240, 240, 240]
];

function getCatalog() {
  var g = (typeof globalThis !== 'undefined') ? globalThis : {};
  var rows = g.__SING_DATA_VIS__;
  return Array.isArray(rows) ? rows : [];
}
function catalogByType(type) {
  return getCatalog().filter(function (row) { return row[0] === type; });
}
function catalogStats() {
  var rows = getCatalog();
  var byType = [0, 0, 0, 0, 0, 0, 0];
  rows.forEach(function (row) { if (byType[row[0]] !== undefined) byType[row[0]]++; });
  return {
    total: rows.length, glyphs: byType[0], scenes: byType[1],
    kernels: byType[2], objects: byType[3], words: byType[4],
    filters: byType[5], faces: byType[6]
  };
}
function searchCatalog(query, type, limit) {
  var q = String(query || '').toLowerCase();
  var out = [];
  var rows = getCatalog();
  for (var i = 0; i < rows.length && out.length < (limit || 50); i++) {
    var row = rows[i];
    if (type !== undefined && type !== null && row[0] !== type) continue;
    var label = row[0] === 0 ? String.fromCharCode(row[2]) : String(row[2]);
    if (!q || label.toLowerCase().indexOf(q) >= 0) out.push(row);
  }
  return out;
}
function sceneDifficulty(objCount, contrast, noise, blur, faceCount) {
  var d = objCount * 0.045 + noise / 160 + blur * 0.14 +
    Math.max(0, 0.75 - contrast) * 0.9 + faceCount * 0.05;
  return round4(clamp(d, 0, 1));
}
function objectMetrics(shapeCode, w, h) {
  var area, perimeter;
  if (shapeCode === 1) { /* circle, w = h = diameter */
    var r = w / 2;
    area = Math.PI * r * r;
    perimeter = 2 * Math.PI * r;
  } else if (shapeCode === 2) { /* triangle */
    area = w * h / 2;
    perimeter = w + 2 * Math.sqrt((w / 2) * (w / 2) + h * h);
  } else if (shapeCode === 3) { /* ellipse, Ramanujan perimeter */
    var a = w / 2, b = h / 2;
    area = Math.PI * a * b;
    perimeter = Math.PI * (3 * (a + b) -
      Math.sqrt((3 * a + b) * (a + 3 * b)));
  } else { /* rectangle */
    area = w * h;
    perimeter = 2 * (w + h);
  }
  return {
    aspect: round4(w / h), area: round4(area), perimeter: round4(perimeter),
    circularity: round4(clamp(4 * Math.PI * area / (perimeter * perimeter), 0, 1))
  };
}
function wordMetrics(word, fontVariant) {
  var ink = 0;
  for (var i = 0; i < word.length; i++) {
    ink += glyphInk(baseGlyphBits(word[i])).ink;
  }
  var difficulty = clamp(
    word.length * 0.055 + (fontVariant || 0) * 0.045 +
    Math.abs(ink / Math.max(1, word.length) - 13) * 0.012, 0, 1);
  return { length: word.length, inkPixels: ink, difficulty: round4(difficulty) };
}
function filterEstimate(opCode, paramA, paramB) {
  /* analytic 示意 estimates: contrast gain factor + operations per pixel */
  var gain, cost;
  switch (opCode) {
    case 0: gain = 1 / (1 + paramA * 0.55); cost = 9 + paramA * 6; break;
    case 1: gain = 1 / (1 + paramA * 0.4); cost = paramA * paramA; break;
    case 2: gain = 1 + paramA * 0.8; cost = 9; break;
    case 3: gain = 1 + paramA * 0.65; cost = 18; break;
    case 4: gain = paramA * 2.4; cost = 18; break;
    case 5: gain = 3.2; cost = 42; break;
    case 6: gain = 4.0; cost = 3; break;
    case 7: gain = 3.4; cost = 6 + paramA; break;
    case 8: gain = 1.45; cost = 4; break;
    case 9: gain = 0.92; cost = 27; break;
    case 10: case 11: gain = 0.98; cost = (2 * paramA + 1) * (2 * paramA + 1); break;
    case 12: case 13: gain = 0.96; cost = 2 * (2 * paramA + 1) * (2 * paramA + 1); break;
    case 14: gain = paramA; cost = 2; break;
    default: gain = 1; cost = 1; break;
  }
  if (isNum(paramB) && paramB > 0 && (opCode === 5 || opCode === 7)) {
    cost += paramB * 0.05;
  }
  return { contrastGain: round4(gain), costPerPixel: round4(cost) };
}
function applyFilterRecipe(img, row) {
  var op = row[3], a = row[4], b = row[5];
  switch (op) {
    case 0: return gaussianBlur(img, a);
    case 1: return boxBlur(img, Math.max(1, Math.round(a)));
    case 2: return convolve(img, makeKernel(2, a));
    case 3: return unsharpMask(img, a, 1);
    case 4: return sobel(img).magnitude;
    case 5: return canny(img, a, b || a * 2.5);
    case 6: return otsuBinarize(img);
    case 7: return adaptiveThreshold(img, Math.round(a) || 8, b || 5);
    case 8: return equalizeHistogram(img);
    case 9: return medianFilter(img);
    case 10: return erode(img, Math.max(1, Math.round(a)));
    case 11: return dilate(img, Math.max(1, Math.round(a)));
    case 12: return morphOpen(img, Math.max(1, Math.round(a)));
    case 13: return morphClose(img, Math.max(1, Math.round(a)));
    case 14: return gammaCorrect(img, a);
    default: return invert(img);
  }
}
function faceHaarEstimate(eyeDistRatio, eyeYRatio, noseLenRatio, mouthWRatio, contrast) {
  var geometry = 1 -
    Math.abs(eyeDistRatio - 0.42) * 1.6 -
    Math.abs(eyeYRatio - 0.38) * 1.4 -
    Math.abs(noseLenRatio - 0.22) * 0.8 -
    Math.abs(mouthWRatio - 0.36) * 0.7;
  return round4(clamp(geometry, 0, 1) * contrast * 120);
}
function kernelFromCatalog(row) {
  return makeKernel(row[3], row[5], row[4]);
}
function faceFromCatalog(row, w, h) {
  w = w || 200; h = h || 240;
  var img = makeImage(w, h, 1, 96);
  var faceW = Math.round(w * 0.62), faceH = Math.round(h * 0.78);
  var truth = drawFace(img, (w - faceW) / 2, (h - faceH) / 2, faceW, faceH, {
    eyeDistRatio: row[3], eyeYRatio: row[4], noseLenRatio: row[5],
    mouthWRatio: row[6], skin: row[7],
    dark: clamp(row[7] - row[8] * 190, 5, 120)
  });
  return { image: img, groundTruth: [truth], row: row };
}

/* ---------------- synthetic scene generation ---------------- */
function generateScene(input, width, height) {
  width = width || 320; height = height || 240;
  var row = Array.isArray(input) ? input : null;
  var seed = row ? row[3] : (isNum(input) ? input : 1234);
  var objCount = row ? Math.round(row[4]) : 6;
  var bg = row ? row[5] : 210;
  var contrast = row ? row[6] : 0.8;
  var noise = row ? row[7] : 6;
  var blur = row ? row[8] : 0;
  var faceCount = row ? Math.round(row[9]) : 1;
  var rand = rng(seed);
  var img = makeImage(width, height, 1);
  var color = makeImage(width, height, 3);
  for (var y = 0; y < height; y++) {
    var shade = clamp(bg - 26 + 52 * y / height, 0, 255);
    for (var x = 0; x < width; x++) {
      img.data[y * width + x] = shade;
      var ci = (y * width + x) * 3;
      color.data[ci] = shade * 0.92;
      color.data[ci + 1] = shade * 0.96;
      color.data[ci + 2] = shade;
    }
  }
  var truth = [];
  var placed = [];
  function overlaps(box) {
    return placed.some(function (p) { return iou(p, box) > 0.02; });
  }
  var i, attempt;
  for (i = 0; i < faceCount; i++) {
    for (attempt = 0; attempt < 24; attempt++) {
      var fw = 54 + rand() * 44;
      var fh = fw * 1.18;
      var fx = 8 + rand() * Math.max(10, width - fw - 16);
      var fy = 8 + rand() * Math.max(10, height - fh - 16);
      var fbox = { x: fx, y: fy, w: fw, h: fh };
      if (overlaps(fbox)) continue;
      placed.push(fbox);
      var skin = clamp(bg + (contrast * 90 - 20) * (bg > 150 ? -0.4 : 1), 120, 235);
      var face = drawFace(img, fx, fy, fw, fh, {
        skin: skin, dark: clamp(skin - contrast * 185, 8, 110),
        eyeDistRatio: 0.38 + rand() * 0.1,
        eyeYRatio: 0.35 + rand() * 0.07,
        mouthWRatio: 0.3 + rand() * 0.14
      });
      /* paint colour version skin tone */
      fillEllipse(color, fx + fw / 2, fy + fh / 2, fw / 2, fh / 2,
        [skin, skin * 0.82, skin * 0.66]);
      truth.push(face);
      break;
    }
  }
  var shapes = ['rectangle', 'circle', 'triangle', 'ellipse'];
  for (i = 0; i < objCount; i++) {
    for (attempt = 0; attempt < 24; attempt++) {
      var ow = 26 + rand() * 58;
      var oh = 22 + rand() * 52;
      var ox = 6 + rand() * Math.max(10, width - ow - 12);
      var oy = 6 + rand() * Math.max(10, height - oh - 12);
      var obox = { x: ox, y: oy, w: ow, h: oh };
      if (overlaps(obox)) continue;
      placed.push(obox);
      var shape = shapes[Math.floor(rand() * shapes.length)];
      var tone = clamp(bg + (rand() > 0.5 ? 1 : -1) * contrast * (90 + rand() * 80), 8, 248);
      var rgb = OBJECT_COLORS[Math.floor(rand() * OBJECT_COLORS.length)];
      if (shape === 'rectangle') {
        fillRect(img, ox, oy, ow, oh, tone);
        fillRect(color, ox, oy, ow, oh, rgb);
      } else if (shape === 'circle') {
        fillCircle(img, ox + ow / 2, oy + oh / 2, Math.min(ow, oh) / 2, tone);
        fillCircle(color, ox + ow / 2, oy + oh / 2, Math.min(ow, oh) / 2, rgb);
      } else if (shape === 'triangle') {
        fillTriangle(img, ox + ow / 2, oy, ox, oy + oh, ox + ow, oy + oh, tone);
        fillTriangle(color, ox + ow / 2, oy, ox, oy + oh, ox + ow, oy + oh, rgb);
      } else {
        fillEllipse(img, ox + ow / 2, oy + oh / 2, ow / 2, oh / 2, tone);
        fillEllipse(color, ox + ow / 2, oy + oh / 2, ow / 2, oh / 2, rgb);
      }
      truth.push({ x: ox, y: oy, w: ow, h: oh, label: shape });
      break;
    }
  }
  if (noise > 0) {
    img = addNoise(img, noise, seed + 17);
  }
  if (blur >= 1) img = boxBlur(img, Math.min(2, Math.round(blur)));
  return { image: img, color: color, groundTruth: truth, row: row, seed: seed };
}
var PRESET_SCENES = [
  [1, -1, 'preset-faces', 7001, 3, 205, 0.85, 5, 0, 2, 0.2663, 1],
  [1, -2, 'preset-shapes', 7002, 8, 215, 0.9, 4, 0, 0, 0.385, 0],
  [1, -3, 'preset-noisy', 7003, 6, 190, 0.7, 22, 1, 1, 0.6425, 5],
  [1, -4, 'preset-crowd', 7004, 4, 200, 0.8, 8, 0, 5, 0.48, 7]
];
function sceneRows() {
  var rows = catalogByType(1);
  return rows.length ? rows : PRESET_SCENES;
}

/* ---------------- UI (canvas only inside open) ---------------- */
function openVision(el, ctx) {
  var stats = catalogStats();
  el.innerHTML =
    '<div class="sing-engine vis-engine">' +
    '<h2>👁️ Vision 視覺引擎 <small>示意/模擬 synthetic scenes</small></h2>' +
    '<p>Convolution, Canny edges, Otsu/adaptive threshold, morphology, OCR ' +
    'template matching and Haar-like face detection — backed by ' +
    stats.total.toLocaleString() + ' catalog glyphs / scenes / kernels / words.</p>' +
    '<div class="sing-controls">' +
    '<button data-act="scene">🎲 Synthetic scene + detect</button>' +
    '<button data-act="edges">〰️ Canny edges</button>' +
    '<button data-act="ocr">🔤 OCR demo</button>' +
    '<button data-act="face">🙂 Face detection</button>' +
    '<button data-act="filter">🎛️ Random filter recipe</button>' +
    '<label>Threshold <input data-in="threshold" type="range" min="0" max="255" value="128"></label>' +
    '<label>Search catalog <input data-in="search" type="text" placeholder="e.g. amber"></label>' +
    '</div>' +
    '<canvas width="640" height="480" style="max-width:100%;background:#11151f;border-radius:10px"></canvas>' +
    '<div class="sing-stats">' +
    '<div class="sing-stat"><span class="sing-stat-label">Mode</span>' +
    '<span class="sing-stat-value" data-stat="mode">scene</span></div>' +
    '<div class="sing-stat"><span class="sing-stat-label">Detections</span>' +
    '<span class="sing-stat-value" data-stat="detections">0</span></div>' +
    '<div class="sing-stat"><span class="sing-stat-label">Ground truth 示意</span>' +
    '<span class="sing-stat-value" data-stat="truth">0</span></div>' +
    '<div class="sing-stat"><span class="sing-stat-label">Edge density</span>' +
    '<span class="sing-stat-value" data-stat="edges">0</span></div>' +
    '<div class="sing-stat"><span class="sing-stat-label">Catalog rows</span>' +
    '<span class="sing-stat-value" data-stat="catalog">' + stats.total + '</span></div>' +
    '<div class="sing-stat"><span class="sing-stat-label">OCR result</span>' +
    '<span class="sing-stat-value" data-stat="ocr">—</span></div>' +
    '</div>' +
    '<p data-out="info">Synthetic 示意/模擬 scenes only — not real-world recognition.</p>' +
    '</div>';
  var canvas = el.querySelector('canvas');
  var g2d = null;
  try { g2d = canvas && canvas.getContext ? canvas.getContext('2d') : null; } catch (e) { g2d = null; }
  var info = el.querySelector('[data-out="info"]');
  function setStat(name, value) {
    var node = el.querySelector('[data-stat="' + name + '"]');
    if (node) node.textContent = String(value);
  }
  var scenes = sceneRows();
  var current = generateScene(scenes[Math.floor(Math.random() * scenes.length)]);
  var displayImg = current.image;
  var boxes = [];

  function draw() {
    if (!g2d || typeof ImageData === 'undefined') return;
    var img = displayImg;
    var scale = Math.min(640 / img.w, 480 / img.h);
    var dw = Math.round(img.w * scale), dh = Math.round(img.h * scale);
    var off = document.createElement('canvas');
    off.width = img.w; off.height = img.h;
    var octx = off.getContext('2d');
    if (!octx) return;
    var imageData = octx.createImageData(img.w, img.h);
    for (var i = 0, j = 0; j < img.w * img.h; j++, i += 4) {
      if (img.channels === 3) {
        imageData.data[i] = img.data[j * 3];
        imageData.data[i + 1] = img.data[j * 3 + 1];
        imageData.data[i + 2] = img.data[j * 3 + 2];
      } else {
        imageData.data[i] = img.data[j];
        imageData.data[i + 1] = img.data[j];
        imageData.data[i + 2] = img.data[j];
      }
      imageData.data[i + 3] = 255;
    }
    octx.putImageData(imageData, 0, 0);
    g2d.fillStyle = '#11151f';
    g2d.fillRect(0, 0, 640, 480);
    g2d.imageSmoothingEnabled = false;
    g2d.drawImage(off, 0, 0, dw, dh);
    boxes.forEach(function (box) {
      g2d.strokeStyle = box.label === 'face' ? '#ffd76a' : '#4be8c8';
      g2d.lineWidth = 2;
      g2d.strokeRect(box.x * scale, box.y * scale, box.w * scale, box.h * scale);
      g2d.fillStyle = g2d.strokeStyle;
      g2d.font = '13px sans-serif';
      g2d.fillText(box.label + (box.score ? ' ' + Math.round(box.score) : ''),
        box.x * scale + 3, Math.max(13, box.y * scale - 4));
    });
  }
  function runScene() {
    current = generateScene(scenes[Math.floor(Math.random() * scenes.length)]);
    displayImg = current.color;
    var objects = detectObjects(current.image, { minArea: 120 });
    var faces = detectFaces(current.image, {});
    boxes = faces.concat(objects.slice(0, 10));
    setStat('mode', 'scene+detect');
    setStat('detections', boxes.length);
    setStat('truth', current.groundTruth.length);
    setStat('edges', round4(edgeDensity(sobel(current.image).magnitude)));
    if (info) {
      var row = current.row;
      info.textContent = 'Scene ' + (row ? row[2] : 'preset') + ' 示意: ' +
        current.groundTruth.length + ' ground-truth items, detected ' +
        faces.length + ' face(s), ' + objects.length + ' object blob(s).';
    }
    draw();
    if (ctx && ctx.bus) ctx.bus.emit('vis:scene', { detections: boxes.length });
  }
  function runEdges() {
    displayImg = canny(current.image, 40, 110, 1);
    boxes = [];
    setStat('mode', 'canny');
    setStat('edges', round4(edgeDensity(displayImg, 10)));
    if (info) info.textContent = 'Canny 示意: blur → Sobel → non-max suppression → hysteresis.';
    draw();
  }
  function runOcr() {
    var words = catalogByType(4);
    var word = words.length
      ? words[Math.floor(Math.random() * words.length)][2]
      : 'WHISKY 1005';
    var text = String(word).toUpperCase().slice(0, 14);
    displayImg = renderText(text, { scale: 7, noise: 14, seed: Date.now() % 100000 });
    var result = ocrImage(displayImg, {});
    boxes = result.chars.filter(function (c) { return !c.space; }).map(function (c) {
      return { x: c.x, y: c.y, w: c.w, h: c.h, label: c.char };
    });
    setStat('mode', 'ocr');
    setStat('ocr', result.text);
    setStat('detections', boxes.length);
    if (info) {
      info.textContent = 'OCR 示意: rendered "' + text + '", recognised "' +
        result.text + '" (mean score ' + result.meanScore + ', catalog glyph variants on).';
    }
    draw();
  }
  function runFaces() {
    var faceRows = catalogByType(6);
    if (faceRows.length && Math.random() < 0.6) {
      var made = faceFromCatalog(faceRows[Math.floor(Math.random() * faceRows.length)], 320, 300);
      current = { image: made.image, color: grayToColor(made.image), groundTruth: made.groundTruth, row: made.row };
    } else {
      current = generateScene(scenes[Math.floor(Math.random() * scenes.length)]);
    }
    displayImg = current.image;
    boxes = detectFaces(current.image, {});
    setStat('mode', 'face-detect');
    setStat('detections', boxes.length);
    setStat('truth', current.groundTruth.filter(function (t) { return t.label === 'face'; }).length);
    if (info) {
      info.textContent = 'Haar-like face detection 示意 on a synthetic scene: ' +
        boxes.length + ' candidate(s) after non-max suppression.';
    }
    draw();
  }
  function runFilter() {
    var rows = catalogByType(5);
    if (!rows.length) {
      displayImg = unsharpMask(current.image, 1.2, 1);
      if (info) info.textContent = 'Unsharp mask 示意 (no filter catalog loaded).';
    } else {
      var row = rows[Math.floor(Math.random() * rows.length)];
      displayImg = applyFilterRecipe(current.image, row);
      if (info) {
        info.textContent = 'Filter recipe ' + row[2] + ' 示意: ' + FILTER_OPS[row[3]] +
          ' params ' + row[4] + '/' + row[5] + ', contrast gain ~' + row[6] +
          ', cost ~' + row[7] + ' ops/px.';
      }
    }
    boxes = [];
    setStat('mode', 'filter');
    draw();
  }
  el.querySelectorAll('button[data-act]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var act = btn.getAttribute('data-act');
      if (act === 'scene') runScene();
      else if (act === 'edges') runEdges();
      else if (act === 'ocr') runOcr();
      else if (act === 'face') runFaces();
      else if (act === 'filter') runFilter();
    });
  });
  var thresholdInput = el.querySelector('[data-in="threshold"]');
  if (thresholdInput) {
    thresholdInput.addEventListener('input', function () {
      displayImg = threshold(current.image, Number(thresholdInput.value));
      boxes = [];
      setStat('mode', 'threshold ' + thresholdInput.value);
      draw();
    });
  }
  var searchInput = el.querySelector('[data-in="search"]');
  if (searchInput) {
    searchInput.addEventListener('input', function () {
      var hits = searchCatalog(searchInput.value, null, 500);
      if (info && hits.length) {
        info.textContent = 'Catalog hits 示意: ' + hits.length + ' shown first: ' +
          hits.slice(0, 4).map(function (r) {
            return r[0] === 0 ? String.fromCharCode(r[2]) : r[2];
          }).join(', ');
      }
    });
  }
  runScene();
  return function destroy() { el.innerHTML = ''; };
}

/* ---------------- core export + registration ---------------- */
var Core = {
  rng: rng, clamp: clamp,
  makeImage: makeImage, cloneImage: cloneImage,
  getPixel: getPixel, setPixel: setPixel,
  toGray: toGray, grayToColor: grayToColor,
  imageStats: imageStats, histogram: histogram,
  invert: invert, adjustBrightnessContrast: adjustBrightnessContrast,
  gammaCorrect: gammaCorrect, addNoise: addNoise,
  equalizeHistogram: equalizeHistogram,
  fillRect: fillRect, fillCircle: fillCircle, fillEllipse: fillEllipse,
  drawLine: drawLine, fillTriangle: fillTriangle, strokeRect: strokeRect,
  threshold: threshold, otsuThreshold: otsuThreshold,
  otsuBinarize: otsuBinarize, adaptiveThreshold: adaptiveThreshold,
  integralImage: integralImage, rectSum: rectSum, rectMean: rectMean,
  KERNEL_KINDS: KERNEL_KINDS, makeKernel: makeKernel, convolve: convolve,
  boxBlur: boxBlur, gaussianBlur: gaussianBlur, medianFilter: medianFilter,
  unsharpMask: unsharpMask,
  sobel: sobel, edgeDensity: edgeDensity, canny: canny,
  erode: erode, dilate: dilate, morphOpen: morphOpen, morphClose: morphClose,
  morphGradient: morphGradient,
  crop: crop, resize: resize, flipHorizontal: flipHorizontal, rotate90: rotate90,
  connectedComponents: connectedComponents, blobFeatures: blobFeatures,
  classifyBlob: classifyBlob, detectObjects: detectObjects,
  meanInBox: meanInBox, iou: iou, nonMaxSuppression: nonMaxSuppression,
  templateMatch: templateMatch,
  drawFace: drawFace, faceWindowScore: faceWindowScore, detectFaces: detectFaces,
  FONT: FONT, GLYPH_VARIANTS: GLYPH_VARIANTS,
  encodeGlyph: encodeGlyph, decodeGlyph: decodeGlyph, glyphInk: glyphInk,
  transformGlyph: transformGlyph, baseGlyphBits: baseGlyphBits,
  hammingGlyph: hammingGlyph, renderGlyph: renderGlyph, renderText: renderText,
  segmentGlyphs: segmentGlyphs, matchGlyph: matchGlyph, ocrImage: ocrImage,
  SCENE_CATEGORIES: SCENE_CATEGORIES, OBJECT_SHAPES: OBJECT_SHAPES,
  FILTER_OPS: FILTER_OPS, OBJECT_COLORS: OBJECT_COLORS,
  getCatalog: getCatalog, catalogByType: catalogByType,
  catalogStats: catalogStats, searchCatalog: searchCatalog,
  sceneDifficulty: sceneDifficulty, objectMetrics: objectMetrics,
  wordMetrics: wordMetrics, filterEstimate: filterEstimate,
  applyFilterRecipe: applyFilterRecipe, faceHaarEstimate: faceHaarEstimate,
  kernelFromCatalog: kernelFromCatalog, faceFromCatalog: faceFromCatalog,
  generateScene: generateScene, sceneRows: sceneRows,
  PRESET_SCENES: PRESET_SCENES,
  open: openVision
};
if (typeof window !== 'undefined' && window.SING) {
  window.SING.engines = window.SING.engines || {};
  window.SING.engines.visionCore = Core;
  window.SING.registerEngine({
    id: 'vision', name: 'Vision 視覺引擎', icon: '👁️',
    tagline: 'Image ops, OCR templates, face/object detection 示意',
    open: openVision
  });
}
if (typeof module !== 'undefined' && module.exports) module.exports = Core;
})();
