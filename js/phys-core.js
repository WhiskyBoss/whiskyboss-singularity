/* WhiskyBoss Singularity #1005 — Physics engine (phys)
   Copyright (c) WhiskyBoss, All Rights Reserved. Fingerprint: WHISKYBOSS-SINGULARITY-1005
   Rigid bodies, broad/narrow collision, impulse constraint solver, soft bodies,
   fracture, analytic experiments, and a large scene/material/experiment catalog
   (phys-data-p*.js, lazily read so script order does not matter).
   Simulated values are labelled 示意/模擬 in the UI. Canvas only inside open(). */
(function () {
'use strict';

/* ---------------- utilities ---------------- */
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function lerp(a, b, t) { return a + (b - a) * t; }
function isNum(v) { return typeof v === 'number' && isFinite(v); }
function round4(v) { return Math.round(v * 10000) / 10000; }
/* Deterministic seeded RNG (mulberry32). Same seed => same scene, in Node and browser. */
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
function hashString(str) {
  var h = 2166136261 >>> 0;
  for (var i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/* ---------------- vectors ---------------- */
var Vec = {
  make: function (x, y) { return { x: x || 0, y: y || 0 }; },
  add: function (a, b) { return { x: a.x + b.x, y: a.y + b.y }; },
  sub: function (a, b) { return { x: a.x - b.x, y: a.y - b.y }; },
  scale: function (a, s) { return { x: a.x * s, y: a.y * s }; },
  dot: function (a, b) { return a.x * b.x + a.y * b.y; },
  cross: function (a, b) { return a.x * b.y - a.y * b.x; },
  crossSV: function (s, a) { return { x: -s * a.y, y: s * a.x }; },
  len2: function (a) { return a.x * a.x + a.y * a.y; },
  len: function (a) { return Math.sqrt(a.x * a.x + a.y * a.y); },
  norm: function (a) {
    var l = Math.sqrt(a.x * a.x + a.y * a.y);
    return l > 1e-12 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 };
  },
  perp: function (a) { return { x: -a.y, y: a.x }; },
  rot: function (a, ang) {
    var c = Math.cos(ang), s = Math.sin(ang);
    return { x: a.x * c - a.y * s, y: a.x * s + a.y * c };
  },
  dist: function (a, b) {
    var dx = a.x - b.x, dy = a.y - b.y;
    return Math.sqrt(dx * dx + dy * dy);
  },
  angleOf: function (a) { return Math.atan2(a.y, a.x); },
  fromAngle: function (ang, mag) {
    return { x: Math.cos(ang) * (mag || 1), y: Math.sin(ang) * (mag || 1) };
  }
};

/* ---------------- materials ----------------
   density kg/m^3 (scaled), restitution, friction, hardness (Mohs-ish),
   toughness (relative), sound speed m/s. 示意 values for simulation. */
var MATERIALS = [
  { name: 'steel',     density: 7850, restitution: 0.62, friction: 0.42, hardness: 6.5, toughness: 0.92, sound: 5960 },
  { name: 'aluminium', density: 2700, restitution: 0.55, friction: 0.38, hardness: 2.8, toughness: 0.70, sound: 6320 },
  { name: 'copper',    density: 8960, restitution: 0.48, friction: 0.45, hardness: 3.0, toughness: 0.78, sound: 4760 },
  { name: 'oak wood',  density: 720,  restitution: 0.38, friction: 0.62, hardness: 2.0, toughness: 0.55, sound: 3850 },
  { name: 'pine wood', density: 510,  restitution: 0.34, friction: 0.58, hardness: 1.6, toughness: 0.44, sound: 3320 },
  { name: 'glass',     density: 2500, restitution: 0.72, friction: 0.24, hardness: 5.5, toughness: 0.12, sound: 5640 },
  { name: 'ice',       density: 917,  restitution: 0.30, friction: 0.05, hardness: 1.5, toughness: 0.18, sound: 3980 },
  { name: 'rubber',    density: 1100, restitution: 0.86, friction: 0.90, hardness: 1.0, toughness: 0.85, sound: 1600 },
  { name: 'granite',   density: 2700, restitution: 0.40, friction: 0.66, hardness: 6.0, toughness: 0.60, sound: 5950 },
  { name: 'marble',    density: 2560, restitution: 0.52, friction: 0.40, hardness: 3.5, toughness: 0.35, sound: 3810 },
  { name: 'plastic',   density: 950,  restitution: 0.58, friction: 0.48, hardness: 2.2, toughness: 0.66, sound: 2200 },
  { name: 'foam',      density: 60,   restitution: 0.22, friction: 0.72, hardness: 0.4, toughness: 0.50, sound: 300 },
  { name: 'lead',      density: 11340, restitution: 0.18, friction: 0.55, hardness: 1.5, toughness: 0.40, sound: 1960 },
  { name: 'titanium',  density: 4500, restitution: 0.66, friction: 0.36, hardness: 6.0, toughness: 0.95, sound: 6070 },
  { name: 'ceramic',   density: 2400, restitution: 0.68, friction: 0.32, hardness: 7.0, toughness: 0.16, sound: 5400 },
  { name: 'ice-cream', density: 550,  restitution: 0.08, friction: 0.80, hardness: 0.2, toughness: 0.05, sound: 400 },
  { name: 'whisky cask oak', density: 680, restitution: 0.36, friction: 0.60, hardness: 1.9, toughness: 0.58, sound: 3700 },
  { name: 'carbon fibre', density: 1600, restitution: 0.60, friction: 0.30, hardness: 5.0, toughness: 0.88, sound: 9000 },
  { name: 'sandstone', density: 2300, restitution: 0.28, friction: 0.78, hardness: 3.0, toughness: 0.30, sound: 3200 },
  { name: 'gelatin',   density: 1050, restitution: 0.45, friction: 0.85, hardness: 0.3, toughness: 0.62, sound: 1500 }
];
function materialByName(name) {
  for (var i = 0; i < MATERIALS.length; i++) {
    if (MATERIALS[i].name === name) return MATERIALS[i];
  }
  return null;
}
/* Pairwise combination rules used by both the solver and the catalog:
   restitution multiplies (geometric mean), friction geometric mean. */
function combineMaterials(a, b) {
  return {
    restitution: Math.sqrt(a.restitution * b.restitution),
    friction: Math.sqrt(a.friction * b.friction),
    hardness: Math.min(a.hardness, b.hardness),
    densityAvg: (a.density + b.density) / 2
  };
}

/* ---------------- bodies ---------------- */
var nextBodyId = 1;
function polygonArea(verts) {
  var a = 0;
  for (var i = 0; i < verts.length; i++) {
    var p = verts[i], q = verts[(i + 1) % verts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}
function polygonCentroid(verts) {
  var a = polygonArea(verts), cx = 0, cy = 0;
  if (Math.abs(a) < 1e-12) {
    for (var j = 0; j < verts.length; j++) { cx += verts[j].x; cy += verts[j].y; }
    return { x: cx / verts.length, y: cy / verts.length };
  }
  for (var i = 0; i < verts.length; i++) {
    var p = verts[i], q = verts[(i + 1) % verts.length];
    var cr = p.x * q.y - q.x * p.y;
    cx += (p.x + q.x) * cr;
    cy += (p.y + q.y) * cr;
  }
  return { x: cx / (6 * a), y: cy / (6 * a) };
}
/* Moment of inertia of a uniform polygon about its centroid (density-scaled). */
function polygonInertia(verts, mass) {
  var num = 0, den = 0;
  for (var i = 0; i < verts.length; i++) {
    var p = verts[i], q = verts[(i + 1) % verts.length];
    var cr = Math.abs(p.x * q.y - q.x * p.y);
    num += cr * (Vec.dot(p, p) + Vec.dot(p, q) + Vec.dot(q, q));
    den += cr;
  }
  if (den < 1e-12) return mass * 100;
  return mass * num / (6 * den);
}
function regularPolygon(n, radius) {
  var verts = [];
  for (var i = 0; i < n; i++) {
    var a = (i / n) * Math.PI * 2 - Math.PI / 2;
    verts.push({ x: Math.cos(a) * radius, y: Math.sin(a) * radius });
  }
  return verts;
}
function boxVerts(w, h) {
  var hw = w / 2, hh = h / 2;
  return [
    { x: -hw, y: -hh }, { x: hw, y: -hh },
    { x: hw, y: hh }, { x: -hw, y: hh }
  ];
}
/* makeBody({shape:'circle'|'box'|'poly', x,y,w,h,r,verts,sides,
             density|material, restitution, friction, static, vx,vy,angle,angVel,
             label, color, linearDamping, angularDamping, gravityScale}) */
function makeBody(opts) {
  opts = opts || {};
  var shape = opts.shape || 'box';
  var mat = opts.material ? materialByName(opts.material) : null;
  var density = isNum(opts.density) ? opts.density : (mat ? mat.density / 1000 : 1);
  var body = {
    id: nextBodyId++,
    shape: shape,
    x: opts.x || 0, y: opts.y || 0,
    vx: opts.vx || 0, vy: opts.vy || 0,
    angle: opts.angle || 0, angVel: opts.angVel || 0,
    fx: 0, fy: 0, torque: 0,
    restitution: isNum(opts.restitution) ? opts.restitution : (mat ? mat.restitution : 0.4),
    friction: isNum(opts.friction) ? opts.friction : (mat ? mat.friction : 0.5),
    density: density,
    material: mat ? mat.name : (opts.material || null),
    isStatic: !!opts.static,
    sleeping: false, sleepTimer: 0,
    linearDamping: isNum(opts.linearDamping) ? opts.linearDamping : 0.01,
    angularDamping: isNum(opts.angularDamping) ? opts.angularDamping : 0.05,
    gravityScale: isNum(opts.gravityScale) ? opts.gravityScale : 1,
    label: opts.label || shape,
    color: opts.color || null,
    sensor: !!opts.sensor,
    collisionGroup: opts.collisionGroup || 0
  };
  if (shape === 'circle') {
    body.r = opts.r || 16;
    body.w = body.h = body.r * 2;
    body.verts = null;
    body.area = Math.PI * body.r * body.r;
    body.mass = density * body.area / 100;
    body.inertia = 0.5 * body.mass * body.r * body.r;
  } else if (shape === 'box') {
    body.w = opts.w || 32; body.h = opts.h || 32;
    body.r = Math.sqrt(body.w * body.w + body.h * body.h) / 2;
    body.verts = boxVerts(body.w, body.h);
    body.area = body.w * body.h;
    body.mass = density * body.area / 100;
    body.inertia = body.mass * (body.w * body.w + body.h * body.h) / 12;
  } else if (shape === 'poly') {
    var verts = opts.verts || regularPolygon(opts.sides || 5, opts.r || 24);
    var c = polygonCentroid(verts);
    body.verts = verts.map(function (v) { return { x: v.x - c.x, y: v.y - c.y }; });
    body.area = Math.abs(polygonArea(body.verts));
    var maxR = 0;
    body.verts.forEach(function (v) { maxR = Math.max(maxR, Vec.len(v)); });
    body.r = maxR;
    body.w = body.h = maxR * 2;
    body.mass = density * body.area / 100;
    body.inertia = polygonInertia(body.verts, body.mass);
  } else {
    throw new Error('phys: unknown shape ' + shape);
  }
  if (body.mass <= 0) body.mass = 0.001;
  if (body.inertia <= 0) body.inertia = body.mass * 10;
  body.invMass = body.isStatic ? 0 : 1 / body.mass;
  body.invInertia = body.isStatic ? 0 : 1 / body.inertia;
  return body;
}
function worldVerts(body) {
  if (!body.verts) return null;
  var c = Math.cos(body.angle), s = Math.sin(body.angle);
  return body.verts.map(function (v) {
    return { x: body.x + v.x * c - v.y * s, y: body.y + v.x * s + v.y * c };
  });
}
function bodyAABB(body) {
  if (body.shape === 'circle') {
    return { minX: body.x - body.r, minY: body.y - body.r, maxX: body.x + body.r, maxY: body.y + body.r };
  }
  var vs = worldVerts(body);
  var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (var i = 0; i < vs.length; i++) {
    if (vs[i].x < minX) minX = vs[i].x;
    if (vs[i].y < minY) minY = vs[i].y;
    if (vs[i].x > maxX) maxX = vs[i].x;
    if (vs[i].y > maxY) maxY = vs[i].y;
  }
  return { minX: minX, minY: minY, maxX: maxX, maxY: maxY };
}
function aabbOverlap(a, b) {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}
function pointInBody(body, px, py) {
  if (body.shape === 'circle') {
    var dx = px - body.x, dy = py - body.y;
    return dx * dx + dy * dy <= body.r * body.r;
  }
  var local = Vec.rot({ x: px - body.x, y: py - body.y }, -body.angle);
  if (body.shape === 'box') {
    return Math.abs(local.x) <= body.w / 2 && Math.abs(local.y) <= body.h / 2;
  }
  var inside = false, vs = body.verts;
  for (var i = 0, j = vs.length - 1; i < vs.length; j = i++) {
    var xi = vs[i].x, yi = vs[i].y, xj = vs[j].x, yj = vs[j].y;
    if (((yi > local.y) !== (yj > local.y)) &&
        (local.x < (xj - xi) * (local.y - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}
function kineticEnergy(body) {
  if (body.isStatic) return 0;
  return 0.5 * body.mass * (body.vx * body.vx + body.vy * body.vy) +
         0.5 * body.inertia * body.angVel * body.angVel;
}
function momentum(body) {
  return { x: body.mass * body.vx, y: body.mass * body.vy };
}
function applyImpulse(body, ix, iy, px, py) {
  if (body.isStatic) return;
  body.sleeping = false; body.sleepTimer = 0;
  body.vx += ix * body.invMass;
  body.vy += iy * body.invMass;
  if (isNum(px) && isNum(py)) {
    var rx = px - body.x, ry = py - body.y;
    body.angVel += (rx * iy - ry * ix) * body.invInertia;
  }
}
function applyForce(body, fx, fy, px, py) {
  if (body.isStatic) return;
  body.fx += fx; body.fy += fy;
  if (isNum(px) && isNum(py)) {
    body.torque += (px - body.x) * fy - (py - body.y) * fx;
  }
}

/* ---------------- narrow-phase collision (SAT) ----------------
   Manifold: {a,b,normal:{x,y} pointing a->b, depth, contact:{x,y}} or null. */
function projectVerts(verts, axis) {
  var min = Infinity, max = -Infinity;
  for (var i = 0; i < verts.length; i++) {
    var p = verts[i].x * axis.x + verts[i].y * axis.y;
    if (p < min) min = p;
    if (p > max) max = p;
  }
  return { min: min, max: max };
}
function edgeAxes(verts) {
  var axes = [];
  for (var i = 0; i < verts.length; i++) {
    var p = verts[i], q = verts[(i + 1) % verts.length];
    var edge = { x: q.x - p.x, y: q.y - p.y };
    var n = Vec.norm({ x: -edge.y, y: edge.x });
    if (n.x !== 0 || n.y !== 0) axes.push(n);
  }
  return axes;
}
function supportPoint(verts, dir) {
  var best = verts[0], bestDot = -Infinity;
  for (var i = 0; i < verts.length; i++) {
    var d = verts[i].x * dir.x + verts[i].y * dir.y;
    if (d > bestDot) { bestDot = d; best = verts[i]; }
  }
  return best;
}

function pointInPolygon(p, verts) {
  /* boundary counts as inside (aligned face-face contact needs both corners) */
  for (var e = 0; e < verts.length; e++) {
    var cp = closestPointOnSegment(p, verts[e], verts[(e + 1) % verts.length]);
    if (Math.abs(cp.x - p.x) < 1e-9 && Math.abs(cp.y - p.y) < 1e-9) return true;
  }
  var inside = false;
  for (var i = 0, j = verts.length - 1; i < verts.length; j = i++) {
    var xi = verts[i].x, yi = verts[i].y, xj = verts[j].x, yj = verts[j].y;
    if (((yi > p.y) !== (yj > p.y)) &&
        (p.x < (xj - xi) * (p.y - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}
function segmentIntersection(p, p2, q, q2) {
  var rx = p2.x - p.x, ry = p2.y - p.y;
  var sx = q2.x - q.x, sy = q2.y - q.y;
  var den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return null;
  var t = ((q.x - p.x) * sy - (q.y - p.y) * sx) / den;
  var u = ((q.x - p.x) * ry - (q.y - p.y) * rx) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { x: p.x + rx * t, y: p.y + ry * t };
}
function collidePolyPoly(a, b) {
  var va = worldVerts(a), vb = worldVerts(b);
  var axes = edgeAxes(va).concat(edgeAxes(vb));
  var bestDepth = Infinity, bestAxis = null;
  for (var i = 0; i < axes.length; i++) {
    var axis = axes[i];
    var pa = projectVerts(va, axis), pb = projectVerts(vb, axis);
    var overlap = Math.min(pa.max, pb.max) - Math.max(pa.min, pb.min);
    if (overlap <= 0) return null;
    if (overlap < bestDepth) { bestDepth = overlap; bestAxis = axis; }
  }
  var dir = { x: b.x - a.x, y: b.y - a.y };
  if (Vec.dot(bestAxis, dir) < 0) bestAxis = { x: -bestAxis.x, y: -bestAxis.y };
  /* Contact point: average of vertices inside the other polygon plus edge
     crossing points. (Support-point midpoints are corners for face-face
     contact and would inject huge spurious torque.) */
  var contacts = [];
  va.forEach(function (v) { if (pointInPolygon(v, vb)) contacts.push(v); });
  vb.forEach(function (v) { if (pointInPolygon(v, va)) contacts.push(v); });
  if (!contacts.length) {
    for (var ei = 0; ei < va.length; ei++) {
      for (var ej = 0; ej < vb.length; ej++) {
        var hit = segmentIntersection(va[ei], va[(ei + 1) % va.length],
          vb[ej], vb[(ej + 1) % vb.length]);
        if (hit) contacts.push(hit);
      }
    }
  }
  var contact;
  if (contacts.length) {
    var sx = 0, sy = 0;
    contacts.forEach(function (v) { sx += v.x; sy += v.y; });
    contact = { x: sx / contacts.length, y: sy / contacts.length };
  } else {
    var sa = supportPoint(va, bestAxis);
    var sb = supportPoint(vb, { x: -bestAxis.x, y: -bestAxis.y });
    contact = { x: (sa.x + sb.x) / 2, y: (sa.y + sb.y) / 2 };
  }
  return { a: a, b: b, normal: bestAxis, depth: bestDepth, contact: contact };
}
function collideCircleCircle(a, b) {
  var dx = b.x - a.x, dy = b.y - a.y;
  var dist2 = dx * dx + dy * dy;
  var rSum = a.r + b.r;
  if (dist2 >= rSum * rSum) return null;
  var dist = Math.sqrt(dist2);
  var normal = dist > 1e-9 ? { x: dx / dist, y: dy / dist } : { x: 1, y: 0 };
  return {
    a: a, b: b, normal: normal, depth: rSum - dist,
    contact: { x: a.x + normal.x * a.r, y: a.y + normal.y * a.r }
  };
}
function closestPointOnSegment(p, s, e) {
  var ex = e.x - s.x, ey = e.y - s.y;
  var len2 = ex * ex + ey * ey;
  var t = len2 > 0 ? ((p.x - s.x) * ex + (p.y - s.y) * ey) / len2 : 0;
  t = clamp(t, 0, 1);
  return { x: s.x + ex * t, y: s.y + ey * t, t: t };
}
/* circle is `a`, polygon is `b`; normal points a->b. */
function collideCirclePoly(circle, poly) {
  var verts = worldVerts(poly);
  var center = { x: circle.x, y: circle.y };
  var axes = edgeAxes(verts);
  /* add axis from closest vertex to centre (needed for corner cases) */
  var closestV = null, closestD2 = Infinity;
  verts.forEach(function (v) {
    var d2 = Vec.len2(Vec.sub(v, center));
    if (d2 < closestD2) { closestD2 = d2; closestV = v; }
  });
  var toCenter = Vec.sub(center, closestV);
  if (Vec.len2(toCenter) > 1e-12) axes.push(Vec.norm(toCenter));
  var bestDepth = Infinity, bestAxis = null;
  for (var i = 0; i < axes.length; i++) {
    var axis = axes[i];
    var pp = projectVerts(verts, axis);
    var pc = center.x * axis.x + center.y * axis.y;
    var overlap = Math.min(pp.max, pc + circle.r) - Math.max(pp.min, pc - circle.r);
    if (overlap <= 0) return null;
    if (overlap < bestDepth) { bestDepth = overlap; bestAxis = axis; }
  }
  var dir = { x: poly.x - circle.x, y: poly.y - circle.y };
  if (Vec.dot(bestAxis, dir) < 0) bestAxis = { x: -bestAxis.x, y: -bestAxis.y };
  /* contact: closest point on polygon boundary to circle centre */
  var best = null, bestD2 = Infinity;
  for (var k = 0; k < verts.length; k++) {
    var cp = closestPointOnSegment(center, verts[k], verts[(k + 1) % verts.length]);
    var d2 = Vec.len2(Vec.sub(cp, center));
    if (d2 < bestD2) { bestD2 = d2; best = cp; }
  }
  var inside = pointInBody(poly, circle.x, circle.y);
  if (inside) {
    /* centre inside polygon: depth grows by radius, push out along -bestAxis side */
    return {
      a: circle, b: poly, normal: bestAxis, depth: bestDepth,
      contact: { x: best.x, y: best.y }, centerInside: true
    };
  }
  return {
    a: circle, b: poly, normal: bestAxis, depth: bestDepth,
    contact: { x: best.x, y: best.y }
  };
}
function collide(a, b) {
  if (a.shape === 'circle' && b.shape === 'circle') return collideCircleCircle(a, b);
  if (a.shape === 'circle') return collideCirclePoly(a, b);
  if (b.shape === 'circle') {
    var m = collideCirclePoly(b, a);
    if (!m) return null;
    return {
      a: a, b: b,
      normal: { x: -m.normal.x, y: -m.normal.y },
      depth: m.depth, contact: m.contact, centerInside: m.centerInside
    };
  }
  return collidePolyPoly(a, b);
}

/* ---------------- broad phase ---------------- */
/* Spatial hash: returns candidate pairs [i,j] (indices) sharing a cell. */
function broadPhaseHash(bodies, cellSize) {
  cellSize = cellSize || 64;
  var grid = {};
  var pairs = [];
  var seen = {};
  bodies.forEach(function (body, idx) {
    var box = bodyAABB(body);
    var x0 = Math.floor(box.minX / cellSize), x1 = Math.floor(box.maxX / cellSize);
    var y0 = Math.floor(box.minY / cellSize), y1 = Math.floor(box.maxY / cellSize);
    for (var gx = x0; gx <= x1; gx++) {
      for (var gy = y0; gy <= y1; gy++) {
        var key = gx + ',' + gy;
        var cell = grid[key] || (grid[key] = []);
        for (var k = 0; k < cell.length; k++) {
          var other = cell[k];
          var pk = Math.min(other, idx) + ':' + Math.max(other, idx);
          if (!seen[pk]) { seen[pk] = true; pairs.push([other, idx]); }
        }
        cell.push(idx);
      }
    }
  });
  return pairs;
}
/* Sweep and prune on X axis; O(n log n + candidates). */
function broadPhaseSweep(bodies) {
  var items = bodies.map(function (body, idx) {
    var box = bodyAABB(body);
    return { idx: idx, minX: box.minX, maxX: box.maxX, box: box };
  }).sort(function (p, q) { return p.minX - q.minX; });
  var pairs = [], active = [];
  items.forEach(function (item) {
    active = active.filter(function (o) { return o.maxX >= item.minX; });
    active.forEach(function (o) {
      if (aabbOverlap(o.box, item.box)) pairs.push([o.idx, item.idx]);
    });
    active.push(item);
  });
  return pairs;
}
function naivePairs(bodies) {
  var pairs = [];
  for (var i = 0; i < bodies.length; i++) {
    for (var j = i + 1; j < bodies.length; j++) pairs.push([i, j]);
  }
  return pairs;
}

/* ---------------- raycast ---------------- */
function rayCircle(body, origin, dir) {
  var ox = origin.x - body.x, oy = origin.y - body.y;
  var bq = ox * dir.x + oy * dir.y;
  var cq = ox * ox + oy * oy - body.r * body.r;
  var disc = bq * bq - cq;
  if (disc < 0) return null;
  var t = -bq - Math.sqrt(disc);
  if (t < 0) t = -bq + Math.sqrt(disc);
  if (t < 0) return null;
  var px = origin.x + dir.x * t, py = origin.y + dir.y * t;
  return {
    body: body, t: t, point: { x: px, y: py },
    normal: Vec.norm({ x: px - body.x, y: py - body.y })
  };
}
function raySegment(origin, dir, s, e) {
  var ex = e.x - s.x, ey = e.y - s.y;
  var den = dir.x * ey - dir.y * ex;
  if (Math.abs(den) < 1e-12) return null;
  var dx = s.x - origin.x, dy = s.y - origin.y;
  var t = (dx * ey - dy * ex) / den;
  var u = (dx * dir.y - dy * dir.x) / den;
  if (t < 0 || u < 0 || u > 1) return null;
  var n = Vec.norm({ x: -ey, y: ex });
  if (Vec.dot(n, dir) > 0) n = { x: -n.x, y: -n.y };
  return { t: t, point: { x: origin.x + dir.x * t, y: origin.y + dir.y * t }, normal: n };
}
function raycastBody(body, origin, dir) {
  var d = Vec.norm(dir);
  if (body.shape === 'circle') return rayCircle(body, origin, d);
  var verts = worldVerts(body);
  var best = null;
  for (var i = 0; i < verts.length; i++) {
    var hit = raySegment(origin, d, verts[i], verts[(i + 1) % verts.length]);
    if (hit && (!best || hit.t < best.t)) {
      hit.body = body;
      best = hit;
    }
  }
  return best;
}
function raycast(bodies, origin, dir, maxDist) {
  var best = null;
  bodies.forEach(function (body) {
    var hit = raycastBody(body, origin, dir);
    if (hit && (!best || hit.t < best.t)) best = hit;
  });
  if (best && isNum(maxDist) && best.t > maxDist) return null;
  return best;
}

/* ---------------- constraints ----------------
   kind: 'distance' (rigid rod), 'rope' (max length), 'spring' (Hooke+damping),
         'pin' (hinge to fixed point or another body), 'angle' (target angle spring).
   a/b are bodies; b may be null for pin-to-world with anchor {x,y}. */
function makeConstraint(opts) {
  opts = opts || {};
  var a = opts.a, b = opts.b || null;
  var rest = opts.restLength;
  if (!isNum(rest)) {
    if (a && b) rest = Vec.dist(a, b);
    else if (a && opts.anchor) rest = Vec.dist(a, opts.anchor);
    else rest = 100;
  }
  return {
    kind: opts.kind || 'distance',
    a: a, b: b,
    anchor: opts.anchor || null,
    anchorA: opts.anchorA || { x: 0, y: 0 },
    anchorB: opts.anchorB || { x: 0, y: 0 },
    restLength: rest,
    stiffness: isNum(opts.stiffness) ? opts.stiffness : 0.9,
    springK: isNum(opts.springK) ? opts.springK : 40,
    damping: isNum(opts.damping) ? opts.damping : 0.5,
    breakForce: isNum(opts.breakForce) ? opts.breakForce : Infinity,
    broken: false,
    targetAngle: opts.targetAngle || 0,
    lastForce: 0
  };
}
function constraintPoints(c) {
  var pa = {
    x: c.a.x + Vec.rot(c.anchorA, c.a.angle).x,
    y: c.a.y + Vec.rot(c.anchorA, c.a.angle).y
  };
  var pb;
  if (c.b) {
    var rb = Vec.rot(c.anchorB, c.b.angle);
    pb = { x: c.b.x + rb.x, y: c.b.y + rb.y };
  } else {
    pb = c.anchor || { x: c.a.x, y: c.a.y };
  }
  return { pa: pa, pb: pb };
}
function applySpringForce(c) {
  var pts = constraintPoints(c);
  var delta = Vec.sub(pts.pb, pts.pa);
  var dist = Vec.len(delta) || 1e-9;
  var dir = { x: delta.x / dist, y: delta.y / dist };
  var stretch = dist - c.restLength;
  var velA = { x: c.a.vx, y: c.a.vy };
  var velB = c.b ? { x: c.b.vx, y: c.b.vy } : { x: 0, y: 0 };
  var relVel = Vec.dot(Vec.sub(velB, velA), dir);
  var force = c.springK * stretch + c.damping * relVel;
  c.lastForce = Math.abs(force);
  if (c.lastForce > c.breakForce) { c.broken = true; return; }
  applyForce(c.a, dir.x * force, dir.y * force, pts.pa.x, pts.pa.y);
  if (c.b) applyForce(c.b, -dir.x * force, -dir.y * force, pts.pb.x, pts.pb.y);
}
/* Positional projection for distance/rope/pin constraints. */
function solveConstraint(c) {
  if (c.broken || !c.a) return;
  if (c.kind === 'angle') {
    if (!c.a.isStatic) {
      var diff = c.targetAngle - c.a.angle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      c.a.angVel += diff * c.stiffness * 0.1;
      c.a.angVel *= (1 - c.damping * 0.05);
    }
    return;
  }
  if (c.kind === 'spring') return; /* handled as force */
  var pts = constraintPoints(c);
  var delta = Vec.sub(pts.pb, pts.pa);
  var dist = Vec.len(delta);
  var target = c.kind === 'pin' ? 0 : c.restLength;
  if (c.kind === 'rope' && dist <= c.restLength) return;
  if (dist < 1e-9) return;
  var dir = { x: delta.x / dist, y: delta.y / dist };
  var error = dist - target;
  c.lastForce = Math.abs(error) * 100;
  if (c.lastForce > c.breakForce && c.kind !== 'pin') { c.broken = true; return; }
  var invA = c.a.invMass;
  var invB = c.b ? c.b.invMass : 0;
  var invSum = invA + invB;
  if (invSum <= 0) return;
  var corr = error * clamp(c.stiffness, 0, 1);
  c.a.x += dir.x * corr * (invA / invSum);
  c.a.y += dir.y * corr * (invA / invSum);
  if (c.b) {
    c.b.x -= dir.x * corr * (invB / invSum);
    c.b.y -= dir.y * corr * (invB / invSum);
  }
  /* kill separating/approaching velocity along the constraint axis */
  var velA = { x: c.a.vx, y: c.a.vy };
  var velB = c.b ? { x: c.b.vx, y: c.b.vy } : { x: 0, y: 0 };
  var rel = Vec.dot(Vec.sub(velB, velA), dir);
  var shouldKill = c.kind === 'pin' || c.kind === 'distance' ||
    (c.kind === 'rope' && rel > 0);
  if (shouldKill) {
    var impulse = -rel / invSum;
    c.a.vx -= dir.x * impulse * invA;
    c.a.vy -= dir.y * impulse * invA;
    if (c.b) {
      c.b.vx += dir.x * impulse * invB;
      c.b.vy += dir.y * impulse * invB;
    }
  }
  c.a.sleeping = false;
  if (c.b) c.b.sleeping = false;
}

/* ---------------- world ---------------- */
function createWorld(opts) {
  opts = opts || {};
  var world = {
    bodies: [],
    constraints: [],
    gravity: isNum(opts.gravity) ? opts.gravity : 600, /* px/s^2, y-down */
    gravityX: opts.gravityX || 0,
    windX: opts.windX || 0,
    windY: opts.windY || 0,
    airDrag: isNum(opts.airDrag) ? opts.airDrag : 0.02,
    iterations: opts.iterations || 8,
    time: 0,
    stepCount: 0,
    lastManifolds: [],
    lastPairCount: 0,
    onCollide: opts.onCollide || null,
    bounds: opts.bounds || null /* {minX,minY,maxX,maxY} soft walls */
  };
  world.addBody = function (body) { world.bodies.push(body); return body; };
  world.removeBody = function (body) {
    var i = world.bodies.indexOf(body);
    if (i >= 0) world.bodies.splice(i, 1);
    world.constraints = world.constraints.filter(function (c) {
      return c.a !== body && c.b !== body;
    });
  };
  world.addConstraint = function (c) { world.constraints.push(c); return c; };
  world.totalEnergy = function () {
    var e = 0;
    world.bodies.forEach(function (b) {
      e += kineticEnergy(b);
      if (!b.isStatic) e += b.mass * world.gravity * (-b.y) / 100;
    });
    return e;
  };
  world.totalMomentum = function () {
    var px = 0, py = 0;
    world.bodies.forEach(function (b) {
      if (!b.isStatic) { px += b.mass * b.vx; py += b.mass * b.vy; }
    });
    return { x: px, y: py };
  };
  world.step = function (dt) {
    if (!isNum(dt) || dt <= 0) return;
    dt = Math.min(dt, 1 / 20);
    var substeps = Math.max(1, Math.round(dt / (1 / 240)));
    var h = dt / substeps;
    for (var s = 0; s < substeps; s++) stepOnce(world, h);
    world.time += dt;
    world.stepCount++;
  };
  return world;
}
function integrateBody(world, body, h) {
  if (body.isStatic || body.sleeping) {
    body.fx = 0; body.fy = 0; body.torque = 0;
    return;
  }
  var ax = world.gravityX * body.gravityScale + world.windX + body.fx * body.invMass;
  var ay = world.gravity * body.gravityScale + world.windY + body.fy * body.invMass;
  body.vx += ax * h;
  body.vy += ay * h;
  var drag = Math.exp(-(world.airDrag + body.linearDamping) * h);
  body.vx *= drag; body.vy *= drag;
  body.angVel += body.torque * body.invInertia * h;
  body.angVel *= Math.exp(-body.angularDamping * h);
  body.x += body.vx * h;
  body.y += body.vy * h;
  body.angle += body.angVel * h;
  body.fx = 0; body.fy = 0; body.torque = 0;
  /* sleep bookkeeping */
  var speed2 = body.vx * body.vx + body.vy * body.vy;
  if (speed2 < 4 && Math.abs(body.angVel) < 0.05) {
    body.sleepTimer += h;
    if (body.sleepTimer > 0.6) {
      body.sleeping = true;
      body.vx = 0; body.vy = 0; body.angVel = 0;
    }
  } else {
    body.sleepTimer = 0;
  }
}
function velocityAt(body, px, py) {
  var rx = px - body.x, ry = py - body.y;
  return { x: body.vx - body.angVel * ry, y: body.vy + body.angVel * rx };
}
/* Sequential impulse with restitution + Coulomb friction. */
function solveManifold(m, applyPosition) {
  var a = m.a, b = m.b;
  if (a.sensor || b.sensor) return;
  var invSum = a.invMass + b.invMass;
  if (invSum <= 0) return;
  var n = m.normal;
  var va = velocityAt(a, m.contact.x, m.contact.y);
  var vb = velocityAt(b, m.contact.x, m.contact.y);
  var rvx = vb.x - va.x, rvy = vb.y - va.y;
  var vn = rvx * n.x + rvy * n.y;
  var restitution = Math.sqrt(a.restitution * b.restitution);
  if (vn > -30) restitution = 0; /* resting contact: no bounce jitter */
  var rax = m.contact.x - a.x, ray = m.contact.y - a.y;
  var rbx = m.contact.x - b.x, rby = m.contact.y - b.y;
  var raCrossN = rax * n.y - ray * n.x;
  var rbCrossN = rbx * n.y - rby * n.x;
  var effMass = invSum + raCrossN * raCrossN * a.invInertia +
    rbCrossN * rbCrossN * b.invInertia;
  if (vn < 0) {
    var j = -(1 + restitution) * vn / effMass;
    applyImpulse(a, -j * n.x, -j * n.y, m.contact.x, m.contact.y);
    applyImpulse(b, j * n.x, j * n.y, m.contact.x, m.contact.y);
    m.impulse = j;
    /* friction */
    va = velocityAt(a, m.contact.x, m.contact.y);
    vb = velocityAt(b, m.contact.x, m.contact.y);
    rvx = vb.x - va.x; rvy = vb.y - va.y;
    var tx = -n.y, ty = n.x;
    var vt = rvx * tx + rvy * ty;
    var raCrossT = rax * ty - ray * tx;
    var rbCrossT = rbx * ty - rby * tx;
    var effMassT = invSum + raCrossT * raCrossT * a.invInertia +
      rbCrossT * rbCrossT * b.invInertia;
    var jt = -vt / effMassT;
    var mu = Math.sqrt(a.friction * b.friction);
    var maxFriction = mu * j;
    jt = clamp(jt, -maxFriction, maxFriction);
    applyImpulse(a, -jt * tx, -jt * ty, m.contact.x, m.contact.y);
    applyImpulse(b, jt * tx, jt * ty, m.contact.x, m.contact.y);
    m.frictionImpulse = jt;
  }
  if (applyPosition === false) return;
  /* positional correction (split by inverse mass, with slop) */
  var slop = 0.01;
  var percent = 0.8;
  var corrMag = Math.max(m.depth - slop, 0) * percent / invSum;
  if (!a.isStatic) { a.x -= n.x * corrMag * a.invMass; a.y -= n.y * corrMag * a.invMass; }
  if (!b.isStatic) { b.x += n.x * corrMag * b.invMass; b.y += n.y * corrMag * b.invMass; }
}
function applyBounds(world, body) {
  var bd = world.bounds;
  if (!bd || body.isStatic) return;
  var box = bodyAABB(body);
  if (box.minX < bd.minX) { body.x += bd.minX - box.minX; if (body.vx < 0) body.vx = -body.vx * body.restitution; }
  if (box.maxX > bd.maxX) { body.x -= box.maxX - bd.maxX; if (body.vx > 0) body.vx = -body.vx * body.restitution; }
  if (box.minY < bd.minY) { body.y += bd.minY - box.minY; if (body.vy < 0) body.vy = -body.vy * body.restitution; }
  if (box.maxY > bd.maxY) {
    body.y -= box.maxY - bd.maxY;
    if (body.vy > 0) body.vy = -body.vy * body.restitution;
    body.vx *= (1 - body.friction * 0.1);
  }
}
function stepOnce(world, h) {
  var i, c;
  for (i = 0; i < world.constraints.length; i++) {
    c = world.constraints[i];
    if (c.kind === 'spring' && !c.broken) applySpringForce(c);
  }
  for (i = 0; i < world.bodies.length; i++) integrateBody(world, world.bodies[i], h);
  for (i = 0; i < world.bodies.length; i++) applyBounds(world, world.bodies[i]);
  var pairs = broadPhaseHash(world.bodies, 72);
  world.lastPairCount = pairs.length;
  var manifolds = [];
  for (i = 0; i < pairs.length; i++) {
    var a = world.bodies[pairs[i][0]], b = world.bodies[pairs[i][1]];
    if (a.isStatic && b.isStatic) continue;
    if (a.collisionGroup !== 0 && a.collisionGroup === b.collisionGroup) continue;
    if (a.sleeping && b.sleeping) continue;
    if (!aabbOverlap(bodyAABB(a), bodyAABB(b))) continue;
    var m = collide(a, b);
    if (m) manifolds.push(m);
  }
  world.lastManifolds = manifolds;
  for (var iter = 0; iter < world.iterations; iter++) {
    for (i = 0; i < manifolds.length; i++) solveManifold(manifolds[i], iter === 0);
    for (i = 0; i < world.constraints.length; i++) solveConstraint(world.constraints[i]);
  }
  if (world.onCollide) {
    for (i = 0; i < manifolds.length; i++) {
      if (manifolds[i].impulse) world.onCollide(manifolds[i]);
    }
  }
  world.constraints = world.constraints.filter(function (cc) { return !cc.broken; });
}

/* ---------------- soft bodies (verlet) ---------------- */
function makePoint(x, y, pinned) {
  return { x: x, y: y, px: x, py: y, pinned: !!pinned, mass: 1 };
}
function linkPoints(a, b, stiffness, tear) {
  var dx = b.x - a.x, dy = b.y - a.y;
  return {
    a: a, b: b,
    rest: Math.sqrt(dx * dx + dy * dy),
    stiffness: isNum(stiffness) ? stiffness : 0.9,
    tear: isNum(tear) ? tear : Infinity,
    broken: false
  };
}
/* Cloth grid with structural + shear + bend links. Pin modes: 'top','corners','none'. */
function createCloth(opts) {
  opts = opts || {};
  var cols = opts.cols || 14, rows = opts.rows || 10;
  var spacing = opts.spacing || 18;
  var ox = opts.x || 0, oy = opts.y || 0;
  var pinMode = opts.pin || 'top';
  var points = [], links = [];
  var r, c;
  for (r = 0; r < rows; r++) {
    for (c = 0; c < cols; c++) {
      var pinned = (pinMode === 'top' && r === 0) ||
        (pinMode === 'corners' && r === 0 && (c === 0 || c === cols - 1));
      points.push(makePoint(ox + c * spacing, oy + r * spacing, pinned));
    }
  }
  function at(cc, rr) { return points[rr * cols + cc]; }
  for (r = 0; r < rows; r++) {
    for (c = 0; c < cols; c++) {
      if (c + 1 < cols) links.push(linkPoints(at(c, r), at(c + 1, r), 0.95, opts.tear));
      if (r + 1 < rows) links.push(linkPoints(at(c, r), at(c, r + 1), 0.95, opts.tear));
      if (c + 1 < cols && r + 1 < rows) {
        links.push(linkPoints(at(c, r), at(c + 1, r + 1), 0.6, opts.tear));
        links.push(linkPoints(at(c + 1, r), at(c, r + 1), 0.6, opts.tear));
      }
      if (c + 2 < cols) links.push(linkPoints(at(c, r), at(c + 2, r), 0.35, opts.tear));
      if (r + 2 < rows) links.push(linkPoints(at(c, r), at(c, r + 2), 0.35, opts.tear));
    }
  }
  return {
    kind: 'cloth', points: points, links: links, cols: cols, rows: rows,
    spacing: spacing, gravity: isNum(opts.gravity) ? opts.gravity : 600,
    windX: opts.windX || 0, damping: isNum(opts.damping) ? opts.damping : 0.985,
    floorY: isNum(opts.floorY) ? opts.floorY : Infinity,
    iterations: opts.iterations || 3
  };
}
/* Pressure soft ball: ring of points + centre, area-preserving pressure force. */
function createPressureBall(opts) {
  opts = opts || {};
  var n = opts.segments || 16;
  var radius = opts.radius || 46;
  var cx = opts.x || 0, cy = opts.y || 0;
  var points = [], links = [];
  for (var i = 0; i < n; i++) {
    var a = (i / n) * Math.PI * 2;
    points.push(makePoint(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius, false));
  }
  var center = makePoint(cx, cy, false);
  for (var k = 0; k < n; k++) {
    links.push(linkPoints(points[k], points[(k + 1) % n], 0.9));
    links.push(linkPoints(points[k], center, 0.25));
  }
  return {
    kind: 'pressure-ball', points: points, links: links, center: center,
    restArea: Math.PI * radius * radius,
    pressure: isNum(opts.pressure) ? opts.pressure : 0.6,
    gravity: isNum(opts.gravity) ? opts.gravity : 600,
    windX: opts.windX || 0, damping: isNum(opts.damping) ? opts.damping : 0.99,
    floorY: isNum(opts.floorY) ? opts.floorY : Infinity,
    iterations: opts.iterations || 4, radius: radius
  };
}
function softArea(soft) {
  var pts = soft.points, a = 0;
  for (var i = 0; i < pts.length; i++) {
    var p = pts[i], q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a / 2);
}
function stepSoftBody(soft, dt) {
  if (!isNum(dt) || dt <= 0) return;
  dt = Math.min(dt, 1 / 30);
  var all = soft.center ? soft.points.concat([soft.center]) : soft.points;
  var i, p;
  for (i = 0; i < all.length; i++) {
    p = all[i];
    if (p.pinned) { p.px = p.x; p.py = p.y; continue; }
    var vx = (p.x - p.px) * soft.damping;
    var vy = (p.y - p.py) * soft.damping;
    p.px = p.x; p.py = p.y;
    p.x += vx + soft.windX * dt * dt;
    p.y += vy + soft.gravity * dt * dt;
  }
  if (soft.kind === 'pressure-ball') {
    var area = softArea(soft) || 1;
    var scale = clamp(soft.restArea / area, 0.7, 1.6);
    var cx = 0, cy = 0;
    soft.points.forEach(function (pt) { cx += pt.x; cy += pt.y; });
    cx /= soft.points.length; cy /= soft.points.length;
    soft.points.forEach(function (pt) {
      if (pt.pinned) return;
      pt.x += (pt.x - cx) * (scale - 1) * soft.pressure * 0.08;
      pt.y += (pt.y - cy) * (scale - 1) * soft.pressure * 0.08;
    });
    if (soft.center && !soft.center.pinned) {
      soft.center.x += (cx - soft.center.x) * 0.2;
      soft.center.y += (cy - soft.center.y) * 0.2;
    }
  }
  for (var iter = 0; iter < soft.iterations; iter++) {
    for (i = 0; i < soft.links.length; i++) {
      var link = soft.links[i];
      if (link.broken) continue;
      var a = link.a, b = link.b;
      var dx = b.x - a.x, dy = b.y - a.y;
      var dist = Math.sqrt(dx * dx + dy * dy) || 1e-9;
      if (dist > link.rest * link.tear) { link.broken = true; continue; }
      var diff = (dist - link.rest) / dist * link.stiffness;
      var wa = a.pinned ? 0 : 0.5, wb = b.pinned ? 0 : 0.5;
      if (a.pinned && !b.pinned) wb = 1;
      if (b.pinned && !a.pinned) wa = 1;
      a.x += dx * diff * wa; a.y += dy * diff * wa;
      b.x -= dx * diff * wb; b.y -= dy * diff * wb;
    }
    for (i = 0; i < all.length; i++) {
      p = all[i];
      if (p.y > soft.floorY) { p.y = soft.floorY; p.py = p.y; }
    }
  }
}
function softStats(soft) {
  var broken = 0, maxStretch = 0;
  soft.links.forEach(function (l) {
    if (l.broken) broken++;
    var d = Vec.dist(l.a, l.b) / (l.rest || 1);
    if (d > maxStretch) maxStretch = d;
  });
  return {
    points: soft.points.length, links: soft.links.length,
    brokenLinks: broken, maxStretch: round4(maxStretch),
    area: soft.kind === 'pressure-ball' ? round4(softArea(soft)) : null
  };
}

/* ---------------- fracture ---------------- */
function clipPolygonHalfPlane(verts, point, normal) {
  /* keep side where dot(v-point, normal) <= 0 */
  var out = [];
  for (var i = 0; i < verts.length; i++) {
    var cur = verts[i], prev = verts[(i + verts.length - 1) % verts.length];
    var dCur = (cur.x - point.x) * normal.x + (cur.y - point.y) * normal.y;
    var dPrev = (prev.x - point.x) * normal.x + (prev.y - point.y) * normal.y;
    if (dCur <= 0) {
      if (dPrev > 0) {
        var t = dPrev / (dPrev - dCur);
        out.push({ x: prev.x + (cur.x - prev.x) * t, y: prev.y + (cur.y - prev.y) * t });
      }
      out.push(cur);
    } else if (dPrev <= 0) {
      var t2 = dPrev / (dPrev - dCur);
      out.push({ x: prev.x + (cur.x - prev.x) * t2, y: prev.y + (cur.y - prev.y) * t2 });
    }
  }
  return out;
}
/* Fracture a box/poly body into angular-sector shards around an impact point.
   Returns {fractured, shards:[bodies], cracks:[segments], absorbedEnergy}.
   Energy below the material threshold only cracks (no shards). */
function fractureBody(body, impact, energy, opts) {
  opts = opts || {};
  var mat = body.material ? materialByName(body.material) : null;
  var toughness = mat ? mat.toughness : 0.5;
  var threshold = (opts.threshold || 4000) * (0.25 + toughness);
  var rand = rng(opts.seed || hashString(body.label + ':' + body.id));
  var verts = body.shape === 'circle'
    ? regularPolygon(18, body.r).map(function (v) { return { x: v.x + body.x, y: v.y + body.y }; })
    : worldVerts(body);
  var shardCount = clamp(Math.round(opts.shards || (5 + energy / threshold * 6)), 3, 24);
  var cracks = [];
  for (var ci = 0; ci < shardCount; ci++) {
    var ca = (ci / shardCount) * Math.PI * 2 + rand() * 0.4;
    cracks.push({
      x1: impact.x, y1: impact.y,
      x2: impact.x + Math.cos(ca) * body.r * 1.4,
      y2: impact.y + Math.sin(ca) * body.r * 1.4
    });
  }
  if (energy < threshold) {
    return { fractured: false, shards: [], cracks: cracks, absorbedEnergy: energy, threshold: threshold };
  }
  var shards = [];
  var excess = energy - threshold;
  for (var i = 0; i < shardCount; i++) {
    var a0 = (i / shardCount) * Math.PI * 2 + rand() * 0.25;
    var a1 = ((i + 1) / shardCount) * Math.PI * 2 + rand() * 0.25;
    var poly = verts.slice();
    /* sector = intersection of two half-planes through the impact point */
    var n0 = { x: -Math.sin(a0), y: Math.cos(a0) };
    var n1 = { x: Math.sin(a1), y: -Math.cos(a1) };
    poly = clipPolygonHalfPlane(poly, impact, n0);
    poly = clipPolygonHalfPlane(poly, impact, n1);
    if (poly.length < 3) continue;
    var area = Math.abs(polygonArea(poly));
    if (area < 12) continue;
    var cent = polygonCentroid(poly);
    var local = poly.map(function (v) { return { x: v.x - cent.x, y: v.y - cent.y }; });
    var midAngle = (a0 + a1) / 2;
    var speed = 40 + Math.sqrt(excess) * (0.35 + rand() * 0.5);
    var shard = makeBody({
      shape: 'poly', verts: local, x: cent.x, y: cent.y,
      density: body.density, restitution: body.restitution,
      friction: body.friction, material: body.material,
      vx: body.vx + Math.cos(midAngle) * speed,
      vy: body.vy + Math.sin(midAngle) * speed - 30,
      angle: 0, angVel: (rand() - 0.5) * 9,
      label: body.label + ' shard', color: body.color
    });
    shards.push(shard);
  }
  return {
    fractured: shards.length > 0, shards: shards, cracks: cracks,
    absorbedEnergy: threshold, threshold: threshold
  };
}

/* ---------------- analytic experiments ----------------
   Closed-form results; the catalog stores these so tests/UI can verify. */
var Experiments = {
  pendulumPeriod: function (length, g) {
    return 2 * Math.PI * Math.sqrt(length / g);
  },
  pendulumEnergy: function (mass, length, angleDeg, g) {
    return mass * g * length * (1 - Math.cos(angleDeg * Math.PI / 180));
  },
  projectile: function (speed, angleDeg, g) {
    var a = angleDeg * Math.PI / 180;
    var vx = speed * Math.cos(a), vy = speed * Math.sin(a);
    var flight = 2 * vy / g;
    return {
      range: vx * flight,
      apex: vy * vy / (2 * g),
      flightTime: flight,
      vx: vx, vy: vy
    };
  },
  springPeriod: function (mass, k) {
    return 2 * Math.PI * Math.sqrt(mass / k);
  },
  springEnergy: function (k, stretch) { return 0.5 * k * stretch * stretch; },
  orbitalSpeed: function (mu, radius) { return Math.sqrt(mu / radius); },
  orbitalPeriod: function (mu, radius) {
    return 2 * Math.PI * Math.sqrt(radius * radius * radius / mu);
  },
  escapeSpeed: function (mu, radius) { return Math.sqrt(2 * mu / radius); },
  elasticCollision1D: function (m1, v1, m2, v2) {
    return {
      v1: ((m1 - m2) * v1 + 2 * m2 * v2) / (m1 + m2),
      v2: ((m2 - m1) * v2 + 2 * m1 * v1) / (m1 + m2)
    };
  },
  inclineAccel: function (angleDeg, mu, g) {
    var a = angleDeg * Math.PI / 180;
    return Math.max(0, g * (Math.sin(a) - mu * Math.cos(a)));
  },
  frictionSlideDistance: function (speed, mu, g) {
    return speed * speed / (2 * mu * g);
  },
  rotationalKE: function (inertia, omega) { return 0.5 * inertia * omega * omega; },
  torque: function (force, lever, angleDeg) {
    return force * lever * Math.sin(angleDeg * Math.PI / 180);
  },
  terminalVelocity: function (mass, g, dragCoeff, area, rho) {
    return Math.sqrt(2 * mass * g / (rho * dragCoeff * area));
  },
  buoyancy: function (rhoFluid, volume, g) { return rhoFluid * volume * g; },
  waveSpeed: function (tension, linearDensity) {
    return Math.sqrt(tension / linearDensity);
  }
};

/* ---------------- catalog (phys-data-p*.js) ----------------
   Rows are compact arrays; schema per type code (row[0]):
   0 scene:      [0,id,name,gravity,windX,drag,restitution,friction,bodyCount,seed,energyEst,stability,category]
   1 body:       [1,id,name,shapeCode,wOrSides,h,r,density,mass,inertia,restitution,friction,materialIdx]
   2 matpair:    [2,id,name,matA,matB,restCombined,fricCombined,hardness,densityAvg]
   3 experiment: [3,id,name,kindCode,pA,pB,pC,result1,result2,result3]
   4 constraint: [4,id,name,kindCode,stiffness,damping,breakForce,restLength,compliance]
   5 fracture:   [5,id,name,materialIdx,toughness,shardCount,threshold,absorbedEnergy,sharpness]
   6 softbody:   [6,id,name,kindCode,cols,rows,spacing,stiffness,damping,pressure,linkCount,massTotal]
   Derived fields are computed with the same formulas as this core, so the
   catalog is verifiable data, not filler. 示意/模擬 parameters. */
var SCENE_CATEGORIES = ['stack', 'pyramid', 'rain', 'pendulum-chain', 'tower-and-ball',
  'polygon-mix', 'bridge', 'cluster-burst', 'domino-run', 'cradle'];
var SHAPE_NAMES = ['circle', 'box', 'poly'];
var EXPERIMENT_KINDS = ['pendulum', 'projectile', 'spring', 'orbit',
  'elastic-collision', 'incline', 'friction-slide', 'terminal-velocity'];
var CONSTRAINT_KINDS = ['distance', 'rope', 'spring', 'pin', 'angle'];
var SOFT_KINDS = ['cloth', 'pressure-ball'];

function getCatalog() {
  var g = (typeof globalThis !== 'undefined') ? globalThis : {};
  var rows = g.__SING_DATA_PHYS__;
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
    total: rows.length,
    scenes: byType[0], bodies: byType[1], materialPairs: byType[2],
    experiments: byType[3], constraints: byType[4], fractures: byType[5],
    softbodies: byType[6]
  };
}
function searchCatalog(query, type, limit) {
  var q = String(query || '').toLowerCase();
  var out = [];
  var rows = getCatalog();
  for (var i = 0; i < rows.length && out.length < (limit || 50); i++) {
    var row = rows[i];
    if (type !== undefined && type !== null && row[0] !== type) continue;
    if (!q || String(row[2]).toLowerCase().indexOf(q) >= 0) out.push(row);
  }
  return out;
}
function sceneEstimate(gravity, windX, drag, restitution, bodyCount) {
  var energy = bodyCount * (gravity / 600) * (1 + restitution) * 125;
  var stability = clamp(1 - Math.abs(windX) / 500 - drag * 1.5 - restitution * 0.25, 0, 1);
  return { energy: round4(energy), stability: round4(stability) };
}
function softLinkCount(kindCode, cols, rows) {
  if (kindCode === 1) return cols * 2; /* ring + spokes */
  var horiz = (cols - 1) * rows;
  var vert = cols * (rows - 1);
  var shear = 2 * (cols - 1) * (rows - 1);
  var bendH = Math.max(0, cols - 2) * rows;
  var bendV = cols * Math.max(0, rows - 2);
  return horiz + vert + shear + bendH + bendV;
}
/* Recompute an experiment row's three results from its parameters. */
function runExperiment(row) {
  var kind = row[3], a = row[4], b = row[5], c = row[6];
  var E = Experiments;
  if (kind === 0) { /* pendulum: L, g, angleDeg */
    return [E.pendulumPeriod(a, b),
      E.pendulumEnergy(1, a, c, b),
      Math.sqrt(2 * b * a * (1 - Math.cos(c * Math.PI / 180)))];
  }
  if (kind === 1) { /* projectile: speed, angleDeg, g */
    var p = E.projectile(a, b, c);
    return [p.range, p.apex, p.flightTime];
  }
  if (kind === 2) { /* spring: mass, k, stretch */
    var period = E.springPeriod(a, b);
    return [period, E.springEnergy(b, c), 1 / period];
  }
  if (kind === 3) { /* orbit: mu, radius, (unused scale) */
    return [E.orbitalSpeed(a, b), E.orbitalPeriod(a, b), E.escapeSpeed(a, b)];
  }
  if (kind === 4) { /* elastic: m1, v1, m2 (v2 = 0) */
    var r = E.elasticCollision1D(a, b, c, 0);
    var ke0 = 0.5 * a * b * b;
    var ke1 = 0.5 * a * r.v1 * r.v1 + 0.5 * c * r.v2 * r.v2;
    return [r.v1, r.v2, ke0 > 0 ? ke1 / ke0 : 0];
  }
  if (kind === 5) { /* incline: angleDeg, mu, g; 10 m ramp */
    var acc = E.inclineAccel(a, b, c);
    return [acc, acc > 0 ? Math.sqrt(20 / acc) : 0, acc > 0 ? Math.sqrt(2 * acc * 10) : 0];
  }
  if (kind === 6) { /* friction slide: speed, mu, g */
    return [E.frictionSlideDistance(a, b, c), a / (b * c), b * c];
  }
  /* terminal velocity: mass, dragArea(Cd*A), g; rho = 1.225 */
  var vt = Math.sqrt(2 * a * c / (1.225 * b));
  return [vt, a * c, vt * vt * 1.225 * b / 2];
}
function bodyFromCatalog(row, x, y) {
  var shape = SHAPE_NAMES[row[3]] || 'box';
  var opts = {
    shape: shape, x: x || 0, y: y || 0,
    density: row[7], restitution: row[10], friction: row[11],
    label: row[2],
    material: MATERIALS[row[12]] ? MATERIALS[row[12]].name : null
  };
  /* catalog density already encodes the material choice; keep explicit density */
  if (shape === 'circle') opts.r = row[6];
  else if (shape === 'box') { opts.w = row[4]; opts.h = row[5]; }
  else { opts.sides = row[4]; opts.r = row[6]; }
  var body = makeBody(opts);
  body.density = row[7];
  return body;
}
function constraintFromCatalog(row, a, b, anchor) {
  return makeConstraint({
    kind: CONSTRAINT_KINDS[row[3]] || 'distance',
    a: a, b: b || null, anchor: anchor || null,
    stiffness: row[4], damping: row[5],
    breakForce: row[6], restLength: row[7],
    springK: 20 + row[4] * 120
  });
}
function softFromCatalog(row, x, y) {
  if (row[3] === 1) {
    return createPressureBall({
      segments: row[4], radius: row[6] * 2.2, x: x || 200, y: y || 160,
      damping: row[8], pressure: row[9], floorY: 460
    });
  }
  return createCloth({
    cols: row[4], rows: row[5], spacing: row[6],
    x: x || 60, y: y || 40, damping: row[8], floorY: 460,
    pin: 'top'
  });
}
/* Build a runnable world from a scene catalog row (deterministic via seed). */
function loadScene(row, width, height) {
  width = width || 880; height = height || 500;
  var gravity = row[3], windX = row[4], drag = row[5];
  var restitution = row[6], friction = row[7];
  var bodyCount = Math.round(row[8]);
  var rand = rng(row[9]);
  var category = row[12] % SCENE_CATEGORIES.length;
  var world = createWorld({
    gravity: gravity, windX: windX, airDrag: drag,
    bounds: { minX: 4, minY: -2000, maxX: width - 4, maxY: height - 4 }
  });
  var floor = makeBody({
    shape: 'box', x: width / 2, y: height - 14, w: width, h: 28,
    static: true, friction: friction, restitution: restitution * 0.5,
    label: 'floor', color: '#3a4152'
  });
  world.addBody(floor);
  var palette = ['#e8b34b', '#4bb3e8', '#e84b6a', '#6ae84b', '#b44be8', '#e87a4b', '#4be8c8'];
  function pickMat() { return MATERIALS[Math.floor(rand() * MATERIALS.length)]; }
  function dyn(shape, x, y, size) {
    var mat = pickMat();
    var body = makeBody({
      shape: shape, x: x, y: y,
      w: size, h: size * (0.7 + rand() * 0.6), r: size / 2,
      sides: 3 + Math.floor(rand() * 5),
      material: mat.name,
      restitution: clamp(restitution * (0.6 + rand() * 0.8), 0, 0.95),
      friction: clamp(friction * (0.6 + rand() * 0.8), 0.02, 1),
      angle: (rand() - 0.5) * 0.3,
      color: palette[Math.floor(rand() * palette.length)],
      label: mat.name + ' ' + shape
    });
    world.addBody(body);
    return body;
  }
  var i, col, rowIdx;
  if (category === 0) { /* stack */
    var perRow = Math.max(2, Math.round(Math.sqrt(bodyCount)));
    for (i = 0; i < bodyCount; i++) {
      col = i % perRow; rowIdx = Math.floor(i / perRow);
      dyn(i % 5 === 4 ? 'circle' : 'box',
        width / 2 + (col - perRow / 2) * 46, height - 60 - rowIdx * 46, 42);
    }
  } else if (category === 1) { /* pyramid */
    var placed = 0, level = 0;
    while (placed < bodyCount) {
      var inLevel = Math.max(1, 8 - level);
      for (col = 0; col < inLevel && placed < bodyCount; col++, placed++) {
        dyn('box', width / 2 + (col - inLevel / 2) * 44, height - 52 - level * 44, 40);
      }
      level++;
      if (level > 12) break;
    }
  } else if (category === 2) { /* rain */
    for (i = 0; i < bodyCount; i++) {
      dyn(['circle', 'box', 'poly'][i % 3],
        60 + rand() * (width - 120), 30 + rand() * 220, 22 + rand() * 30);
    }
  } else if (category === 3 || category === 9) { /* pendulum chain / cradle */
    var n = clamp(bodyCount, 3, 14);
    for (i = 0; i < n; i++) {
      var bx = width / 2 + (i - n / 2) * 52;
      var bob = dyn('circle', bx + (i === 0 ? -90 : 0), 300 - (i === 0 ? 60 : 0), 44);
      bob.restitution = 0.92; bob.friction = 0.05;
      world.addConstraint(makeConstraint({
        kind: 'distance', a: bob, anchor: { x: bx, y: 40 },
        restLength: 260, stiffness: 1
      }));
    }
  } else if (category === 4) { /* tower and ball */
    for (i = 0; i < bodyCount - 1; i++) {
      dyn('box', width * 0.68 + (i % 2) * 6 - 3, height - 52 - i * 42, 54);
    }
    var ball = dyn('circle', 90, 120, 56);
    ball.vx = 420; ball.restitution = 0.55;
  } else if (category === 5) { /* polygon mix */
    for (i = 0; i < bodyCount; i++) {
      dyn('poly', 80 + rand() * (width - 160), 60 + rand() * 260, 34 + rand() * 36);
    }
  } else if (category === 6) { /* bridge of planks on ropes */
    var planks = clamp(bodyCount, 5, 18);
    var prev = null;
    for (i = 0; i < planks; i++) {
      var plank = dyn('box', 90 + i * ((width - 180) / planks), 300, 44);
      plank.h = 12;
      if (prev) {
        world.addConstraint(makeConstraint({
          kind: 'distance', a: prev, b: plank, stiffness: 0.95
        }));
      }
      if (i === 0 || i === planks - 1) {
        world.addConstraint(makeConstraint({
          kind: 'pin', a: plank, anchor: { x: plank.x, y: 300 }, stiffness: 1
        }));
      }
      prev = plank;
    }
    var drop = dyn('circle', width / 2, 90, 48);
    drop.vy = 60;
  } else if (category === 7) { /* cluster burst */
    for (i = 0; i < bodyCount; i++) {
      var ang = rand() * Math.PI * 2;
      var body = dyn(['circle', 'box', 'poly'][i % 3],
        width / 2 + Math.cos(ang) * 60, 240 + Math.sin(ang) * 60, 26 + rand() * 24);
      body.vx = Math.cos(ang) * (140 + rand() * 260);
      body.vy = Math.sin(ang) * (140 + rand() * 260) - 120;
    }
  } else { /* domino run */
    for (i = 0; i < bodyCount; i++) {
      var domino = makeBody({
        shape: 'box', x: 90 + i * ((width - 180) / Math.max(1, bodyCount - 1)),
        y: height - 78, w: 14, h: 96, material: 'oak wood',
        restitution: 0.15, friction: 0.55,
        color: palette[i % palette.length], label: 'domino'
      });
      world.addBody(domino);
      if (i === 0) domino.angVel = 1.6;
    }
  }
  return { world: world, row: row, category: SCENE_CATEGORIES[category] };
}
/* Hand-written fallback scenes (same row schema) if data parts are absent. */
var PRESET_SCENES = [
  [0, -1, 'preset-pyramid', 600, 0, 0.02, 0.35, 0.6, 28, 1001, 4725, 0.8825, 1],
  [0, -2, 'preset-cradle', 600, 0, 0.005, 0.92, 0.05, 5, 1002, 1200, 0.7625, 9],
  [0, -3, 'preset-rain', 700, 30, 0.03, 0.55, 0.45, 36, 1003, 8137.5, 0.7575, 2],
  [0, -4, 'preset-tower', 600, 0, 0.02, 0.4, 0.55, 11, 1004, 1925, 0.87, 4],
  [0, -5, 'preset-bridge', 600, 12, 0.02, 0.3, 0.6, 12, 1005, 1950, 0.871, 6],
  [0, -6, 'preset-dominoes', 600, 0, 0.01, 0.15, 0.55, 16, 1006, 2300, 0.9475, 8]
];
function sceneRows() {
  var rows = catalogByType(0);
  return rows.length ? rows : PRESET_SCENES;
}

/* ---------------- UI (canvas only inside open) ---------------- */
function openPhysics(el, ctx) {
  var stats = catalogStats();
  el.innerHTML =
    '<div class="sing-engine phys-engine">' +
    '<h2>⚙️ Physics 物理引擎 <small>示意/模擬 simulation</small></h2>' +
    '<p>Rigid bodies, SAT collision, impulse solver, constraints, verlet soft ' +
    'bodies and fracture — driven by a catalog of ' + stats.total.toLocaleString() +
    ' scenes / bodies / materials / experiments.</p>' +
    '<div class="sing-controls">' +
    '<button data-act="scene">🎲 Random scene</button>' +
    '<button data-act="cloth">🧵 Cloth</button>' +
    '<button data-act="ball">🎈 Soft ball</button>' +
    '<button data-act="fracture">💥 Fracture glass</button>' +
    '<button data-act="pause">⏸ Pause</button>' +
    '<label>Gravity <input data-in="gravity" type="range" min="0" max="1400" value="600"></label>' +
    '<label>Search catalog <input data-in="search" type="text" placeholder="e.g. amber"></label>' +
    '</div>' +
    '<canvas width="880" height="500" style="max-width:100%;background:#11151f;border-radius:10px;touch-action:none"></canvas>' +
    '<div class="sing-stats">' +
    '<div class="sing-stat"><span class="sing-stat-label">Scene</span>' +
    '<span class="sing-stat-value" data-stat="scene">—</span></div>' +
    '<div class="sing-stat"><span class="sing-stat-label">Bodies</span>' +
    '<span class="sing-stat-value" data-stat="bodies">0</span></div>' +
    '<div class="sing-stat"><span class="sing-stat-label">Contacts</span>' +
    '<span class="sing-stat-value" data-stat="contacts">0</span></div>' +
    '<div class="sing-stat"><span class="sing-stat-label">Energy 示意</span>' +
    '<span class="sing-stat-value" data-stat="energy">0</span></div>' +
    '<div class="sing-stat"><span class="sing-stat-label">Catalog rows</span>' +
    '<span class="sing-stat-value" data-stat="catalog">' + stats.total + '</span></div>' +
    '<div class="sing-stat"><span class="sing-stat-label">Search hits</span>' +
    '<span class="sing-stat-value" data-stat="hits">—</span></div>' +
    '</div>' +
    '<p data-out="info">Drag a body to throw it. 示意/模擬: simplified 2D physics, not engineering data.</p>' +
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
  var sceneIndex = Math.floor(Math.random() * scenes.length);
  var loaded = loadScene(scenes[sceneIndex], 880, 500);
  var world = loaded.world;
  var soft = null;
  var paused = false;
  var raf = 0;
  var lastTs = 0;
  var frame = 0;
  var dragBody = null;
  var dragPoint = null;

  function describeScene() {
    var row = loaded.row;
    setStat('scene', row[2] + ' (' + loaded.category + ')');
    if (info) {
      info.textContent = 'Scene #' + row[1] + ' ' + row[2] + ' · gravity ' + row[3] +
        ' px/s² · wind ' + row[4] + ' · restitution ' + row[6] + ' · friction ' + row[7] +
        ' · stability 示意 ' + row[11] + '. Drag a body to throw it.';
    }
  }
  function newScene() {
    sceneIndex = Math.floor(Math.random() * scenes.length);
    loaded = loadScene(scenes[sceneIndex], 880, 500);
    world = loaded.world;
    soft = null;
    var grav = el.querySelector('[data-in="gravity"]');
    if (grav) grav.value = String(Math.round(world.gravity));
    describeScene();
    if (ctx && ctx.bus) ctx.bus.emit('phys:scene', { id: loaded.row[1] });
  }
  function drawBody(body) {
    g2d.save();
    g2d.translate(body.x, body.y);
    g2d.rotate(body.angle);
    g2d.fillStyle = body.color || (body.isStatic ? '#3a4152' : '#e8b34b');
    g2d.strokeStyle = 'rgba(255,255,255,0.65)';
    g2d.lineWidth = 1.5;
    g2d.beginPath();
    if (body.shape === 'circle') {
      g2d.arc(0, 0, body.r, 0, Math.PI * 2);
      g2d.moveTo(0, 0);
      g2d.lineTo(body.r, 0);
    } else {
      body.verts.forEach(function (v, i) {
        if (i === 0) g2d.moveTo(v.x, v.y); else g2d.lineTo(v.x, v.y);
      });
      g2d.closePath();
    }
    g2d.fill();
    g2d.stroke();
    g2d.restore();
  }
  function drawSoft() {
    if (!soft) return;
    g2d.strokeStyle = soft.kind === 'cloth' ? '#4bb3e8' : '#e84b6a';
    g2d.lineWidth = 1.4;
    soft.links.forEach(function (link) {
      if (link.broken) return;
      g2d.beginPath();
      g2d.moveTo(link.a.x, link.a.y);
      g2d.lineTo(link.b.x, link.b.y);
      g2d.stroke();
    });
    g2d.fillStyle = '#fff';
    soft.points.forEach(function (p) {
      g2d.beginPath();
      g2d.arc(p.x, p.y, p.pinned ? 4 : 2.4, 0, Math.PI * 2);
      g2d.fill();
    });
  }
  function draw() {
    if (!g2d) return;
    g2d.clearRect(0, 0, 880, 500);
    var grad = g2d.createLinearGradient(0, 0, 0, 500);
    grad.addColorStop(0, '#161c2b');
    grad.addColorStop(1, '#0d1017');
    g2d.fillStyle = grad;
    g2d.fillRect(0, 0, 880, 500);
    g2d.strokeStyle = 'rgba(255,255,255,0.16)';
    world.constraints.forEach(function (c) {
      var pts = constraintPoints(c);
      g2d.beginPath();
      g2d.moveTo(pts.pa.x, pts.pa.y);
      g2d.lineTo(pts.pb.x, pts.pb.y);
      g2d.stroke();
    });
    world.bodies.forEach(drawBody);
    drawSoft();
    if (dragBody && dragPoint) {
      g2d.strokeStyle = '#ffd76a';
      g2d.beginPath();
      g2d.moveTo(dragBody.x, dragBody.y);
      g2d.lineTo(dragPoint.x, dragPoint.y);
      g2d.stroke();
    }
  }
  function tick(ts) {
    raf = requestAnimationFrame(tick);
    var dt = lastTs ? Math.min((ts - lastTs) / 1000, 1 / 30) : 1 / 60;
    lastTs = ts;
    if (!paused) {
      if (dragBody && dragPoint) {
        applyImpulse(dragBody,
          (dragPoint.x - dragBody.x) * dragBody.mass * dt * 6,
          (dragPoint.y - dragBody.y) * dragBody.mass * dt * 6);
      }
      world.step(dt);
      if (soft) stepSoftBody(soft, dt);
    }
    draw();
    frame++;
    if (frame % 15 === 0) {
      setStat('bodies', world.bodies.length);
      setStat('contacts', world.lastManifolds.length);
      setStat('energy', Math.round(world.totalEnergy()));
    }
  }
  function canvasPos(ev) {
    var rect = canvas.getBoundingClientRect();
    return {
      x: (ev.clientX - rect.left) * (880 / Math.max(1, rect.width)),
      y: (ev.clientY - rect.top) * (500 / Math.max(1, rect.height))
    };
  }
  function onDown(ev) {
    var p = canvasPos(ev);
    for (var i = world.bodies.length - 1; i >= 0; i--) {
      var body = world.bodies[i];
      if (!body.isStatic && pointInBody(body, p.x, p.y)) {
        dragBody = body;
        dragPoint = p;
        body.sleeping = false;
        break;
      }
    }
  }
  function onMove(ev) { if (dragBody) dragPoint = canvasPos(ev); }
  function onUp() { dragBody = null; dragPoint = null; }
  if (canvas && canvas.addEventListener) {
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointerleave', onUp);
  }
  el.querySelectorAll('button[data-act]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var act = btn.getAttribute('data-act');
      if (act === 'scene') newScene();
      else if (act === 'cloth') {
        var rows = catalogByType(6).filter(function (r) { return r[3] === 0; });
        soft = rows.length
          ? softFromCatalog(rows[Math.floor(Math.random() * rows.length)], 180, 50)
          : createCloth({ x: 180, y: 50, floorY: 460 });
        soft.floorY = 460;
        if (info) info.textContent = 'Verlet cloth 示意: ' + soft.points.length +
          ' points, ' + soft.links.length + ' links (structural/shear/bend).';
      } else if (act === 'ball') {
        soft = createPressureBall({ x: 440, y: 150, radius: 58, floorY: 462 });
        if (info) info.textContent = 'Pressure soft ball 示意: area-preserving ring + spokes.';
      } else if (act === 'fracture') {
        var glass = makeBody({
          shape: 'box', x: 440, y: 200, w: 150, h: 110,
          material: 'glass', color: 'rgba(140,220,255,0.75)', label: 'glass pane'
        });
        var result = fractureBody(glass, { x: 440, y: 200 }, 26000, { seed: Date.now() % 100000 });
        result.shards.forEach(function (shard) { world.addBody(shard); });
        if (info) info.textContent = 'Fracture 示意: ' + result.shards.length +
          ' shards, threshold ' + Math.round(result.threshold) + '.';
      } else if (act === 'pause') {
        paused = !paused;
        btn.textContent = paused ? '▶ Resume' : '⏸ Pause';
      }
    });
  });
  var gravInput = el.querySelector('[data-in="gravity"]');
  if (gravInput) {
    gravInput.addEventListener('input', function () {
      world.gravity = Number(gravInput.value);
      if (soft) soft.gravity = world.gravity;
    });
  }
  var searchInput = el.querySelector('[data-in="search"]');
  if (searchInput) {
    searchInput.addEventListener('input', function () {
      var hits = searchCatalog(searchInput.value, null, 500);
      setStat('hits', hits.length);
      if (info && hits.length) {
        info.textContent = 'Catalog hits 示意: ' + hits.slice(0, 4).map(function (r) {
          return r[2];
        }).join(', ') + (hits.length > 4 ? ' …' : '');
      }
    });
  }
  describeScene();
  draw();
  if (typeof requestAnimationFrame !== 'undefined' && g2d) {
    raf = requestAnimationFrame(tick);
  }
  return function destroy() {
    if (raf && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(raf);
    if (canvas && canvas.removeEventListener) {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointerleave', onUp);
    }
    el.innerHTML = '';
  };
}

/* ---------------- core export + registration ---------------- */
var Core = {
  Vec: Vec,
  rng: rng,
  hashString: hashString,
  clamp: clamp,
  MATERIALS: MATERIALS,
  materialByName: materialByName,
  combineMaterials: combineMaterials,
  makeBody: makeBody,
  worldVerts: worldVerts,
  bodyAABB: bodyAABB,
  aabbOverlap: aabbOverlap,
  pointInBody: pointInBody,
  kineticEnergy: kineticEnergy,
  momentum: momentum,
  applyImpulse: applyImpulse,
  applyForce: applyForce,
  polygonArea: polygonArea,
  polygonCentroid: polygonCentroid,
  polygonInertia: polygonInertia,
  regularPolygon: regularPolygon,
  collide: collide,
  collideCircleCircle: collideCircleCircle,
  collidePolyPoly: collidePolyPoly,
  collideCirclePoly: collideCirclePoly,
  closestPointOnSegment: closestPointOnSegment,
  broadPhaseHash: broadPhaseHash,
  broadPhaseSweep: broadPhaseSweep,
  naivePairs: naivePairs,
  raycast: raycast,
  raycastBody: raycastBody,
  makeConstraint: makeConstraint,
  constraintPoints: constraintPoints,
  createWorld: createWorld,
  createCloth: createCloth,
  createPressureBall: createPressureBall,
  stepSoftBody: stepSoftBody,
  softStats: softStats,
  softArea: softArea,
  softLinkCount: softLinkCount,
  fractureBody: fractureBody,
  clipPolygonHalfPlane: clipPolygonHalfPlane,
  Experiments: Experiments,
  SCENE_CATEGORIES: SCENE_CATEGORIES,
  SHAPE_NAMES: SHAPE_NAMES,
  EXPERIMENT_KINDS: EXPERIMENT_KINDS,
  CONSTRAINT_KINDS: CONSTRAINT_KINDS,
  SOFT_KINDS: SOFT_KINDS,
  getCatalog: getCatalog,
  catalogByType: catalogByType,
  catalogStats: catalogStats,
  searchCatalog: searchCatalog,
  sceneEstimate: sceneEstimate,
  runExperiment: runExperiment,
  bodyFromCatalog: bodyFromCatalog,
  constraintFromCatalog: constraintFromCatalog,
  softFromCatalog: softFromCatalog,
  loadScene: loadScene,
  sceneRows: sceneRows,
  PRESET_SCENES: PRESET_SCENES,
  open: openPhysics
};
if (typeof window !== 'undefined' && window.SING) {
  window.SING.engines = window.SING.engines || {};
  window.SING.engines.physicsCore = Core;
  window.SING.registerEngine({
    id: 'physics', name: 'Physics 物理引擎', icon: '⚙️',
    tagline: 'Rigid/soft bodies, SAT collision, constraints, fracture 示意',
    open: openPhysics
  });
}
if (typeof module !== 'undefined' && module.exports) module.exports = Core;
})();
