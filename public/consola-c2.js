/* NEXUS C2 — rellena el DTG (grupo fecha-hora) de la barra de clasificación.
   Formato militar local: DDHHMMP MESAÑO  (P = huso UTC-3, Chile continental). */
(function () {
  var MES = ['ENE','FEB','MAR','ABR','MAY','JUN','JUL','AGO','SEP','OCT','NOV','DIC'];
  function dos(n) { return (n < 10 ? '0' : '') + n; }
  function dtg() {
    var d = new Date();
    return 'DTG ' + dos(d.getDate()) + dos(d.getHours()) + dos(d.getMinutes()) +
      'P ' + MES[d.getMonth()] + String(d.getFullYear()).slice(2);
  }
  function tick() {
    var el = document.getElementById('c2-dtg');
    if (el) el.textContent = dtg();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { tick(); setInterval(tick, 10000); });
  } else {
    tick(); setInterval(tick, 10000);
  }
})();
