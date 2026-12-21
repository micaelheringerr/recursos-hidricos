/*
 * Recursos Hídricos para Socorro: lógica de busca (sem interface).
 * Fontes: SISGEO (cópia salva no aparelho pela sincronização), piscinas detectadas
 * no satélite (Esri World Imagery), OpenStreetMap (Overpass, Photon, Nominatim)
 * e Google Places (opcional, com chave do próprio usuário).
 */
(function (global) {
  'use strict';

  var SISGEO_BAD = { lat: -22.9093, lng: -43.18964 }; // coordenada padrão errada de vários cadastros
  var RJ = { s: -23.45, n: -20.7, w: -45.0, e: -40.9 };

  // ---------- utilidades ----------
  function num(v) { return parseFloat(String(v == null ? '' : v).replace(',', '.').trim()); }
  function hav(a, b, c, d) {
    var t = function (x) { return x * Math.PI / 180; };
    var dl = t(c - a), dn = t(d - b);
    var h = Math.sin(dl / 2) * Math.sin(dl / 2) + Math.cos(t(a)) * Math.cos(t(c)) * Math.sin(dn / 2) * Math.sin(dn / 2);
    return 2 * 6371000 * Math.asin(Math.sqrt(h));
  }
  function validCoord(lat, lng) {
    if (lat == null || lng == null || isNaN(lat) || isNaN(lng)) return false;
    if (Math.abs(lat - SISGEO_BAD.lat) < 1e-4 && Math.abs(lng - SISGEO_BAD.lng) < 1e-4) return false;
    return lat > RJ.s && lat < RJ.n && lng > RJ.w && lng < RJ.e;
  }
  function norm(s) {
    return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
      .replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  var PREFIXES = /^(RUA|R|ESTRADA|ESTR|EST|AVENIDA|AV|TRAVESSA|TV|TRAV|ALAMEDA|AL|PRACA|PC|PCA|LARGO|LGO|RODOVIA|ROD|VIA|BECO|LADEIRA|LAD|CAMINHO|CAM|VILA|SERVIDAO)\s+/;
  function streetCore(s) {
    var n = norm(String(s || '').split(/[,.;(\-]/)[0]), prev;
    do { prev = n; n = n.replace(PREFIXES, ''); } while (n !== prev);
    return n.replace(/\b(DO|DA|DOS|DAS|DE)\b/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function houseNumber(s) {
    var m = String(s || '').match(/[.,]\s*(\d{1,5})\b/) || String(s || '').match(/\s(\d{1,5})\s*$/);
    return m ? m[1] : '';
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function fmtDist(d) { return d == null ? '?' : (d < 1000 ? Math.round(d) + ' m' : (d / 1000).toFixed(2).replace('.', ',') + ' km'); }
  function routeUrl(lat, lng) { return 'https://www.google.com/maps/dir/?api=1&destination=' + lat.toFixed(6) + ',' + lng.toFixed(6); }
  function routeUrlAddr(a) { return 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(a); }
  function svUrl(lat, lng) { return 'https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=' + lat.toFixed(6) + ',' + lng.toFixed(6); }
  function esriThumb(lat, lng, k) {
    k = k || 1;
    var dx = 0.0007 * k, dy = 0.00045 * k;
    return 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=' +
      (lng - dx) + ',' + (lat - dy) + ',' + (lng + dx) + ',' + (lat + dy) +
      '&bboxSR=4326&imageSR=3857&size=480,300&format=jpg&f=image';
  }

  // ---------- SISGEO (cópia sincronizada) -> itens ----------
  // Formato salvo pela sincronização (ver sync.js):
  //   H: [lat, lng, codigo, logradouro, bairro, operante, vazao, defeito, atualizado]
  //   R: [lat, lng, codigo, tipo, capacidade, observacao, logradouro, bairro]
  //   A: [lat, lng, nome, telefone, endereco]
  function sisgeoItems(data) {
    var ok = [], bad = [];
    if (!data) return { ok: ok, bad: bad };
    (data.H || []).forEach(function (o) {
      var op = !!o[5];
      var it = {
        cat: op ? 'hidrante' : 'inop', icon: '🚒', src: 'SISGEO', confirmado: true,
        kind: 'Hidrante ' + (o[2] || '') + (op ? ' · operante' : ' · INOPERANTE'),
        name: '', addr: String(o[3] || '').trim() + (o[4] ? ' — ' + o[4] : ''),
        extra: [o[6] && o[6] !== '0' ? 'vazão ' + o[6] : '', !op && o[7] ? 'defeito: ' + o[7] : '', o[8] ? 'atualizado ' + String(o[8]).split('-').reverse().join('/') : ''].filter(Boolean).join(' · '),
        lat: o[0], lng: o[1], logradouro: o[3]
      };
      (validCoord(it.lat, it.lng) ? ok : bad).push(it);
    });
    (data.R || []).forEach(function (o) {
      var tipo = String(o[3] || 'Recurso hídrico');
      var it = {
        cat: 'agua', icon: /PISCINA/i.test(tipo) ? '🏊' : '💧', src: 'SISGEO', confirmado: true,
        kind: tipo + ' ' + (o[2] || ''), name: o[5] && o[5] !== '0' ? o[5] : '',
        addr: String(o[6] || '').trim() + (o[7] ? ' — ' + o[7] : ''),
        extra: o[4] ? Number(o[4]).toLocaleString('pt-BR') + ' L' : '',
        lat: o[0], lng: o[1], logradouro: o[6]
      };
      (validCoord(it.lat, it.lng) ? ok : bad).push(it);
    });
    (data.A || []).forEach(function (o) {
      var it = {
        cat: 'posto', icon: '⛽', src: 'SISGEO', confirmado: true,
        kind: 'Posto de abastecimento', name: o[2] || '', addr: o[4] || '',
        extra: o[3] ? 'tel. ' + o[3] : '', lat: o[0], lng: o[1], logradouro: o[4]
      };
      (validCoord(it.lat, it.lng) ? ok : bad).push(it);
    });
    return { ok: ok, bad: bad };
  }

  // ---------- endereço ----------
  function parseCoordsInput(q) {
    var m = q.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || q.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) ||
      q.match(/^\s*(-?\d{1,2}\.\d+)\s*[,; ]\s*(-?\d{1,3}\.\d+)\s*$/) || q.match(/[?&](?:q|query|destination)=(-?\d+\.\d+),(-?\d+\.\d+)/);
    if (m) { var la = +m[1], lo = +m[2]; if (validCoord(la, lo)) return { lat: la, lng: lo, label: la.toFixed(5) + ', ' + lo.toFixed(5) }; }
    return null;
  }
  // tempo-limite sem AbortSignal (alguns visualizadores repassam o fetch por postMessage e não aceitam signal)
  function tfetch(url, opts, ms) {
    return Promise.race([fetch(url, opts), new Promise(function (_, rej) { setTimeout(function () { rej(new Error('tempo esgotado')); }, ms); })]);
  }
  // sinônimos e abreviações comuns em chamados
  var SYN = [[/\bforum\b/g, 'forum regional'], [/\bupa\b/g, 'upa unidade de pronto atendimento'], [/\bcf\b/g, 'clinica da familia'],
    [/\bhosp\b/g, 'hospital'], [/\bpm\b/g, 'batalhao policia militar'], [/\bdp\b/g, 'delegacia'], [/\bgbm\b/g, 'grupamento bombeiro militar'],
    [/\bshopping\b/g, 'shopping'], [/\bcol\b/g, 'colegio'], [/\besc\b/g, 'escola']];
  function expand(qn) { var o = qn; SYN.forEach(function (s) { o = o.replace(s[0], s[1]); }); return o; }
  function scoreCand(c, qn, near) {
    var lab = norm(c.label).toLowerCase(), toks = qn.split(' ').filter(function (t) { return t.length > 1; });
    var hit = toks.filter(function (t) { return lab.indexOf(t) >= 0; }).length;
    var sc = toks.length ? hit / toks.length * 10 : 0;
    if (/\bedificio\b|\bempresarial\b|\bcondominio\b/.test(lab) && !/edificio|empresarial|condominio/.test(qn)) sc -= 2;
    if (/\bforum\b/.test(qn) && /forum regional|tribunal|justica/.test(lab)) sc += 3;
    if (/rio de janeiro/.test(lab)) sc += 1;
    if (near) sc -= Math.min(4, hav(near.lat, near.lng, c.lat, c.lng) / 10000);
    if (c.src === 'Google') sc += 2;
    return sc;
  }
  async function geocode(q, key, near) {
    var direct = parseCoordsInput(q);
    if (direct) return [direct];
    var qn = norm(q).toLowerCase(), qx = expand(qn);
    var variants = [q]; if (!/rio de janeiro|\brj\b/.test(qn)) variants.push(q + ', Rio de Janeiro');
    if (qx !== qn) variants.push(qx + ' rio de janeiro');
    var jobs = [];
    if (key) jobs.push((async function () {
      var gr = await tfetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.location' },
        body: JSON.stringify({ textQuery: q, languageCode: 'pt-BR', regionCode: 'BR', locationBias: { rectangle: { low: { latitude: RJ.s, longitude: RJ.w }, high: { latitude: RJ.n, longitude: RJ.e } } }, maxResultCount: 5 })
      }, 10000);
      return ((await gr.json()).places || []).map(function (p) {
        return { lat: p.location.latitude, lng: p.location.longitude, label: (p.displayName ? p.displayName.text + ' — ' : '') + (p.formattedAddress || ''), src: 'Google' };
      });
    })());
    variants.slice(0, 2).forEach(function (v) {
      jobs.push((async function () {
        var pr = await tfetch('https://photon.komoot.io/api/?limit=6&lat=' + (near ? near.lat : -22.93) + '&lon=' + (near ? near.lng : -43.37) + '&q=' + encodeURIComponent(v), {}, 8000);
        return ((await pr.json()).features || []).map(function (f) {
          var c = f.geometry.coordinates, p = f.properties || {};
          var parts = [p.name, p.street && (p.street + (p.housenumber ? ', ' + p.housenumber : '')), p.district || p.locality, p.city].filter(Boolean);
          return { lat: c[1], lng: c[0], label: parts.join(' — '), src: 'OSM' };
        });
      })());
    });
    // Nominatim: 1 consulta por segundo (regra do serviço)
    jobs.push((async function () {
      var all = [];
      for (var i = 0; i < variants.length; i++) {
        if (i) await sleep(1100);
        try {
          var nr = await tfetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=br&accept-language=pt-BR&viewbox=-44.9,-22.0,-41.0,-23.4&bounded=1&q=' + encodeURIComponent(variants[i]), {}, 8000);
          (await nr.json()).forEach(function (r) { all.push({ lat: +r.lat, lng: +r.lon, label: r.display_name.split(', ').slice(0, 5).join(', '), src: 'OSM' }); });
        } catch (e) { console.warn('[RH] Nominatim', e); }
        if (all.length >= 3) break;
      }
      return all;
    })());
    var res = await Promise.all(jobs.map(function (j) { return j.catch(function (e) { console.warn('[RH] geocode', e); return []; }); }));
    var out = [].concat.apply([], res).filter(function (c) { return validCoord(c.lat, c.lng) && c.label; });
    out.forEach(function (c) { c.score = scoreCand(c, qx + ' ' + qn, near); });
    out.sort(function (a, b) { return b.score - a.score; });
    var uniq = [];
    out.forEach(function (c) { if (!uniq.some(function (u) { return hav(u.lat, u.lng, c.lat, c.lng) < 40; })) uniq.push(c); });
    return uniq.slice(0, 6);
  }
  async function reverseLabel(lat, lng) {
    try {
      var r = await tfetch('https://photon.komoot.io/reverse?limit=1&lat=' + lat + '&lon=' + lng, {}, 5000);
      var f = ((await r.json()).features || [])[0];
      if (f) { var p = f.properties || {}; var t = [p.street ? p.street + (p.housenumber ? ', ' + p.housenumber : '') : p.name, p.district || p.locality].filter(Boolean).join(' — '); if (t) return t; }
    } catch (e) { }
    try {
      var n = await tfetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&accept-language=pt-BR&lat=' + lat + '&lon=' + lng, {}, 6000);
      var j = await n.json(), a = j.address || {};
      var rua = a.road || a.pedestrian || a.footway || '';
      var t2 = [rua ? rua + (a.house_number ? ', ' + a.house_number : '') : (j.name || ''), a.suburb || a.neighbourhood || a.city_district || ''].filter(Boolean).join(' — ');
      if (t2) return t2;
    } catch (e) { }
    return '';
  }
  async function geocodeAddressNear(addr, center, maxDist, key) {
    if (key) {
      try {
        var gr = await fetch('https://places.googleapis.com/v1/places:searchText', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'places.location' },
          body: JSON.stringify({ textQuery: addr, regionCode: 'BR', maxResultCount: 1, locationBias: { circle: { center: { latitude: center.lat, longitude: center.lng }, radius: 3000 } } })
        });
        var p = ((await gr.json()).places || [])[0];
        if (p) {
          var d = hav(center.lat, center.lng, p.location.latitude, p.location.longitude);
          if (d <= maxDist) return { lat: p.location.latitude, lng: p.location.longitude, how: 'Google' };
        }
      } catch (e) { console.warn('[RH] Google endereço', e); }
    }
    try {
      var pr = await tfetch('https://photon.komoot.io/api/?limit=3&lat=' + center.lat + '&lon=' + center.lng + '&q=' + encodeURIComponent(addr), {}, 6000);
      var fs = (await pr.json()).features || [];
      for (var i = 0; i < fs.length; i++) {
        var c = fs[i].geometry.coordinates;
        if (!(fs[i].properties && fs[i].properties.housenumber)) continue;
        if (hav(center.lat, center.lng, c[1], c[0]) <= maxDist) return { lat: c[1], lng: c[0], how: 'OSM' };
      }
    } catch (e) { }
    return null;
  }

  // ---------- piscinas vistas no satélite (Esri World Imagery) ----------
  // Junta os tiles em volta do socorro e procura manchas azul-claras/turquesa com
  // tamanho e formato de piscina. Calibrado no Rio (Taquara e Campo Grande, dez/2026).
  var POOL = { z: 18, bmin: 75, gr: 28, br: 22, gb: 25, rAvgMin: 85, brightMin: 120, amin: 8, amax: 400, fill: 0.4, asp: 4 };
  async function satellitePools(center, radius) {
    var z = POOL.z, n = Math.pow(2, z);
    var toX = function (lo) { return (lo + 180) / 360 * n; };
    var toY = function (la) { var r = la * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n; };
    var dLat = radius / 111320, dLng = radius / (111320 * Math.cos(center.lat * Math.PI / 180));
    var x0 = Math.floor(toX(center.lng - dLng)), x1 = Math.floor(toX(center.lng + dLng));
    var y0 = Math.floor(toY(center.lat + dLat)), y1 = Math.floor(toY(center.lat - dLat));
    var W = (x1 - x0 + 1) * 256, H = (y1 - y0 + 1) * 256;
    var cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    var ctx = cv.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('navegador sem suporte a canvas');
    var jobs = [];
    for (var x = x0; x <= x1; x++) for (var y = y0; y <= y1; y++) (function (x, y) {
      jobs.push(new Promise(function (res) {
        var im = new Image(); im.crossOrigin = 'anonymous';
        var tm = setTimeout(function () { res(0); }, 10000);
        im.onload = function () { clearTimeout(tm); try { ctx.drawImage(im, (x - x0) * 256, (y - y0) * 256); res(1); } catch (e) { res(0); } };
        im.onerror = function () { clearTimeout(tm); res(0); };
        im.src = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/' + z + '/' + y + '/' + x;
      }));
    })(x, y);
    var loaded = (await Promise.all(jobs)).reduce(function (a, b) { return a + b; }, 0);
    if (!loaded) throw new Error('imagens de satélite não carregaram');
    var d = ctx.getImageData(0, 0, W, H).data;
    var mpp = 156543.03392 * Math.cos(center.lat * Math.PI / 180) / n;
    var N = W * H, mask = new Uint8Array(N);
    for (var p = 0, i = 0; p < N; p++, i += 4) {
      var r = d[i], g = d[i + 1], b = d[i + 2];
      if (b >= POOL.bmin && g - r >= POOL.gr && b - r >= POOL.br && b >= g - POOL.gb) mask[p] = 1;
    }
    var seen = new Uint8Array(N), stack = [], out = [];
    for (var s0 = 0; s0 < N; s0++) {
      if (!mask[s0] || seen[s0]) continue;
      var c = 0, sx = 0, sy = 0, sr = 0, sg = 0, sb = 0, mnx = 1e9, mxx = -1, mny = 1e9, mxy = -1;
      stack.push(s0); seen[s0] = 1;
      while (stack.length) {
        var q = stack.pop(), qx = q % W, qy = (q / W) | 0, k = q * 4;
        c++; sx += qx; sy += qy; sr += d[k]; sg += d[k + 1]; sb += d[k + 2];
        if (qx < mnx) mnx = qx; if (qx > mxx) mxx = qx; if (qy < mny) mny = qy; if (qy > mxy) mxy = qy;
        if (qx > 0 && mask[q - 1] && !seen[q - 1]) { seen[q - 1] = 1; stack.push(q - 1); }
        if (qx < W - 1 && mask[q + 1] && !seen[q + 1]) { seen[q + 1] = 1; stack.push(q + 1); }
        if (q >= W && mask[q - W] && !seen[q - W]) { seen[q - W] = 1; stack.push(q - W); }
        if (q < N - W && mask[q + W] && !seen[q + W]) { seen[q + W] = 1; stack.push(q + W); }
      }
      var area = c * mpp * mpp, bw = mxx - mnx + 1, bh = mxy - mny + 1, fill = c / (bw * bh), asp = Math.max(bw, bh) / Math.min(bw, bh);
      var ar = sr / c, ag = sg / c, ab = sb / c;
      if (area < POOL.amin || area > POOL.amax || fill < POOL.fill || asp > POOL.asp) continue;
      if (ar < POOL.rAvgMin || (ar + ag + ab) / 3 < POOL.brightMin) continue; // descarta coberturas e quadras escuras
      var X = x0 + sx / c / 256, Y = y0 + sy / c / 256;
      var lo = X / n * 360 - 180, t = Math.PI - 2 * Math.PI * Y / n;
      var la = 180 / Math.PI * Math.atan(0.5 * (Math.exp(t) - Math.exp(-t)));
      out.push({
        cat: 'piscina', icon: '🏊', kind: 'Piscina vista no satélite', name: '', addr: '',
        extra: '~' + Math.round(area) + ' m² de espelho d\'água' + (area > 150 ? ' (grande: clube ou condomínio?)' : ''),
        lat: la, lng: lo, src: 'Satélite', confirmado: false, thumbZoom: 0.45
      });
    }
    return out;
  }

  // ---------- OpenStreetMap ----------
  async function overpass(center, radius) {
    var A = '(around:' + radius + ',' + center.lat + ',' + center.lng + ')';
    var A2 = '(around:' + (radius + 300) + ',' + center.lat + ',' + center.lng + ')';
    var q = '[out:json][timeout:20];(' +
      'nwr' + A + '[leisure=swimming_pool];' +
      'nwr' + A + '[leisure~"water_park|sports_centre"][sport=swimming];' +
      'nwr' + A + '[natural=water];' +
      'nwr' + A + '[landuse~"reservoir|basin"];' +
      'way' + A + '[waterway~"river|canal|stream"][name];' +
      'nwr' + A + '[emergency~"fire_hydrant|water_tank|suction_point|fire_water_pond"];' +
      'nwr' + A + '[man_made~"water_tower|storage_tank|reservoir_covered|water_well|water_tank"];' +
      'nwr' + A + '[amenity=fuel];' +
      'way' + A + '[building]["building:levels"~"^([4-9]|[1-9][0-9])$"];' +
      'nwr' + A + '[building~"^(apartments|hospital|school|university|college|industrial|warehouse|hotel)$"];' +
      'nwr' + A + '[landuse=residential][name~"[Cc]ondom|[Rr]esidencial|[Ee]dif"];' +
      'nwr' + A + '[amenity~"^(school|hospital|college|university)$"];' +
      ');out center tags;' +
      'way' + A2 + '[highway][name];out tags;';
    var servers = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
    // consulta os servidores ao mesmo tempo e usa o primeiro que responder JSON válido
    function ask(url) {
      return tfetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q) }, 22000).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.text();
      }).then(function (t) {
        if (t.charAt(0) !== '{') throw new Error('resposta inválida');
        var j = JSON.parse(t);
        if (j.remark && /error|timed out/i.test(j.remark) && !(j.elements || []).length) throw new Error(j.remark);
        return j.elements || [];
      });
    }
    try { return await Promise.any(servers.map(ask)); }
    catch (e) {
      await sleep(2500); // servidor principal costuma liberar vaga em segundos
      try { return await ask(servers[0]); } catch (e2) { throw new Error('servidores ocupados'); }
    }
  }
  function classifyOSM(t) {
    if (t.leisure === 'swimming_pool' || t.sport === 'swimming') return { cat: 'piscina', icon: '🏊', kind: 'Piscina (mapa)' };
    if (t.emergency === 'fire_hydrant') return { cat: 'hidrante', icon: '🚒', kind: 'Hidrante (OSM)' };
    if (t.emergency) return { cat: 'agua', icon: '💧', kind: 'Ponto de água de incêndio (OSM)' };
    if (t.natural === 'water' || t.landuse === 'reservoir' || t.landuse === 'basin') return { cat: 'agua', icon: '🌊', kind: t.water === 'river' ? 'Rio' : (t.water === 'pond' ? 'Lago/açude' : 'Espelho d\'água') };
    if (t.waterway) return { cat: 'agua', icon: '🌊', kind: t.waterway === 'canal' ? 'Canal' : (t.waterway === 'river' ? 'Rio' : 'Córrego') };
    if (t.man_made) return { cat: 'agua', icon: '🛢️', kind: t.man_made === 'water_well' ? 'Poço' : 'Caixa d\'água / reservatório' };
    if (t.amenity === 'fuel') return { cat: 'posto', icon: '⛽', kind: 'Posto de combustível' };
    if (t.amenity === 'hospital' || t.building === 'hospital') return { cat: 'rti', icon: '🏥', kind: 'Hospital (provável RTI)' };
    if (/school|college|university/.test(t.amenity || '') || /school|college|university/.test(t.building || '')) return { cat: 'rti', icon: '🏫', kind: 'Escola (pode ter RTI ou piscina)' };
    if (t.building === 'industrial' || t.building === 'warehouse') return { cat: 'rti', icon: '🏭', kind: 'Galpão/indústria (pode ter RTI)' };
    if (t.building === 'hotel') return { cat: 'rti', icon: '🏨', kind: 'Hotel (provável RTI)' };
    if (t.landuse === 'residential') return { cat: 'rti', icon: '🏢', kind: 'Condomínio (verificar RTI)' };
    return { cat: 'rti', icon: '🏢', kind: 'Prédio' + (t['building:levels'] ? ' de ' + t['building:levels'] + ' andares' : '') + ' (provável RTI)' };
  }
  async function streetsAround(center, radius) {
    var out = {}, pts = [[0, 0]];
    [0.35, 0.75].forEach(function (f) { for (var a = 0; a < 360; a += 45) pts.push([f * radius * Math.cos(a * Math.PI / 180), f * radius * Math.sin(a * Math.PI / 180)]); });
    await Promise.all(pts.map(async function (p) {
      var la = center.lat + p[1] / 111320, lo = center.lng + p[0] / (111320 * Math.cos(center.lat * Math.PI / 180));
      try {
        var r = await tfetch('https://photon.komoot.io/reverse?limit=5&radius=0.3&lat=' + la + '&lon=' + lo, {}, 6000);
        ((await r.json()).features || []).forEach(function (f) {
          var nm = f.properties && (f.properties.street || (f.properties.osm_key === 'highway' ? f.properties.name : ''));
          if (nm) out[streetCore(nm)] = nm;
        });
      } catch (e) { }
    }));
    return out;
  }

  // ---------- Google Places (opcional) ----------
  async function googleNearby(center, radius, key) {
    var out = [];
    var groups = [
      { types: ['swimming_pool', 'water_park'], cat: 'piscina', icon: '🏊', kind: 'Piscina (Google)' },
      { types: ['gas_station'], cat: 'posto', icon: '⛽', kind: 'Posto de combustível (Google)' },
      { types: ['apartment_building', 'apartment_complex', 'condominium_complex', 'housing_complex'], cat: 'rti', icon: '🏢', kind: 'Condomínio/prédio (verificar RTI)' },
      { types: ['school', 'secondary_school', 'primary_school', 'university', 'hospital', 'shopping_mall', 'hotel'], cat: 'rti', icon: '🏫', kind: 'Edificação grande (verificar RTI/piscina)' }
    ];
    for (var i = 0; i < groups.length; i++) {
      var g = groups[i];
      try {
        var r = await fetch('https://places.googleapis.com/v1/places:searchNearby', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.location,places.photos,places.primaryTypeDisplayName' },
          body: JSON.stringify({ includedTypes: g.types, maxResultCount: 20, rankPreference: 'DISTANCE', languageCode: 'pt-BR', locationRestriction: { circle: { center: { latitude: center.lat, longitude: center.lng }, radius: radius } } })
        });
        var j = await r.json();
        if (j.error) { console.warn('[RH] Google', j.error.message); continue; }
        (j.places || []).forEach(function (p) {
          out.push({
            cat: g.cat, icon: g.icon, kind: g.kind, name: p.displayName ? p.displayName.text : '', addr: p.formattedAddress || '',
            lat: p.location.latitude, lng: p.location.longitude, src: 'Google', confirmado: false,
            photo: p.photos && p.photos[0] ? 'https://places.googleapis.com/v1/' + p.photos[0].name + '/media?maxWidthPx=480&key=' + encodeURIComponent(key) : null
          });
        });
      } catch (e) { console.warn('[RH] Google nearby', e); }
    }
    return out;
  }

  // ---------- busca principal ----------
  // opts: { center, radius, sisgeo (dados sincronizados), googleKey, progress(msg) }
  async function search(opts) {
    var center = opts.center, radius = opts.radius, key = opts.googleKey || '';
    var progress = opts.progress || function () { };
    var notes = [], items = [];

    var sis = sisgeoItems(opts.sisgeo);
    items = items.concat(sis.ok);
    if (!opts.sisgeo) notes.push('Sem dados do SISGEO no aparelho. Use "Sincronizar SISGEO" para incluir hidrantes, RTIs e postos.');

    progress('Procurando piscinas no satélite e no OpenStreetMap…');
    var osmP = overpass(center, radius); osmP.catch(function () { });
    try { items = items.concat(await satellitePools(center, Math.min(radius, 700))); }
    catch (e) { notes.push('Piscinas no satélite: ' + e.message + '.'); }

    var streets = {};
    try {
      (await osmP).forEach(function (e) {
        var t = e.tags || {};
        if (t.highway) { streets[streetCore(t.name)] = t.name; return; }
        var la = e.lat != null ? e.lat : (e.center && e.center.lat), lo = e.lon != null ? e.lon : (e.center && e.center.lon);
        if (la == null) return;
        var c = classifyOSM(t);
        items.push({ cat: c.cat, icon: c.icon, kind: c.kind, name: t.name || '', addr: [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(', '), lat: la, lng: lo, src: 'OpenStreetMap', confirmado: false });
      });
    } catch (e) { notes.push('OpenStreetMap indisponível agora (' + e.message + ').'); }
    if (Object.keys(streets).length < 3) {
      try { var more = await streetsAround(center, radius); Object.keys(more).forEach(function (k) { streets[k] = more[k]; }); } catch (e) { }
    }

    if (key) {
      progress('Buscando no Google…');
      try { items = items.concat(await googleNearby(center, radius, key)); } catch (e) { notes.push('Google indisponível: ' + e.message); }
    }

    // cadastros do SISGEO sem coordenada, em ruas do entorno
    var sameStreet = [], streetKeys = Object.keys(streets).filter(function (k) { return k.length >= 4; });
    sis.bad.forEach(function (it) { var core = streetCore(it.logradouro); if (core.length >= 4 && streetKeys.indexOf(core) >= 0) sameStreet.push(it); });
    if (sameStreet.length) {
      progress('Localizando cadastros do SISGEO sem coordenada…');
      for (var i = 0; i < sameStreet.length && i < 25; i++) {
        var it = sameStreet[i], hn = houseNumber(it.logradouro);
        if (!hn) continue;
        var g = await geocodeAddressNear(streets[streetCore(it.logradouro)] + ', ' + hn + ', Rio de Janeiro - RJ', center, radius * 1.5, key);
        if (g) { it.lat = g.lat; it.lng = g.lng; it.approx = 'posição pelo endereço (' + g.how + '); sem coordenada no SISGEO'; }
        if (!key) await sleep(250);
      }
      // interpolação entre dois números conhecidos da mesma rua
      var anchors = {};
      sis.ok.forEach(function (a) {
        var core = streetCore(a.logradouro), n = +houseNumber(a.logradouro);
        if (core.length >= 4 && n > 0) (anchors[core] = anchors[core] || []).push({ n: n, lat: a.lat, lng: a.lng });
      });
      sameStreet.forEach(function (it) {
        if (it.approx) return;
        var A = anchors[streetCore(it.logradouro)], n = +houseNumber(it.logradouro);
        if (!n || !A || A.length < 2) return;
        A.sort(function (a, b) { return a.n - b.n; });
        var lo = null, hi = null;
        A.forEach(function (a) { if (a.n <= n) lo = a; if (a.n >= n && !hi) hi = a; });
        if (!lo || !hi || hi.n - lo.n > 800) return;
        var f = hi.n === lo.n ? 0 : (n - lo.n) / (hi.n - lo.n);
        it.lat = lo.lat + f * (hi.lat - lo.lat); it.lng = lo.lng + f * (hi.lng - lo.lng);
        it.approx = 'posição ESTIMADA pelo número (sem coordenada no SISGEO)'; it.estimated = true;
      });
      sameStreet.forEach(function (it) { if (it.approx) items.push(it); });
    }

    // distância, filtro, deduplicação
    var res = [];
    items.forEach(function (it) {
      if (it.lat == null || isNaN(it.lat)) return;
      it.d = hav(center.lat, center.lng, it.lat, it.lng);
      if (it.d <= radius * (it.estimated ? 1.2 : 1)) res.push(it);
    });
    res.sort(function (a, b) { return a.d - b.d; });
    var list = [];
    res.forEach(function (it) {
      var dup = list.some(function (o) {
        if (hav(o.lat, o.lng, it.lat, it.lng) > 25) return false;
        if (o.src === 'SISGEO' && it.src === 'SISGEO') return o.kind === it.kind;
        return o.cat === it.cat;
      });
      if (!dup) list.push(it);
    });

    var unresolved = sameStreet.filter(function (it) { return !it.approx; })
      .sort(function (a, b) { return (a.cat === 'inop') - (b.cat === 'inop'); });
    var beyond = [];
    if (list.length < 5) {
      sis.ok.forEach(function (it) {
        if (it.cat === 'inop') return;
        var d = hav(center.lat, center.lng, it.lat, it.lng);
        if (d > radius && d <= radius * 2.5) beyond.push(Object.assign({}, it, { d: d }));
      });
      beyond.sort(function (a, b) { return a.d - b.d; });
      beyond = beyond.slice(0, 5);
    }
    return { items: list, unresolved: unresolved, beyond: beyond, notes: notes };
  }

  global.RH = {
    search: search, geocode: geocode, reverseLabel: reverseLabel, satellitePools: satellitePools,
    fmtDist: fmtDist, routeUrl: routeUrl, routeUrlAddr: routeUrlAddr, svUrl: svUrl, esriThumb: esriThumb,
    hav: hav, validCoord: validCoord, sisgeoItems: sisgeoItems, streetCore: streetCore, houseNumber: houseNumber
  };
})(typeof window !== 'undefined' ? window : globalThis);
