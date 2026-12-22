# Informe semanal de crecimiento — NEXUS Security

**Semana:** 22 de diciembre de 2026
**Preparado por:** Agente de crecimiento (automático)
**Estado:** 🟡 BORRADOR — solo investigación. No se contactó a nadie, no se publicó nada, no se gastó dinero. **Todo requiere aprobación de Angel antes de actuar.**

---

## 1. Resumen de la semana

El hallazgo más importante sigue vigente y es muy favorable para NEXUS: el **Gobierno Regional del Maule destinó ~$1.150 millones (FNDR 8% 2026)** para financiar **cámaras de contexto y pórticos lectores de patentes (LPR)** en las **30 comunas de la región**, incluida la provincia de Linares. Además, otras comunas del Maule ya están comprando sistemas LPR por Mercado Público (Constitución, Romeral), lo que confirma que el mercado está activo y define precios de referencia.

**Punto clave de realidad:** para vender a municipios por Mercado Público, NEXUS necesita primero **empresa constituida + inscripción en ChileProveedores**. Esa es la tarea que desbloquea todo lo demás (ver sección 4).

---

## 2. Oportunidades detectadas

### 🟢 A. Fondo FNDR 8% Maule — $1.150 millones para cámaras y lectores de patentes (30 comunas)
- **Qué es:** el GORE Maule financia a los municipios para instalar **pórticos de televigilancia con lectura automática de patentes (LPR)**, cámaras de contexto y el equipamiento para operarlos.
- **Cómo funciona el dinero:** GORE → municipios (cada comuna presenta una iniciativa) → los municipios compran/licitan el equipo. NEXUS **no** postula al fondo; NEXUS se posiciona como **proveedor/software** cuando el municipio compre.
- **Relevancia para Linares:** la provincia de Linares está dentro de las comunas elegibles. Es la antesala de futuras licitaciones municipales de cámaras y LPR en 2026–2027.
- **Acción sugerida (requiere OK de Angel):** confirmar en qué etapa está la iniciativa de la Municipalidad de Linares y preparar ficha técnica + precios de NEXUS para cuando salga a compra.
- **Plazos:** el artículo no publica fechas de postulación ni de compra. **Monitorear.**
- Fuentes: [Linares en Línea (03-09-2026)](https://www.linaresenlinea.cl/2026/09/03/gobierno-del-maule-destinara-1-150-millones-para-reforzar-la-seguridad-municipal-en-las-30-comunas/) · [Publimicro](https://publimicro.cl/gobierno-regional-del-maule-destina-1-150-millones-a-camaras-y-lectores-de-patentes/)

### 🟡 B. Constitución — "Adquisición e Instalación de Pórticos Lectores de Patente"
- **ID Mercado Público:** `2827-101-LE26` · **Comprador:** Municipalidad de Constitución (Maule).
- **Monto:** $51.000.000 CLP · **Financiamiento:** Subsecretaría de Prevención del Delito.
- **Estado:** **CERRADA** (6 oferentes). Aún sin adjudicación visible.
- **Valor para NEXUS:** es un **benchmark de precio** (~$51M por pórticos LPR en una comuna del Maule) y prueba que la Subsecretaría financia estos proyectos. No se puede ofertar (ya cerró), pero sirve para dimensionar la propuesta y vigilar re-licitaciones similares.
- [Ficha en Mercado Público](http://www.mercadopublico.cl/Procurement/Modules/RFB/DetailsAcquisition.aspx?idlicitacion=2827-101-LE26)

### 🟡 C. Romeral — "Instalación de Cámaras Lectoras de Patentes y Mejoramiento de Sala de Monitoreo"
- **ID:** `4920-13-CO26` · **Comprador:** Municipalidad de Romeral (Maule).
- **Monto estimado:** entre 100 y 1.000 UTM · **Estado:** **DESIERTA** (licitación privada declarada desierta).
- **Valor para NEXUS:** las licitaciones desiertas suelen **re-publicarse**. Vale la pena monitorear si Romeral vuelve a licitar con bases abiertas.
- [Ficha en Mercado Público](http://www.mercadopublico.cl/Procurement/Modules/RFB/DetailsAcquisition.aspx?idlicitacion=4920-13-CO26)

### ⚪ D. Municipalidad de Linares — sin licitación de cámaras/LPR abierta esta semana
- No se encontró una licitación o compra ágil **abierta** de cámaras o LPR de la Municipalidad de Linares en esta revisión.
- Recordatorio del contexto: el alcalde anunció un proyecto de seguridad similar (lo tratamos como competencia a superar).
- Página a vigilar semanalmente: [Licitaciones I. Municipalidad de Linares](https://www.todolicitaciones.cl/organismo/86545/i-municipalidad-de-linares)

---

## 3. Novedades regulatorias

### Ley 21.719 — Protección de Datos Personales (YA VIGENTE)
- **Entró en plena vigencia el 1 de diciembre de 2026.** Una patente asociable a una persona es dato personal, por lo que **todo sistema LPR queda regulado**.
- Crea la **Agencia de Protección de Datos Personales** (fiscaliza y sanciona). Multas de hasta **20.000 UTM** para infracciones muy graves.
- **Ventaja competitiva de NEXUS:** el sistema ya cumple por diseño (minimización, purga automática, auditoría encadenada, portal de transparencia, sin video continuo ni rostros). Esto es un **argumento de venta fuerte** frente a competidores y frente a la exigencia que hoy recae sobre los municipios como responsables del tratamiento.
- Fuentes: [Guía 21719.cl](https://21719.cl/) · [Guía implementación Administración del Estado (digital.gob.cl)](https://wikiguias.digital.gob.cl/datos-personales/guia-practica-implementacion-nueva-ley-datos-personales)

### Ley 21.659 — Seguridad Privada
- Regula a las empresas de seguridad privada; fiscaliza la **Subsecretaría de Prevención del Delito** vía el **Registro de Seguridad Privada**.
- **Impacto hoy:** la **venta e instalación de cámaras/LPR** se trata principalmente como provisión de tecnología, no como servicio de guardias, por lo que el núcleo actual de NEXUS queda mayormente fuera del régimen de guardias.
- **A tener presente para el futuro:** si NEXUS ofrece **servicios de monitoreo o guardias** (ambición declarada), probablemente deberá inscribirse y cumplir esta ley. Conviene revisar el reglamento con un abogado antes de vender ese tipo de servicio.
- Fuente: [Ley 21.659 — BCN/LeyChile](https://www.bcn.cl/leychile/Navegar/imprimir?idNorma=1202067)

> Nota: esto no es asesoría legal. Validar con un abogado antes de operar en espacio público o con terceros.

---

## 4. Lo que desbloquea las ventas públicas (preparación prioritaria)

Para poder **ofertar en Mercado Público** cuando salgan las compras del fondo FNDR, NEXUS necesita, en orden:
1. **Empresa constituida** (SpA) — tarea que solo Angel puede hacer.
2. **Inscripción en ChileProveedores** (y, según la licitación, estado hábil).
3. **Ficha técnica + lista de precios de NEXUS** lista para adjuntar (esto sí lo puede dejar preparado el agente).
4. **Propuesta/one-pager municipal** lista para enviar (ver sección 5 y archivo adjunto).

---

## 5. Borrador de propuesta para la Municipalidad de Linares

Se preparó/actualizó un borrador de propuesta de una página enfocado en un **piloto de bajo costo con una cámara de calidad**. Está en el archivo adjunto:

➡️ `docs/crecimiento/PROPUESTA_LINARES_PILOTO.md`

**Requiere revisión y aprobación de Angel antes de usarlo o enviarlo a cualquier persona.**

---

## 6. Recordatorio de alcance

Este informe es **solo investigación y borradores**. El agente **no** contactó a ningún municipio ni persona, **no** publicó nada, **no** envió correos y **no** gastó dinero. Cualquier acción (ofertar, contactar, constituir la empresa, pagar) queda a decisión de **Angel**.
