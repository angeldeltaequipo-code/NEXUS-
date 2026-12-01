fetch('/api/salud').then((r) => r.json()).then((s) => {
  if (!s.demo) return;
  document.getElementById('demo-aviso').classList.remove('hidden');
  document.getElementById('demo-pass').textContent = s.demoPassword;
  document.getElementById('usuario').value = s.demoUsuario;
  document.getElementById('password').value = s.demoPassword;
}).catch(() => {});

document.getElementById('form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const err = document.getElementById('error');
  err.classList.add('hidden');
  try {
    const r = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        usuario: document.getElementById('usuario').value.trim(),
        password: document.getElementById('password').value,
        codigo: document.getElementById('codigo').value.trim() || undefined,
      }),
    });
    const j = await r.json();
    if (j.requiere2fa) {
      const campo = document.getElementById('campo-codigo');
      const primeraVez = campo.classList.contains('hidden');
      campo.classList.remove('hidden');
      document.getElementById('codigo').value = '';
      document.getElementById('codigo').focus();
      if (primeraVez) return;
    }
    if (!r.ok) throw new Error(j.error || 'No se pudo ingresar');
    location.href = '/';
  } catch (e) {
    err.textContent = e.message;
    err.classList.remove('hidden');
  }
});
