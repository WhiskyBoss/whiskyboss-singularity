/* WhiskyBoss Singularity #1005 — Climate engine core (clim)
   Copyright © WhiskyBoss, All Rights Reserved. Fingerprint: WHISKYBOSS-SINGULARITY-1005
   Simulated / 示意模擬: reduced-complexity lat/lon grid model, NOT a forecast.
   Pure logic, headless in Node. Catalog data arrives via clim-data-p*.js parts
   appending to globalThis.__SING_DATA_CLIM__ (loaded after this file alphabetically,
   so every catalog access below is lazy). */
(function () {
'use strict';
function data() {
  var g = (typeof window !== 'undefined') ? window : globalThis;
  return g.__SING_DATA_CLIM__ || { gridCells: [], cities: [], storms: [], indices: [], stations: [], regions: [] };
}
function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
function rng(seed) {
  var s = (seed >>> 0) || 1;
  return function () {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}
function mean(a) { if (!a.length) return 0; var t = 0; for (var i = 0; i < a.length; i++) t += a[i]; return t / a.length; }
function stdev(a) {
  if (a.length < 2) return 0;
  var m = mean(a), t = 0;
  for (var i = 0; i < a.length; i++) t += (a[i] - m) * (a[i] - m);
  return Math.sqrt(t / (a.length - 1));
}
function median(a) {
  if (!a.length) return 0;
  var b = a.slice().sort(function (x, y) { return x - y; });
  var m = b.length >> 1;
  return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2;
}
function quantile(a, q) {
  if (!a.length) return 0;
  var b = a.slice().sort(function (x, y) { return x - y; });
  var pos = clamp(q, 0, 1) * (b.length - 1), lo = Math.floor(pos), hi = Math.ceil(pos);
  return b[lo] + (b[hi] - b[lo]) * (pos - lo);
}
var DEG = Math.PI / 180;
var EARTH_R = 6371; /* km */
function haversine(lat1, lon1, lat2, lon2) {
  var dLat = (lat2 - lat1) * DEG, dLon = (lon2 - lon1) * DEG;
  var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
          Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) *
          Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(a)));
}
function bearing(lat1, lon1, lat2, lon2) {
  var y = Math.sin((lon2 - lon1) * DEG) * Math.cos(lat2 * DEG);
  var x = Math.cos(lat1 * DEG) * Math.sin(lat2 * DEG) -
          Math.sin(lat1 * DEG) * Math.cos(lat2 * DEG) * Math.cos((lon2 - lon1) * DEG);
  return (Math.atan2(y, x) / DEG + 360) % 360;
}
function destination(lat, lon, bearingDeg, distKm) {
  var d = distKm / EARTH_R, br = bearingDeg * DEG;
  var lat1 = lat * DEG, lon1 = lon * DEG;
  var lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(br));
  var lon2 = lon1 + Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(lat1),
                               Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  var lonDeg = ((lon2 / DEG + 540) % 360) - 180;
  return { lat: lat2 / DEG, lon: lonDeg };
}
function coriolis(lat) { return 2 * 7.2921e-5 * Math.sin(lat * DEG); }

/* ---------- Astronomy / seasons ---------- */
function solarDeclination(dayOfYear) {
  return -23.44 * Math.cos((360 / 365) * (dayOfYear + 10) * DEG);
}
function dayLengthHours(lat, dayOfYear) {
  var decl = solarDeclination(dayOfYear) * DEG;
  var cosH = -Math.tan(lat * DEG) * Math.tan(decl);
  if (cosH <= -1) return 24;
  if (cosH >= 1) return 0;
  return 2 * Math.acos(cosH) / DEG / 15;
}
function solarZenithNoon(lat, dayOfYear) {
  return Math.abs(lat - solarDeclination(dayOfYear));
}
function insolation(lat, dayOfYear) {
  /* Daily-mean top-of-atmosphere insolation, W/m2 (示意). */
  var decl = solarDeclination(dayOfYear) * DEG;
  var phi = lat * DEG;
  var cosH = clamp(-Math.tan(phi) * Math.tan(decl), -1, 1);
  var H = Math.acos(cosH);
  var S0 = 1361;
  var ecc = 1 + 0.033 * Math.cos(360 / 365 * dayOfYear * DEG);
  return S0 / Math.PI * ecc *
    (H * Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.sin(H));
}
function seasonName(lat, month) {
  var north = ['Winter','Winter','Spring','Spring','Spring','Summer','Summer','Summer','Autumn','Autumn','Autumn','Winter'];
  var south = ['Summer','Summer','Autumn','Autumn','Autumn','Winter','Winter','Winter','Spring','Spring','Spring','Summer'];
  return (lat >= 0 ? north : south)[clamp(month - 1, 0, 11)];
}
var MONTH_NAMES = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
var MONTH_DAYS = [31,28,31,30,31,30,31,31,30,31,30,31];
function dayOfYear(month, day) {
  var t = day || 15;
  for (var i = 0; i < month - 1; i++) t += MONTH_DAYS[i];
  return t;
}

