/*
 * Recursos Hídricos para Socorro: interface do app (PWA).
 * Depende de vendor/leaflet.js, core.js (window.RH) e sync.js (rhSisgeoSync).
 */
(function () {
  'use strict';
  var VERSION = 'beta 1.0';
  var SISGEO_ORIGIN = 'https://sisgeo.cbmerj.rj.gov.br';
  var $ = function (id) { return document.getElementById(id); };
  var state = { sisgeo: null, center: null, result: null, picking: false, busy: false, manual: [] };

  // ---------- armazenamento local (IndexedDB, com localStorage de reserva) ----------
  var dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      if (!window.indexedDB) return rej(new Error('sem IndexedDB'));
      var r = indexedDB.open('recursos-hidricos', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
    return dbp;
  }
  async function kvGet(k) {
    try {
      var d = await db();
      return await new Promise(function (res, rej) { var q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = function () { res(q.result); }; q.onerror = function () { rej(q.error); }; });
    } catch (e) { try { return JSON.parse(localStorage.getItem('rh:' + k)); } catch (e2) { return null; } }
  }
  async function kvSet(k, v) {
    try {
      var d = await db();
      await new Promise(function (res, rej) { var t = d.transaction('kv', 'readwrite'); if (v == null) t.objectStore('kv').delete(k); else t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = function () { rej(t.error); }; });
    } catch (e) { if (v == null) localStorage.removeItem('rh:' + k); else localStorage.setItem('rh:' + k, JSON.stringify(v)); }
  }

  // ---------- utilidades de interface ----------
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function safeUrl(u) { return /^https:\/\//i.test(String(u || '')) ? u : '#'; }
  var toastTimer;
  function toast(t, ms) {
    var el = $('toast'); el.textContent = t; el.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.hidden = true; }, ms || 3500);
  }
  function googleKey() { try { return localStorage.getItem('rh:gkey') || ''; } catch (e) { return ''; } }
  function fmtDate(iso) { try { return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch (e) { return iso; } }
  function daysAgo(iso) { return Math.floor((Date.now() - new Date(iso).getTime()) / 86400000); }

  // ---------- dados do SISGEO ----------
  function validData(d) {
    return d && typeof d === 'object' && Array.isArray(d.H) && Array.isArray(d.R) && Array.isArray(d.A) &&
      (d.H.length + d.R.length + d.A.length) > 0 && d.H.every(Array.isArray) && d.R.every(Array.isArray) && d.A.every(Array.isArray);
  }
  async function saveSisgeo(d, how) {
    if (!validData(d)) throw new Error('arquivo não parece ser do SISGEO');
    d.at = d.at || new Date().toISOString();
    await kvSet('sisgeo', d);
    state.sisgeo = d;
    renderStatus();
    toast('✓ SISGEO ' + how + ': ' + d.H.length + ' hidrantes, ' + d.R.length + ' recursos hídricos.', 6000);
  }
  function renderStatus() {
    var d = state.sisgeo, el = $('dataStatus'), info = $('syncInfo');
    if (!d) {
      el.innerHTML = '⚠️ Sem dados do SISGEO neste aparelho. <a href="#" id="lnkSync" style="color:#ffd54a">Sincronizar</a>';
      info.textContent = 'Ainda não sincronizado. Sem isso o app usa só satélite e OpenStreetMap.';
      var l = $('lnkSync'); if (l) l.addEventListener('click', function (e) { e.preventDefault(); openSheet(); });
      return;
    }
    var n = daysAgo(d.at), old = n >= 10;
    el.textContent = (old ? '⚠️ ' : '✓ ') + 'SISGEO de ' + fmtDate(d.at).slice(0, 10) + (n > 0 ? ' (' + n + (n === 1 ? ' dia' : ' dias') + ')' : ' (hoje)') + (old ? ' · sincronize de novo' : '');
    info.textContent = 'Última sincronização: ' + fmtDate(d.at) + ' · ' + d.H.length + ' hidrantes, ' + d.R.length + ' recursos hídricos.';
  }

  // recebe os dados do favorito "Sincronizar SISGEO" (aba do SISGEO -> esta aba)
  window.addEventListener('message', function (ev) {
    if (ev.origin !== SISGEO_ORIGIN || !ev.data || ev.data.type !== 'rh-data') return;
    var src = ev.source;
    saveSisgeo(ev.data.data, 'sincronizado').then(function () {
      try { src.postMessage({ type: 'rh-ok' }, SISGEO_ORIGIN); } catch (e) { }
      if (location.hash === '#sync') history.replaceState(null, '', location.pathname + location.search);
    }).catch(function (e) { toast('Erro ao salvar dados do SISGEO: ' + e.message, 6000); });
  });
  function announceReady() {
    if (location.hash !== '#sync') return;
    if (window.opener) {
      toast('Recebendo dados do SISGEO…', 15000);
      var n = 0, iv = setInterval(function () {
        n++;
        try { window.opener.postMessage({ type: 'rh-ready' }, SISGEO_ORIGIN); } catch (e) { }
        if (n > 15 || (state.sisgeo && daysAgo(state.sisgeo.at) === 0 && Date.now() - new Date(state.sisgeo.at) < 60000)) clearInterval(iv);
      }, 700);
    } else {
      openSheet();
      toast('Não recebi os dados direto. Se baixou o arquivo sisgeo-dados.json, use "Importar arquivo".', 8000);
    }
  }

  // ---------- favorito de sincronização ----------
  function appUrl() { return location.protocol === 'https:' ? location.origin + location.pathname.replace(/index\.html$/, '') : ''; }
  function bookmarkletCode() {
    var src = '(' + rhSisgeoSync.toString() + ')(' + JSON.stringify(appUrl()) + ')';
    src = src.replace(/\n\s*/g, ' ');
    return 'javascript:' + encodeURIComponent(src);
  }

  // ---------- mapa ----------
  var map, layer, centerMarker, esriLayers = [], googleLayer = null;
  // satélite do Google (Map Tiles API) quando há chave; senão Esri
  async function useGoogleTiles() {
    var key = googleKey();
    if (googleLayer) { map.removeLayer(googleLayer); googleLayer = null; }
    if (!key) { esriLayers.forEach(function (l) { if (!map.hasLayer(l)) l.addTo(map); }); state.gsat = false; return; }
    try {
      var r = await fetch('https://tile.googleapis.com/v1/createSession?key=' + encodeURIComponent(key), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mapType: 'satellite', language: 'pt-BR', region: 'BR', layerTypes: ['layerRoadmap'] })
      });
      var j = await r.json();
      if (!j.session) throw new Error((j.error && j.error.message) || 'sem sessão');
      googleLayer = L.tileLayer('https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=' + encodeURIComponent(j.session) + '&key=' + encodeURIComponent(key),
        { maxZoom: 22, maxNativeZoom: 21, tileSize: j.tileWidth || 256, attribution: 'Imagens © Google' });
      esriLayers.forEach(function (l) { map.removeLayer(l); });
      googleLayer.addTo(map); googleLayer.bringToBack();
      state.gsat = true;
    } catch (e) {
      state.gsat = false;
      esriLayers.forEach(function (l) { if (!map.hasLayer(l)) l.addTo(map); });
      toast('Satélite do Google indisponível (' + e.message + '). Usando Esri.', 7000);
    }
  }
  function thumb(it) {
    if (it.photo) return safeUrl(it.photo);
    var key = googleKey();
    if (key && state.gsat) {
      var z = it.thumbZoom && it.thumbZoom < 0.6 ? 20 : 19;
      return 'https://maps.googleapis.com/maps/api/staticmap?center=' + it.lat.toFixed(6) + ',' + it.lng.toFixed(6) + '&zoom=' + z + '&size=480x300&scale=2&maptype=satellite&key=' + encodeURIComponent(key);
    }
    return null;
  }
  // foto do local montada com os tiles do satélite (o serviço de "export" da Esri anda falhando)
  function tileMosaic(lat, lng) {
    var z = 19, n = Math.pow(2, z), base = baseTileUrl();
    var fx = (lng + 180) / 360 * n, r = lat * Math.PI / 180, fy = (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n;
    var x0 = Math.floor(fx) - 2, y0 = Math.floor(fy) - 1, h = '';
    for (var dy = 0; dy < 3; dy++) for (var dx = 0; dx < 5; dx++) {
      var url = base.replace('{z}', z).replace('{x}', x0 + dx).replace('{y}', y0 + dy);
      h += '<img loading="lazy" alt="" src="' + esc(url) + '" style="left:' + (dx * 256) + 'px;top:' + (dy * 256) + 'px">';
    }
    var ox = Math.round((fx - x0) * 256), oy = Math.round((fy - y0) * 256);
    return '<div class="mosaic" style="left:calc(50% - ' + ox + 'px);top:calc(50% - ' + oy + 'px)">' + h + '</div>';
  }
  function baseTileUrl() {
    var pref = ''; try { pref = localStorage.getItem('rh:base') || ''; } catch (e) { }
    return /padr/.test(pref) ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
      : 'https://clarity.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
  }
  function initMap() {
    if (!window.L) { $('map').textContent = 'Mapa indisponível.'; return; }
    map = L.map('map', { zoomControl: true, attributionControl: true }).setView([-22.91, -43.35], 11);
    var ref = [
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', { maxZoom: 21, maxNativeZoom: 19, opacity: 0.8 }),
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxZoom: 21, maxNativeZoom: 19 })
    ];
    var bases = {
      'Satélite nítido (Esri Clarity)': L.tileLayer('https://clarity.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 21, maxNativeZoom: 19, attribution: 'Esri World Imagery (Clarity)' }),
      'Satélite padrão (Esri)': L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 21, maxNativeZoom: 19, attribution: 'Esri World Imagery' })
    };
    var pref = '';
    try { pref = localStorage.getItem('rh:base') || ''; } catch (e) { }
    var first = bases[pref] || bases['Satélite nítido (Esri Clarity)'];
    var refGroup = L.layerGroup(ref);
    esriLayers = [first, refGroup];
    esriLayers.forEach(function (l) { l.addTo(map); });
    L.control.layers(bases, { 'Nomes de ruas': refGroup }, { position: 'topright', collapsed: true }).addTo(map);
    map.on('baselayerchange', function (e) { try { localStorage.setItem('rh:base', e.name); } catch (x) { } esriLayers[0] = e.layer; });
    useGoogleTiles();
    layer = L.layerGroup().addTo(map);
    var PinCtl = L.Control.extend({
      options: { position: 'bottomleft' },
      onAdd: function () {
        var d = L.DomUtil.create('div', 'pinctl');
        d.innerHTML = '<div id="pinHint" class="pinhint" hidden>Toque no mapa onde há água (piscina, caixa d\'água, lago…)</div><button type="button" id="btnWaterMap">📌 Marcar água no mapa</button>';
        L.DomEvent.disableClickPropagation(d);
        d.querySelector('button').addEventListener('click', function () { setPickingWater(!state.pickingWater); });
        return d;
      }
    });
    pinCtl = new PinCtl().addTo(map);
    var Legend = L.Control.extend({
      options: { position: 'topright' },
      onAdd: function () {
        var d = L.DomUtil.create('div', 'legend');
        d.innerHTML = '<div><span class="dot" style="background:#ff6d00"></span>Local do socorro</div>' +
          '<div><span class="dot" style="background:#b71c1c"></span>Água (SISGEO / mapa)</div>' +
          '<div><span class="dot" style="background:#0b6fb8"></span>Marcado por você</div>' +
          '<label><input type="checkbox" data-k="showAuto"> <span class="dot" style="background:#4fc3f7"></span>Possíveis piscinas</label>' +
          '<label><input type="checkbox" data-k="showRti"> <span class="dot" style="background:#6b7280"></span>Prédios (talvez RTI)</label>' +
          '<label><input type="checkbox" data-k="showInop"> <span class="dot" style="background:#6b7280"></span>Hidrantes inoperantes</label>';
        L.DomEvent.disableClickPropagation(d);
        d.addEventListener('change', function (e) {
          var k = e.target.dataset.k; if (!k) return;
          state[k] = e.target.checked;
          if (state.result) render(state.result, true);
        });
        return d;
      }
    });
    new Legend().addTo(map);
    var GCtl = L.Control.extend({
      options: { position: 'topleft' },
      onAdd: function () {
        var d = L.DomUtil.create('div', 'gctl');
        d.innerHTML = '<button type="button" id="btnGmap" title="Ver esta área no satélite do Google">🌍 Google</button>';
        L.DomEvent.disableClickPropagation(d);
        d.querySelector('button').addEventListener('click', function () { toggleGoogleView(true); });
        return d;
      }
    });
    new GCtl().addTo(map);
    map.on('click', function (e) {
      if (state.pickingWater) { addManual(e.latlng.lat, e.latlng.lng); return; }
      if (!state.picking) return;
      state.picking = false; $('btnPick').textContent = '👆 Marcar no mapa';
      runAt({ lat: e.latlng.lat, lng: e.latlng.lng, label: '' });
    });
  }
  function pin(html, cls) { return L.divIcon({ className: '', html: '<div class="pin ' + (cls || '') + '">' + html + '</div>', iconSize: [30, 30], iconAnchor: [15, 15] }); }
  function drawMap(center, radius, items, keepView) {
    if (!map) return;
    layer.clearLayers();
    if (center) {
      L.circle([center.lat, center.lng], { radius: radius, color: '#ffd54a', weight: 2, fill: false, dashArray: '6 6', interactive: false }).addTo(layer);
      centerMarker = L.marker([center.lat, center.lng], { icon: pin('🔥', 'fire'), zIndexOffset: 1000 }).addTo(layer).bindPopup('Local do socorro');
    }
    items.forEach(function (it, i) {
      var isRti = it.cat === 'rti' && it.src !== 'SISGEO', isAuto = it.src === 'Satélite';
      if ((isRti && !state.showRti) || (isAuto && !state.showAuto) || (it.cat === 'inop' && !state.showInop)) return;
      L.marker([it.lat, it.lng], { icon: pin(String(i + 1), it.cat === 'inop' || isRti ? 'alt' : (it.manual ? 'man' : (isAuto ? 'auto' : ''))) }).addTo(layer)
        .bindPopup('<b>' + (i + 1) + '. ' + esc(it.kind) + '</b><br>' + esc(it.name || it.addr || '') + '<br>' + (it.d == null ? '' : RH.fmtDist(it.d)) + '<br><a href="' + esc(RH.routeUrl(it.lat, it.lng)) + '" target="_blank" rel="noopener">Rota</a>');
    });
    if (keepView || !center) return;
    var b = L.latLng(center.lat, center.lng).toBounds(radius * 2);
    items.forEach(function (it) { if (it.src !== 'Satélite' && !(it.cat === 'rti' && it.src !== 'SISGEO') && it.cat !== 'inop') b.extend([it.lat, it.lng]); });
    map.invalidateSize();
    map.fitBounds(b, { padding: [24, 24], maxZoom: 18 });
  }

  // ---------- busca ----------
  function progress(t) { $('out').innerHTML = '<div class="progress" role="status">⏳ ' + esc(t) + '</div>'; }
  async function onSearch(q) {
    q = q.trim(); if (!q || state.busy) return;
    progress('Localizando o endereço…');
    var cands;
    try { cands = await RH.geocode(q, googleKey(), state.center); } catch (e) { cands = []; }
    if (!cands.length) {
      $('out').innerHTML = '<div class="progress">Não achei esse endereço. Tente com bairro (ex.: "Estr. Rodrigues Caldas 1100, Taquara"), cole um link do Google Maps, use "Onde estou" ou toque em "Marcar no mapa".</div>';
      return;
    }
    state.cands = cands;
    runAt(cands[0]);
  }
  async function runAt(center) {
    if (state.busy) return;
    state.busy = true; state.center = center; setPickingWater(false);
    var radius = +$('radius').value || 300;
    if (map) {
      map.setView([center.lat, center.lng], 17);
      layer.clearLayers();
      L.marker([center.lat, center.lng], { icon: pin('🔥', 'fire'), zIndexOffset: 1000 }).addTo(layer).bindPopup('Local do socorro');
    }
    try {
      if (!center.label) { progress('Identificando o local…'); center.label = (await RH.reverseLabel(center.lat, center.lng)) || (center.lat.toFixed(5) + ', ' + center.lng.toFixed(5)); }
      var res = await RH.search({ center: center, radius: radius, sisgeo: state.sisgeo, googleKey: googleKey(), progress: progress });
      res.radius = radius; res.center = center;
      state.result = res;
      render(res);
    } catch (e) {
      console.error(e);
      $('out').innerHTML = '<div class="progress">Erro na busca: ' + esc(e.message) + '. Confira a internet e tente de novo.</div>';
    } finally { state.busy = false; }
  }

  // ---------- resultado ----------
  function ordered(res) {
    // lista principal: SISGEO, mapa (OSM/Google) e pontos marcados por você. Piscinas automáticas do satélite ficam à parte, para conferir.
    state.manual.forEach(function (it) { it.d = res.center ? RH.hav(res.center.lat, res.center.lng, it.lat, it.lng) : null; });
    var base = res.items.filter(function (it) { return !it.manual; });
    var auto = base.filter(function (it) { return it.src === 'Satélite'; });
    var rti = base.filter(function (it) { return it.cat === 'rti' && it.src !== 'SISGEO'; });
    var main = base.filter(function (it) { return it.cat !== 'inop' && it.src !== 'Satélite' && rti.indexOf(it) < 0; }).concat(state.manual)
      .sort(function (a, b) { return (a.d == null ? 1e9 : a.d) - (b.d == null ? 1e9 : b.d); });
    var inop = base.filter(function (it) { return it.cat === 'inop'; });
    return { main: main, inop: inop, auto: auto, rti: rti };
  }
  function itemHtml(it, n, alt) {
    var img = thumb(it);
    var links = '<a href="' + esc(RH.routeUrl(it.lat, it.lng)) + '" target="_blank" rel="noopener">🧭 Rota</a>' +
      '<button type="button" data-sv="' + n + '">👁 Ver a rua</button>' +
      '<button type="button" data-goto="' + n + '">🗺 No mapa</button>' +
      (it.manual ? '<button type="button" data-del="' + n + '">✖ Remover</button>' : '') +
      (it.src === 'Satélite' ? '<button type="button" data-ok="' + n + '">✔ É água</button>' : '');
    return '<article class="item"><div class="n' + (alt ? ' alt' : '') + '">' + n + '</div><div>' +
      '<div class="head"><span class="kind">' + esc(it.icon || '') + ' ' + esc(it.kind) + '</span><span class="dist">' + (it.d == null ? '' : esc(RH.fmtDist(it.d))) + '</span></div>' +
      (it.name ? '<div>' + esc(it.name) + '</div>' : '') +
      (it.addr ? '<div class="sub">' + esc(it.addr) + '</div>' : '') +
      (it.extra ? '<div class="sub">' + esc(it.extra) + '</div>' : '') +
      (it.approx ? '<div class="warn">⚠️ ' + esc(it.approx) + '</div>' : '') +
      '<div class="sub">Fonte: ' + esc(it.src) + (it.confirmado ? '' : ' · conferir no local') + '</div>' +
      '<div class="pic">' + (img ? '<img loading="lazy" alt="Imagem do local" src="' + esc(img) + '">' : tileMosaic(it.lat, it.lng)) + '<i></i></div>' +
      '<div class="links">' + links + '</div></div></article>';
  }
  function emptyResult() { return { center: null, radius: +$('radius').value || 300, items: [], unresolved: [], beyond: [], notes: [] }; }
  async function addManual(lat, lng, from) {
    if (!state.result) state.result = emptyResult();
    var it = { cat: 'manual', icon: '📌', kind: from ? from.kind.replace('vista no satélite', 'confirmada por você') : 'Ponto de água marcado por você', name: '', addr: 'buscando endereço…', extra: from ? from.extra : '', lat: lat, lng: lng, src: 'Marcado por você', confirmado: true, manual: true, thumbZoom: 0.45 };
    state.manual.push(it);
    render(state.result, true);
    var d = state.result.center ? RH.hav(state.result.center.lat, state.result.center.lng, lat, lng) : null;
    toast('📌 Ponto marcado' + (d != null ? ' a ' + RH.fmtDist(d) : '') + '. Toque em outro lugar para marcar mais.');
    it.addr = (await RH.reverseLabel(lat, lng)) || (lat.toFixed(5) + ', ' + lng.toFixed(5));
    render(state.result, true);
  }
  // visão do Google (satélite) por cima do mapa, sem chave: só para olhar. Os pontos ficam no mapa do app.
  function toggleGoogleView(on) {
    var box = document.getElementById('gview');
    if (!on) { if (box) box.remove(); return; }
    var c = map.getCenter(), z = Math.min(20, Math.max(14, Math.round(map.getZoom())));
    box = document.createElement('div'); box.id = 'gview';
    box.innerHTML = '<iframe title="Satélite do Google" referrerpolicy="no-referrer-when-downgrade" allowfullscreen src="https://www.google.com/maps?ll=' + c.lat.toFixed(6) + ',' + c.lng.toFixed(6) + '&z=' + z + '&t=k&output=embed"></iframe>' +
      '<button type="button" id="btnGclose">✖ Voltar ao mapa do app (pontos e marcação)</button>';
    $('map').appendChild(box);
    L.DomEvent.disableClickPropagation(box); L.DomEvent.disableScrollPropagation(box);
    box.querySelector('#btnGclose').addEventListener('click', function () { toggleGoogleView(false); });
  }
  var pinCtl;
  function setPickingWater(on) {
    state.pickingWater = on;
    if (on) toggleGoogleView(false);
    if (on) { state.picking = false; $('btnPick').textContent = '👆 Marcar no mapa'; }
    var label = on ? '✅ Concluir marcação' : '📌 Marcar água no mapa';
    ['btnWater', 'btnWaterMap'].forEach(function (id) { var b = document.getElementById(id); if (b) { b.textContent = label; b.classList.toggle('on', on); } });
    $('map').classList.toggle('picking', on);
    var hint = document.getElementById('pinHint'); if (hint) hint.hidden = !on;
  }
  function render(res, keepView) {
    var o = ordered(res), all = o.main.concat(o.rti).concat(o.inop).concat(o.auto);
    state.shown = all;
    var close = o.main.filter(function (it) { return it.d <= 300; }).length;
    var h = '<div class="summary">' + (res.center ? '<b>🔥 ' + esc(res.center.label) + '</b>' +
      '<span class="muted">' + o.main.length + ' fonte(s) em ' + RH.fmtDist(res.radius) + (close ? ' · ' + close + ' a menos de 300 m' : '') + '</span>'
      : '<b>📌 Pontos de água marcados por você (' + o.main.length + ')</b><span class="muted">Busque o endereço do socorro para ver as distâncias.</span>') +
      '<div class="row"><button type="button" class="wa" id="btnWa">📤 Enviar no WhatsApp</button><button type="button" class="ghost" id="btnCopy" style="background:var(--line);color:var(--ink)">Copiar texto</button></div>' +
      '<button type="button" id="btnWater" class="ghost" style="background:#0b6fb8;color:#fff">' + (state.pickingWater ? '✅ Concluir marcação' : '📌 Marcar água no mapa') + '</button>';
    if (state.cands && state.cands.length > 1 && state.cands[0] === res.center) {
      h += '<details><summary class="small muted">Não é esse local? Ver outras opções</summary>' + state.cands.slice(1).map(function (c, i) {
        return '<button type="button" class="cand" data-cand="' + (i + 1) + '">' + esc(c.label) + '</button>';
      }).join('') + '</details>';
    }
    h += '</div>';
    if (!o.main.length) h += '<div class="progress">Nenhuma fonte confirmada nesse raio. Use 📌 <b>Marcar água no mapa</b> para marcar uma piscina ou caixa d\'água que você vê no satélite, ou confira as possíveis piscinas abaixo.</div>';
    if (state.manual.length) h += '<p><button type="button" id="btnClearPins" class="ghost" style="background:var(--line);color:var(--ink)">Apagar meus pontos marcados (' + state.manual.length + ')</button></p>';
    h += o.main.map(function (it, i) { return itemHtml(it, i + 1); }).join('');
    if (res.unresolved.length) {
      h += '<h2>Cadastros do SISGEO nas ruas em volta, sem posição no mapa</h2>' + res.unresolved.slice(0, 12).map(function (it) {
        return '<article class="item"><div class="n alt">?</div><div><div class="kind">' + esc(it.icon) + ' ' + esc(it.kind) + '</div><div class="sub">' + esc(it.addr) + '</div>' +
          (it.extra ? '<div class="sub">' + esc(it.extra) + '</div>' : '') +
          '<div class="links"><a href="' + esc(RH.routeUrlAddr(String(it.logradouro || '') + ', Rio de Janeiro - RJ')) + '" target="_blank" rel="noopener">🧭 Rota pelo endereço</a></div></div></article>';
      }).join('');
    }
    if (o.rti.length) {
      h += '<details><summary><h2 style="display:inline">Prédios, escolas e condomínios que podem ter RTI (' + o.rti.length + ') · confirmar</h2></summary>' +
        o.rti.map(function (it, i) { return itemHtml(it, o.main.length + i + 1, true); }).join('') + '</details>';
    }
    if (o.auto.length) {
      h += '<details><summary><h2 style="display:inline">Possíveis piscinas detectadas no satélite (' + o.auto.length + ') · conferir na foto</h2></summary>' +
        '<p class="small muted">Detecção automática por cor: pode confundir com telhado ou carro azul. Se for água mesmo, toque em ✔ É água para ir para a lista.</p>' +
        o.auto.map(function (it, i) { return itemHtml(it, o.main.length + o.rti.length + o.inop.length + i + 1, true); }).join('') + '</details>';
    }
    if (o.inop.length) {
      h += '<details><summary><h2 style="display:inline">Hidrantes inoperantes (' + o.inop.length + ')</h2></summary>' +
        o.inop.map(function (it, i) { return itemHtml(it, o.main.length + o.rti.length + i + 1, true); }).join('') + '</details>';
    }
    if (res.beyond.length) {
      h += '<h2>SISGEO fora do raio (mais próximos)</h2>' + res.beyond.map(function (it) {
        return '<article class="item"><div class="n alt">+</div><div><div class="head"><span class="kind">' + esc(it.icon) + ' ' + esc(it.kind) + '</span><span class="dist">' + esc(RH.fmtDist(it.d)) + '</span></div>' +
          '<div class="sub">' + esc(it.name || it.addr) + '</div><div class="links"><a href="' + esc(RH.routeUrl(it.lat, it.lng)) + '" target="_blank" rel="noopener">🧭 Rota</a></div></div></article>';
      }).join('');
    }
    if (res.notes.length) h += '<p class="small muted">' + res.notes.map(esc).join('<br>') + '</p>';
    h += '<p class="small muted">Distâncias em linha reta. Itens de satélite e OpenStreetMap não são confirmados: confira na foto e no local.</p>';
    $('out').innerHTML = h;
    try { drawMap(res.center, res.radius, all, keepView); } catch (e) { console.warn('[RH] mapa', e); }
  }

  function shareText(res) {
    var o = ordered(res);
    var L1 = ['🚒 *RECURSOS HÍDRICOS*'].concat(res.center ? ['🔥 ' + res.center.label, '📍 https://maps.google.com/?q=' + res.center.lat.toFixed(6) + ',' + res.center.lng.toFixed(6), 'Raio ' + RH.fmtDist(res.radius)] : []).concat(['']);
    o.main.slice(0, 12).forEach(function (it, i) {
      L1.push((i + 1) + '. ' + (it.icon || '') + ' *' + it.kind + '*' + (it.name ? ': ' + it.name : (it.manual && it.addr ? ': ' + it.addr : '')) + (it.d == null ? '' : ' – *' + RH.fmtDist(it.d) + '*') + (it.extra ? ' (' + it.extra + ')' : '') + (it.approx ? ' ⚠️ posição aproximada' : ''));
      L1.push(RH.routeUrl(it.lat, it.lng));
    });
    if (!o.main.length) L1.push('Nenhuma fonte encontrada no raio.');
    if (res.unresolved.length) L1.push('', '⚠️ SISGEO sem posição: ' + res.unresolved.slice(0, 5).map(function (it) { return it.kind + ' (' + it.addr + ')'; }).join('; '));
    if (o.inop.length) L1.push('', '❌ Inoperantes: ' + o.inop.slice(0, 5).map(function (it) { return it.kind.replace(' · INOPERANTE', '') + ' – ' + RH.fmtDist(it.d); }).join('; '));
    L1.push('', '_Satélite/OSM: conferir no local._');
    return L1.join('\n');
  }
  async function share() {
    if (!state.result) return;
    var t = shareText(state.result);
    if (navigator.share) { try { await navigator.share({ text: t }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
    window.open('https://wa.me/?text=' + encodeURIComponent(t), '_blank', 'noopener');
  }
  async function copy(t, ok) {
    try { await navigator.clipboard.writeText(t); toast(ok); }
    catch (e) { var ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); toast(ok); } catch (e2) { toast('Não consegui copiar.'); } ta.remove(); }
  }

  // ---------- configurações ----------
  function openSheet() { $('sheet').hidden = false; $('gkey').value = googleKey(); }
  function closeSheet() { $('sheet').hidden = true; }

  // ---------- eventos ----------
  function wire() {
    $('form').addEventListener('submit', function (e) { e.preventDefault(); $('q').blur(); onSearch($('q').value); });
    $('radius').addEventListener('change', function () { if (state.center && !state.busy) runAt(state.center); });
    $('btnGps').addEventListener('click', function () {
      if (!navigator.geolocation) return toast('GPS indisponível neste aparelho.');
      progress('Pegando sua localização…');
      navigator.geolocation.getCurrentPosition(function (p) { state.cands = null; runAt({ lat: p.coords.latitude, lng: p.coords.longitude, label: '' }); },
        function (err) { $('out').innerHTML = ''; toast('Não consegui o GPS: ' + err.message, 5000); }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
    });
    $('btnPick').addEventListener('click', function () {
      state.picking = !state.picking;
      if (state.picking) setPickingWater(false);
      this.textContent = state.picking ? '✋ Toque no mapa…' : '👆 Marcar no mapa';
      if (state.picking) { state.cands = null; toast('Toque no mapa no local do socorro.'); $('map').scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    });
    $('out').addEventListener('click', function (e) {
      var t = e.target.closest('button'); if (!t) return;
      if (t.id === 'btnWa') return share();
      if (t.id === 'btnCopy') return copy(shareText(state.result), 'Texto copiado.');
      if (t.id === 'btnWater') return setPickingWater(!state.pickingWater);
      if (t.dataset.del) {
        var del = state.shown[+t.dataset.del - 1];
        if (del && state.manual.indexOf(del) >= 0) state.manual.splice(state.manual.indexOf(del), 1);
        return render(state.result, true);
      }
      if (t.dataset.ok) {
        var ok = state.shown[+t.dataset.ok - 1]; if (!ok) return;
        var arr = state.result.items; if (arr.indexOf(ok) >= 0) arr.splice(arr.indexOf(ok), 1);
        return addManual(ok.lat, ok.lng, ok);
      }
      if (t.dataset.sv) {
        var svIt = state.shown[+t.dataset.sv - 1], box = t.closest('article').querySelector('.pic');
        if (!svIt || !box) return;
        if (box.dataset.mode === 'sv') {
          box.dataset.mode = ''; box.innerHTML = box.dataset.sat; t.textContent = '👁 Ver a rua';
        } else {
          box.dataset.sat = box.innerHTML; box.dataset.mode = 'sv'; t.textContent = '🛰 Ver satélite';
          var f = document.createElement('iframe');
          f.className = 'sv'; f.loading = 'lazy'; f.allowFullscreen = true; f.title = 'Street View';
          f.referrerPolicy = 'no-referrer-when-downgrade';
          f.src = 'https://www.google.com/maps?layer=c&cbll=' + svIt.lat.toFixed(6) + ',' + svIt.lng.toFixed(6) + '&cbp=11,0,0,0,0&output=svembed';
          box.innerHTML = ''; box.appendChild(f);
        }
        return;
      }
      if (t.id === 'btnClearPins') { state.manual = []; return render(state.result, true); }
      if (t.dataset.cand) return runAt(state.cands[+t.dataset.cand]);
      if (t.dataset.goto) {
        var it = state.shown[+t.dataset.goto - 1]; if (!it || !map) return;
        map.setView([it.lat, it.lng], 19); $('map').scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
    $('btnCfg').addEventListener('click', openSheet);
    $('btnClose').addEventListener('click', closeSheet);
    $('sheet').addEventListener('click', function (e) { if (e.target === this) closeSheet(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeSheet(); });
    var bm = $('bm'); bm.href = bookmarkletCode();
    bm.addEventListener('click', function (e) { e.preventDefault(); toast('Arraste este botão para a barra de favoritos (ou use "Copiar código").', 5000); });
    $('btnCopyBm').addEventListener('click', function () { copy(bookmarkletCode(), 'Código copiado. Crie um favorito chamado "Sincronizar SISGEO" e cole no endereço.'); });
    $('file').addEventListener('change', async function () {
      var f = this.files[0]; if (!f) return;
      try { await saveSisgeo(JSON.parse(await f.text()), 'importado'); closeSheet(); }
      catch (e) { toast('Não consegui importar: ' + e.message, 6000); }
      this.value = '';
    });
    $('btnClear').addEventListener('click', async function () {
      await kvSet('sisgeo', null); state.sisgeo = null; renderStatus(); toast('Dados do SISGEO apagados deste aparelho.');
    });
    $('btnKey').addEventListener('click', function () {
      var k = $('gkey').value.trim();
      try { if (k) localStorage.setItem('rh:gkey', k); else localStorage.removeItem('rh:gkey'); } catch (e) { }
      toast(k ? 'Chave do Google salva neste aparelho.' : 'Chave do Google removida.');
      if (map) useGoogleTiles().then(function () { if (state.result) render(state.result, true); if (k && state.gsat) toast('✓ Satélite do Google ativado.'); });
    });
  }

  async function start() {
    wire();
    initMap();
    state.sisgeo = await kvGet('sisgeo');
    renderStatus();
    announceReady();
    var p = new URLSearchParams(location.search).get('q');
    if (p) { $('q').value = p; onSearch(p); }
    if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(function () { });
    window.__RH_UI__ = { state: state, shareText: shareText, runAt: runAt, saveSisgeo: saveSisgeo, version: VERSION, map: function () { return map; } };
  }
  start();
})();
