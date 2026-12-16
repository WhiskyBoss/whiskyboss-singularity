/* WhiskyBoss Singularity #1005 — Climate engine UI (clim)
   Copyright © WhiskyBoss, All Rights Reserved. Fingerprint: WHISKYBOSS-SINGULARITY-1005
   Simulated / 示意模擬 reduced-complexity model; not a weather forecast. */
(function () {
'use strict';
function core() {
  if (typeof window !== 'undefined' && window.SING && window.SING.engines) {
    return window.SING.engines.climCore;
  }
  return null;
}
function esc(s) {
  if (typeof window !== 'undefined' && window.SING && window.SING.util && window.SING.util.esc) {
    return window.SING.util.esc(String(s));
  }
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function fmt(n, digits) {
  if (n === null || n === undefined || isNaN(n)) return '—';
  return Number(n).toFixed(digits === undefined ? 1 : digits);
}

function open(el, ctx) {
  var C = core();
  if (!C) { el.innerHTML = '<p>Climate core not loaded.</p>'; return function () {}; }
  var counts = C.catalogCounts();
  var state = {
    grid: null, month: 7, co2: 420, enso: 0, field: 'temp',
    timer: 0, destroyed: false, storm: null, city: null,
    ensoSeries: C.ensoOscillation({ months: 360, seed: 2024 })
  };
  el.innerHTML =
    '<div class="sing-engine clim-engine">' +
    '<h2>🌍 Climate Grid Lab</h2>' +
    '<p class="sing-note">Simulated 示意模擬 — lat/lon atmosphere+ocean grid, seasons, ' +
    'ENSO oscillator and hurricane tracks. Not a forecast; catalog cities/storms are synthetic 示意 ' +
    'apart from labelled anchor cities.</p>' +
    '<div class="sing-stats" id="clim-stats"></div>' +
    '<div class="sing-grid">' +
      '<section class="sing-panel"><h3>World grid</h3>' +
        '<div class="sing-row">' +
          '<label>Month <input id="clim-month" type="range" min="1" max="12" step="1" value="7"> ' +
          '<span id="clim-month-name">Jul</span></label>' +
          '<label>CO₂ <input id="clim-co2" type="range" min="280" max="1100" step="10" value="420"> ' +
          '<span id="clim-co2-val">420 ppm</span></label>' +
        '</div><div class="sing-row">' +
          '<label>ENSO Niño3.4 <input id="clim-enso" type="range" min="-2.5" max="2.5" step="0.1" value="0"> ' +
          '<span id="clim-enso-val">0.0 Neutral</span></label>' +
          '<label>Field <select id="clim-field"><option value="temp">temperature</option>' +
          '<option value="precip">precipitation</option><option value="wind">wind speed</option>' +
          '<option value="ice">sea ice</option><option value="pressure">pressure</option></select></label>' +
        '</div><div class="sing-row">' +
          '<button id="clim-step">Step 30 days</button>' +
          '<button id="clim-year">Run 12 months</button>' +
          '<button id="clim-play">▶ Animate seasons</button>' +
          '<button id="clim-reset">Reset grid</button>' +
          '<span id="clim-status" class="sing-note"></span>' +
        '</div>' +
        '<canvas id="clim-map" width="720" height="360" style="width:100%;max-width:720px;background:#0b1020;border-radius:8px;cursor:crosshair"></canvas>' +
        '<p class="sing-note">Click map to sample a cell + nearest catalog cities. ' +
        'Land outlines are coarse boxes 示意.</p>' +
        '<div id="clim-sample"></div>' +
      '</section>' +
      '<section class="sing-panel"><h3>City climate</h3>' +
        '<div class="sing-row"><input id="clim-city-q" type="search" placeholder="search city / region…">' +
        '<button id="clim-city-go">Search</button></div>' +
        '<div id="clim-city-list" style="overflow:auto;max-height:180px"></div>' +
        '<div id="clim-city-out"></div>' +
        '<canvas id="clim-city-chart" width="640" height="190" style="width:100%;max-width:640px;background:#111827;border-radius:8px"></canvas>' +
        '<h3>ENSO oscillator 示意</h3>' +
        '<canvas id="clim-enso-chart" width="640" height="170" style="width:100%;max-width:640px;background:#111827;border-radius:8px"></canvas>' +
        '<div class="sing-row"><button id="clim-enso-run">New 30-year ENSO run</button>' +
        '<button id="clim-enso-apply">Apply latest ENSO to grid</button></div>' +
        '<div id="clim-enso-out"></div>' +
      '</section>' +
    '</div>' +
    '<div class="sing-grid">' +
      '<section class="sing-panel"><h3>Hurricanes 示意</h3>' +
        '<div class="sing-row"><label>Basin <select id="clim-basin">' +
          C.BASINS.map(function (b) {
            return '<option value="' + b.id + '"' + (b.id === 'WP' ? ' selected' : '') + '>' +
              esc(b.name) + '</option>';
          }).join('') + '</select></label>' +
          '<button id="clim-storm">Simulate storm</button>' +
          '<button id="clim-season">Simulate global season</button></div>' +
        '<div id="clim-storm-out"></div>' +
      '</section>' +
      '<section class="sing-panel"><h3>Scenarios</h3>' +
        '<div class="sing-row"><label>Scenario <select id="clim-scenario">' +
          C.SCENARIOS.map(function (s) {
            return '<option value="' + s.id + '">' + esc(s.name) + '</option>';
          }).join('') + '</select></label>' +
          '<label>Year <input id="clim-year-input" type="number" value="2100" min="1850" max="2100"></label>' +
          '<button id="clim-scenario-go">Apply</button></div>' +
        '<div id="clim-scenario-out"></div>' +
      '</section>' +
    '</div>' +
    '<section class="sing-panel"><h3>Catalog search 示意</h3>' +
      '<div class="sing-row"><select id="clim-cat-kind">' +
        '<option value="cities">cities (' + counts.cities + ')</option>' +
        '<option value="storms">storms (' + counts.storms + ')</option>' +
        '<option value="stations">stations (' + counts.stations + ')</option>' +
        '<option value="regions">regions (' + counts.regions + ')</option>' +
        '<option value="indices">ENSO indices (' + counts.indices + ')</option></select>' +
        '<input id="clim-cat-q" type="search" placeholder="search…">' +
        '<button id="clim-cat-go">Search</button></div>' +
      '<div id="clim-cat-out" style="overflow:auto;max-height:420px"></div>' +
    '</section></div>';

  function $(id) { return el.querySelector('#' + id); }
  function statCard(label, value, sub) {
    return '<div class="sing-stat"><div class="sing-stat-label">' + esc(label) + '</div>' +
      '<div class="sing-stat-value">' + esc(value) + '</div>' +
      (sub ? '<div class="sing-stat-sub">' + esc(sub) + '</div>' : '') + '</div>';
  }
  function rebuild() {
    state.grid = C.createGrid({ nx: 96, ny: 48, month: state.month, co2: state.co2, enso: state.enso });
    renderAll();
  }
  function renderStats() {
    var s = C.gridStats(state.grid);
    $('clim-stats').innerHTML =
      statCard('Global mean', fmt(s.globalMeanTemp) + ' °C', C.MONTH_NAMES[state.month - 1] + ' 示意') +
      statCard('Land / ocean', fmt(s.landMeanTemp) + ' / ' + fmt(s.oceanMeanSST) + ' °C', 'SST ocean mean') +
      statCard('Precip', fmt(s.meanPrecipMmMonth, 0) + ' mm/mo', 'area-weighted') +
      statCard('Sea ice', fmt(s.iceFraction * 100, 1) + '%', 'of weighted grid') +
      statCard('Range', fmt(s.minTemp, 0) + '… ' + fmt(s.maxTemp, 0) + ' °C', 'cell min…max') +
      statCard('Mean wind', fmt(s.meanWind) + ' m/s', 'geostrophic-ish 示意') +
      statCard('CO₂ / ENSO', state.co2 + ' ppm', fmt(state.enso, 1) + ' ' + C.ensoPhase(state.enso)) +
      statCard('Catalog', counts.cities + ' cities', counts.storms + ' storms · ' + counts.gridCells + ' cells');
  }
  function fieldColor(cell) {
    var t;
    if (state.field === 'precip') {
      t = C.clamp(cell.precip / 320, 0, 1);
      return 'rgb(' + Math.round(240 - 200 * t) + ',' + Math.round(220 - 60 * t) + ',255)';
    }
    if (state.field === 'wind') {
      t = C.clamp(Math.hypot(cell.windU, cell.windV) / 24, 0, 1);
      return 'rgb(' + Math.round(40 + 215 * t) + ',' + Math.round(200 - 120 * t) + ',120)';
    }
    if (state.field === 'ice') {
      t = cell.ice;
      return cell.land > 0.5
        ? 'rgb(' + Math.round(90 + 140 * t) + ',' + Math.round(120 + 110 * t) + ',90)'
        : 'rgb(' + Math.round(20 + 220 * t) + ',' + Math.round(60 + 180 * t) + ',200)';
    }
    if (state.field === 'pressure') {
      t = C.clamp((cell.pressure - 985) / 55, 0, 1);
      return 'rgb(' + Math.round(60 + 180 * t) + ',90,' + Math.round(220 - 160 * t) + ')';
    }
    t = C.clamp((cell.temp + 35) / 70, 0, 1);
    var r = Math.round(30 + 225 * Math.pow(t, 1.4));
    var g = Math.round(70 + 150 * Math.sin(t * Math.PI));
    var b = Math.round(230 - 210 * t);
    if (cell.land > 0.55) { r = Math.round(r * 0.92 + 18); g = Math.round(g * 0.95 + 12); }
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }
  function drawMap() {
    var canvas = $('clim-map');
    if (!canvas || !state.grid) return;
    var g = canvas.getContext('2d');
    var w = canvas.width, h = canvas.height;
    var cw = w / state.grid.nx, ch = h / state.grid.ny;
    for (var j = 0; j < state.grid.ny; j++) {
      for (var i = 0; i < state.grid.nx; i++) {
        var cell = state.grid.cells[j * state.grid.nx + i];
        g.fillStyle = fieldColor(cell);
        /* grid j=0 is south pole; canvas y grows downward */
        g.fillRect(i * cw, h - (j + 1) * ch, Math.ceil(cw), Math.ceil(ch));
      }
    }
    g.strokeStyle = 'rgba(226,232,240,0.45)';
    g.lineWidth = 1;
    [-66.5, -23.5, 0, 23.5, 66.5].forEach(function (lat) {
      var y = (90 - lat) / 180 * h;
      g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
    });
    if (state.storm) {
      g.strokeStyle = '#ffffff'; g.lineWidth = 2.5; g.beginPath();
      state.storm.track.forEach(function (p, idx) {
        var x = (p.lon + 180) / 360 * w, y = (90 - p.lat) / 180 * h;
        if (idx === 0) g.moveTo(x, y); else g.lineTo(x, y);
      });
      g.stroke();
      state.storm.track.forEach(function (p) {
        var x = (p.lon + 180) / 360 * w, y = (90 - p.lat) / 180 * h;
        g.fillStyle = p.cat >= 3 ? '#ef4444' : (p.cat >= 1 ? '#f59e0b' : '#fde68a');
        g.beginPath(); g.arc(x, y, 3 + Math.max(0, p.cat), 0, Math.PI * 2); g.fill();
      });
    }
    if (state.city) {
      var cx = (state.city.lon + 180) / 360 * w;
      var cy = (90 - state.city.lat) / 180 * h;
      g.strokeStyle = '#ffffff'; g.lineWidth = 2;
      g.beginPath(); g.arc(cx, cy, 7, 0, Math.PI * 2); g.stroke();
      g.fillStyle = '#ffffff'; g.font = '13px sans-serif';
      g.fillText(state.city.name, cx + 9, cy - 6);
    }
    g.fillStyle = 'rgba(15,23,42,0.72)';
    g.fillRect(8, 8, 250, 24);
    g.fillStyle = '#f8fafc'; g.font = '13px sans-serif';
    g.fillText(state.field + ' · ' + C.MONTH_NAMES[state.month - 1] +
      ' · CO₂ ' + state.co2 + ' · ENSO ' + fmt(state.enso, 1) + ' 示意', 14, 25);
  }
  function drawLineChart(canvas, seriesList, yLabel) {
    if (!canvas) return;
    var g = canvas.getContext('2d');
    var w = canvas.width, h = canvas.height;
    g.clearRect(0, 0, w, h);
    var all = [];
    seriesList.forEach(function (s) { all = all.concat(s.values); });
    var lo = Math.min.apply(null, all.concat([0]));
    var hi = Math.max.apply(null, all.concat([0]));
    if (hi - lo < 1e-9) hi = lo + 1;
    var pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
    function X(i, n) { return 38 + i / Math.max(1, n - 1) * (w - 52); }
    function Y(v) { return 14 + (hi - v) / (hi - lo) * (h - 42); }
    g.strokeStyle = 'rgba(148,163,184,0.6)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(38, Y(0)); g.lineTo(w - 14, Y(0)); g.stroke();
    seriesList.forEach(function (s) {
      g.strokeStyle = s.color; g.lineWidth = 2; g.beginPath();
      s.values.forEach(function (v, i) {
        if (i === 0) g.moveTo(X(i, s.values.length), Y(v));
        else g.lineTo(X(i, s.values.length), Y(v));
      });
      g.stroke();
    });
    g.fillStyle = '#e2e8f0'; g.font = '12px sans-serif';
    g.fillText(yLabel + ' ' + fmt(hi, 1), 4, 16);
    g.fillText(fmt(lo, 1), 4, h - 8);
    seriesList.forEach(function (s, i) {
      g.fillStyle = s.color;
      g.fillText(s.label, 44 + i * 150, h - 8);
    });
  }
  function renderCity(city) {
    state.city = city;
    var info = C.cityClimate(city, { month: state.month, enso: state.enso, co2: state.co2 });
    $('clim-city-out').innerHTML =
      '<h4>' + esc(city.name) + ' · ' + esc(city.region) + '</h4>' +
      '<ul><li>' + fmt(city.lat, 2) + '°, ' + fmt(city.lon, 2) + '° · elev ' + city.elev +
      ' m · pop ' + city.population.toLocaleString() + ' 示意</li>' +
      '<li>Köppen 示意 <b>' + info.koppen + '</b> · ' + esc(info.zone) + ' · ' + info.season +
      ' in ' + C.MONTH_NAMES[state.month - 1] + '</li>' +
      '<li>Annual ' + fmt(info.annualMeanTemp) + ' °C, ' + fmt(info.annualPrecip, 0) +
      ' mm · warmest ' + fmt(info.warmest) + ' °C · coldest ' + fmt(info.coldest) + ' °C</li>' +
      '<li>' + C.MONTH_NAMES[state.month - 1] + ': ' + fmt(info.monthTemp) + ' °C, ' +
      fmt(info.monthPrecip, 0) + ' mm, RH ' + fmt(info.humidity, 0) + '%, dewpoint ' +
      fmt(info.dewpoint) + ' °C, heat index ' + fmt(info.heatIndex) + ' °C, wet-bulb ' +
      fmt(info.wetBulb) + ' °C, day length ' + fmt(info.dayLength) + ' h</li>' +
      '<li>PET ' + fmt(info.pet, 0) + ' mm · aridity ' + fmt(info.aridity, 2) +
      ' · HDD ' + fmt(info.heatingDegreeDays, 0) + ' · CDD ' + fmt(info.coolingDegreeDays, 0) + '</li></ul>';
    drawLineChart($('clim-city-chart'), [
      { label: 'temp °C', color: '#f87171', values: info.monthlyTemp },
      { label: 'precip/10 mm', color: '#38bdf8',
        values: info.monthlyPrecip.map(function (p) { return p / 10; }) }
    ], 'monthly');
    drawMap();
  }
  function searchCityList() {
    var q = $('clim-city-q').value.trim();
    var rows = C.searchCities(q, { limit: 30, sortByPop: !q });
    $('clim-city-list').innerHTML = rows.length ? rows.map(function (city) {
      return '<div class="sing-row"><button data-city="' + esc(city.id) + '">' + esc(city.name) +
        '</button><span>' + esc(city.region) + ' · ' + fmt(city.lat, 1) + '°, ' + fmt(city.lon, 1) +
        '° · ' + esc(city.zone) + '</span></div>';
    }).join('') : '<p>No catalog city matches.</p>';
    $('clim-city-list').querySelectorAll('[data-city]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var city = C.getCity(btn.getAttribute('data-city'));
        if (city) renderCity(city);
      });
    });
    if (rows.length && !state.city) renderCity(rows[0]);
  }
  function renderEnso() {
    drawLineChart($('clim-enso-chart'), [
      { label: 'Niño3.4 °C', color: '#fb923c',
        values: state.ensoSeries.map(function (s) { return s.nino34; }) },
      { label: 'heat content', color: '#38bdf8',
        values: state.ensoSeries.map(function (s) { return s.heatContent; }) }
    ], 'ENSO');
    var last = state.ensoSeries[state.ensoSeries.length - 1];
    var impacts = C.ensoImpacts(last.nino34);
    $('clim-enso-out').innerHTML = '<p>Latest 示意: Niño3.4 ' + fmt(last.nino34, 2) +
      ' °C (' + C.ensoPhase(last.nino34) + '), SOI ' + fmt(last.soi, 1) + '</p>' +
      '<table class="sing-table"><thead><tr><th>Region</th><th>ΔT °C</th><th>Δprecip %</th><th>Note</th></tr></thead><tbody>' +
      impacts.map(function (r) {
        return '<tr><td>' + esc(r.region) + '</td><td>' + fmt(r.tempAnom, 2) + '</td><td>' +
          fmt(r.precipAnomPct, 0) + '</td><td>' + esc(r.note) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }
  function renderAll() {
    $('clim-month-name').textContent = C.MONTH_NAMES[state.month - 1];
    $('clim-co2-val').textContent = state.co2 + ' ppm';
    $('clim-enso-val').textContent = fmt(state.enso, 1) + ' ' + C.ensoPhase(state.enso);
    renderStats(); drawMap();
    if (state.city) renderCity(state.city);
  }
  function syncControls() {
    state.month = parseInt($('clim-month').value, 10);
    state.co2 = parseInt($('clim-co2').value, 10);
    state.enso = parseFloat($('clim-enso').value);
    state.field = $('clim-field').value;
  }

  ['clim-month', 'clim-co2', 'clim-enso', 'clim-field'].forEach(function (id) {
    $(id).addEventListener('input', function () { syncControls(); rebuild(); });
  });
  $('clim-reset').addEventListener('click', function () { syncControls(); rebuild(); });
  $('clim-step').addEventListener('click', function () {
    syncControls();
    C.stepGrid(state.grid, { month: state.month, co2: state.co2, enso: state.enso, dtDays: 30 });
    $('clim-status').textContent = 'Model day ' + Math.round(state.grid.timeDays) + ' 示意';
    renderAll();
  });
  $('clim-year').addEventListener('click', function () {
    syncControls();
    var series = [];
    for (var m = 0; m < 12; m++) {
      var month = (state.month - 1 + m) % 12 + 1;
      C.stepGrid(state.grid, { month: month, co2: state.co2, enso: state.enso, dtDays: 30 });
      series.push(C.MONTH_NAMES[month - 1] + ' ' + fmt(C.gridStats(state.grid).globalMeanTemp) + '°C');
    }
    state.month = (state.month + 11) % 12 + 1;
    $('clim-month').value = state.month;
    $('clim-status').textContent = series.join(' · ');
    renderAll();
  });
  $('clim-play').addEventListener('click', function () {
    if (state.timer) {
      clearInterval(state.timer); state.timer = 0;
      $('clim-play').textContent = '▶ Animate seasons';
      return;
    }
    $('clim-play').textContent = '⏸ Stop';
    state.timer = setInterval(function () {
      if (state.destroyed) return;
      state.month = state.month % 12 + 1;
      $('clim-month').value = state.month;
      syncControls();
      C.stepGrid(state.grid, { month: state.month, co2: state.co2, enso: state.enso, dtDays: 30 });
      renderAll();
    }, 650);
  });
  $('clim-map').addEventListener('click', function (ev) {
    var rect = ev.target.getBoundingClientRect();
    var lon = (ev.clientX - rect.left) / rect.width * 360 - 180;
    var lat = 90 - (ev.clientY - rect.top) / rect.height * 180;
    var sample = C.sampleGrid(state.grid, lat, lon);
    var nearest = C.nearestCities(lat, lon, 5);
    $('clim-sample').innerHTML = '<p><b>' + fmt(lat, 1) + '°, ' + fmt(lon, 1) + '°</b> · ' +
      esc(sample.region) + ' · ' + esc(sample.zone) + '<br>' +
      fmt(sample.temp) + ' °C · SST ' + fmt(sample.sst) + ' °C · ' + fmt(sample.pressure, 0) +
      ' hPa · RH ' + fmt(sample.humidity, 0) + '% · precip ' + fmt(sample.precip, 0) +
      ' mm/mo · wind ' + fmt(Math.hypot(sample.windU, sample.windV)) + ' m/s · land ' +
      fmt(sample.land * 100, 0) + '% · ice ' + fmt(sample.ice * 100, 0) + '%</p>' +
      '<p>Nearest catalog cities 示意: ' + nearest.map(function (n) {
        return esc(n.city.name) + ' (' + fmt(n.distanceKm, 0) + ' km)';
      }).join(', ') + '</p>';
  });
  $('clim-city-go').addEventListener('click', searchCityList);
  $('clim-city-q').addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') searchCityList();
  });
  $('clim-enso-run').addEventListener('click', function () {
    state.ensoSeries = C.ensoOscillation({ months: 360, seed: Math.floor(Math.random() * 1e9) });
    renderEnso();
  });
  $('clim-enso-apply').addEventListener('click', function () {
    var last = state.ensoSeries[state.ensoSeries.length - 1];
    state.enso = C.clamp(Math.round(last.nino34 * 10) / 10, -2.5, 2.5);
    $('clim-enso').value = state.enso;
    rebuild();
  });
  $('clim-storm').addEventListener('click', function () {
    syncControls();
    var warming = Math.max(0, C.warmingForCO2(state.co2) - 1.2);
    state.storm = C.simulateStorm({
      seed: Math.floor(Math.random() * 1e9), basin: $('clim-basin').value,
      month: state.month, enso: state.enso, warming: warming
    });
    var s = state.storm;
    $('clim-storm-out').innerHTML = '<p><b>' + esc(s.basin.name) + '</b> 示意 storm: peak ' +
      fmt(s.peakWindKt, 0) + ' kt (' + esc(s.peakCat.name) + '), min pressure ' +
      fmt(s.minPressure, 0) + ' hPa, ACE ' + fmt(s.ace, 1) + ', duration ' +
      fmt(s.durationDays, 1) + ' d, landfalls ' + s.landfalls.length +
      (s.landfalls.length ? ' (' + s.landfalls.map(function (p) { return esc(p.region); }).join(', ') + ')' : '') +
      ', surge proxy ' + fmt(s.surgeM) + ' m, rain proxy ' + fmt(s.rainfallMm, 0) + ' mm.</p>';
    drawMap();
  });
  $('clim-season').addEventListener('click', function () {
    syncControls();
    var warming = Math.max(0, C.warmingForCO2(state.co2) - 1.2);
    var season = C.hurricaneSeason({
      seed: Math.floor(Math.random() * 1e9), enso: state.enso, warming: warming
    });
    $('clim-storm-out').innerHTML = '<p>Global season 示意: ' + season.count + ' storms, ' +
      season.majors + ' major (Cat 3+), total ACE ' + fmt(season.totalAce, 0) +
      ', mean peak ' + fmt(season.meanPeakWind, 0) + ' kt, ' + season.landfalls + ' landfalls.</p>';
  });
  $('clim-scenario-go').addEventListener('click', function () {
    var id = $('clim-scenario').value;
    var year = C.clamp(parseInt($('clim-year-input').value, 10) || 2100, 1850, 2100);
    var co2 = Math.round(C.scenarioCO2(id, year));
    var warming = C.warmingForCO2(co2);
    var ex = C.extremesScaling(Math.max(0, warming - 1.2));
    state.co2 = C.clamp(co2, 280, 1100);
    $('clim-co2').value = state.co2;
    $('clim-scenario-out').innerHTML = '<p>' + year + ': CO₂ ' + co2 + ' ppm, equilibrium warming 示意 ' +
      fmt(warming, 2) + ' °C vs pre-industrial, sea-level proxy ' + fmt(C.seaLevelRiseM(year, id), 2) +
      ' m, precip intensity +' + fmt(ex.precipIntensityPct, 0) + '%, heatwave frequency ×' +
      fmt(ex.heatwaveFrequencyX, 1) + ', hurricane peak wind +' + fmt(ex.hurricanePeakWindPct, 0) + '%.</p>';
    rebuild();
  });
  function table(headers, rows) {
    return '<table class="sing-table"><thead><tr>' +
      headers.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') +
      '</tr></thead><tbody>' + rows.join('') + '</tbody></table>';
  }
  function runCatalog() {
    var kind = $('clim-cat-kind').value;
    var q = $('clim-cat-q').value.trim();
    var out = $('clim-cat-out');
    if (kind === 'cities') {
      var cities = C.searchCities(q, { limit: 40 });
      out.innerHTML = table(['ID', 'Name', 'Region', 'Lat', 'Lon', 'Elev', 'Pop 示意', 'Zone'],
        cities.map(function (c) {
          return '<tr><td>' + esc(c.id) + '</td><td>' + esc(c.name) + '</td><td>' + esc(c.region) +
            '</td><td>' + fmt(c.lat, 2) + '</td><td>' + fmt(c.lon, 2) + '</td><td>' + c.elev +
            '</td><td>' + c.population.toLocaleString() + '</td><td>' + esc(c.zone) + '</td></tr>';
        }));
    } else if (kind === 'storms') {
      var storms = C.searchStorms({ query: q, limit: 40 });
      out.innerHTML = table(['ID', 'Name 示意', 'Year', 'Basin', 'Peak kt', 'hPa', 'Cat', 'ACE', 'Landfall'],
        storms.map(function (s) {
          return '<tr><td>' + esc(s.id) + '</td><td>' + esc(s.name) + '</td><td>' + s.year +
            '</td><td>' + esc(s.basin) + '</td><td>' + s.peakWindKt + '</td><td>' + s.minPressure +
            '</td><td>' + s.cat + '</td><td>' + fmt(s.ace) + '</td><td>' + esc(s.landfallRegion) + '</td></tr>';
        }));
    } else if (kind === 'stations') {
      var stations = C.searchStations(q, { limit: 40 });
      out.innerHTML = table(['Station', 'City', 'Lat', 'Lon', 'Elev', 'Mean °C', 'Precip mm', 'Wind km/h'],
        stations.map(function (s) {
          return '<tr><td>' + esc(s.id) + '</td><td>' + esc(s.cityId) + '</td><td>' + fmt(s.lat, 2) +
            '</td><td>' + fmt(s.lon, 2) + '</td><td>' + s.elev + '</td><td>' + fmt(s.meanTemp) +
            '</td><td>' + s.annualPrecip + '</td><td>' + fmt(s.meanWindKmh, 0) + '</td></tr>';
        }));
    } else if (kind === 'regions') {
      var regions = C.searchRegions(q, { limit: 40 });
      out.innerHTML = table(['ID', 'Name', 'Lat range', 'Lon range', 'Area km²', 'Pop 示意', 'Zone'],
        regions.map(function (r) {
          return '<tr><td>' + esc(r.id) + '</td><td>' + esc(r.name) + '</td><td>' + fmt(r.latMin, 0) +
            '…' + fmt(r.latMax, 0) + '</td><td>' + fmt(r.lonMin, 0) + '…' + fmt(r.lonMax, 0) +
            '</td><td>' + r.areaKm2.toLocaleString() + '</td><td>' + r.population.toLocaleString() +
            '</td><td>' + esc(r.zone) + '</td></tr>';
        }));
    } else {
      var series = C.indexSeries(0, 2020, 2035);
      out.innerHTML = '<p>Ensemble member 0, 2020–2035 示意 (search box ignored for indices).</p>' +
        table(['Year', 'Month', 'Niño3.4', 'SOI', 'Global anom', 'CO₂', 'Phase'],
          series.slice(0, 60).map(function (r) {
            return '<tr><td>' + r.year + '</td><td>' + C.MONTH_NAMES[r.month - 1] + '</td><td>' +
              fmt(r.nino34, 2) + '</td><td>' + fmt(r.soi, 1) + '</td><td>' + fmt(r.globalAnom, 2) +
              '</td><td>' + r.co2 + '</td><td>' + esc(r.phase) + '</td></tr>';
          }));
    }
  }
  $('clim-cat-go').addEventListener('click', runCatalog);
  $('clim-cat-q').addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') runCatalog();
  });

  rebuild();
  searchCityList();
  renderEnso();
  runCatalog();
  if (ctx && ctx.log) ctx.log('clim grid ' + state.grid.nx + 'x' + state.grid.ny);
  return function destroy() {
    state.destroyed = true;
    if (state.timer) clearInterval(state.timer);
    el.innerHTML = '';
  };
}

if (typeof window !== 'undefined' && window.SING && window.SING.registerEngine) {
  window.SING.registerEngine({
    id: 'clim', name: 'Climate Grid', icon: '🌍',
    tagline: 'Atmosphere+ocean grid, ENSO, hurricanes 示意',
    open: open
  });
}
if (typeof module !== 'undefined' && module.exports) module.exports = { open: open };
})();