/* ---------- Thermodynamics / indices ---------- */
function saturationVapourPressure(tempC) {
  /* Magnus formula, hPa. */
  return 6.112 * Math.exp(17.67 * tempC / (tempC + 243.5));
}
function dewpoint(tempC, rh) {
  rh = clamp(rh, 1, 100);
  var a = 17.27, b = 237.7;
  var alpha = a * tempC / (b + tempC) + Math.log(rh / 100);
  return b * alpha / (a - alpha);
}
function relativeHumidity(tempC, dewC) {
  return clamp(100 * saturationVapourPressure(dewC) / saturationVapourPressure(tempC), 0, 100);
}
function absoluteHumidity(tempC, rh) {
  /* g/m3 */
  var e = saturationVapourPressure(tempC) * clamp(rh, 0, 100) / 100;
  return 216.7 * e / (tempC + 273.15);
}
function heatIndex(tempC, rh) {
  /* Rothfusz regression (computed in F, returned in C). */
  var T = tempC * 9 / 5 + 32, R = clamp(rh, 0, 100);
  if (T < 80) return tempC;
  var hi = -42.379 + 2.04901523 * T + 10.14333127 * R - 0.22475541 * T * R -
           0.00683783 * T * T - 0.05481717 * R * R + 0.00122874 * T * T * R +
           0.00085282 * T * R * R - 0.00000199 * T * T * R * R;
  return (hi - 32) * 5 / 9;
}
function windChill(tempC, windKmh) {
  if (tempC > 10 || windKmh < 4.8) return tempC;
  var v = Math.pow(windKmh, 0.16);
  return 13.12 + 0.6215 * tempC - 11.37 * v + 0.3965 * tempC * v;
}
function wetBulb(tempC, rh) {
  /* Stull approximation. */
  rh = clamp(rh, 0, 100);
  return tempC * Math.atan(0.151977 * Math.sqrt(rh + 8.313659)) +
         Math.atan(tempC + rh) - Math.atan(rh - 1.676331) +
         0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh) - 4.686035;
}
function humidex(tempC, dewC) {
  var e = saturationVapourPressure(dewC);
  return tempC + 0.5555 * (e - 10);
}
function lapseRateTemp(surfaceC, altitudeM, moist) {
  return surfaceC - (moist ? 5.5 : 9.8) * altitudeM / 1000;
}
function potentialTemperature(tempC, pressureHpa) {
  return (tempC + 273.15) * Math.pow(1000 / pressureHpa, 0.286) - 273.15;
}
function pressureAtAltitude(altitudeM, seaLevelHpa) {
  seaLevelHpa = seaLevelHpa || 1013.25;
  return seaLevelHpa * Math.pow(1 - 2.25577e-5 * altitudeM, 5.25588);
}
function densityAltitude(tempC, altitudeM) {
  var p = pressureAtAltitude(altitudeM);
  var isa = 15 - 6.5 * altitudeM / 1000;
  return altitudeM + 120 * (tempC - isa) + (1013.25 - p) * 0;
}
function beaufort(windKmh) {
  var limits = [1,6,12,20,29,39,50,62,75,89,103,118,Infinity];
  var names = ['Calm','Light air','Light breeze','Gentle breeze','Moderate breeze',
               'Fresh breeze','Strong breeze','Near gale','Gale','Strong gale',
               'Storm','Violent storm','Hurricane'];
  for (var i = 0; i < limits.length; i++) if (windKmh < limits[i]) return { force: i, name: names[i] };
  return { force: 12, name: 'Hurricane' };
}
function saffirSimpson(windKt) {
  if (windKt < 34) return { cat: -1, name: 'Tropical depression' };
  if (windKt < 64) return { cat: 0, name: 'Tropical storm' };
  if (windKt < 83) return { cat: 1, name: 'Category 1' };
  if (windKt < 96) return { cat: 2, name: 'Category 2' };
  if (windKt < 113) return { cat: 3, name: 'Category 3' };
  if (windKt < 137) return { cat: 4, name: 'Category 4' };
  return { cat: 5, name: 'Category 5' };
}
function windPressureRelation(windKt, lat) {
  /* Holland-style central pressure estimate, hPa (示意). */
  var v = windKt * 0.514444;
  return clamp(1015 - Math.pow(v / 3.92, 1 / 0.644) / 10 - Math.abs(lat || 20) * 0.05, 870, 1015);
}
function ace(windKtSeries) {
  /* Accumulated Cyclone Energy: sum v^2 / 1e4 for v>=34kt at 6h steps. */
  var t = 0;
  windKtSeries.forEach(function (v) { if (v >= 34) t += v * v; });
  return t / 10000;
}
function koppen(monthlyTemp, monthlyPrecip) {
  /* Simplified Köppen-Geiger from 12 monthly means (示意). */
  var tCold = Math.min.apply(null, monthlyTemp);
  var tWarm = Math.max.apply(null, monthlyTemp);
  var tMean = mean(monthlyTemp);
  var pAnnual = monthlyPrecip.reduce(function (a, b) { return a + b; }, 0);
  var pDry = Math.min.apply(null, monthlyPrecip);
  var summerHalf = monthlyTemp[6] > monthlyTemp[0];
  var pSummer = 0, pWinter = 0, i;
  for (i = 0; i < 12; i++) {
    var isSummer = summerHalf ? (i >= 3 && i <= 8) : (i >= 9 || i <= 2);
    if (isSummer) pSummer += monthlyPrecip[i]; else pWinter += monthlyPrecip[i];
  }
  var pThreshold = 20 * tMean + (pSummer > 0.7 * pAnnual ? 280 : (pWinter > 0.7 * pAnnual ? 0 : 140));
  if (tWarm < 10) return tWarm < 0 ? 'EF' : 'ET';
  if (pAnnual < pThreshold) return pAnnual < pThreshold / 2 ? (tMean >= 18 ? 'BWh' : 'BWk') : (tMean >= 18 ? 'BSh' : 'BSk');
  var seasonLetter = pDry < 40 && pDry < (Math.max.apply(null, monthlyPrecip) / 3) ? 'w' :
                     (pSummer < pWinter / 3 ? 's' : 'f');
  if (tCold >= 18) return pDry >= 60 ? 'Af' : (pDry >= 100 - pAnnual / 25 ? 'Am' : 'Aw');
  if (tCold > 0) return 'C' + seasonLetter + (tWarm >= 22 ? 'a' : 'b');
  return 'D' + seasonLetter + (tWarm >= 22 ? 'a' : (monthlyTemp.filter(function (t) { return t > 10; }).length >= 4 ? 'b' : 'c'));
}
function degreeDays(monthlyTemp, base) {
  base = (base === undefined) ? 18 : base;
  var heating = 0, cooling = 0;
  monthlyTemp.forEach(function (t, i) {
    var days = MONTH_DAYS[i];
    if (t < base) heating += (base - t) * days; else cooling += (t - base) * days;
  });
  return { heating: heating, cooling: cooling };
}
function aridityIndex(annualPrecipMm, petMm) {
  return petMm > 0 ? annualPrecipMm / petMm : 0;
}
function thornthwaitePET(monthlyTemp, lat) {
  var heatIndexYear = 0;
  monthlyTemp.forEach(function (t) { if (t > 0) heatIndexYear += Math.pow(t / 5, 1.514); });
  if (heatIndexYear <= 0) return monthlyTemp.map(function () { return 0; });
  var a = 6.75e-7 * Math.pow(heatIndexYear, 3) - 7.71e-5 * Math.pow(heatIndexYear, 2) +
          0.01792 * heatIndexYear + 0.49239;
  return monthlyTemp.map(function (t, i) {
    if (t <= 0) return 0;
    var unadj = 16 * Math.pow(10 * t / heatIndexYear, a);
    var daylight = dayLengthHours(lat, dayOfYear(i + 1, 15));
    return unadj * (daylight / 12) * (MONTH_DAYS[i] / 30);
  });
}

