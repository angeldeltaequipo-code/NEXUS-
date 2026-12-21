/* NEXUS Hogar — panel del cliente.
 * La clave llega en el fragmento del link (#k=nxh_…): no viaja en la URL al servidor ni queda en sus registros.
 * Se envía en una cabecera y se recuerda en este celular para volver a entrar sin el link.
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var guardar = function (v) { try { localStorage.setItem('nexus-hogar-k', v); return true; } catch (e) { return false; } };
  var leer = function () { try { return localStorage.getItem('nexus-hogar-k'); } catch (e) { return null; } };
  var olvidar = function () { try { localStorage.removeItem('nexus-hogar-k'); } catch (e) { /* sin almacenamiento */ } };
  var MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  function fecha(f) { var p = f.split('-'); return Number(p[2]) + ' de ' + MESES[Number(p[1]) - 1] + ' de ' + p[0]; }
  function mostrar(id, si) { $(id).classList.toggle('hidden', !si); }

  function contacto(whatsapp, texto) {
    $('cl-wa').href = 'https://wa.me/' + whatsapp + '?text=' + encodeURIComponent(texto);
    $('cl-fono').textContent = '+56 9 ' + whatsapp.slice(3, 7) + ' ' + whatsapp.slice(7);
    mostrar('cl-pie', true);
  }

  function pintar(d) {
    var n = d.camaras.length;
    $('cl-comuna').textContent = d.comuna;
    $('cl-hola').textContent = 'Hola, ' + d.nombre;
    if (d.estado === 'instalado') {
      $('cl-titular').textContent = n === 1 ? 'Tu cámara está cuidando tu casa.' : 'Tus ' + n + ' cámaras están cuidando tu casa.';
      $('cl-sub').textContent = 'Instaladas el ' + fecha(d.instaladoEl) + '.';
      if (n === 1) $('cl-sub').textContent = 'Instalada el ' + fecha(d.instaladoEl) + '.';
      var ul = $('cl-camaras'); ul.textContent = '';
      d.camaras.forEach(function (c) {
        var li = document.createElement('li');
        var lente = document.createElement('span'); lente.className = 'cl-lente'; lente.setAttribute('aria-hidden', 'true');
        var caja = document.createElement('div');
        var nom = document.createElement('p'); nom.className = 'cl-cam-nombre'; nom.textContent = c.nombre;
        var mod = document.createElement('p'); mod.className = 'cl-cam-modelo'; mod.textContent = c.modelo;
        caja.appendChild(nom); caja.appendChild(mod); li.appendChild(lente); li.appendChild(caja); ul.appendChild(li);
      });
      $('cl-garantia-fecha').textContent = 'Hasta el ' + fecha(d.garantiaHasta);
      $('cl-garantia-estado').textContent = d.garantiaVigente ? 'Vigente' : 'Terminó';
      mostrar('cl-instalado', true);
    } else if (d.estado === 'agendado') {
      $('cl-titular').textContent = 'Vamos el ' + fecha(d.agendadoPara) + '.';
      $('cl-sub').textContent = 'Ese día instalamos y dejamos tu cámara funcionando en tu celular. Si necesitas cambiar la fecha, escríbenos.';
    } else {
      $('cl-titular').textContent = 'Estamos coordinando tu instalación.';
      $('cl-sub').textContent = 'Te escribiremos por WhatsApp para fijar el día.';
    }
    contacto(d.whatsapp, 'Hola, soy ' + d.nombre + '. Necesito ayuda con mi cámara.');
    mostrar('cl-panel', true);
  }

  async function iniciar() {
    var enLink = new URLSearchParams(location.hash.slice(1)).get('k');
    var clave = enLink || leer();
    if (enLink && guardar(enLink)) history.replaceState(null, '', location.pathname);
    var whatsapp = null;
    try {
      if (!clave) throw new Error('sin clave');
      var r = await fetch('/api/hogar/panel', { headers: { 'X-Hogar-Key': clave } });
      var j = await r.json();
      if (!r.ok) { whatsapp = j.whatsapp; if (r.status === 401) olvidar(); throw new Error('no válido'); }
      mostrar('cl-cargando', false);
      pintar(j);
    } catch (e) {
      mostrar('cl-cargando', false);
      mostrar('cl-error', true);
      if (e.message !== 'no válido' && e.message !== 'sin clave') {
        $('cl-error').querySelector('h1').textContent = 'No pudimos abrir tu panel.';
        $('cl-error').querySelector('p').textContent = 'Revisa tu conexión a internet e inténtalo otra vez.';
      }
      try { if (!whatsapp) whatsapp = (await (await fetch('/api/hogar/contacto')).json()).whatsapp; } catch (e2) { /* sin conexión */ }
      if (whatsapp) contacto(whatsapp, 'Hola, necesito el enlace de mi panel NEXUS Hogar.');
    }
  }
  iniciar();
})();
