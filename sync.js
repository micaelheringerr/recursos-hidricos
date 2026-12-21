/*
 * Sincronização SISGEO -> app.
 * Esta função vira um favorito ("bookmarklet"). Ela roda na página do SISGEO, já logada,
 * lê hidrantes, recursos hídricos e postos de abastecimento (só leitura) e entrega ao app
 * numa aba nova. Nenhuma senha é lida ou guardada. Se a entrega direta falhar, baixa um
 * arquivo sisgeo-dados.json para importar no app.
 */
function rhSisgeoSync(APP_URL) {
  'use strict';
  if (!/sisgeo\.cbmerj\.rj\.gov\.br$/i.test(location.hostname)) {
    alert('Abra o SISGEO (sisgeo.cbmerj.rj.gov.br/Sisgeo/Mapa), faça login e toque de novo em "Sincronizar SISGEO".');
    return;
  }
  var iOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (iOS) APP_URL = '';
  var appOrigin = APP_URL ? new URL(APP_URL).origin : null;
  var win = APP_URL ? window.open(APP_URL + '#sync', '_blank') : null;
  var box = document.createElement('div');
  box.style.cssText = 'position:fixed;z-index:2147483647;left:50%;top:20px;transform:translateX(-50%);background:#b71c1c;color:#fff;padding:14px 18px;border-radius:10px;font:16px system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.4);max-width:90vw';
  box.textContent = 'Sincronizando com o app de recursos hídricos…';
  document.body.appendChild(box);
  function msg(t) { box.textContent = t; }
  function n(v) { var x = parseFloat(String(v == null ? '' : v).replace(',', '.').trim()); return isNaN(x) ? null : Math.round(x * 1e6) / 1e6; }
  function get(ep) {
    return fetch('/Sisgeo/Manager/' + ep, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      .then(function (r) { if (!r.ok) throw new Error(ep + ' HTTP ' + r.status); return r.json(); });
  }
  Promise.all([get('GetListaHidrante'), get('GetListaRecursoHidrico'), get('GetPosicaoAbastecimento')]).then(function (res) {
    var data = {
      v: 1, at: new Date().toISOString(),
      H: res[0].map(function (o) { return [n(o.Latitude), n(o.Longitude), o.Codigo || '', String(o.Logradouro || '').trim(), o.Bairro || '', o.Operante ? 1 : 0, o.Vazao || '', o.Defeito || '', String(o.DataAtualizacao || '').slice(0, 10)]; }),
      R: res[1].map(function (o) { return [n(o.Latitude), n(o.Longitude), o.Codigo || '', o.Tipo || '', o.Capacidade || '', o.Observacao || '', String(o.Logradouro || '').trim(), o.Bairro || '']; }),
      A: res[2].map(function (o) { return [n(o.Latitude), n(o.Longitude), o.Nome || '', o.Item || '', o.Observacao || '']; })
    };
    msg('Lidos ' + data.H.length + ' hidrantes, ' + data.R.length + ' recursos hídricos e ' + data.A.length + ' postos. Enviando ao app…');
    function download(t) {
      var blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'sisgeo-dados.json';
      document.body.appendChild(a); a.click(); a.remove();
      msg(t);
    }
    if (!appOrigin) { download('✓ Baixei o arquivo sisgeo-dados.json (' + data.H.length + ' hidrantes, ' + data.R.length + ' recursos, ' + data.A.length + ' postos). Agora abra o app Recursos Hídricos, toque em ⚙ > Importar arquivo e escolha esse arquivo (pasta Downloads).'); return; }
    var delivered = false;
    function send() { if (win && !win.closed) win.postMessage({ type: 'rh-data', data: data }, appOrigin); }
    window.addEventListener('message', function (ev) {
      if (ev.origin !== appOrigin || !ev.data) return;
      if (ev.data.type === 'rh-ready') send();
      if (ev.data.type === 'rh-ok') { delivered = true; msg('✓ SISGEO sincronizado no app (' + data.H.length + ' hidrantes, ' + data.R.length + ' recursos, ' + data.A.length + ' postos).'); setTimeout(function () { box.remove(); }, 6000); }
    });
    var tries = 0, iv = setInterval(function () { tries++; send(); if (delivered || tries > 15) clearInterval(iv); }, 1000);
    setTimeout(function () {
      if (delivered) return;
      download('Não consegui entregar direto ao app. Baixei o arquivo sisgeo-dados.json: no app, toque em "Importar arquivo" e escolha esse arquivo.');
    }, 16000);
  }).catch(function (e) {
    msg('Erro ao ler o SISGEO: ' + e.message + '. Confira se você está logado.');
    if (win && !win.closed) win.close();
  });
}