/* ---------- Land mask / geography (coarse boxes, 示意) ---------- */
/* [latMin, latMax, lonMin, lonMax, landFraction, name] */
var CONTINENT_BOXES = [
  [15,72,-168,-52,0.82,'North America'], [7,32,-118,-77,0.78,'Central America'],
  [-56,12,-82,-34,0.85,'South America'], [36,71,-10,45,0.8,'Europe'],
  [-35,37,-18,52,0.88,'Africa'], [5,77,45,180,0.85,'Asia'],
  [8,37,68,97,0.9,'South Asia'], [18,54,97,142,0.88,'East Asia'],
  [-39,-11,113,154,0.9,'Australia'], [-47,-34,166,179,0.8,'New Zealand'],
  [60,84,-58,-20,0.92,'Greenland'], [-90,-63,-180,180,0.98,'Antarctica'],
  [31,45,129,146,0.75,'Japan'], [-6,20,95,141,0.55,'Maritime Continent'],
  [50,60,-8,2,0.8,'Britain'], [12,28,120,122.5,0.85,'Taiwan'],
  [58,71,5,31,0.85,'Scandinavia'], [35,42,26,45,0.85,'Anatolia'],
  [12,32,35,60,0.9,'Arabia'], [-26,-12,43,51,0.9,'Madagascar']
];
var OCEAN_CARVES = [
  [5,52,143,180,0.94],[52,78,158,180,0.85],[30,46,-12,36,0.9],
  [8,26,-98,-74,0.92],[51,64,-96,-78,0.9],[-12,24,52,78,0.9],
  [18,31,32,43,0.92],[12,30,43,60,0.55],[-40,-18,32,48,0.85],
  [34,46,127,142,0.75],[-18,8,98,120,0.45],[56,72,-180,-158,0.8]
];
function landFractionAt(lat, lon) {
  var best = 0;
  for (var i = 0; i < CONTINENT_BOXES.length; i++) {
    var b = CONTINENT_BOXES[i];
    if (lat >= b[0] && lat <= b[1] && lon >= b[2] && lon <= b[3]) {
      /* taper toward box edges so coasts are not rectangles */
      var edgeLat = Math.min(lat - b[0], b[1] - lat) / Math.max(1, (b[1] - b[0]) / 2);
      var edgeLon = Math.min(lon - b[2], b[3] - lon) / Math.max(1, (b[3] - b[2]) / 2);
      var taper = clamp(Math.min(edgeLat, edgeLon) * 2.2, 0.15, 1);
      best = Math.max(best, b[4] * taper);
    }
  }
  for (var k = 0; k < OCEAN_CARVES.length; k++) {
    var o = OCEAN_CARVES[k];
    if (lat >= o[0] && lat <= o[1] && lon >= o[2] && lon <= o[3]) best *= (1 - o[4]);
  }
  return best;
}
function regionNameAt(lat, lon) {
  var best = null, bestArea = Infinity;
  for (var i = 0; i < CONTINENT_BOXES.length; i++) {
    var b = CONTINENT_BOXES[i];
    if (lat >= b[0] && lat <= b[1] && lon >= b[2] && lon <= b[3] && landFractionAt(lat, lon) > 0.35) {
      var area = (b[1] - b[0]) * (b[3] - b[2]);
      if (area < bestArea) { bestArea = area; best = b[5]; }
    }
  }
  if (best) return best;
  if (lat > 66) return 'Arctic Ocean';
  if (lat < -55) return 'Southern Ocean';
  if (lon >= -70 && lon <= 20) return lat >= 0 ? 'North Atlantic' : 'South Atlantic';
  if (lon > 20 && lon <= 147 && lat < 30) return 'Indian Ocean';
  return lat >= 0 ? 'North Pacific' : 'South Pacific';
}
function elevationProxy(lat, lon) {
  /* Deterministic pseudo-relief from sines + known ranges (示意). */
  var land = landFractionAt(lat, lon);
  if (land < 0.2) return -3800 + 900 * Math.sin(lat * 0.7) * Math.cos(lon * 0.5);
  var base = 220 + 480 * Math.abs(Math.sin(lat * 1.7 + lon * 0.9)) +
             380 * Math.abs(Math.cos(lon * 1.3 - lat * 0.6));
  var ranges = [
    [28, 35, 75, 95, 4200], [-35, 8, -75, -66, 3200], [35, 49, -125, -105, 2400],
    [43, 48, 5, 15, 2600], [-5, 12, 35, 42, 2200], [30, 42, 44, 62, 2400]
  ];
  ranges.forEach(function (r) {
    if (lat >= r[0] && lat <= r[1] && lon >= r[2] && lon <= r[3]) base += r[4] * land;
  });
  return base * land;
}
function climateZoneAt(lat, elev, land) {
  var a = Math.abs(lat);
  if (elev > 3200) return 'Alpine';
  if (a > 70) return 'Polar';
  if (a > 60) return 'Subarctic';
  if (a > 45) return land > 0.5 ? 'Continental' : 'Oceanic';
  if (a > 32) return 'Temperate';
  if (a > 23.5) return 'Subtropical';
  if (a > 12) return 'Tropical savanna';
  return 'Equatorial';
}

