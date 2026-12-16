/**
 * NEXUS-LPR — Notificaciones de alertas por Telegram (opcional).
 * Configurar TELEGRAM_BOT_TOKEN y TELEGRAM_CHAT_ID en .env.
 * Evita repetir la misma patente dentro de NOTIFY_COOLDOWN_MIN minutos.
 */

/**
 * Anti-repetición en memoria: evita repetir la misma clave (patente) dentro de
 * cooldownMs. El mapa guarda el instante del último envío por patente; una entrada
 * cuyo cooldown ya venció es inerte (dejaría enviar igual, esté o no en el mapa),
 * así que se poda sin cambiar el comportamiento. En un sistema LPR las patentes
 * distintas son muchísimas: sin esta poda el mapa crecería sin tope mientras el
 * servidor sigue en pie. Misma estrategia que el centinela y el límite de login.
 */
const MAX_PATENTES = 20000;

/**
 * Escapa los caracteres con significado en el Markdown (legacy) de Telegram.
 * Un motivo, lugar o cámara con `_`, `*`, `` ` `` o `[` rompería el formato y,
 * peor aún, haría que la API de Telegram rechazara el mensaje con HTTP 400
 * ("can't parse entities"): esa alerta —a veces CRÍTICA— se perdería en silencio.
 * Telegram permite anteponer «\» a esos cuatro caracteres en modo Markdown.
 */
function escaparMarkdown(texto) {
  return String(texto == null ? '' : texto).replace(/[_*`[]/g, '\\$&');
}

function crearAntiRepeticion(cooldownMs, max = MAX_PATENTES) {
  const ultimas = new Map(); // clave -> epoch ms del último envío
  /** Quita las entradas cuyo cooldown ya venció (inertes: no cambian el resultado). */
  function podar(ahora = Date.now()) {
    for (const [k, ts] of ultimas) if (ahora - ts >= cooldownMs) ultimas.delete(k);
  }
  /** true si corresponde enviar (y lo registra); false si la clave sigue en cooldown. */
  function registrar(clave, ahora = Date.now()) {
    if (ahora - (ultimas.get(clave) || 0) < cooldownMs) return false;
    ultimas.set(clave, ahora);
    if (ultimas.size > max) podar(ahora); // cota de memoria ante un flujo de muchas patentes
    return true;
  }
  /**
   * Libera la ventana de cooldown de una clave (como si nunca se hubiera registrado).
   * Se usa cuando un envío registrado falla: así una caída transitoria de la red no
   * silencia la alerta durante todo el cooldown, y la próxima lectura vuelve a intentarlo.
   */
  function olvidar(clave) {
    return ultimas.delete(clave);
  }
  return { registrar, olvidar, podar, tamano: () => ultimas.size };
}

function crearNotificador(cfg, log = console) {
  const antirep = crearAntiRepeticion((cfg.notifyCooldownMin || 5) * 60e3);

  async function alerta({ patente, motivo, nivel, camara, ubicacion, timestamp }) {
    if (!cfg.telegramToken || !cfg.telegramChatId) return { enviado: false, razon: 'no configurado' };
    const ahora = Date.now();
    if (!antirep.registrar(patente, ahora)) return { enviado: false, razon: 'cooldown' };

    const hora = new Date(timestamp).toLocaleString('es-CL', { timeZone: cfg.timezone });
    const icono = nivel === 'CRITICA' ? '🚨' : '⚠️';
    const texto = [
      `${icono} *NEXUS-LPR — ${nivel === 'CRITICA' ? 'ALERTA CRÍTICA' : 'PRECAUCIÓN'}*`,
      `Patente: \`${patente}\``,
      `Motivo: ${escaparMarkdown(motivo)}`,
      `Lugar: ${escaparMarkdown(ubicacion)} (${escaparMarkdown(camara)})`,
      `Hora: ${hora}`,
    ].join('\n');

    try {
      const r = await fetch(`https://api.telegram.org/bot${cfg.telegramToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: cfg.telegramChatId, text: texto, parse_mode: 'Markdown' }),
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return { enviado: true };
    } catch (e) {
      // El envío quedó registrado pero falló: liberamos el cooldown para no silenciar
      // una alerta (posiblemente crítica) por una caída transitoria. La próxima lectura
      // de esta patente volverá a intentar enviarla.
      antirep.olvidar(patente);
      log.error(`[NOTIFY] No se pudo enviar alerta Telegram: ${e.message}`);
      return { enviado: false, razon: e.message };
    }
  }

  /** Eventos de seguridad (bloqueos, ingresos desde IP nueva, bitácora alterada) */
  async function seguridad(texto) {
    log.log(`[SEGURIDAD] ${texto.replace(/[*`]/g, '')}`);
    if (!cfg.telegramToken || !cfg.telegramChatId) return;
    try {
      await fetch(`https://api.telegram.org/bot${cfg.telegramToken}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: cfg.telegramChatId, text: `*NEXUS-LPR · Seguridad*\n${texto}`, parse_mode: 'Markdown' }),
        signal: AbortSignal.timeout(8000),
      });
    } catch (e) { log.error(`[NOTIFY] ${e.message}`); }
  }

  /** Aviso libre (módulo aéreo, rescates) */
  async function aviso(texto) {
    log.log(`[AVISO] ${texto.replace(/[*`]/g, '')}`);
    if (!cfg.telegramToken || !cfg.telegramChatId) return;
    try {
      await fetch(`https://api.telegram.org/bot${cfg.telegramToken}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: cfg.telegramChatId, text: texto, parse_mode: 'Markdown', disable_web_page_preview: true }),
        signal: AbortSignal.timeout(8000),
      });
    } catch (e) { log.error(`[NOTIFY] ${e.message}`); }
  }

  return { alerta, seguridad, aviso };
}

module.exports = { crearNotificador, crearAntiRepeticion, escaparMarkdown };