/* ---------- Lat/lon grid atmosphere + ocean model (示意) ---------- */
function createGrid(opts) {
  opts = opts || {};
  var nx = opts.nx || 72;   /* longitude cells */
  var ny = opts.ny || 36;   /* latitude cells */
  var month = opts.month || 1;
  var co2 = opts.co2 || 420;
  var enso = opts.enso || 0; /* Niño3.4 anomaly, degC */
  var cells = [];
  var catalog = data().gridCells;
  var catalogByKey = null;
  if (catalog.length && nx === 144 && ny === 72) {
    catalogByKey = {};
    catalog.forEach(function (r) { catalogByKey[r[0].toFixed(2) + ',' + r[1].toFixed(2)] = r; });
  }
  for (var j = 0; j < ny; j++) {
    var lat = -90 + (j + 0.5) * 180 / ny;
    for (var i = 0; i < nx; i++) {
      var lon = -180 + (i + 0.5) * 360 / nx;
      var land, elev, baseTemp, precipAnnual;
      var cat = catalogByKey ? catalogByKey[lat.toFixed(2) + ',' + lon.toFixed(2)] : null;
      if (cat) {
        land = cat[2]; elev = cat[3]; baseTemp = cat[4]; precipAnnual = cat[5];
      } else {
        land = landFractionAt(lat, lon);
        elev = elevationProxy(lat, lon);
        baseTemp = climatologyTemp(lat, lon, land, elev, month, enso, co2);
        precipAnnual = climatologyPrecip(lat, lon, land, month, enso) * 12;
      }
      var temp = (cat ? seasonalAdjust(baseTemp, lat, land, month, enso, co2) : baseTemp);
      var sst = land > 0.7 ? temp : clamp(temp, -1.8, 32);
      var pressure = 1013 - 14 * Math.cos(2 * lat * DEG) +
                     8 * Math.sin(lon * 2 * DEG + month) * (land > 0.5 ? 1 : 0.4);
      var humidity = clamp(82 - Math.abs(lat) * 0.45 + (land < 0.3 ? 10 : -8) +
                           14 * Math.exp(-Math.pow(Math.abs(lat) - 5, 2) / 120), 12, 98);
      cells.push({
        i: i, j: j, lat: lat, lon: lon, land: land, elev: elev,
        temp: temp, sst: sst, pressure: pressure, humidity: humidity,
        precip: precipAnnual / 12, windU: 0, windV: 0,
        ice: temp < -4 && land < 0.6 ? clamp((-4 - temp) / 18, 0, 1) : 0,
        cloud: clamp(humidity / 130, 0.05, 0.9),
        oceanHeat: sst * (land < 0.5 ? 1 : 0.15)
      });
    }
  }
  var grid = { nx: nx, ny: ny, cells: cells, month: month, co2: co2, enso: enso,
               stepCount: 0, timeDays: 0 };
  computeWinds(grid);
  return grid;
}
function seasonalAdjust(annualMean, lat, land, month, enso, co2) {
  var amp = (2 + Math.abs(lat) * 0.22) * (0.3 + 0.7 * land);
  var phase = lat >= 0 ? (month - 7) : (month - 1);
  var seasonal = amp * Math.cos(phase / 12 * 2 * Math.PI);
  var ghg = 2.2 * Math.log2(Math.max(co2, 200) / 280);
  var ensoEffect = enso * 0.35 * Math.exp(-Math.pow(lat, 2) / 900);
  return annualMean + seasonal + ghg * 0.55 + ensoEffect;
}
function isDesert(lat, lon) {
  return (lat > 15 && lat < 35 && lon > -18 && lon < 62) ||
         (lat > -32 && lat < -18 && lon > 113 && lon < 148) ||
         (lat > 24 && lat < 40 && lon > -122 && lon < -104) ||
         (lat > -30 && lat < -16 && lon > -72 && lon < -66);
}
function climatologyTemp(lat, lon, land, elev, month, enso, co2) {
  var annual = 29 - 0.18 * Math.abs(lat) - 0.0038 * lat * lat;
  annual -= Math.max(0, elev) * 0.0062;
  annual += 2.5 * Math.cos(lon * DEG) * Math.exp(-Math.pow(lat - 25, 2) / 800);
  if (lat < -60) annual -= 14;
  if (isDesert(lat, lon) && land > 0.4) annual += 3.4;
  return seasonalAdjust(annual, lat, land, month, enso || 0, co2 || 420);
}
function climatologyPrecip(lat, lon, land, month, enso) {
  /* mm/month: ITCZ band, subtropical dry zones, midlatitude storm tracks. */
  var itczLat = 8 * Math.sin((month - 3.5) / 12 * 2 * Math.PI);
  var itcz = 230 * Math.exp(-Math.pow(lat - itczLat, 2) / 90);
  var dry = 36 * Math.exp(-Math.pow(Math.abs(lat) - 27, 2) / 70);
  var storm = 95 * Math.exp(-Math.pow(Math.abs(lat) - 52, 2) / 110);
  var monsoon = 0;
  if (lat > 5 && lat < 32 && lon > 65 && lon < 105 && month >= 6 && month <= 9) monsoon = 260;
  if (lat > -25 && lat < -5 && lon > 110 && lon < 155 && (month >= 12 || month <= 2)) monsoon = 190;
  if (lat > 16 && lat < 36 && lon > 104 && lon < 136 && month >= 5 && month <= 9) monsoon = Math.max(monsoon, 240);
  if (lat > 8 && lat < 24 && lon > -105 && lon < -86 && month >= 6 && month <= 10) monsoon = Math.max(monsoon, 150);
  var ensoShift = (enso || 0) * 26 * Math.exp(-Math.pow(lat, 2) / 300) *
                  (lon > -180 && lon < -80 ? 1 : -0.6);
  var p = 66 + itcz - dry + storm + monsoon + ensoShift + (land > 0.25 && land < 0.85 ? 34 : 0);
  var desert = isDesert(lat, lon);
  if (desert && land > 0.4) p *= 0.16;
  else if (land > 0.7 && Math.abs(lat) > 22 && Math.abs(lat) < 38) p *= 0.85;
  if (Math.abs(lat) > 72) p *= 0.35;
  return clamp(p, 0, 620);
}
function cellAt(grid, i, j) {
  var ii = ((i % grid.nx) + grid.nx) % grid.nx;
  var jj = clamp(j, 0, grid.ny - 1);
  return grid.cells[jj * grid.nx + ii];
}
function computeWinds(grid) {
  /* Geostrophic-ish wind from pressure gradient + Hadley/trade background. */
  for (var j = 0; j < grid.ny; j++) {
    for (var i = 0; i < grid.nx; i++) {
      var c = cellAt(grid, i, j);
      var dPdx = (cellAt(grid, i + 1, j).pressure - cellAt(grid, i - 1, j).pressure);
      var dPdy = (cellAt(grid, i, j + 1).pressure - cellAt(grid, i, j - 1).pressure);
      var f = coriolis(c.lat);
      var scale = Math.abs(f) > 1e-6 ? 0.9 / (Math.abs(f) * 1e5) : 0;
      var sign = f >= 0 ? 1 : -1;
      var uGeo = clamp(-sign * dPdy * scale * 2.2, -28, 28);
      var vGeo = clamp(sign * dPdx * scale * 2.2, -22, 22);
      var trade = -6.5 * Math.exp(-Math.pow(Math.abs(c.lat) - 16, 2) / 160);
      var westerly = 9.5 * Math.exp(-Math.pow(Math.abs(c.lat) - 47, 2) / 190);
      var polarEasterly = -3.5 * Math.exp(-Math.pow(Math.abs(c.lat) - 72, 2) / 120);
      var hadleyV = (c.lat >= 0 ? -1 : 1) * 2.4 * Math.exp(-Math.pow(Math.abs(c.lat) - 14, 2) / 150);
      c.windU = uGeo + trade + westerly + polarEasterly;
      c.windV = vGeo + hadleyV;
    }
  }
  return grid;
}
function stepGrid(grid, opts) {
  /* One model step: radiation, diffusion, advection, moisture,
     ocean mixed-layer inertia, ice-albedo feedback, GHG forcing. 示意.
     Explicit diffusion/advection is sub-stepped to <=1 day for stability. */
  opts = opts || {};
  var totalDt = opts.dtDays || 1;
  if (totalDt > 1) {
    var sub = Math.ceil(totalDt);
    for (var q = 0; q < sub; q++) {
      stepGrid(grid, Object.assign({}, opts, { dtDays: totalDt / sub }));
    }
    return grid;
  }
  var dtDays = totalDt;
  var month = opts.month || grid.month;
  var co2 = opts.co2 || grid.co2;
  var enso = (opts.enso === undefined) ? grid.enso : opts.enso;
  var nx = grid.nx, ny = grid.ny;
  var oldTemp = grid.cells.map(function (c) { return c.temp; });
  var oldHum = grid.cells.map(function (c) { return c.humidity; });
  var doy = dayOfYear(month, 15 + (grid.timeDays % 28));
  var ghgForcing = 5.35 * Math.log(Math.max(co2, 200) / 280); /* W/m2 */
  function oldAt(i, j) {
    var ii = ((i % nx) + nx) % nx;
    var jj = clamp(j, 0, ny - 1);
    return oldTemp[jj * nx + ii];
  }
  for (var j = 0; j < ny; j++) {
    for (var i = 0; i < nx; i++) {
      var c = grid.cells[j * nx + i];
      var idx = j * nx + i;
      var insol = insolation(c.lat, doy);
      var albedo = 0.16 + 0.45 * c.ice + 0.22 * c.cloud + (c.land > 0.6 && Math.abs(c.lat) > 24 && Math.abs(c.lat) < 36 ? 0.14 : 0);
      var equilibrium = climatologyTemp(c.lat, c.lon, c.land, c.elev, month, enso, co2);
      var heatCapacity = c.land > 0.6 ? 1 : 4.2; /* ocean inertia */
      var relax = (equilibrium - oldTemp[idx]) * 0.055 / heatCapacity * dtDays;
      var solarTerm = (insol * (1 - albedo) - 235 + ghgForcing) * 0.00042 / heatCapacity * dtDays;
      var laplacian = oldAt(i + 1, j) + oldAt(i - 1, j) + oldAt(i, j + 1) + oldAt(i, j - 1) - 4 * oldTemp[idx];
      var diffusion = laplacian * 0.045 * dtDays;
      /* upwind advection */
      var dTdx = c.windU > 0 ? oldTemp[idx] - oldAt(i - 1, j) : oldAt(i + 1, j) - oldTemp[idx];
      var dTdy = c.windV > 0 ? oldTemp[idx] - oldAt(i, j - 1) : oldAt(i, j + 1) - oldTemp[idx];
      var advection = -(c.windU * dTdx + c.windV * dTdy) * 0.006 * dtDays;
      c.temp = oldTemp[idx] + relax + solarTerm + diffusion + advection;
      if (c.land < 0.6) {
        c.sst = clamp(c.sst + (c.temp - c.sst) * 0.03 * dtDays + enso * 0.002 *
                      Math.exp(-Math.pow(c.lat, 2) / 500), -1.8, 34);
        c.oceanHeat = c.sst;
        c.temp = c.temp * 0.72 + c.sst * 0.28;
      } else {
        c.sst = c.temp;
      }
      /* moisture: evaporation from warm ocean, rainout where humid+convergent */
      var evap = c.land < 0.6 ? clamp((c.sst - 8) * 0.55, 0, 14) : clamp((c.temp - 5) * 0.12, 0, 4);
      var convergence = -(cellAt(grid, i + 1, j).windU - cellAt(grid, i - 1, j).windU +
                          cellAt(grid, i, j + 1).windV - cellAt(grid, i, j - 1).windV);
      var rainPotential = climatologyPrecip(c.lat, c.lon, c.land, month, enso) / 30;
      var rain = clamp(rainPotential * (oldHum[idx] / 75) + Math.max(0, convergence) * 0.35, 0, 90);
      c.precip = rain * 30;
      c.humidity = clamp(oldHum[idx] + (evap - rain * 1.9) * 0.55 * dtDays +
                         (72 - oldHum[idx]) * 0.02, 8, 100);
      c.cloud = clamp(c.humidity / 125 + rain / 160, 0.04, 0.96);
      c.ice = c.land < 0.65
        ? clamp(c.ice + (c.temp < -3 ? 0.012 : -0.02) * dtDays, 0, 1)
        : clamp(c.ice + (c.temp < -8 ? 0.006 : -0.03) * dtDays, 0, 1);
      c.pressure += ((1013 - 14 * Math.cos(2 * c.lat * DEG)) - c.pressure) * 0.05 +
                    (oldTemp[idx] - c.temp) * 0.35;
    }
  }
  grid.month = month; grid.co2 = co2; grid.enso = enso;
  grid.stepCount++; grid.timeDays += dtDays;
  computeWinds(grid);
  return grid;
}
function runGrid(opts) {
  opts = opts || {};
  var grid = createGrid(opts);
  var months = opts.months || 12;
  var stepsPerMonth = opts.stepsPerMonth || 6;
  var series = [];
  for (var m = 0; m < months; m++) {
    var month = ((opts.startMonth || 1) - 1 + m) % 12 + 1;
    var ensoState = opts.ensoSeries ? opts.ensoSeries[m % opts.ensoSeries.length] : (opts.enso || 0);
    for (var s = 0; s < stepsPerMonth; s++) {
      stepGrid(grid, { month: month, co2: opts.co2 || 420, enso: ensoState, dtDays: 30 / stepsPerMonth });
    }
    series.push(Object.assign({ month: month, enso: ensoState }, gridStats(grid)));
  }
  return { grid: grid, series: series };
}
function gridStats(grid) {
  var wSum = 0, tSum = 0, pSum = 0, landT = 0, landW = 0, oceanT = 0, oceanW = 0;
  var iceArea = 0, maxT = -Infinity, minT = Infinity, windSum = 0;
  grid.cells.forEach(function (c) {
    var w = Math.cos(c.lat * DEG);
    wSum += w; tSum += c.temp * w; pSum += c.precip * w;
    windSum += Math.hypot(c.windU, c.windV) * w;
    if (c.land > 0.5) { landT += c.temp * w; landW += w; }
    else { oceanT += c.sst * w; oceanW += w; }
    iceArea += c.ice * w;
    maxT = Math.max(maxT, c.temp); minT = Math.min(minT, c.temp);
  });
  return {
    globalMeanTemp: tSum / wSum, meanPrecipMmMonth: pSum / wSum,
    landMeanTemp: landW ? landT / landW : 0, oceanMeanSST: oceanW ? oceanT / oceanW : 0,
    iceFraction: iceArea / wSum, maxTemp: maxT, minTemp: minT,
    meanWind: windSum / wSum
  };
}
function sampleGrid(grid, lat, lon) {
  /* Bilinear interpolation over cell centres. */
  var fx = (lon + 180) / 360 * grid.nx - 0.5;
  var fy = (lat + 90) / 180 * grid.ny - 0.5;
  var i0 = Math.floor(fx), j0 = Math.floor(fy);
  var tx = fx - i0, ty = fy - j0;
  function pick(field) {
    var a = cellAt(grid, i0, j0)[field], b = cellAt(grid, i0 + 1, j0)[field];
    var c = cellAt(grid, i0, j0 + 1)[field], d = cellAt(grid, i0 + 1, j0 + 1)[field];
    return a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * (1 - tx) * ty + d * tx * ty;
  }
  return {
    lat: lat, lon: lon, temp: pick('temp'), sst: pick('sst'),
    pressure: pick('pressure'), humidity: pick('humidity'), precip: pick('precip'),
    windU: pick('windU'), windV: pick('windV'), land: pick('land'),
    elev: pick('elev'), ice: pick('ice'), cloud: pick('cloud'),
    region: regionNameAt(lat, lon), zone: climateZoneAt(lat, pick('elev'), pick('land'))
  };
}
function zonalMean(grid, field) {
  var out = [];
  for (var j = 0; j < grid.ny; j++) {
    var t = 0;
    for (var i = 0; i < grid.nx; i++) t += grid.cells[j * grid.nx + i][field];
    out.push({ lat: grid.cells[j * grid.nx].lat, value: t / grid.nx });
  }
  return out;
}
function meridionalProfile(grid, lon, field) {
  var out = [];
  for (var j = 0; j < grid.ny; j++) {
    var lat = -90 + (j + 0.5) * 180 / grid.ny;
    out.push({ lat: lat, value: sampleGrid(grid, lat, lon)[field] });
  }
  return out;
}

/* ---------- ENSO delayed oscillator (示意) ---------- */
function ensoOscillation(opts) {
  opts = opts || {};
  var months = opts.months || 240;
  var rand = rng(opts.seed || 2024);
  var coupling = opts.coupling || 0.3;
  var damping = opts.damping || 0.012;
  var delay = opts.delay || 7; /* months, Rossby-wave transit flavour */
  var T = opts.initial || 0.4;      /* Niño3.4 anomaly */
  var h = opts.initialHeat || 0.8;  /* equatorial heat content */
  var history = [T];
  var series = [];
  for (var m = 0; m < months; m++) {
    var delayed = history[Math.max(0, history.length - 1 - delay)];
    var seasonalGate = 0.75 + 0.45 * Math.cos((m % 12 - 10) / 12 * 2 * Math.PI);
    var noise = (rand() - 0.5) * (opts.noise === undefined ? 0.55 : opts.noise);
    var dT = coupling * seasonalGate * h - damping * T - 0.085 * delayed - 0.045 * T * T * T + noise * 0.4;
    var dh = -0.16 * T - 0.03 * h + noise * 0.12;
    T = clamp(T + dT, -3.2, 3.4);
    h = clamp(h + dh, -3, 3);
    history.push(T);
    series.push({
      monthIndex: m, nino34: T, heatContent: h,
      soi: -T * 7.5 + (rand() - 0.5) * 3,
      phase: T >= 0.5 ? 'El Niño' : (T <= -0.5 ? 'La Niña' : 'Neutral')
    });
  }
  return series;
}
function ensoPhase(nino34) {
  if (nino34 >= 2) return 'Super El Niño';
  if (nino34 >= 1.5) return 'Strong El Niño';
  if (nino34 >= 1) return 'Moderate El Niño';
  if (nino34 >= 0.5) return 'Weak El Niño';
  if (nino34 <= -1.5) return 'Strong La Niña';
  if (nino34 <= -1) return 'Moderate La Niña';
  if (nino34 <= -0.5) return 'Weak La Niña';
  return 'Neutral';
}
function ensoImpacts(nino34) {
  /* Qualitative regional impact table scaled by phase strength (示意). */
  var s = clamp(nino34 / 2, -1, 1);
  function row(region, tempEffect, precipEffect, note) {
    return { region: region, tempAnom: tempEffect * s, precipAnomPct: precipEffect * s, note: note };
  }
  return [
    row('Peru / Ecuador coast', 2.4, 85, 'Warm SST, heavy coastal rain in El Niño'),
    row('Indonesia / Maritime Continent', 0.7, -38, 'Drought and fire risk in El Niño'),
    row('Australia east', 0.9, -32, 'Hotter, drier in El Niño'),
    row('India monsoon', 0.5, -14, 'Weaker monsoon tendency in El Niño'),
    row('US Gulf Coast', -0.6, 22, 'Cooler, wetter winter in El Niño'),
    row('US Pacific Northwest', 1.1, -18, 'Milder, drier winter in El Niño'),
    row('East Africa', 0.4, 30, 'Wetter short rains in El Niño'),
    row('Taiwan / East Asia', 0.6, 8, 'Milder winter, spring rain shifts (示意)'),
    row('Global mean', 0.16, 0, 'El Niño years run warmer globally')
  ];
}

/* ---------- Hurricanes (示意 simulated) ---------- */
var BASINS = [
  { id: 'NA', name: 'North Atlantic', lat: [8, 32], lon: [-98, -20], peakMonth: 9, share: 0.12 },
  { id: 'EP', name: 'East Pacific', lat: [7, 26], lon: [-140, -85], peakMonth: 8, share: 0.15 },
  { id: 'WP', name: 'West Pacific', lat: [5, 30], lon: [110, 175], peakMonth: 8, share: 0.31 },
  { id: 'NI', name: 'North Indian', lat: [6, 24], lon: [55, 98], peakMonth: 10, share: 0.07 },
  { id: 'SI', name: 'South Indian', lat: [-28, -8], lon: [45, 115], peakMonth: 2, share: 0.13 },
  { id: 'SP', name: 'South Pacific', lat: [-28, -9], lon: [145, 205], peakMonth: 2, share: 0.11 },
  { id: 'AU', name: 'Australian', lat: [-28, -10], lon: [105, 160], peakMonth: 2, share: 0.11 }
];
function genesisPotential(lat, sst, humidity, shear, vorticity) {
  /* Emanuel-style genesis potential index flavour (示意). */
  var coriolisTerm = Math.pow(Math.abs(coriolis(lat)) / 5e-5, 1.5);
  var humidityTerm = Math.pow(clamp(humidity, 0, 100) / 50, 3);
  var potentialIntensity = clamp((sst - 24) * 16, 0, 190);
  var piTerm = Math.pow(potentialIntensity / 70, 3);
  var shearTerm = Math.pow(1 + 0.1 * Math.max(0, shear || 8), -2);
  var vortTerm = 1 + clamp(vorticity || 0, -1, 2) * 0.4;
  if (Math.abs(lat) < 4 || sst < 25.5) return 0;
  return coriolisTerm * humidityTerm * piTerm * shearTerm * vortTerm;
}
function potentialIntensityKt(sst, outflowTempC) {
  var ts = sst + 273.15, to = (outflowTempC === undefined ? -72 : outflowTempC) + 273.15;
  var efficiency = Math.max(0, (ts - to) / to);
  var enthalpy = Math.max(0, sst - 23) * 900;
  return clamp(Math.sqrt(efficiency * enthalpy) * 2.55, 0, 205);
}
function simulateStorm(opts) {
  opts = opts || {};
  var rand = rng(opts.seed || 777);
  var basin = BASINS.filter(function (b) { return b.id === opts.basin; })[0] ||
              BASINS[Math.floor(rand() * BASINS.length)];
  var lat = opts.lat !== undefined ? opts.lat :
    basin.lat[0] + rand() * (basin.lat[1] - basin.lat[0]) * 0.45;
  var lon = opts.lon !== undefined ? opts.lon :
    basin.lon[0] + rand() * (basin.lon[1] - basin.lon[0]);
  if (lon > 180) lon -= 360;
  var month = opts.month || basin.peakMonth;
  var enso = opts.enso || 0;
  var warming = opts.warming || 0;
  var wind = opts.initialWind || 28 + rand() * 18;
  var track = [];
  var steps = opts.steps || 56; /* 6-hour steps = 14 days max */
  var heading = lat >= 0 ? 285 + rand() * 40 : 235 + rand() * 40;
  for (var s = 0; s < steps; s++) {
    var land = landFractionAt(lat, lon);
    var sst = climatologyTemp(lat, lon, 0, -100, month, enso, 420) + warming;
    sst = clamp(sst + 1.6 * Math.exp(-Math.pow(Math.abs(lat) - 14, 2) / 220), -1, 34);
    var pi = potentialIntensityKt(sst);
    var shear = 6 + 9 * Math.abs(Math.sin(s * 0.55 + rand())) +
                (basin.id === 'NA' ? enso * 5.5 : -enso * 2.5);
    var intensify = (pi - wind) * 0.095 * clamp(1 - shear / 42, 0.15, 1);
    if (land > 0.45) intensify = -wind * 0.16 - 3;      /* landfall decay */
    if (Math.abs(lat) > 38) intensify -= 4.5;             /* extratropical */
    wind = clamp(wind + intensify + (rand() - 0.5) * 5, 12, 195);
    var pressure = windPressureRelation(wind, lat);
    track.push({
      step: s, hours: s * 6, lat: lat, lon: lon, windKt: wind,
      pressure: pressure, cat: saffirSimpson(wind).cat, sst: sst,
      land: land, region: regionNameAt(lat, lon)
    });
    /* steering: trade-wind drift, then recurvature poleward/eastward */
    var recurve = clamp((Math.abs(lat) - 18) / 22, 0, 1);
    var targetHeading = lat >= 0
      ? 292 + recurve * 118
      : 248 - recurve * 118;
    heading += (targetHeading - heading) * 0.09 + (rand() - 0.5) * 14;
    var speedKmh = 13 + recurve * 26 + rand() * 7; /* beta drift + steering */
    var next = destination(lat, lon, heading, speedKmh * 6);
    lat = clamp(next.lat, -62, 62); lon = next.lon;
    if (wind < 20 && s > 10) break;
  }
  var peak = track.reduce(function (a, b) { return b.windKt > a.windKt ? b : a; }, track[0]);
  var landfalls = track.filter(function (p, idx) {
    return p.land > 0.45 && (idx === 0 || track[idx - 1].land <= 0.45);
  });
  return {
    basin: basin, month: month, track: track, peakWindKt: peak.windKt,
    minPressure: Math.min.apply(null, track.map(function (p) { return p.pressure; })),
    peakCat: saffirSimpson(peak.windKt), ace: ace(track.map(function (p) { return p.windKt; })),
    durationDays: track.length / 4, landfalls: landfalls,
    surgeM: stormSurge(peak.windKt, 0.5), rainfallMm: clamp(peak.windKt * 2.6, 40, 620)
  };
}
function stormSurge(windKt, shelfFactor) {
  return clamp(Math.pow(windKt / 52, 2) * (shelfFactor === undefined ? 0.6 : shelfFactor), 0, 9.5);
}
function hurricaneSeason(opts) {
  opts = opts || {};
  var rand = rng(opts.seed || 31415);
  var baseCount = opts.baseCount || 86;
  var enso = opts.enso || 0;
  var warming = opts.warming || 0;
  var count = Math.round(baseCount * (1 + warming * 0.03) * (0.9 + rand() * 0.25));
  var storms = [];
  for (var i = 0; i < count; i++) {
    var pick = rand(), acc = 0, basin = BASINS[0];
    for (var b = 0; b < BASINS.length; b++) {
      acc += BASINS[b].share;
      if (pick <= acc) { basin = BASINS[b]; break; }
    }
    var month = clamp(Math.round(basin.peakMonth + (rand() + rand() - 1) * 2.4), 1, 12);
    storms.push(simulateStorm({
      seed: Math.floor(rand() * 1e9), basin: basin.id, month: month,
      enso: enso, warming: warming, steps: 40
    }));
  }
  var majors = storms.filter(function (s) { return s.peakCat.cat >= 3; }).length;
  return {
    storms: storms, count: storms.length, majors: majors,
    totalAce: storms.reduce(function (t, s) { return t + s.ace; }, 0),
    landfalls: storms.reduce(function (t, s) { return t + s.landfalls.length; }, 0),
    meanPeakWind: mean(storms.map(function (s) { return s.peakWindKt; }))
  };
}

/* ---------- Scenarios / forcing ---------- */
var SCENARIOS = [
  { id: 'ssp126', name: 'SSP1-2.6 (low)', co2_2050: 445, co2_2100: 390, warming2100: 1.8 },
  { id: 'ssp245', name: 'SSP2-4.5 (middle)', co2_2050: 540, co2_2100: 600, warming2100: 2.7 },
  { id: 'ssp370', name: 'SSP3-7.0 (high)', co2_2050: 620, co2_2100: 860, warming2100: 3.6 },
  { id: 'ssp585', name: 'SSP5-8.5 (very high)', co2_2050: 680, co2_2100: 1130, warming2100: 4.4 },
  { id: 'preindustrial', name: 'Pre-industrial hold', co2_2050: 280, co2_2100: 280, warming2100: 0.1 }
];
function scenarioCO2(scenarioId, year) {
  var sc = SCENARIOS.filter(function (s) { return s.id === scenarioId; })[0] || SCENARIOS[1];
  if (year <= 2025) return 280 + (420 - 280) * clamp((year - 1850) / 175, 0, 1);
  if (year <= 2050) return 420 + (sc.co2_2050 - 420) * (year - 2025) / 25;
  return sc.co2_2050 + (sc.co2_2100 - sc.co2_2050) * clamp((year - 2050) / 50, 0, 1);
}
function warmingForCO2(co2, sensitivity) {
  /* Equilibrium-ish warming vs pre-industrial, degC (示意). */
  return (sensitivity || 3) * Math.log2(Math.max(co2, 200) / 280);
}
function seaLevelRiseM(year, scenarioId) {
  var warming = warmingForCO2(scenarioCO2(scenarioId, year));
  var years = Math.max(0, year - 2025);
  return clamp(0.0032 * years + 0.055 * warming * warming + years * years * 0.000012, 0, 2.4);
}
function carbonBudgetGt(remainingWarming) {
  /* ~1000 GtCO2 per degC TCRE flavour (示意). */
  return Math.max(0, remainingWarming) * 1000;
}
function extremesScaling(warming) {
  /* Clausius-Clapeyron ~7%/K rainfall intensity; heatwave frequency flavour. */
  return {
    precipIntensityPct: (Math.pow(1.07, warming) - 1) * 100,
    heatwaveFrequencyX: Math.pow(2.1, warming),
    droughtAreaPct: clamp(8 + warming * 7, 0, 55),
    hurricanePeakWindPct: warming * 3.2,
    seaLevelM2100: seaLevelRiseM(2100, warming > 3 ? 'ssp585' : 'ssp245')
  };
}

/* ---------- City / station climate (catalog + grid) ---------- */
function monthlyClimatology(lat, lon, elev, land, enso, co2) {
  var temps = [], precips = [];
  for (var m = 1; m <= 12; m++) {
    temps.push(climatologyTemp(lat, lon, land, elev, m, enso || 0, co2 || 420));
    precips.push(climatologyPrecip(lat, lon, land, m, enso || 0));
  }
  return { temps: temps, precips: precips };
}
function cityClimate(city, opts) {
  opts = opts || {};
  var land = landFractionAt(city.lat, city.lon);
  var clim = monthlyClimatology(city.lat, city.lon, city.elev || 0,
                                Math.max(land, 0.55), opts.enso || 0, opts.co2 || 420);
  var annualPrecip = clim.precips.reduce(function (a, b) { return a + b; }, 0);
  var pet = thornthwaitePET(clim.temps, city.lat).reduce(function (a, b) { return a + b; }, 0);
  var dd = degreeDays(clim.temps);
  var month = opts.month || 7;
  var t = clim.temps[month - 1];
  var rh = clamp(78 - Math.abs(city.lat) * 0.35 + (clim.precips[month - 1] > 120 ? 12 : -6), 22, 96);
  return {
    city: city, monthlyTemp: clim.temps, monthlyPrecip: clim.precips,
    annualMeanTemp: mean(clim.temps), annualPrecip: annualPrecip,
    warmest: Math.max.apply(null, clim.temps), coldest: Math.min.apply(null, clim.temps),
    koppen: koppen(clim.temps, clim.precips), pet: pet,
    aridity: aridityIndex(annualPrecip, pet),
    heatingDegreeDays: dd.heating, coolingDegreeDays: dd.cooling,
    monthTemp: t, monthPrecip: clim.precips[month - 1], humidity: rh,
    dewpoint: dewpoint(t, rh), heatIndex: heatIndex(t, rh),
    wetBulb: wetBulb(t, rh), dayLength: dayLengthHours(city.lat, dayOfYear(month, 15)),
    season: seasonName(city.lat, month), zone: climateZoneAt(city.lat, city.elev || 0, land)
  };
}
function compareCities(a, b, opts) {
  var ca = cityClimate(a, opts), cb = cityClimate(b, opts);
  return {
    a: ca, b: cb, distanceKm: haversine(a.lat, a.lon, b.lat, b.lon),
    tempDiff: ca.annualMeanTemp - cb.annualMeanTemp,
    precipDiff: ca.annualPrecip - cb.annualPrecip
  };
}

/* ---------- Catalog decoding / search (data parts, 示意 simulated) ----------
   Row schemas (arrays, compact on disk):
   gridCells: [lat, lon, landFrac, elev, annualMeanTemp, annualPrecip, zone]
   cities:    [id, name, region, lat, lon, elev, population, zone]
   storms:    [id, name, year, basin, peakLat, peakLon, peakWindKt, minPressure, cat, ace, durationDays, landfallRegion]
   indices:   [member, year, month, nino34, soi, globalAnom, co2]
   stations:  [id, cityId, lat, lon, elev, meanTemp, annualPrecip, meanWindKmh]
   regions:   [id, name, latMin, latMax, lonMin, lonMax, areaKm2, population, zone] */
function decodeCity(r) {
  return { id: r[0], name: r[1], region: r[2], lat: r[3], lon: r[4],
           elev: r[5], population: r[6], zone: r[7] };
}
function catalogCounts() {
  var d = data();
  return { gridCells: d.gridCells.length, cities: d.cities.length,
           storms: d.storms.length, indices: d.indices.length,
           stations: d.stations.length, regions: d.regions.length };
}
function searchCities(query, opts) {
  opts = opts || {};
  var q = String(query || '').toLowerCase();
  var rows = data().cities, out = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (opts.region && r[2] !== opts.region) continue;
    if (opts.zone && r[7] !== opts.zone) continue;
    if (opts.minPop && r[6] < opts.minPop) continue;
    if (q && (r[1] + ' ' + r[2] + ' ' + r[7]).toLowerCase().indexOf(q) < 0) continue;
    out.push(decodeCity(r));
    if (out.length >= (opts.limit || 60)) break;
  }
  if (opts.sortByPop) out.sort(function (a, b) { return b.population - a.population; });
  return out;
}
function getCity(id) {
  var rows = data().cities;
  for (var i = 0; i < rows.length; i++) if (rows[i][0] === id) return decodeCity(rows[i]);
  return null;
}
function nearestCities(lat, lon, limit) {
  var rows = data().cities, scored = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var dLat = Math.abs(r[3] - lat);
    if (dLat > 28) continue; /* cheap pre-filter */
    scored.push({ city: decodeCity(r), distanceKm: haversine(lat, lon, r[3], r[4]) });
  }
  scored.sort(function (a, b) { return a.distanceKm - b.distanceKm; });
  return scored.slice(0, limit || 8);
}
function searchStorms(opts) {
  opts = opts || {};
  var q = String(opts.query || '').toLowerCase();
  var rows = data().storms, out = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (opts.basin && r[3] !== opts.basin) continue;
    if (opts.minCat !== undefined && r[8] < opts.minCat) continue;
    if (opts.yearFrom && r[2] < opts.yearFrom) continue;
    if (opts.yearTo && r[2] > opts.yearTo) continue;
    if (q && (r[1] + ' ' + r[11]).toLowerCase().indexOf(q) < 0) continue;
    out.push({ id: r[0], name: r[1], year: r[2], basin: r[3], peakLat: r[4],
               peakLon: r[5], peakWindKt: r[6], minPressure: r[7], cat: r[8],
               ace: r[9], durationDays: r[10], landfallRegion: r[11] });
    if (out.length >= (opts.limit || 60)) break;
  }
  return out;
}
function searchStations(query, opts) {
  opts = opts || {};
  var rows = data().stations, out = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (opts.minTemp !== undefined && r[5] < opts.minTemp) continue;
    if (opts.maxTemp !== undefined && r[5] > opts.maxTemp) continue;
    if (query && String(r[0]).toLowerCase().indexOf(String(query).toLowerCase()) < 0 &&
        String(r[1]).toLowerCase().indexOf(String(query).toLowerCase()) < 0) continue;
    out.push({ id: r[0], cityId: r[1], lat: r[2], lon: r[3], elev: r[4],
               meanTemp: r[5], annualPrecip: r[6], meanWindKmh: r[7] });
    if (out.length >= (opts.limit || 60)) break;
  }
  return out;
}
function searchRegions(query, opts) {
  opts = opts || {};
  var q = String(query || '').toLowerCase();
  var rows = data().regions, out = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (q && (r[1] + ' ' + r[8]).toLowerCase().indexOf(q) < 0) continue;
    out.push({ id: r[0], name: r[1], latMin: r[2], latMax: r[3], lonMin: r[4],
               lonMax: r[5], areaKm2: r[6], population: r[7], zone: r[8] });
    if (out.length >= (opts.limit || 60)) break;
  }
  return out;
}
function indexSeries(member, yearFrom, yearTo) {
  var rows = data().indices, out = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (member !== undefined && r[0] !== member) continue;
    if (yearFrom && r[1] < yearFrom) continue;
    if (yearTo && r[1] > yearTo) continue;
    out.push({ member: r[0], year: r[1], month: r[2], nino34: r[3],
               soi: r[4], globalAnom: r[5], co2: r[6], phase: ensoPhase(r[3]) });
  }
  out.sort(function (a, b) { return a.year - b.year || a.month - b.month; });
  return out;
}
function catalogStats() {
  var d = data();
  var pops = d.cities.map(function (r) { return r[6]; });
  var winds = d.storms.map(function (r) { return r[6]; });
  var ninos = d.indices.map(function (r) { return r[3]; });
  var landCells = d.gridCells.filter(function (r) { return r[2] > 0.5; }).length;
  var byBasin = {};
  d.storms.forEach(function (r) { byBasin[r[3]] = (byBasin[r[3]] || 0) + 1; });
  var byZone = {};
  d.cities.forEach(function (r) { byZone[r[7]] = (byZone[r[7]] || 0) + 1; });
  return {
    counts: catalogCounts(),
    cityPopulation: { mean: mean(pops), median: median(pops),
                      max: Math.max.apply(null, pops.concat([0])) },
    stormWind: { mean: mean(winds), p90: quantile(winds, 0.9),
                 max: Math.max.apply(null, winds.concat([0])) },
    nino34: { mean: mean(ninos), stdev: stdev(ninos),
              elNinoShare: ninos.length ? ninos.filter(function (v) { return v >= 0.5; }).length / ninos.length : 0 },
    landCellShare: d.gridCells.length ? landCells / d.gridCells.length : 0,
    stormsByBasin: byBasin, citiesByZone: byZone
  };
}

var Core = {
  MONTH_NAMES: MONTH_NAMES, MONTH_DAYS: MONTH_DAYS, BASINS: BASINS,
  SCENARIOS: SCENARIOS, CONTINENT_BOXES: CONTINENT_BOXES,
  clamp: clamp, rng: rng, mean: mean, stdev: stdev, median: median, quantile: quantile,
  haversine: haversine, bearing: bearing, destination: destination, coriolis: coriolis,
  solarDeclination: solarDeclination, dayLengthHours: dayLengthHours,
  solarZenithNoon: solarZenithNoon, insolation: insolation, seasonName: seasonName,
  dayOfYear: dayOfYear,
  saturationVapourPressure: saturationVapourPressure, dewpoint: dewpoint,
  relativeHumidity: relativeHumidity, absoluteHumidity: absoluteHumidity,
  heatIndex: heatIndex, windChill: windChill, wetBulb: wetBulb, humidex: humidex,
  lapseRateTemp: lapseRateTemp, potentialTemperature: potentialTemperature,
  pressureAtAltitude: pressureAtAltitude, densityAltitude: densityAltitude,
  beaufort: beaufort, saffirSimpson: saffirSimpson,
  windPressureRelation: windPressureRelation, ace: ace, koppen: koppen,
  degreeDays: degreeDays, aridityIndex: aridityIndex, thornthwaitePET: thornthwaitePET,
  landFractionAt: landFractionAt, regionNameAt: regionNameAt,
  elevationProxy: elevationProxy, climateZoneAt: climateZoneAt,
  createGrid: createGrid, stepGrid: stepGrid, runGrid: runGrid,
  computeWinds: computeWinds, cellAt: cellAt, gridStats: gridStats,
  sampleGrid: sampleGrid, zonalMean: zonalMean, meridionalProfile: meridionalProfile,
  isDesert: isDesert, climatologyTemp: climatologyTemp, climatologyPrecip: climatologyPrecip,
  seasonalAdjust: seasonalAdjust,
  ensoOscillation: ensoOscillation, ensoPhase: ensoPhase, ensoImpacts: ensoImpacts,
  genesisPotential: genesisPotential, potentialIntensityKt: potentialIntensityKt,
  simulateStorm: simulateStorm, stormSurge: stormSurge, hurricaneSeason: hurricaneSeason,
  scenarioCO2: scenarioCO2, warmingForCO2: warmingForCO2,
  seaLevelRiseM: seaLevelRiseM, carbonBudgetGt: carbonBudgetGt,
  extremesScaling: extremesScaling,
  monthlyClimatology: monthlyClimatology, cityClimate: cityClimate,
  compareCities: compareCities,
  catalogCounts: catalogCounts, searchCities: searchCities, getCity: getCity,
  nearestCities: nearestCities, searchStorms: searchStorms,
  searchStations: searchStations, searchRegions: searchRegions,
  indexSeries: indexSeries, catalogStats: catalogStats, data: data
};
if (typeof window !== 'undefined') {
  window.SING = window.SING || {};
  window.SING.engines = window.SING.engines || {};
  window.SING.engines.climCore = Core;
}
if (typeof module !== 'undefined' && module.exports) module.exports = Core;
})();
