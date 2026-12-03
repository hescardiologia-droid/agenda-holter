/* Agenda de monitoreo Holter — consulta externa de Cardiología.
   Agendar citas y revisar la agenda. Los datos de pacientes se piden al servidor en cada sesión y viven
   solo en memoria: no se guardan en el dispositivo. Lo único que se recuerda es la sesión (12 horas). */
(function () {
  'use strict';

  const CFG = window.APP_CONFIG || {};
  const $app = document.getElementById('app');
  const $capas = document.getElementById('capas');
  const LLAVE_TOKEN = 'cardio_holter_sesion';
  const OTRO = 'Otro';               // opción de la lista de lugares
  const PREFIJO_OTRO = 'Otro: ';     // así se guarda un lugar escrito a mano
  const CITA_ABIERTA = 'Cita abierta';
  const CANCELADA = 'CANCELADA';
  const ROLES = [['agenda', 'Agenda (agenda y modifica citas)'], ['consulta', 'Solo consulta'], ['admin', 'Administrador']];
  const NOMBRE_ROL = { admin: 'Administrador', agenda: 'Agenda', consulta: 'Solo consulta' };
  const NOMBRES_DIA = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
  const DIA_CORTO = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
  const CAB_CALENDARIO = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const MES_CORTO = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const MOTIVOS_DIA = ['Asueto', 'Vacaciones', 'Mantenimiento del equipo', 'Capacitación', 'Jornada de Holter'];
  const COLUMNAS_CSV = ['fecha', 'cupo', 'expediente', 'nombre', 'edad', 'telefono', 'medico', 'lugar', 'proxima_cita', 'observaciones'];

  const S = {
    token: '', usuario: null, hoy: '', config: null, lugares: [], motivos: [], citas: new Map(), porFecha: new Map(), canceladas: new Map(),
    sincronizado: '', cargando: false, errorCarga: '', usuarios: null, busqueda: '', resaltar: '', form: null, importacion: null, verPasados: false
  };

  /* ============================== utilidades ============================== */
  function h(tag, attrs) {
    const el = document.createElement(tag);
    const a = attrs || {};
    Object.keys(a).forEach(function (k) {
      const v = a[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') el.className = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    });
    for (let i = 2; i < arguments.length; i++) agregar(el, arguments[i]);
    return el;
  }
  function agregar(el, hijo) {
    if (hijo === null || hijo === undefined || hijo === false) return;
    if (Array.isArray(hijo)) hijo.forEach(function (x) { agregar(el, x); });
    else el.appendChild(hijo.nodeType ? hijo : document.createTextNode(String(hijo)));
  }
  function selector(opciones, valor, attrs) {
    const s = h('select', attrs);
    opciones.forEach(function (o) { s.appendChild(h('option', { value: o[0], selected: String(o[0]) === String(valor) }, o[1])); });
    return s;
  }
  function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
  function partes(iso) { const p = String(iso || '').slice(0, 10).split('-'); return [Number(p[0]), Number(p[1]), Number(p[2])]; }
  function esFecha(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return false;
    const p = partes(iso); const d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    return d.getUTCFullYear() === p[0] && d.getUTCMonth() === p[1] - 1 && d.getUTCDate() === p[2];
  }
  /** 1 = lunes … 7 = domingo */
  function diaSemana(iso) { const p = partes(iso); const d = new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay(); return d === 0 ? 7 : d; }
  function fechaLarga(iso) { const p = partes(iso); return NOMBRES_DIA[diaSemana(iso) - 1] + ' ' + p[2] + ' de ' + MESES[p[1] - 1] + ' de ' + p[0]; }
  function fechaMedia(iso) { const p = partes(iso); return DIA_CORTO[diaSemana(iso) - 1] + ' ' + p[2] + ' ' + MES_CORTO[p[1] - 1] + (p[0] !== partes(hoy())[0] ? ' ' + p[0] : ''); }
  function fechaCorta(iso) { const p = String(iso || '').slice(0, 10).split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : ''; }
  function mayuscula(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
  function sumarDias(iso, n) { const p = partes(iso); return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10); }
  function diasEntre(a, b) { const x = partes(a), y = partes(b); return Math.round((Date.UTC(y[0], y[1] - 1, y[2]) - Date.UTC(x[0], x[1] - 1, x[2])) / 86400000); }
  function sumarMeses(ym, n) { const p = ym.split('-').map(Number); const d = new Date(Date.UTC(p[0], p[1] - 1 + n, 1)); return d.toISOString().slice(0, 7); }
  function nombreMes(ym) { const p = ym.split('-').map(Number); return MESES[p[1] - 1] + ' de ' + p[0]; }
  function plural(n, uno, varios) { return n + ' ' + (n === 1 ? uno : varios); }
  function hoyLocal() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function hoy() { return S.hoy || hoyLocal(); }
  function guardarToken(t) { try { if (t) localStorage.setItem(LLAVE_TOKEN, t); else localStorage.removeItem(LLAVE_TOKEN); } catch (e) { /* sin almacenamiento */ } }
  function leerToken() { try { return localStorage.getItem(LLAVE_TOKEN) || ''; } catch (e) { return ''; } }
  function esAdmin() { return !!S.usuario && S.usuario.rol === 'admin'; }
  function puedeAgendar() { return !!S.usuario && (S.usuario.rol === 'admin' || S.usuario.rol === 'agenda'); }
  function lugarCorto(x) { return String(x || '').replace(/^H\.N\.\s*/, 'H.N. ').replace(/^Otro: /, ''); }
  function textoProxima(p) { return p === CITA_ABIERTA ? 'Cita abierta' : esFecha(p) ? fechaMedia(p) : (p || ''); }

  async function api(action, datos) {
    if (!CFG.API_URL || /PEGAR_AQUI/.test(CFG.API_URL)) {
      const e0 = new Error('La app aún no está conectada. Falta pegar la dirección de la API en el archivo config.js.');
      e0.code = 'CONFIG';
      throw e0;
    }
    let j;
    try {
      const res = await fetch(CFG.API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ action: action, token: S.token }, datos || {})) });
      j = await res.json();
    } catch (e) {
      const e1 = new Error('No hay conexión con el servidor. Revise su internet e intente de nuevo.');
      e1.code = 'RED';
      throw e1;
    }
    if (!j.ok) {
      const e2 = new Error(j.error || 'Ocurrió un error.');
      e2.code = j.code;
      e2.datos = j.datos;
      if (j.code === 'SESION' && S.token) { cerrarSesion(j.error); }
      if (j.code === 'CAMBIAR_CLAVE' && S.usuario) { S.usuario.debe_cambiar = true; pintar(); }
      throw e2;
    }
    return j.data;
  }

  /* ============================== avisos y modales ============================== */
  let tostadaActual = null;
  function tostada(texto, opciones) {
    const o = opciones || {};
    if (tostadaActual) tostadaActual.remove();
    const t = h('div', { class: 'tostada' + (o.error ? ' error' : ''), role: 'status' }, h('span', null, texto),
      o.accion ? h('button', { onclick: function () { t.remove(); o.accion.fn(); } }, o.accion.texto) : null);
    document.body.appendChild(t);
    tostadaActual = t;
    setTimeout(function () { t.remove(); }, o.accion ? 9000 : 4500);
  }
  function modalesAbiertos() { return $capas.children.length > 0; }
  function abrirModal(contenido, opciones) {
    const o = opciones || {};
    const velo = h('div', { class: 'velo', role: 'dialog', 'aria-modal': 'true' });
    let cerrado = false;
    const cerrar = function () {
      if (cerrado) return;
      cerrado = true;
      velo.remove(); document.removeEventListener('keydown', tecla);
      if (!modalesAbiertos()) document.body.style.overflow = '';
      if (o.alCerrar) o.alCerrar();
    };
    const tecla = function (ev) { if (ev.key === 'Escape' && $capas.lastChild === velo) cerrar(); };
    velo.addEventListener('mousedown', function (ev) { if (ev.target === velo) cerrar(); });
    document.addEventListener('keydown', tecla);
    velo.appendChild(typeof contenido === 'function' ? contenido(cerrar) : contenido);
    $capas.appendChild(velo);
    document.body.style.overflow = 'hidden';
    const foco = velo.querySelector('[data-foco]') || velo.querySelector('button, input, select');
    if (foco) foco.focus({ preventScroll: true });
    return cerrar;
  }
  function modalChico(titulo, cuerpo) {
    return abrirModal(function (cerrar) {
      return h('div', { class: 'modal chico' },
        h('div', { class: 'modal-cab' }, h('h2', { style: 'margin:0' }, titulo), h('button', { class: 'btn chico x', onclick: cerrar, 'aria-label': 'Cerrar' }, '✕')),
        h('div', { class: 'modal-cuerpo' }, cuerpo(cerrar)));
    });
  }
  /** Pregunta con dos botones. Devuelve una promesa con true (confirmar) o false. */
  function preguntar(titulo, texto, siTexto, noTexto, claseSi) {
    return new Promise(function (resolver) {
      let respondido = false;
      const fin = function (v, cerrar) { if (respondido) return; respondido = true; cerrar(); resolver(v); };
      abrirModal(function (cerrar) {
        return h('div', { class: 'modal chico' },
          h('div', { class: 'modal-cab' }, h('h2', { style: 'margin:0' }, titulo)),
          h('div', { class: 'modal-cuerpo' }, (Array.isArray(texto) ? texto : [texto]).map(function (x) { return h('p', { style: 'margin:0 0 10px' }, x); }),
            h('div', { style: 'display:grid;gap:10px;margin-top:16px' },
              h('button', { class: 'btn ' + (claseSi || 'primario'), id: 'preg-si', onclick: function () { fin(true, cerrar); } }, siTexto),
              h('button', { class: 'btn', id: 'preg-no', 'data-foco': true, onclick: function () { fin(false, cerrar); } }, noTexto))));
      }, { alCerrar: function () { if (!respondido) { respondido = true; resolver(false); } } });
    });
  }
  function cajaError() { return h('div', { role: 'alert' }); }
  function mostrarError(caja, e) { caja.textContent = ''; caja.appendChild(h('div', { class: 'aviso error' }, e.message || String(e))); }
  async function conBoton(btn, fn) {
    const texto = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Un momento…';
    try { return await fn(); } finally { btn.disabled = false; btn.textContent = texto; }
  }
  async function copiar(texto, mensaje) {
    try {
      await navigator.clipboard.writeText(texto);
    } catch (e) {
      const t = h('textarea', { style: 'position:fixed;opacity:0' });
      t.value = texto;
      document.body.appendChild(t);
      t.select();
      try { document.execCommand('copy'); } catch (e2) { /* sin portapapeles */ }
      t.remove();
    }
    tostada(mensaje || 'Copiado.');
  }

  /* ============================== sesión ============================== */
  function cerrarSesion(mensaje) {
    S.token = '';
    S.usuario = null;
    S.citas = new Map();
    S.porFecha = new Map();
    S.canceladas = new Map();
    S.usuarios = S.form = S.importacion = S.config = null;
    S.sincronizado = '';
    S.busqueda = '';
    guardarToken('');
    $capas.textContent = '';
    document.body.style.overflow = '';
    pintarAcceso(mensaje);
  }

  function pintarAcceso(mensaje) {
    $app.textContent = '';
    const err = cajaError();
    const usuario = h('input', { id: 'in-usuario', type: 'text', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false' });
    const clave = h('input', { id: 'in-clave', type: 'password', autocomplete: 'current-password' });
    const btn = h('button', { class: 'btn primario ancho', type: 'submit' }, 'Ingresar');
    $app.appendChild(h('div', { class: 'acceso' }, h('form', { class: 'caja', onsubmit: async function (ev) {
      ev.preventDefault();
      err.textContent = '';
      try {
        const r = await conBoton(btn, function () { return api('login', { usuario: usuario.value, clave: clave.value }); });
        await entrar(r);
      } catch (e) { mostrarError(err, e); }
    } },
      h('img', { src: 'icons/icon-192.png', alt: '' }),
      h('h1', null, 'Agenda de Holter'),
      h('p', { class: 'sub' }, 'Servicio de Cardiología · consulta externa'),
      mensaje ? h('div', { class: 'aviso alerta' }, mensaje) : null,
      h('div', { class: 'campo' }, h('label', { for: 'in-usuario' }, 'Usuario'), usuario),
      h('div', { class: 'campo' }, h('label', { for: 'in-clave' }, 'Contraseña'), clave),
      err, btn,
      h('p', { style: 'color:#51606f;font-size:12.5px;text-align:center;margin:14px 0 0' }, 'Acceso exclusivo del personal autorizado. Toda acción queda registrada.'))));
    usuario.focus();
  }

  function formularioClave(alTerminar, obligado) {
    const err = cajaError();
    const actual = h('input', { id: 'cl-actual', type: 'password', autocomplete: 'current-password' });
    const nueva = h('input', { id: 'cl-nueva', type: 'password', autocomplete: 'new-password' });
    const repite = h('input', { id: 'cl-repite', type: 'password', autocomplete: 'new-password' });
    const btn = h('button', { class: 'btn primario ancho', type: 'submit' }, 'Guardar contraseña');
    return h('form', { onsubmit: async function (ev) {
      ev.preventDefault();
      err.textContent = '';
      if (nueva.value !== repite.value) { mostrarError(err, new Error('Las contraseñas nuevas no coinciden.')); return; }
      try {
        await conBoton(btn, function () { return api('clave.cambiar', { actual: actual.value, nueva: nueva.value }); });
        S.usuario.debe_cambiar = false;
        tostada('Contraseña actualizada.');
        alTerminar();
      } catch (e) { mostrarError(err, e); }
    } },
      obligado ? h('div', { class: 'aviso info' }, 'Por seguridad, debe crear su propia contraseña antes de continuar.') : null,
      h('div', { class: 'campo' }, h('label', { for: 'cl-actual' }, obligado ? 'Contraseña temporal' : 'Contraseña actual'), actual),
      h('div', { class: 'campo' }, h('label', { for: 'cl-nueva' }, 'Contraseña nueva (mínimo 8 caracteres)'), nueva),
      h('div', { class: 'campo' }, h('label', { for: 'cl-repite' }, 'Repita la contraseña nueva'), repite),
      err, btn);
  }

  function menuCuenta() {
    modalChico(S.usuario.nombre, function (cerrar) {
      return [h('p', { style: 'margin:0 0 14px;color:#51606f' }, 'Usuario: ' + S.usuario.usuario + ' · ' + (NOMBRE_ROL[S.usuario.rol] || '')),
        h('div', { style: 'display:grid;gap:10px' },
          h('button', { class: 'btn', onclick: function () { cerrar(); modalChico('Cambiar contraseña', function (c2) { return formularioClave(c2, false); }); } }, 'Cambiar contraseña'),
          h('button', { class: 'btn peligro', id: 'btn-salir', onclick: function () {
            if (S.form && S.form.sucio && !S.form.enviado && !confirm('Hay una cita sin guardar. ¿Cerrar sesión de todos modos?')) return;
            cerrarSesion('Sesión cerrada.');
          } }, 'Cerrar sesión'))];
    });
  }

  /* ============================== datos ============================== */
  function aObjeto(cols, arr) {
    const o = {};
    cols.forEach(function (c, i) { o[c] = arr[i] === undefined ? '' : String(arr[i]); });
    return o;
  }
  /** Índices por fecha: citas vigentes en su orden de llegada y canceladas. */
  function indexar() {
    const por = new Map(), can = new Map();
    S.citas.forEach(function (c) {
      const m = c.estado === CANCELADA ? can : por;
      if (!m.has(c.fecha)) m.set(c.fecha, []);
      m.get(c.fecha).push(c);
    });
    por.forEach(function (l) { l.sort(function (a, b) { return Number(a.cupo) - Number(b.cupo) || (a.creado < b.creado ? -1 : 1); }); });
    S.porFecha = por;
    S.canceladas = can;
  }
  function integrar(c) { S.citas.set(c.id, c); indexar(); }
  function aplicarCitas(r) {
    const m = new Map();
    r.filas.forEach(function (arr) { const o = aObjeto(r.columnas, arr); m.set(o.id, o); });
    S.citas = m;
    indexar();
    S.hoy = r.fecha || S.hoy;
    S.sincronizado = r.hora;
    S.errorCarga = '';
  }
  /** Paquete de inicio: usuario, configuración y la agenda completa (todo en una sola respuesta). */
  function aplicarInicio(r) {
    S.usuario = r.usuario;
    S.hoy = r.fecha;
    S.config = r.config;
    S.lugares = r.lugares || [];
    S.motivos = r.motivos_cancelacion || [];
    if (r.citas) aplicarCitas(r.citas);
  }
  function escribiendo() {
    const a = document.activeElement;
    return a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && $app.contains(a);
  }
  async function sincronizar(silencioso) {
    if (S.cargando) return;
    S.cargando = true;
    if (!silencioso) pintar();
    try {
      aplicarCitas(await api('citas.listar'));
    } catch (e) {
      if (e.code !== 'SESION') S.errorCarga = e.message;
    }
    S.cargando = false;
    const enForm = S.form && !S.form.resultado && (ruta()[0] === 'agendar' || ruta()[0] === 'editar');
    if (S.token && !(silencioso && (modalesAbiertos() || escribiendo() || (enForm && S.form.sucio)))) pintar();
  }
  /** Abre la app con un solo viaje al servidor: "inicio" ya trae la agenda. */
  async function iniciar() {
    let r;
    try {
      r = await api('inicio');
    } catch (e) {
      if (e.code !== 'SESION') pintarAcceso(e.message);
      return;
    }
    aplicarInicio(r);
    pintar();
    if (!r.citas && !S.usuario.debe_cambiar) await sincronizar();   // servidor anterior a la versión 1.1
  }
  /** Después de ingresar o de entrar desde SIC: la respuesta ya trae la agenda, no hace falta otra llamada. */
  function entrar(r) {
    S.token = r.token;
    S.usuario = r.usuario;
    guardarToken(r.token);
    if (r.inicio) { aplicarInicio(r.inicio); pintar(); return Promise.resolve(); }
    if (r.usuario.debe_cambiar) { pintar(); return Promise.resolve(); }
    return iniciar();
  }

  /* ============================== agenda: cupos y días ============================== */
  function cuposDia(fecha) {
    const c = S.config;
    if (!c) return { cupos: 0, especial: false, motivo: '' };
    const e = c.especiales.filter(function (x) { return x.fecha === fecha; })[0];
    if (e) return { cupos: Number(e.cupos), especial: true, motivo: e.motivo };
    return { cupos: Number(c.semana[diaSemana(fecha)] || 0), especial: false, motivo: '' };
  }
  /** Citas vigentes de un día, en el orden en que se agendaron. */
  function citasDia(fecha) { return S.porFecha.get(fecha) || []; }
  /** El cupo que se muestra es el lugar de la cita en la lista de su día (1, 2, 3…), por orden de llegada. */
  function posicion(c) { const i = citasDia(c.fecha).indexOf(c); return i >= 0 ? i + 1 : 0; }
  /** Resumen de un día. clase: libre | pocos | lleno | cerrado | nolaborable | sobre */
  function resumenDia(fecha) {
    const d = cuposDia(fecha);
    const citas = citasDia(fecha);
    const libres = Math.max(0, d.cupos - citas.length);
    const exceso = citas.slice(d.cupos);          // las últimas en llegar, si el día quedó con menos cupos
    let clase;
    if (exceso.length) clase = 'sobre';
    else if (d.cupos === 0) clase = d.especial ? 'cerrado' : 'nolaborable';
    else if (!libres) clase = 'lleno';
    else if (libres === 1) clase = 'pocos';
    else clase = 'libre';
    return { fecha: fecha, cupos: d.cupos, especial: d.especial, motivo: d.motivo, citas: citas, ocupadas: citas.length, libres: libres, exceso: exceso, clase: clase };
  }
  function esDiaDeAgenda(fecha) { return cuposDia(fecha).cupos > 0 || citasDia(fecha).length > 0; }
  /** Próximos días (desde "desde", inclusive) con al menos un cupo libre. */
  function proximosConCupo(desde, cuantos) {
    const out = [];
    for (let k = 0; k < 400 && out.length < cuantos; k++) {
      const r = resumenDia(sumarDias(desde, k));
      if (r.libres) out.push(r);
    }
    return out;
  }
  /** Días desde hoy con citas que ya no caben: el día quedó sin atención o con menos cupos. */
  function diasPorRevisar() {
    const out = [];
    S.porFecha.forEach(function (lista, fecha) {
      if (fecha < hoy()) return;
      const r = resumenDia(fecha);
      if (r.exceso.length) out.push(r);
    });
    return out.sort(function (a, b) { return a.fecha < b.fecha ? -1 : 1; });
  }
  /** ¿Entre dos fechas (sin incluirlas) solo hay días que normalmente no tienen cupos? */
  function soloDiasSinCupoEntre(a, b) {
    if (diasEntre(a, b) > 14) return false;
    for (let f = sumarDias(a, 1); f < b; f = sumarDias(f, 1)) if (Number(S.config.semana[diaSemana(f)] || 0) > 0) return false;
    return true;
  }
  /** Agrupa fechas especiales seguidas (mismo motivo y cupos) en rangos "desde – hasta". */
  function agruparEspeciales(lista) {
    const out = [];
    lista.forEach(function (e) {
      const g = out[out.length - 1];
      if (g && g.cupos === Number(e.cupos) && g.motivo === e.motivo && soloDiasSinCupoEntre(g.hasta, e.fecha)) { g.fechas.push(e.fecha); g.hasta = e.fecha; }
      else out.push({ desde: e.fecha, hasta: e.fecha, cupos: Number(e.cupos), motivo: e.motivo, fechas: [e.fecha] });
    });
    return out;
  }
  function textoRango(desde, hasta) {
    if (desde === hasta) return mayuscula(fechaMedia(desde));
    return mayuscula(fechaMedia(desde)) + ' – ' + fechaMedia(hasta);
  }
  function textoCita(c) {
    return 'Cita para monitoreo Holter\n' + mayuscula(fechaLarga(c.fecha)) + '\nPaciente: ' + c.nombre +
      (c.expediente ? ' (expediente ' + c.expediente + ')' : '') + '\nServicio de Cardiología · consulta externa';
  }

  /* ============================== marco general ============================== */
  function barra(titulo, sub, volver) {
    return h('header', { class: 'barra' }, h('div', { class: 'barra-int' },
      volver ? h('a', { class: 'btn-barra', href: volver }, '‹ ' + (volver === '#/' ? 'Inicio' : 'Volver')) : h('img', { class: 'logo', src: 'icons/icon-192.png', alt: '' }),
      h('h1', null, titulo, sub ? h('small', null, sub) : null),
      h('button', { class: 'btn-barra no-imprimir', title: 'Actualizar datos', onclick: function () { S.usuarios = null; sincronizar(); } }, '↻',
        h('span', { class: 'txt' }, S.cargando ? ' Actualizando…' : ' Actualizar')),
      h('button', { class: 'btn-barra no-imprimir', id: 'btn-cuenta', onclick: menuCuenta, 'aria-label': 'Mi cuenta' }, S.usuario ? S.usuario.usuario : '')));
  }
  function ruta() { return location.hash.replace(/^#\/?/, '').split('/'); }

  function pintar() {
    if (!S.token || !S.usuario) { pintarAcceso(); return; }
    const y = window.scrollY;
    const activo = document.activeElement && $app.contains(document.activeElement) ? document.activeElement : null;
    const foco = activo && activo.id ? { id: activo.id, pos: activo.tagName === 'INPUT' && /^(text|search)$/.test(activo.type) ? activo.selectionStart : null } : null;
    $app.textContent = '';
    if (S.usuario.debe_cambiar) {
      $app.appendChild(h('div', { class: 'acceso' }, h('div', { class: 'caja' }, h('h1', { style: 'margin-bottom:14px' }, 'Cree su contraseña'),
        formularioClave(function () { iniciar(); }, true))));
      return;
    }
    const r = ruta();
    const main = h('main', { class: 'contenido' });
    let titulo = 'Agenda de Holter', sub = mayuscula(fechaLarga(hoy())), volver = '#/';
    if (S.errorCarga) main.appendChild(h('div', { class: 'aviso error', role: 'alert' }, S.errorCarga));
    if (!S.sincronizado && !S.errorCarga) {
      main.appendChild(h('div', { class: 'vacio' }, h('div', { class: 'giro' }), h('p', null, 'Cargando la agenda…')));
    } else if (r[0] === 'agenda') {
      const mes = /^\d{4}-\d{2}$/.test(r[1] || '') ? r[1] : hoy().slice(0, 7);
      titulo = 'Agenda'; sub = mayuscula(nombreMes(mes)); vistaAgenda(main, mes);
    } else if (r[0] === 'dia' && esFecha(r[1])) {
      titulo = 'Agenda del día'; sub = mayuscula(fechaLarga(r[1])); volver = '#/agenda/' + r[1].slice(0, 7); vistaDia(main, r[1]);
    } else if ((r[0] === 'agendar' && puedeAgendar()) || (r[0] === 'editar' && puedeAgendar())) {
      titulo = r[0] === 'agendar' ? 'Agendar cita' : 'Modificar cita'; sub = 'Monitoreo Holter'; main.classList.add('angosto');
      volver = r[0] === 'editar' && S.citas.get(r[1]) ? '#/dia/' + S.citas.get(r[1]).fecha : '#/';
      vistaFormulario(main, r);
    } else if (r[0] === 'buscar') {
      titulo = 'Buscar paciente'; sub = 'Por expediente o nombre'; main.classList.add('angosto'); vistaBuscar(main);
    } else if (r[0] === 'admin' && esAdmin()) {
      titulo = 'Administración'; sub = 'Usuarios, días y cupos de atención'; vistaAdmin(main);
    } else { volver = ''; vistaInicio(main); }
    $app.appendChild(barra(titulo, sub, volver));
    $app.appendChild(main);
    window.scrollTo(0, y);
    if (foco) {
      const el = document.getElementById(foco.id);
      if (el) { el.focus({ preventScroll: true }); if (foco.pos !== null) { try { el.setSelectionRange(foco.pos, foco.pos); } catch (e) { /* no aplica */ } } }
    }
  }

  /* ============================== inicio ============================== */
  function vistaInicio(main) {
    const ahora = new Date().getHours();
    const saludo = ahora < 12 ? 'Buenos días' : ahora < 18 ? 'Buenas tardes' : 'Buenas noches';
    const primerLibre = proximosConCupo(hoy(), 1)[0];
    const buscar = h('input', { id: 'in-buscar-inicio', type: 'search', placeholder: 'Expediente o nombre', autocomplete: 'off', 'aria-label': 'Buscar paciente por expediente o nombre' });
    const revisar = puedeAgendar() ? diasPorRevisar() : [];
    // Próximos días de atención: solo los que quedan de la semana actual (hasta el domingo).
    const domingo = sumarDias(hoy(), 7 - diaSemana(hoy()));
    const semana = [];
    for (let f = sumarDias(hoy(), 1); f <= domingo; f = sumarDias(f, 1)) if (esDiaDeAgenda(f) || cuposDia(f).especial) semana.push(resumenDia(f));
    const siguiente = semana.length ? null : (function () { for (let k = 1; k < 60; k++) { const f = sumarDias(domingo, k); if (esDiaDeAgenda(f)) return resumenDia(f); } return null; })();

    agregar(main, [
      h('div', { class: 'saludo' }, h('h2', null, saludo + ', ' + String(S.usuario.nombre || '').split(' ').slice(0, 2).join(' ')), h('span', null, mayuscula(fechaLarga(hoy())))),
      revisar.length ? h('div', { class: 'aviso alerta', id: 'aviso-revisar' }, h('strong', null, plural(revisar.reduce(function (a, r) { return a + r.exceso.length; }, 0), 'cita necesita', 'citas necesitan') + ' otra fecha'),
        'Están en días que quedaron sin atención o con menos cupos: ',
        revisar.map(function (r, i) { return [i ? ', ' : '', h('a', { href: '#/dia/' + r.fecha }, fechaMedia(r.fecha) + (r.motivo ? ' (' + r.motivo + ')' : ''))]; }), '.') : null,
      h('div', { class: 'accesos' },
        puedeAgendar() ? h('a', { class: 'btn primario grande', href: '#/agendar', id: 'mod-agendar' }, '+ Agendar cita') : null,
        h('a', { class: 'btn grande', href: '#/agenda/' + hoy().slice(0, 7), id: 'mod-agenda' }, 'Agenda del mes'),
        esAdmin() ? h('a', { class: 'btn grande', href: '#/admin', id: 'mod-admin' }, 'Administración') : null,
        h('form', { class: 'buscador', role: 'search', onsubmit: function (ev) { ev.preventDefault(); S.busqueda = buscar.value; location.hash = '#/buscar'; } },
          buscar, h('button', { class: 'btn oscuro', type: 'submit' }, 'Buscar'))),
      puedeAgendar() ? h('p', { class: 'tenue', id: 'primer-libre', style: 'margin:-4px 2px 4px' }, primerLibre
        ? ['Primer cupo libre: ', h('a', { href: '#/agendar/' + primerLibre.fecha }, fechaLarga(primerLibre.fecha)), ' (' + plural(primerLibre.libres, 'cupo libre', 'cupos libres') + ').']
        : 'No hay cupos libres en el próximo año.') : null,
      h('div', { class: 'titulo-seccion' }, h('h2', null, 'Agenda de hoy'), h('span', { class: 'tenue' }, mayuscula(fechaLarga(hoy()))),
        citasDia(hoy()).length ? h('a', { class: 'btn chico', href: '#/dia/' + hoy() }, 'Imprimir o ver el día') : null),
      agendaDelDia(hoy(), true),
      h('h3', { class: 'seccion-t' }, 'Próximos días de atención de esta semana'),
      semana.length ? listaProximos(semana)
        : h('div', { class: 'panel vacio-panel', id: 'semana-vacia' }, 'No quedan días de atención esta semana.',
          siguiente ? [' El próximo es el ', h('a', { href: '#/dia/' + siguiente.fecha }, fechaLarga(siguiente.fecha)), ' (' + textoOcupacion(siguiente).toLowerCase() + ').'] : null)
    ]);
  }
  function barraOcupacion(r) {
    const total = Math.max(r.cupos, r.ocupadas, 1);
    return h('span', { class: 'pista ' + r.clase, 'aria-hidden': 'true' }, h('span', { class: 'relleno', style: 'width:' + Math.round(100 * r.ocupadas / total) + '%' }));
  }
  function textoOcupacion(r) {
    if (r.clase === 'cerrado') return 'Sin atención' + (r.motivo ? ': ' + r.motivo : '');
    if (r.clase === 'nolaborable') return 'Sin cupos';
    if (r.clase === 'sobre') return plural(r.exceso.length, 'cita', 'citas') + ' por reagendar';
    if (r.clase === 'lleno') return 'Lleno (' + r.ocupadas + ' de ' + r.cupos + ')';
    return plural(r.ocupadas, 'ocupado', 'ocupados') + ' · ' + plural(r.libres, 'libre', 'libres');
  }
  function listaProximos(dias) {
    return h('div', { class: 'dias-prox' }, dias.map(function (r) {
      return h('a', { class: 'dia-prox ' + r.clase, href: '#/dia/' + r.fecha }, h('span', { class: 'f' }, mayuscula(fechaMedia(r.fecha))), barraOcupacion(r),
        h('span', { class: 't' }, textoOcupacion(r)));
    }));
  }
  function leyenda() {
    return h('div', { class: 'leyenda' }, [['libre', 'Con cupos'], ['pocos', 'Queda 1'], ['lleno', 'Lleno'], ['cerrado', 'Sin atención'], ['sobre', 'Por reagendar']].map(function (x) {
      return h('span', null, h('i', { class: 'punto ' + x[0] }), x[1]);
    }));
  }

  /* ============================== calendario ============================== */
  /**
   * Rejilla de un mes (domingo primero, como la agenda en Excel): cada día muestra cupos ocupados y disponibles.
   * op.elegir(fecha) la usa el formulario para elegir la fecha; sin él, cada día lleva a su parte de la lista del mes.
   */
  function rejillaMes(mes, op) {
    const o = op || {};
    const primero = mes + '-01';
    const ultimo = sumarDias(sumarMeses(mes, 1) + '-01', -1);
    const celdas = [];
    for (let i = 0; i < diaSemana(primero) % 7; i++) celdas.push(h('span', { class: 'cal-dia vacio-dia', 'aria-hidden': 'true' }));
    for (let f = primero; f <= ultimo; f = sumarDias(f, 1)) {
      const r = resumenDia(f);
      const pasado = f < hoy();
      let contenido;
      if (pasado) contenido = r.ocupadas ? h('span', { class: 'mot' }, plural(r.ocupadas, 'cita', 'citas')) : r.clase === 'cerrado' ? h('span', { class: 'mot' }, r.motivo || 'Sin atención') : null;
      else if (r.clase === 'nolaborable') contenido = null;
      else if (r.clase === 'cerrado') contenido = h('span', { class: 'mot' }, r.motivo || 'Sin atención');
      else contenido = [h('span', { class: 'ocup' }, r.ocupadas + '/' + r.cupos),
        h('span', { class: 'mot' }, r.clase === 'sobre' ? 'Reagendar' : r.clase === 'lleno' ? 'Lleno' : plural(r.libres, 'libre', 'libres')), barraOcupacion(r)];
      const etiqueta = fechaLarga(f) + ': ' + (pasado ? plural(r.ocupadas, 'cita', 'citas') : textoOcupacion(r));
      const clase = 'cal-dia ' + (pasado ? (r.cupos || r.ocupadas ? 'pasado' : 'nolaborable pasado') : r.clase) + (f === hoy() ? ' hoy' : '');
      const numero = h('span', { class: 'num' }, partes(f)[2], f === hoy() ? h('span', { class: 'marca-hoy' }, 'hoy') : null);
      if (o.elegir) {
        const permitido = o.permitido(f, r);
        celdas.push(h('button', { type: 'button', class: clase + (f === o.elegida ? ' elegido' : '') + (permitido ? '' : ' bloqueado'), disabled: !permitido,
          'aria-pressed': String(f === o.elegida), 'aria-label': etiqueta, title: etiqueta, 'data-fecha': f, onclick: function () { o.elegir(f); } }, numero, contenido));
      } else {
        celdas.push(h('a', { class: clase, href: '#/dia/' + f, 'aria-label': etiqueta, title: etiqueta, 'data-fecha': f, onclick: function (ev) {
          const b = document.querySelector('[data-fechas~="' + f + '"]');
          if (!b) return;
          ev.preventDefault();
          b.scrollIntoView({ block: 'start', behavior: 'smooth' });
          b.classList.remove('destello'); void b.offsetWidth; b.classList.add('destello');
        } }, numero, contenido));
      }
    }
    return h('div', { class: 'calendario' + (o.elegir ? ' eligiendo' : ''), role: 'grid', 'aria-label': 'Agenda de ' + nombreMes(mes) },
      CAB_CALENDARIO.map(function (d) { return h('span', { class: 'cal-cab', 'aria-hidden': 'true' }, d); }), celdas);
  }

  /* ============================== agenda del mes ============================== */
  function vistaAgenda(main, mes) {
    const ultimo = sumarDias(sumarMeses(mes, 1) + '-01', -1);
    let citasMes = 0, libresDesdeHoy = 0;
    for (let f = mes + '-01'; f <= ultimo; f = sumarDias(f, 1)) { const r = resumenDia(f); citasMes += r.ocupadas; if (f >= hoy()) libresDesdeHoy += r.libres; }
    agregar(main, [
      h('div', { class: 'cab cab-mes' },
        h('a', { class: 'btn', href: '#/agenda/' + sumarMeses(mes, -1), 'aria-label': 'Mes anterior', id: 'mes-ant' }, '‹'),
        h('h2', null, mayuscula(nombreMes(mes))),
        h('a', { class: 'btn', href: '#/agenda/' + sumarMeses(mes, 1), 'aria-label': 'Mes siguiente', id: 'mes-sig' }, '›'),
        mes !== hoy().slice(0, 7) ? h('a', { class: 'btn', href: '#/agenda/' + hoy().slice(0, 7) }, 'Este mes') : null,
        puedeAgendar() ? h('a', { class: 'btn primario', href: '#/agendar' }, '+ Agendar cita') : null),
      leyenda(),
      rejillaMes(mes),
      h('p', { class: 'tenue', style: 'margin:12px 2px' }, plural(citasMes, 'cita agendada', 'citas agendadas') + ' en ' + nombreMes(mes) +
        (ultimo >= hoy() ? ' · ' + plural(libresDesdeHoy, 'cupo libre', 'cupos libres') + ' desde hoy' : '') + '. Toque un día para ir a su lista.'),
      h('h3', { class: 'seccion-t' }, 'Agenda de ' + nombreMes(mes) + ' por días'),
      listaDelMes(mes)
    ]);
  }
  /** La agenda del mes dividida por días; los días sin atención seguidos se juntan en una línea. */
  function listaDelMes(mes) {
    const ultimo = sumarDias(sumarMeses(mes, 1) + '-01', -1);
    const piezas = [];
    let cerrado = null;
    for (let f = mes + '-01'; f <= ultimo; f = sumarDias(f, 1)) {
      const r = resumenDia(f);
      if (!r.cupos && !r.ocupadas) {
        if (!r.especial) continue;
        if (cerrado && cerrado.motivo === r.motivo && soloDiasSinCupoEntre(cerrado.hasta, f)) { cerrado.hasta = f; cerrado.fechas.push(f); }
        else { cerrado = { desde: f, hasta: f, motivo: r.motivo, fechas: [f] }; piezas.push(cerrado); }
        continue;
      }
      cerrado = null;
      piezas.push(r);
    }
    if (!piezas.length) return h('div', { class: 'panel vacio-panel' }, 'No hay días de atención en ' + nombreMes(mes) + '.');
    return h('div', { class: 'lista-mes' }, piezas.map(function (p) {
      if (p.fechas) {
        return h('div', { class: 'bloque-cerrado', 'data-fechas': p.fechas.join(' ') }, h('b', null, textoRango(p.desde, p.hasta)), ' · Sin atención' + (p.motivo ? ': ' + p.motivo : ''));
      }
      const pasado = p.fecha < hoy();
      return h('section', { class: 'bloque-dia' + (pasado ? ' pasado' : '') + (p.fecha === hoy() ? ' hoy' : ''), 'data-fechas': p.fecha, id: 'bloque-' + p.fecha },
        h('div', { class: 'bloque-cab' }, h('a', { href: '#/dia/' + p.fecha, class: 'f' }, mayuscula(fechaLarga(p.fecha))),
          h('span', { class: 'chip ' + (pasado ? 'gris' : { libre: 'ok', pocos: 'alerta', lleno: 'urg', sobre: 'urg', cerrado: 'gris' }[p.clase] || 'gris') },
            pasado ? (p.ocupadas ? plural(p.ocupadas, 'cita', 'citas') : 'Sin citas') : textoOcupacion(p)),
          h('a', { class: 'btn chico', href: '#/dia/' + p.fecha }, 'Abrir día')),
        p.citas.length ? h('ol', { class: 'filas-dia' }, p.citas.map(function (c, i) {
          return h('li', { class: i >= p.cupos ? 'exceso' : '' }, h('span', { class: 'cupo-n' }, i + 1),
            h('span', { class: 'crece' }, h('b', null, c.nombre), h('span', { class: 'tenue' }, ' · exp. ' + (c.expediente || '—')),
              h('span', { class: 'tenue bloque-tel' }, [c.telefono ? 'Tel. ' + c.telefono : 'Sin teléfono', c.medico, lugarCorto(c.lugar)].filter(Boolean).join(' · '))),
            i >= p.cupos ? h('span', { class: 'chip urg' }, 'Fuera de cupo') : null);
        })) : pasado ? null : h('p', { class: 'tenue sin-citas' }, 'Sin citas agendadas.'));
    }));
  }

  /* ============================== agenda del día ============================== */
  function diaVecino(fecha, paso) {
    for (let k = 1; k <= 120; k++) { const f = sumarDias(fecha, paso * k); if (esDiaDeAgenda(f)) return f; }
    return sumarDias(fecha, paso);
  }
  /** Cupos de un día en orden de llegada (los libres al final) y el aviso del estado del día. */
  function agendaDelDia(fecha, enInicio) {
    const r = resumenDia(fecha);
    const futuro = fecha >= hoy();
    const filas = [];
    const total = Math.max(r.cupos, r.citas.length);
    for (let i = 0; i < total; i++) {
      const c = r.citas[i];
      if (c) filas.push(tarjetaCita(c, i + 1, i >= r.cupos));
      else filas.push(h('div', { class: 'slot libre' }, h('div', { class: 'num' }, 'Cupo', h('b', null, i + 1)),
        h('div', { class: 'cuerpo' }, h('span', { class: 'tenue' }, futuro ? 'Libre' : 'Sin cita'))));
    }
    let estado = null;
    if (r.clase === 'cerrado') estado = h('div', { class: 'aviso info' }, h('strong', null, 'Sin atención: ' + (r.motivo || 'día especial')), r.citas.length ? 'Las citas de este día deben pasarse a otra fecha (botón Modificar).' : 'Este día no tiene cupos de Holter.');
    else if (r.clase === 'nolaborable' && !r.citas.length) estado = h('div', { class: 'aviso info' }, 'Los ' + NOMBRES_DIA[diaSemana(fecha) - 1] + ' no hay cupos de Holter.');
    else if (r.exceso.length) estado = h('div', { class: 'aviso alerta' }, h('strong', null, plural(r.exceso.length, 'cita queda', 'citas quedan') + ' fuera de cupo'), 'Este día ahora tiene ' + plural(r.cupos, 'cupo', 'cupos') + (r.motivo ? ' (' + r.motivo + ')' : '') + '. Quedan fuera las últimas en agendarse: páselas a otra fecha.');
    const agendar = futuro && r.libres && puedeAgendar()
      ? h('div', { class: 'agendar-dia no-imprimir' }, h('a', { class: 'btn suave', href: '#/agendar/' + fecha }, '+ Agendar en este día'),
        h('span', { class: 'tenue' }, plural(r.libres, 'cupo libre', 'cupos libres') + ' · el cupo se asigna en el orden en que se agenda')) : null;
    if (enInicio && !r.citas.length) return h('div', null, estado || h('div', { class: 'panel vacio-panel' }, 'Sin citas agendadas para hoy.'), agendar);
    return h('div', null, estado, filas.length ? h('div', { class: 'slots' }, filas) : null, agendar);
  }
  function vistaDia(main, fecha) {
    const r = resumenDia(fecha);
    const canceladas = S.canceladas.get(fecha) || [];
    const futuro = fecha >= hoy();
    agregar(main, [
      h('div', { class: 'solo-imprimir' }, h('h1', null, 'Agenda de Holter · ' + mayuscula(fechaLarga(fecha))), h('p', null, 'Servicio de Cardiología · consulta externa · ' + plural(r.ocupadas, 'paciente', 'pacientes'))),
      h('div', { class: 'cab cab-dia no-imprimir' },
        h('a', { class: 'btn', href: '#/dia/' + diaVecino(fecha, -1), 'aria-label': 'Día anterior', id: 'dia-ant' }, '‹'),
        h('h2', null, mayuscula(fechaLarga(fecha)), h('small', null, r.cupos ? r.ocupadas + ' de ' + plural(r.cupos, 'cupo ocupado', 'cupos ocupados') : (r.especial ? 'Sin atención' : 'Sin cupos'))),
        h('a', { class: 'btn', href: '#/dia/' + diaVecino(fecha, 1), 'aria-label': 'Día siguiente', id: 'dia-sig' }, '›'),
        h('a', { class: 'btn', href: '#/agenda/' + fecha.slice(0, 7) }, 'Mes'),
        r.citas.length ? h('button', { class: 'btn', onclick: function () { window.print(); } }, 'Imprimir') : null),
      agendaDelDia(fecha, false),
      canceladas.length ? h('details', { class: 'canceladas no-imprimir' }, h('summary', null, plural(canceladas.length, 'cita cancelada', 'citas canceladas') + ' este día'),
        h('ul', { class: 'lista-simple' }, canceladas.map(function (c) {
          return h('li', null, h('span', { class: 'crece' }, h('b', null, c.nombre), ' · exp. ' + c.expediente,
            h('div', { class: 'tenue' }, 'Motivo: ' + c.motivo_cancelacion + ' · ' + c.modificado_por + ', ' + fechaCorta(c.modificado) + ' ' + c.modificado.slice(11, 16))),
            puedeAgendar() && futuro ? h('button', { class: 'btn chico', onclick: function (ev) { reactivar(c, ev.currentTarget); } }, 'Reactivar') : null);
        }))) : null
    ]);
    if (S.resaltar) {
      const id = S.resaltar;
      setTimeout(function () { const el = document.getElementById('cita-' + id); if (el) el.scrollIntoView({ block: 'center' }); }, 0);
    }
  }
  function tarjetaCita(c, pos, fuera) {
    const prox = c.proxima_cita;
    const proxAntes = esFecha(prox) && prox <= c.fecha;
    return h('div', { class: 'slot ocupado' + (fuera ? ' exceso' : '') + (S.resaltar === c.id ? ' resaltado' : ''), id: 'cita-' + c.id },
      h('div', { class: 'num' }, 'Cupo', h('b', null, pos)),
      h('div', { class: 'cuerpo' },
        h('div', { class: 'nombre' }, h('b', null, c.nombre), c.expediente ? h('span', { class: 'chip azul' }, 'Exp. ' + c.expediente) : h('span', { class: 'chip alerta' }, 'Sin expediente'),
          fuera ? h('span', { class: 'chip urg' }, 'Fuera de cupo') : null),
        h('div', { class: 'meta' }, [c.edad ? (/^\d+$/.test(c.edad) ? c.edad + ' años' : c.edad) : '', c.telefono ? 'Tel. ' + c.telefono : 'Sin teléfono'].filter(Boolean).join(' · ')),
        h('div', { class: 'meta' }, 'Indica: ' + (c.medico || '—') + ' · ' + (lugarCorto(c.lugar) || 'Sin lugar de referencia')),
        prox ? h('div', { class: 'meta' + (proxAntes ? ' alerta-txt' : '') }, 'Próxima cita: ' + textoProxima(prox) + (proxAntes ? ' (antes del Holter)' : '')) : null,
        c.observaciones ? h('div', { class: 'obs' }, c.observaciones) : null),
      h('div', { class: 'acciones no-imprimir' },
        h('button', { class: 'btn chico', onclick: function () { copiar(textoCita(c), 'Datos de la cita copiados: péguelos en un mensaje para el paciente.'); } }, 'Copiar'),
        puedeAgendar() ? h('a', { class: 'btn chico', href: '#/editar/' + c.id }, c.fecha < hoy() ? 'Corregir' : 'Modificar') : null,
        puedeAgendar() && c.fecha >= hoy() ? h('button', { class: 'btn chico peligro', onclick: function () { cancelarCita(c); } }, 'Cancelar') : null));
  }

  function cancelarCita(c) {
    modalChico('Cancelar la cita', function (cerrar) {
      const err = cajaError();
      const motivo = selector([['', 'Elija el motivo…']].concat(S.motivos.map(function (m) { return [m, m]; })), '', { id: 'can-motivo', 'data-foco': true });
      const detalle = h('input', { type: 'text', id: 'can-detalle', maxlength: '150', placeholder: 'Opcional' });
      const btn = h('button', { class: 'btn primario ancho', type: 'submit', style: 'background:var(--error);border-color:var(--error)' }, 'Cancelar la cita');
      return h('form', { onsubmit: async function (ev) {
        ev.preventDefault();
        err.textContent = '';
        if (!motivo.value) { mostrarError(err, new Error('Elija el motivo de la cancelación.')); return; }
        const texto = motivo.value + (detalle.value.trim() ? ': ' + detalle.value.trim() : '');
        try {
          const r = await conBoton(btn, function () { return api('citas.cancelar', { id: c.id, modificado: c.modificado, motivo: texto }); });
          integrar(r.cita);
          cerrar();
          pintar();
          tostada('Cita cancelada. Quedó un cupo libre ese día.', { accion: { texto: 'Deshacer', fn: function () { reactivar(r.cita); } } });
        } catch (e) {
          if (e.code === 'CONFLICTO' && e.datos) { integrar(e.datos.cita); pintar(); }
          mostrarError(err, e);
        }
      } },
        h('p', { style: 'margin-top:0' }, h('b', null, c.nombre), ' · ', fechaLarga(c.fecha), '. El cupo quedará libre para otro paciente.'),
        h('div', { class: 'campo' }, h('label', { for: 'can-motivo' }, 'Motivo'), motivo),
        h('div', { class: 'campo' }, h('label', { for: 'can-detalle' }, 'Detalle'), detalle), err, btn);
    });
  }
  async function reactivar(c, btn) {
    try {
      const r = btn ? await conBoton(btn, function () { return api('citas.reactivar', { id: c.id }); }) : await api('citas.reactivar', { id: c.id });
      integrar(r.cita);
      pintar();
      tostada('Cita reactivada.');
    } catch (e) { tostada(e.message, { error: true }); }
  }

  /* ============================== agendar / modificar ============================== */
  function nuevoForm(r) {
    const base = { fecha: '', expediente: '', nombre: '', edad: '', telefono: '', medico: '', lugar: '', lugar_otro: '', proxima: '', abierta: false, observaciones: '' };
    let F;
    if (r[0] === 'editar') {
      const c = S.citas.get(r[1]);
      if (!c) return null;
      const otro = c.lugar.indexOf(PREFIJO_OTRO) === 0;
      F = { modo: 'editar', clave: 'editar/' + c.id, id: c.id, modificado: c.modificado, original: c, errores: {}, sucio: false,
        v: Object.assign(base, { fecha: c.fecha, expediente: c.expediente, nombre: c.nombre, edad: c.edad, telefono: c.telefono, medico: c.medico,
          lugar: otro ? OTRO : c.lugar, lugar_otro: otro ? c.lugar.slice(PREFIJO_OTRO.length) : '', proxima: esFecha(c.proxima_cita) ? c.proxima_cita : '',
          abierta: c.proxima_cita === CITA_ABIERTA, observaciones: c.observaciones }) };
    } else {
      F = { modo: 'nuevo', clave: r.join('/'), errores: {}, sucio: false, v: base };
      if (esFecha(r[1]) && r[1] >= hoy()) F.v.fecha = r[1];
      else { const p = proximosConCupo(hoy(), 1)[0]; if (p) F.v.fecha = p.fecha; }
    }
    F.mes = (F.v.fecha || hoy()).slice(0, 7);
    F.textoFecha = F.v.fecha ? fechaCorta(F.v.fecha) : '';
    return F;
  }
  /** ¿Se puede agendar (o mover la cita) en esa fecha? */
  function fechaPermitida(F, f, r) {
    const res = r || resumenDia(f);
    if (F.modo === 'editar' && f === F.original.fecha) return true;   // su propio día: no cambia de lugar
    return f >= hoy() && res.libres > 0;
  }
  /** dd/mm/aaaa → aaaa-mm-dd (o '' si no es una fecha válida). */
  function leerFechaEscrita(t) {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(t || '').trim());
    if (!m) return '';
    const iso = m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
    return esFecha(iso) ? iso : '';
  }
  function elegirFecha(F, f) {
    F.v.fecha = f;
    F.mes = f.slice(0, 7);
    F.textoFecha = fechaCorta(f);
    marcarSucio(F);
    limpiarError(F, 'fecha');
    repintarForm();
  }
  function marcarSucio(F) { F.sucio = true; }
  function repintarForm() { pintar(); }
  function limpiarError(F, k) {
    if (!F.errores[k]) return;
    delete F.errores[k];
    const c = document.getElementById('campo-' + k);
    if (c) { c.classList.remove('mal'); const m = c.querySelector('.msg'); if (m) m.textContent = ''; }
  }
  function campo(F, k, etiqueta, control, extra) {
    return h('div', { class: 'campo' + (F.errores[k] ? ' mal' : '') + (extra && extra.clase ? ' ' + extra.clase : ''), id: 'campo-' + k },
      h('label', { for: 'in-' + k }, etiqueta), control, extra && extra.ayuda ? h('div', { class: 'ayuda' }, extra.ayuda) : null,
      extra && extra.despues ? extra.despues : null, h('div', { class: 'msg' }, F.errores[k] || ''));
  }
  function entrada(F, k, attrs) {
    return h('input', Object.assign({ id: 'in-' + k, type: 'text', value: F.v[k], autocomplete: 'off',
      oninput: function (ev) { F.v[k] = ev.target.value; marcarSucio(F); limpiarError(F, k); } }, attrs || {}));
  }
  function historialDe(expediente, excluirId) {
    const e = norm(expediente).replace(/\s+/g, '');
    if (!e) return [];
    return Array.from(S.citas.values()).filter(function (c) { return c.id !== excluirId && norm(c.expediente) === e; })
      .sort(function (a, b) { return a.fecha < b.fecha ? 1 : -1; });
  }
  function medicosFrecuentes() {
    const cuenta = {};
    S.citas.forEach(function (c) { if (c.medico) cuenta[c.medico] = (cuenta[c.medico] || 0) + 1; });
    return Object.keys(cuenta).sort(function (a, b) { return cuenta[b] - cuenta[a] || a.localeCompare(b, 'es'); });
  }

  function vistaFormulario(main, r) {
    if (!S.form || S.form.clave !== r.join('/')) S.form = nuevoForm(r);
    const F = S.form;
    if (!F) { main.appendChild(h('div', { class: 'aviso error' }, 'No se encontró la cita. Puede que se haya actualizado la agenda: vuelva al día e inténtelo de nuevo.')); return; }
    if (F.resultado) { vistaExito(main, F); return; }

    // ---- fecha: calendario del mes o fecha escrita ----
    const calendarioForm = rejillaMes(F.mes, { elegida: F.v.fecha, permitido: function (f, rd) { return fechaPermitida(F, f, rd); }, elegir: function (f) { elegirFecha(F, f); } });
    const navMes = h('div', { class: 'cal-nav' },
      h('button', { type: 'button', class: 'btn', id: 'cal-ant', 'aria-label': 'Mes anterior', disabled: F.mes <= hoy().slice(0, 7),
        onclick: function () { F.mes = sumarMeses(F.mes, -1); repintarForm(); } }, '‹'),
      h('b', { 'aria-live': 'polite' }, mayuscula(nombreMes(F.mes))),
      h('button', { type: 'button', class: 'btn', id: 'cal-sig', 'aria-label': 'Mes siguiente', onclick: function () { F.mes = sumarMeses(F.mes, 1); repintarForm(); } }, '›'),
      F.v.fecha && F.mes !== F.v.fecha.slice(0, 7) ? h('button', { type: 'button', class: 'btn chico', onclick: function () { F.mes = F.v.fecha.slice(0, 7); repintarForm(); } }, 'Ir a la fecha elegida') : null);
    const fecha = h('input', { id: 'in-fecha', type: 'text', inputmode: 'numeric', autocomplete: 'off', placeholder: 'dd/mm/aaaa', maxlength: '10', value: F.textoFecha,
      oninput: function (ev) {
        // Escribir solo los números: las barras se ponen solas (10122026 → 10/12/2026).
        const d = ev.target.value.replace(/\D/g, '').slice(0, 8);
        const t = d.length > 4 ? d.slice(0, 2) + '/' + d.slice(2, 4) + '/' + d.slice(4) : d.length > 2 ? d.slice(0, 2) + '/' + d.slice(2) : d;
        ev.target.value = t;
        F.textoFecha = t;
        marcarSucio(F);
        const iso = t.length === 10 ? leerFechaEscrita(t) : '';
        if (iso) { F.v.fecha = iso; F.mes = iso.slice(0, 7); limpiarError(F, 'fecha'); repintarForm(); }
        else if (t.length === 10) { F.v.fecha = ''; F.errores.fecha = 'Esa fecha no existe. Escríbala como día/mes/año.'; repintarForm(); }
        else if (F.v.fecha) { F.v.fecha = ''; repintarForm(); }
      } });
    let estadoFecha = null;
    if (esFecha(F.v.fecha)) {
      const rd = resumenDia(F.v.fecha);
      const mismoDia = F.modo === 'editar' && F.v.fecha === F.original.fecha;
      if (mismoDia) estadoFecha = h('div', { class: 'calculo' }, 'Sigue en el ' + fechaLarga(F.v.fecha) + ', cupo ' + posicion(F.original) + '. Para reagendarla, elija otra fecha: pasará al final de la lista de ese día.');
      else if (F.v.fecha < hoy()) estadoFecha = h('div', { class: 'aviso error' }, 'Esa fecha ya pasó.');
      else if (rd.cupos === 0) estadoFecha = h('div', { class: 'aviso error' }, rd.especial ? 'El ' + fechaLarga(F.v.fecha) + ' no hay atención (' + rd.motivo + ').' : 'Los ' + NOMBRES_DIA[diaSemana(F.v.fecha) - 1] + ' no hay cupos de Holter.');
      else if (!rd.libres) estadoFecha = h('div', { class: 'aviso error' }, 'El ' + fechaLarga(F.v.fecha) + ' ya está lleno. Elija otro día.');
      else estadoFecha = h('div', { class: 'calculo', id: 'estado-fecha' }, h('b', null, mayuscula(fechaLarga(F.v.fecha))), ': ' + rd.ocupadas + ' de ' + rd.cupos + ' cupos ocupados. ',
        h('b', null, 'Será el cupo ' + (rd.ocupadas + 1)), ' (se asigna en el orden en que se agenda).');
    }

    // ---- paciente ----
    const hist = historialDe(F.v.expediente, F.id);
    const pendiente = hist.filter(function (c) { return c.estado !== CANCELADA && c.fecha >= hoy(); })[0];
    const avisoExp = pendiente ? h('div', { class: 'aviso alerta', id: 'aviso-pendiente' }, h('strong', null, 'Este expediente ya tiene cita de Holter'),
      mayuscula(fechaLarga(pendiente.fecha)) + ', cupo ' + posicion(pendiente) + ' (' + pendiente.nombre + '). ', h('a', { href: '#/dia/' + pendiente.fecha }, 'Ver ese día'))
      : hist.length ? h('div', { class: 'ayuda' }, 'Citas anteriores de este expediente: ' + hist.length + ' (la última, ' + fechaMedia(hist[0].fecha) + ').') : null;
    const expediente = entrada(F, 'expediente', { placeholder: 'Ej. 12345-26', inputmode: 'text', autocapitalize: 'characters', maxlength: '20',
      onchange: function () {
        const h2 = historialDe(F.v.expediente, F.id);
        if (F.modo === 'nuevo' && h2.length && !F.v.nombre.trim()) {
          const u = h2[0];
          F.v.nombre = u.nombre; F.v.edad = u.edad; F.v.telefono = u.telefono;
          if (u.lugar && !F.v.lugar) { const otro = u.lugar.indexOf(PREFIJO_OTRO) === 0; F.v.lugar = otro ? OTRO : u.lugar; F.v.lugar_otro = otro ? u.lugar.slice(PREFIJO_OTRO.length) : ''; }
          tostada('Datos del paciente tomados de su cita anterior. Revíselos.');
        }
        repintarForm();
      } });
    const nombre = entrada(F, 'nombre', { maxlength: '120', autocapitalize: 'characters', placeholder: 'Nombres y apellidos' });
    const edad = entrada(F, 'edad', { maxlength: '20', inputmode: 'numeric', placeholder: 'Años' });
    const telefono = entrada(F, 'telefono', { maxlength: '40', inputmode: 'tel', placeholder: '0000-0000' });

    // ---- indicación ----
    const medicos = medicosFrecuentes();
    const medico = combo({ id: 'in-medico', texto: F.v.medico, elegido: F.v.medico, placeholder: 'Escriba o elija de la lista',
      items: function (palabras, libre) {
        const out = medicos.filter(function (m) { const n = norm(m); return palabras.every(function (p) { return n.indexOf(p) >= 0; }); })
          .map(function (m) { return { v: m, t: m }; });
        if (libre.length >= 3 && !medicos.some(function (m) { return norm(m) === norm(libre); })) out.push({ v: libre, t: 'Usar «' + libre + '»', nuevo: true });
        return out;
      },
      alEscribir: function (t) { F.v.medico = t; marcarSucio(F); limpiarError(F, 'medico'); },
      alSalir: function (t) { const igual = medicos.filter(function (m) { return norm(m) === norm(t.trim()); })[0]; F.v.medico = igual || t.trim(); },
      elegir: function (it) { F.v.medico = it.v; marcarSucio(F); limpiarError(F, 'medico'); } });
    const lugar = combo({ id: 'in-lugar', texto: F.v.lugar === OTRO ? 'Otro (escribir)' : F.v.lugar, elegido: F.v.lugar, placeholder: 'Escriba para buscar el hospital',
      items: function (palabras, libre) {
        const out = S.lugares.filter(function (x) { const n = norm(x); return palabras.every(function (p) { return n.indexOf(p) >= 0; }); })
          .map(function (x) { return { v: x, t: x }; });
        const exacto = S.lugares.some(function (x) { return norm(x) === norm(libre); });
        if (!out.length && libre.length >= 2 && !exacto && !/^otro/i.test(libre)) out.push({ v: OTRO, t: 'Usar «' + libre + '» (otro)', nuevo: true, libre: libre });
        else out.push({ v: OTRO, t: 'Otro (escribir)' });
        return out;
      },
      alEscribir: function () { if (F.v.lugar) { F.v.lugar = ''; F.v.lugar_otro = ''; } marcarSucio(F); limpiarError(F, 'lugar'); },
      alSalir: function (valor) {
        if (F.v.lugar || !valor.trim()) return;
        const exacto = S.lugares.filter(function (x) { return norm(x) === norm(valor.trim()); })[0];
        if (exacto) { F.v.lugar = exacto; repintarForm(); }
      },
      elegir: function (it) {
        F.v.lugar = it.v;
        F.v.lugar_otro = it.v === OTRO ? (it.libre || F.v.lugar_otro || '') : '';
        marcarSucio(F); limpiarError(F, 'lugar'); repintarForm();
        if (it.v === OTRO && !it.libre) { const el = document.getElementById('in-lugar_otro'); if (el) el.focus(); }
      } });
    const lugarOtro = F.v.lugar === OTRO ? h('div', { style: 'margin-top:8px' }, entrada(F, 'lugar_otro', { maxlength: '100', placeholder: 'Escriba el lugar de referencia', 'aria-label': 'Otro lugar de referencia',
      oninput: function (ev) { F.v.lugar_otro = ev.target.value; marcarSucio(F); limpiarError(F, 'lugar'); } })) : null;
    const proxima = h('input', { id: 'in-proxima', type: 'date', value: F.v.proxima, disabled: F.v.abierta,
      onchange: function (ev) { F.v.proxima = ev.target.value; marcarSucio(F); repintarForm(); } });
    const abierta = h('label', { class: 'interruptor', style: 'margin-top:8px' }, h('input', { type: 'checkbox', id: 'in-abierta', checked: F.v.abierta,
      onchange: function (ev) { F.v.abierta = ev.target.checked; if (F.v.abierta) F.v.proxima = ''; marcarSucio(F); repintarForm(); } }), 'Cita abierta (sin fecha)');
    const avisoProx = F.v.proxima && esFecha(F.v.fecha) && F.v.proxima <= F.v.fecha
      ? h('div', { class: 'aviso alerta', style: 'margin:8px 0 0' }, 'La próxima cita es antes del Holter o el mismo día: el resultado no estará listo.') : null;
    const observaciones = h('textarea', { id: 'in-observaciones', maxlength: '500', rows: '2', placeholder: 'Opcional',
      oninput: function (ev) { F.v.observaciones = ev.target.value; marcarSucio(F); } });
    observaciones.value = F.v.observaciones;

    const err = cajaError();
    const btn = h('button', { class: 'btn primario grande', type: 'submit', id: 'btn-guardar-cita' }, F.modo === 'nuevo' ? 'Agendar cita' : 'Guardar cambios');
    const cancelarHref = F.modo === 'editar' ? '#/dia/' + F.original.fecha : '#/';

    agregar(main, h('form', { novalidate: true, onsubmit: function (ev) { ev.preventDefault(); enviarCita(F, btn, err); } },
      F.modo === 'editar' ? h('div', { class: 'form-cab' }, h('h2', null, F.original.nombre), h('p', null, 'Cita del ' + fechaLarga(F.original.fecha) + ', cupo ' + posicion(F.original) +
        '. Para reagendarla, elija otra fecha en el calendario.')) : null,
      h('section', { class: 'seccion seccion-fecha' }, h('h3', null, 'Fecha del Holter'),
        navMes, leyenda(), calendarioForm,
        h('div', { class: 'fila-fecha' }, campo(F, 'fecha', 'Toque un día del calendario o escriba la fecha', fecha, { despues: estadoFecha }))),
      h('section', { class: 'seccion' }, h('h3', null, 'Paciente'),
        h('div', { class: 'rejilla' },
          campo(F, 'expediente', 'Expediente', expediente, { despues: avisoExp }),
          campo(F, 'nombre', 'Nombre completo', nombre),
          campo(F, 'edad', 'Edad', edad),
          campo(F, 'telefono', 'Teléfono', telefono, { ayuda: 'Para avisarle si hay que cambiar la cita.' }))),
      h('section', { class: 'seccion' }, h('h3', null, 'Indicación'),
        h('div', { class: 'rejilla' },
          campo(F, 'medico', 'Médico que indica', medico),
          campo(F, 'lugar', 'Lugar de referencia', lugar, { despues: lugarOtro }),
          campo(F, 'proxima', 'Fecha de la próxima cita', proxima, { despues: [abierta, avisoProx], ayuda: 'La consulta en la que se revisará el resultado.' }),
          campo(F, 'observaciones', 'Observaciones', observaciones, { clase: 'ancho' }))),
      err,
      h('div', { class: 'barra-enviar' }, btn, h('a', { class: 'btn grande', href: cancelarHref }, F.modo === 'nuevo' ? 'Salir' : 'No modificar'))));
  }

  function validarForm(F) {
    const v = F.v, e = {};
    if (!esFecha(v.fecha)) e.fecha = F.textoFecha ? 'Escriba la fecha completa: día/mes/año.' : 'Elija la fecha del Holter.';
    else if (!fechaPermitida(F, v.fecha)) e.fecha = v.fecha < hoy() ? 'Esa fecha ya pasó.' : 'Ese día no tiene cupos libres. Elija otro día.';
    if (!v.expediente.trim()) e.expediente = 'Escriba el número de expediente.';
    if (v.nombre.trim().length < 3) e.nombre = 'Escriba el nombre completo.';
    if (/^\d+$/.test(v.edad.trim()) && Number(v.edad) > 120) e.edad = 'Revise la edad.';
    if (v.medico.trim().length < 3) e.medico = 'Escriba el médico que indica el Holter.';
    if (!v.lugar) e.lugar = 'Elija el lugar de referencia.';
    else if (v.lugar === OTRO && v.lugar_otro.trim().length < 2) e.lugar = 'Escriba el lugar de referencia.';
    return e;
  }
  function datosCita(F) {
    const v = F.v;
    return { fecha: v.fecha, expediente: v.expediente, nombre: v.nombre, edad: v.edad, telefono: v.telefono, medico: v.medico,
      lugar: v.lugar === OTRO ? PREFIJO_OTRO + v.lugar_otro.trim() : v.lugar, proxima_cita: v.abierta ? CITA_ABIERTA : v.proxima, observaciones: v.observaciones };
  }
  async function enviarCita(F, btn, err, confirmar) {
    err.textContent = '';
    F.errores = validarForm(F);
    const claves = Object.keys(F.errores);
    if (claves.length) {
      pintar();
      const primero = document.getElementById('campo-' + claves[0]);
      if (primero) { primero.scrollIntoView({ block: 'center' }); const i = primero.querySelector('input, select'); if (i) i.focus({ preventScroll: true }); }
      return;
    }
    const exp = F.v.expediente.trim().replace(/\s+/g, '');
    if (!confirmar && !/^\d{1,7}-\d{2}$/.test(exp) && !(await preguntar('¿El expediente está bien escrito?', ['"' + exp + '" no tiene la forma habitual: número, guion y año (por ejemplo 12345-26).'], 'Sí, está bien', 'Corregirlo'))) return;
    try {
      let r;
      if (F.modo === 'nuevo') r = await conBoton(btn, function () { return api('citas.crear', { cita: datosCita(F), confirmar: !!confirmar }); });
      else r = await conBoton(btn, function () { return api('citas.actualizar', { id: F.id, modificado: F.modificado, cita: datosCita(F) }); });
      integrar(r.cita);
      F.enviado = true;
      if (F.modo === 'nuevo') { F.resultado = r.cita; pintar(); window.scrollTo(0, 0); return; }
      const movida = r.cita.fecha !== F.original.fecha;
      S.form = null;
      S.resaltar = r.cita.id;
      tostada(movida ? 'Cita reagendada al ' + fechaMedia(r.cita.fecha) + ', cupo ' + posicion(S.citas.get(r.cita.id)) + '.' : 'Cambios guardados.');
      location.hash = '#/dia/' + r.cita.fecha;
    } catch (e) {
      if (e.code === 'DUPLICADO') {
        const ir = await preguntar('Este paciente ya tiene cita de Holter', [e.message, '¿Agendar otra cita de todos modos?'], 'Sí, agendar otra', 'No, revisar');
        if (ir) enviarCita(F, btn, err, true);
        return;
      }
      if (e.code === 'CONFLICTO' && e.datos && e.datos.cita) {
        integrar(e.datos.cita);
        S.form = null;
        pintar();
        tostada(e.message, { error: true });
        return;
      }
      if (e.code === 'SIN_CUPO') {   // otra persona ocupó el último cupo mientras se llenaba el formulario
        await sincronizar(true);
        F.errores = { fecha: e.message + ' Elija otro día.' };
        pintar();
        tostada(e.message, { error: true });
        return;
      }
      mostrarError(err, e);
    }
  }
  function vistaExito(main, F) {
    const c = F.resultado;
    agregar(main, h('div', { class: 'panel exito' }, h('div', { class: 'check', 'aria-hidden': 'true' }, '✓'),
      h('h2', null, 'Cita agendada'),
      h('p', { class: 'grande-txt' }, h('b', null, mayuscula(fechaLarga(c.fecha))), h('br'), 'Cupo ' + (posicion(S.citas.get(c.id) || c) || c.cupo)),
      h('p', null, c.nombre + ' · expediente ' + c.expediente),
      h('div', { class: 'acciones' },
        h('button', { class: 'btn primario', id: 'btn-copiar', onclick: function () { copiar(textoCita(c), 'Copiado: péguelo en un mensaje para el paciente.'); } }, 'Copiar datos para el paciente'),
        h('a', { class: 'btn', href: '#/dia/' + c.fecha, onclick: function () { S.resaltar = c.id; } }, 'Ver el día'),
        h('button', { class: 'btn', id: 'btn-otra', onclick: function () { S.form = null; if (location.hash === '#/agendar') pintar(); else location.hash = '#/agendar'; } }, 'Agendar otra cita'))));
  }

  /* ============================== buscador con lista ============================== */
  function resaltarTexto(texto, palabras) {
    if (!palabras.length) return texto;
    const n = norm(texto);
    const marcas = new Array(texto.length).fill(false);
    palabras.forEach(function (p) { let i = n.indexOf(p); while (i >= 0) { for (let j = i; j < i + p.length; j++) marcas[j] = true; i = n.indexOf(p, i + p.length); } });
    const out = [];
    let i = 0;
    while (i < texto.length) {
      let j = i;
      while (j < texto.length && marcas[j] === marcas[i]) j++;
      out.push(marcas[i] ? h('mark', null, texto.slice(i, j)) : texto.slice(i, j));
      i = j;
    }
    return out;
  }
  function palabrasDe(q) { return norm(q).replace(/["“”.,()]/g, ' ').trim().split(/\s+/).filter(function (p) { return p && p !== 'h' && p !== 'n'; }); }
  /** Cuadro de texto con lista desplegable (sin acentos, palabras en cualquier orden). */
  function combo(cfg) {
    const idLista = cfg.id + '-lista';
    const input = h('input', { id: cfg.id, type: 'text', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': idLista, 'aria-autocomplete': 'list',
      autocomplete: 'off', spellcheck: 'false', placeholder: cfg.placeholder || 'Escriba para buscar…', value: cfg.texto || '' });
    const lista = h('ul', { id: idLista, role: 'listbox', class: 'combo-lista', hidden: true });
    const btn = h('button', { type: 'button', class: 'combo-btn', tabindex: '-1', 'aria-label': 'Mostrar la lista' }, '▾');
    let visibles = [], activo = -1;
    const abrir = function (todos) {
      const palabras = todos ? [] : palabrasDe(input.value);
      const items = cfg.items(palabras, todos ? '' : input.value.trim());
      lista.textContent = '';
      visibles = [];
      activo = -1;
      items.forEach(function (it) {
        const i = visibles.length;
        visibles.push(it);
        if (it.v === cfg.elegido) activo = i;
        lista.appendChild(h('li', { id: cfg.id + '-op-' + i, role: 'option', class: (it.v === cfg.elegido ? 'elegido ' : '') + (it.nuevo ? 'nuevo' : ''),
          onpointerdown: function (ev) { ev.preventDefault(); elegir(it); } }, it.nuevo ? it.t : resaltarTexto(it.t, palabras)));
      });
      if (!visibles.length) { if (!input.value.trim()) { cerrar(); return; } lista.appendChild(h('li', { class: 'nada', role: 'option', 'aria-disabled': 'true' }, 'Nada coincide con ese texto.')); }
      lista.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      marcarActivo();
    };
    const cerrar = function () { lista.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
    const marcarActivo = function () {
      Array.prototype.forEach.call(lista.querySelectorAll('[role=option]'), function (li, i) { li.setAttribute('aria-selected', String(i === activo)); });
      const li = document.getElementById(cfg.id + '-op-' + activo);
      if (li) { input.setAttribute('aria-activedescendant', li.id); li.scrollIntoView({ block: 'nearest' }); } else input.removeAttribute('aria-activedescendant');
    };
    const elegir = function (it) {
      cfg.elegido = it.v;
      input.value = it.v === OTRO && !it.libre ? 'Otro (escribir)' : it.libre ? 'Otro (escribir)' : it.t.replace(/^Usar «(.*)»$/, '$1');
      cerrar();
      cfg.elegir(it);
    };
    input.addEventListener('focus', function () {
      if (window.matchMedia('(max-width: 640px)').matches) setTimeout(function () { input.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, 250);
      abrir(input.value === (cfg.texto || ''));
    });
    input.addEventListener('input', function () { cfg.elegido = ''; if (cfg.alEscribir) cfg.alEscribir(input.value); abrir(false); });
    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        if (lista.hidden) { abrir(false); return; }
        if (!visibles.length) return;
        activo = ev.key === 'ArrowDown' ? Math.min(visibles.length - 1, activo + 1) : Math.max(0, activo - 1);
        marcarActivo();
      } else if (ev.key === 'Enter') {
        if (!lista.hidden && visibles.length && (activo >= 0 || input.value.trim())) { ev.preventDefault(); elegir(visibles[activo >= 0 ? activo : 0]); }
      } else if (ev.key === 'Escape') { cerrar(); }
    });
    input.addEventListener('blur', function () { cerrar(); if (cfg.alSalir) cfg.alSalir(input.value); });
    btn.addEventListener('pointerdown', function (ev) { ev.preventDefault(); });
    btn.addEventListener('click', function () { if (lista.hidden) { input.focus(); abrir(true); } else cerrar(); });
    return h('div', { class: 'combo' }, input, btn, lista);
  }

  /* ============================== buscar paciente ============================== */
  function vistaBuscar(main) {
    const resultados = h('div', { id: 'resultados' });
    const input = h('input', { id: 'in-buscar', type: 'search', value: S.busqueda, placeholder: 'Expediente o nombre', autocomplete: 'off', 'aria-label': 'Expediente o nombre del paciente',
      oninput: function (ev) { S.busqueda = ev.target.value; pintarResultados(resultados); } });
    agregar(main, [h('div', { class: 'buscador' }, input), resultados]);
    pintarResultados(resultados);
    setTimeout(function () { if (document.activeElement !== input) input.focus(); }, 0);
  }
  function pintarResultados(caja) {
    caja.textContent = '';
    const q = S.busqueda.trim();
    if (q.length < 2) { caja.appendChild(h('p', { class: 'tenue', style: 'margin:6px 2px' }, 'Escriba el expediente (por ejemplo 12345-26) o parte del nombre. Se buscan las citas próximas y las anteriores.')); return; }
    const palabras = palabrasDe(q);
    const exp = norm(q).replace(/\s+/g, '');
    const lista = Array.from(S.citas.values()).filter(function (c) {
      if (c.expediente && norm(c.expediente).indexOf(exp) >= 0) return true;
      const n = norm(c.nombre);
      return palabras.length && palabras.every(function (p) { return n.indexOf(p) >= 0; });
    });
    if (!lista.length) { caja.appendChild(h('div', { class: 'vacio' }, 'No hay citas con ese expediente o nombre.')); return; }
    const proximas = lista.filter(function (c) { return c.estado !== CANCELADA && c.fecha >= hoy(); }).sort(function (a, b) { return a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0; });
    const anteriores = lista.filter(function (c) { return proximas.indexOf(c) < 0; }).sort(function (a, b) { return a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0; });
    const item = function (c) {
      const can = c.estado === CANCELADA;
      return h('a', { class: 'item-cita' + (can ? ' cancelada' : ''), href: '#/dia/' + c.fecha, onclick: function () { S.resaltar = c.id; } },
        h('span', { class: 'f' }, h('b', null, mayuscula(fechaMedia(c.fecha))), h('span', { class: 'tenue' }, can ? 'Cancelada' : 'Cupo ' + posicion(c))),
        h('span', { class: 'crece' }, h('b', { class: 'nom' }, resaltarTexto(c.nombre, palabras)), h('span', { class: 'tenue' }, ' · exp. ', resaltarTexto(c.expediente || '—', [exp])),
          h('span', { class: 'tenue bloque-tel' }, [c.medico, lugarCorto(c.lugar), c.telefono ? 'Tel. ' + c.telefono : ''].filter(Boolean).join(' · '))),
        can ? h('span', { class: 'chip gris' }, 'Cancelada') : c.fecha >= hoy() ? h('span', { class: 'chip ok' }, 'Próxima') : h('span', { class: 'chip azul' }, 'Pasada'));
    };
    agregar(caja, [
      h('p', { class: 'tenue', style: 'margin:6px 2px 10px' }, plural(lista.length, 'cita encontrada', 'citas encontradas')),
      proximas.length ? [h('h3', { class: 'seccion-t' }, 'Próximas'), h('div', { class: 'lista-citas' }, proximas.map(item))] : null,
      anteriores.length ? [h('h3', { class: 'seccion-t' }, 'Anteriores y canceladas'), h('div', { class: 'lista-citas' }, anteriores.slice(0, 100).map(item))] : null
    ]);
  }

  /* ============================== administración ============================== */
  function vistaAdmin(main) {
    if (!S.usuarios) {
      main.appendChild(h('div', { class: 'vacio' }, 'Cargando…'));
      api('usuarios.listar').then(function (r) { S.usuarios = r.usuarios; if (ruta()[0] === 'admin') pintar(); })
        .catch(function (e) { if (ruta()[0] === 'admin') { main.textContent = ''; main.appendChild(h('div', { class: 'aviso error' }, e.message)); } });
      return;
    }
    agregar(main, h('div', { class: 'admin' }, panelSemana(), panelEspeciales(), panelUsuarios(), panelImportar()));
  }

  function panelSemana() {
    const entradas = {};
    const err = cajaError();
    const btn = h('button', { class: 'btn oscuro', type: 'submit' }, 'Guardar cupos');
    return h('section', { class: 'panel', id: 'panel-semana' }, h('h3', null, 'Cupos por día de la semana'),
      h('p', { class: 'sub' }, 'Cuántos Holter se colocan cada día. Use 0 para los días sin atención. Para una fecha en particular (asueto, vacaciones, equipo en mantenimiento) use la lista de abajo.'),
      h('form', { onsubmit: async function (ev) {
        ev.preventDefault();
        err.textContent = '';
        const semana = {};
        Object.keys(entradas).forEach(function (d) { semana[d] = entradas[d].value; });
        try {
          const r = await conBoton(btn, function () { return api('semana.guardar', { semana: semana }); });
          S.config = r.config;
          pintar();
          const rev = diasPorRevisar();
          tostada('Cupos guardados.' + (rev.length ? ' Hay citas por reagendar: revise el inicio.' : ''));
        } catch (e) { mostrarError(err, e); }
      } },
        h('div', { class: 'semana' }, NOMBRES_DIA.map(function (n, i) {
          entradas[i + 1] = h('input', { type: 'number', id: 'sem-' + (i + 1), min: '0', max: '30', step: '1', inputmode: 'numeric', value: String(S.config.semana[i + 1] || 0) });
          return h('div', { class: 'campo' }, h('label', { for: 'sem-' + (i + 1) }, mayuscula(n)), entradas[i + 1]);
        })), err, btn));
  }

  function panelEspeciales() {
    const grupos = agruparEspeciales(S.config.especiales).filter(function (g) { return S.verPasados || g.hasta >= hoy(); });
    const ocultos = agruparEspeciales(S.config.especiales).length - grupos.length;
    const desde = h('input', { type: 'date', id: 'esp-desde', min: S.verPasados ? null : hoy() });
    const hasta = h('input', { type: 'date', id: 'esp-hasta', min: S.verPasados ? null : hoy() });
    const cupos = h('input', { type: 'number', id: 'esp-cupos', min: '0', max: '30', value: '0', inputmode: 'numeric' });
    const motivo = h('input', { type: 'text', id: 'esp-motivo', maxlength: '80', list: 'motivos-dia', placeholder: 'Ej. Vacaciones' });
    const err = cajaError();
    const btn = h('button', { class: 'btn oscuro', type: 'submit' }, 'Agregar');
    desde.addEventListener('change', function () { if (!hasta.value || hasta.value < desde.value) hasta.value = desde.value; hasta.min = desde.value; });
    /** Fechas que se marcarán: una sola, o en un rango solo los días que normalmente tienen cupos (igual que el servidor). */
    const fechasDe = function (a, b) {
      const out = [];
      for (let f = a, i = 0; f <= b && i < 400; f = sumarDias(f, 1), i++) if (a === b || Number(S.config.semana[diaSemana(f)] || 0) > 0) out.push(f);
      return out;
    };
    const quitar = async function (g, b) {
      const texto = g.fechas.length > 1 ? textoRango(g.desde, g.hasta) + ' (' + plural(g.fechas.length, 'día', 'días') + ') volverá' : fechaLarga(g.desde) + ' volverá';
      if (!(await preguntar('¿Quitar de la lista?', texto + ' a tener los cupos normales de cada día de la semana.', 'Sí, quitar', 'Cancelar'))) return;
      try {
        const r = await conBoton(b, function () { return api('especial.eliminar', { fechas: g.fechas }); });
        S.config = r.config; pintar(); tostada(g.fechas.length > 1 ? 'Rango quitado de la lista.' : 'Día quitado de la lista.');
      } catch (x) { tostada(x.message, { error: true }); }
    };
    return h('section', { class: 'panel', id: 'panel-especiales' }, h('h3', null, 'Días sin atención o con cupos distintos'),
      h('p', { class: 'sub' }, 'Asuetos, vacaciones, mantenimiento del equipo o jornadas con más pacientes. Puede marcar un día o un rango completo (desde – hasta): en un rango solo se marcan los días que normalmente tienen cupos. Con 0 cupos el día queda cerrado; si ya tenía citas, la app las marca para reagendar.'),
      grupos.length ? h('ul', { class: 'lista-simple' }, grupos.map(function (g) {
        const porReagendar = g.fechas.reduce(function (n, f) { return n + (f >= hoy() ? Math.max(0, citasDia(f).length - g.cupos) : 0); }, 0);
        const conCitas = g.fechas.filter(function (f) { return citasDia(f).length; });
        return h('li', null, h('span', { class: 'crece' }, h('b', null, textoRango(g.desde, g.hasta)),
          ' · ' + (g.cupos ? plural(g.cupos, 'cupo', 'cupos') : 'Sin atención') + ' · ' + g.motivo + (g.fechas.length > 1 ? ' · ' + plural(g.fechas.length, 'día', 'días') : ''),
          porReagendar ? h('span', { class: 'chip alerta', style: 'margin-left:8px' }, plural(porReagendar, 'cita por reagendar', 'citas por reagendar')) : null),
          conCitas.length ? h('a', { class: 'btn chico', href: '#/dia/' + conCitas[0] }, 'Ver citas') : null,
          h('button', { class: 'btn chico peligro', onclick: function (ev) { quitar(g, ev.currentTarget); } }, 'Quitar'));
      })) : h('p', { class: 'tenue', style: 'margin:0' }, 'No hay días especiales próximos.'),
      ocultos || S.verPasados ? h('button', { class: 'limpiar', type: 'button', onclick: function () { S.verPasados = !S.verPasados; pintar(); } },
        S.verPasados ? 'Ocultar fechas pasadas' : 'Ver también ' + plural(ocultos, 'fecha pasada', 'fechas pasadas')) : null,
      h('h3', { style: 'margin-top:18px' }, 'Agregar día o rango'),
      h('datalist', { id: 'motivos-dia' }, MOTIVOS_DIA.map(function (m) { return h('option', { value: m }); })),
      h('form', { class: 'fila-form', onsubmit: async function (ev) {
        ev.preventDefault();
        err.textContent = '';
        if (!esFecha(desde.value)) { mostrarError(err, new Error('Elija la fecha de inicio ("Desde").')); return; }
        const fin = esFecha(hasta.value) ? hasta.value : desde.value;
        if (fin < desde.value) { mostrarError(err, new Error('"Hasta" es anterior a "Desde".')); return; }
        const c = Number(cupos.value || 0);
        const fechas = fechasDe(desde.value, fin);
        if (!fechas.length) { mostrarError(err, new Error('En ese rango no hay días de atención (según los cupos por día de la semana).')); return; }
        const afectadas = fechas.reduce(function (n, f) { return n + Math.max(0, citasDia(f).length - c); }, 0);
        if (afectadas && !(await preguntar('Hay citas en esas fechas', [plural(afectadas, 'cita agendada quedaría', 'citas agendadas quedarían') + ' fuera de cupo.',
          'Quedarán marcadas para reagendar. Avise a esos pacientes.'], 'Guardar de todos modos', 'Cancelar'))) return;
        try {
          const r = await conBoton(btn, function () { return api('especial.guardar', { desde: desde.value, hasta: fin, cupos: cupos.value, motivo: motivo.value }); });
          S.config = r.config;
          pintar();
          tostada(r.dias > 1 ? 'Se marcaron ' + r.dias + ' días de atención.' : 'Día guardado.');
        } catch (x) { mostrarError(err, x); }
      } },
        h('div', { class: 'campo' }, h('label', { for: 'esp-desde' }, 'Desde'), desde),
        h('div', { class: 'campo' }, h('label', { for: 'esp-hasta' }, 'Hasta (opcional)'), hasta),
        h('div', { class: 'campo chico' }, h('label', { for: 'esp-cupos' }, 'Cupos'), cupos),
        h('div', { class: 'campo' }, h('label', { for: 'esp-motivo' }, 'Motivo'), motivo), btn), err);
  }

  function panelUsuarios() {
    const actualizar = async function (cambio, mensaje) {
      try { const r = await api('usuarios.actualizar', cambio); S.usuarios = r.usuarios; pintar(); tostada(mensaje); } catch (e) { tostada(e.message, { error: true }); pintar(); }
    };
    const nu = { usuario: h('input', { type: 'text', id: 'nu-u', autocapitalize: 'none', autocomplete: 'off', placeholder: 'ej. lsalguero' }),
      nombre: h('input', { type: 'text', id: 'nu-n', autocomplete: 'off', placeholder: 'Nombre completo' }),
      rol: selector(ROLES, 'agenda', { id: 'nu-r' }),
      clave: h('input', { type: 'text', id: 'nu-c', autocomplete: 'off', placeholder: 'Mínimo 8 caracteres' }) };
    const errU = cajaError();
    return h('section', { class: 'panel', id: 'panel-usuarios' }, h('h3', null, 'Usuarios de la agenda'),
      h('p', { class: 'sub' }, 'Cada persona debe tener su propio usuario. "Agenda" agenda, modifica y cancela citas; "Solo consulta" solo ve la agenda; el administrador además gestiona usuarios y días. Para entrar desde SIC sin escribir la contraseña, use el mismo usuario y contraseña que en SIC.'),
      h('ul', { class: 'lista-simple' }, S.usuarios.map(function (x) {
        const propio = x.usuario === S.usuario.usuario;
        return h('li', null, h('span', { class: 'crece' }, h('b', null, x.nombre), ' · ' + x.usuario + (x.activo ? '' : ' (inactivo)') + (x.debe_cambiar ? ' · clave temporal' : '')),
          selector(ROLES, x.rol, { style: 'width:auto', disabled: propio, 'aria-label': 'Rol de ' + x.usuario,
            onchange: function (ev) { actualizar({ usuario: x.usuario, rol: ev.target.value }, 'Rol actualizado.'); } }),
          h('button', { class: 'btn chico', onclick: function () { restablecer(x); } }, 'Nueva contraseña'),
          propio ? null : h('button', { class: 'btn chico' + (x.activo ? ' peligro' : ''), onclick: function () { actualizar({ usuario: x.usuario, activo: !x.activo }, x.activo ? 'Usuario desactivado.' : 'Usuario activado.'); } }, x.activo ? 'Desactivar' : 'Activar'));
      })),
      h('h3', { style: 'margin-top:18px' }, 'Crear usuario'),
      h('form', { class: 'fila-form', onsubmit: async function (ev) {
        ev.preventDefault();
        errU.textContent = '';
        try {
          const r = await api('usuarios.crear', { usuario: nu.usuario.value, nombre: nu.nombre.value, rol: nu.rol.value, clave: nu.clave.value });
          S.usuarios = r.usuarios;
          pintar();
          tostada('Usuario creado. Entréguele su contraseña temporal en persona.');
        } catch (e) { mostrarError(errU, e); }
      } },
        h('div', { class: 'campo' }, h('label', { for: 'nu-u' }, 'Usuario'), nu.usuario),
        h('div', { class: 'campo' }, h('label', { for: 'nu-n' }, 'Nombre'), nu.nombre),
        h('div', { class: 'campo' }, h('label', { for: 'nu-r' }, 'Rol'), nu.rol),
        h('div', { class: 'campo' }, h('label', { for: 'nu-c' }, 'Contraseña temporal'), nu.clave),
        h('button', { class: 'btn oscuro', type: 'submit' }, 'Crear usuario')),
      errU);
  }
  function restablecer(x) {
    modalChico('Nueva contraseña para ' + x.usuario, function (cerrar) {
      const err = cajaError();
      const clave = h('input', { type: 'text', id: 'rs-c', autocomplete: 'off', 'data-foco': true });
      return h('form', { onsubmit: async function (ev) {
        ev.preventDefault();
        try { const r = await api('usuarios.restablecer', { usuario: x.usuario, clave: clave.value }); S.usuarios = r.usuarios; cerrar(); pintar(); tostada('Contraseña temporal asignada.'); } catch (e) { mostrarError(err, e); }
      } }, h('p', { style: 'margin-top:0' }, 'Se le pedirá cambiarla la próxima vez que ingrese.'),
        h('div', { class: 'campo' }, h('label', { for: 'rs-c' }, 'Contraseña temporal (mínimo 8 caracteres)'), clave), err,
        h('button', { class: 'btn primario ancho', type: 'submit' }, 'Asignar'));
    });
  }

  /** Lee un CSV con comillas (el que genera Excel o el instalador). */
  function leerCSV(texto) {
    const filas = [];
    let f = [], c = '', q = false;
    texto = texto.replace(/^﻿/, '');
    const sep = (texto.split('\n')[0].match(/;/g) || []).length > (texto.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
    for (let i = 0; i < texto.length; i++) {
      const ch = texto[i];
      if (q) { if (ch === '"') { if (texto[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; }
      else if (ch === '"') q = true;
      else if (ch === sep) { f.push(c); c = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && texto[i + 1] === '\n') i++; f.push(c); filas.push(f); f = []; c = ''; }
      else c += ch;
    }
    if (c || f.length) { f.push(c); filas.push(f); }
    const cab = (filas.shift() || []).map(function (x) { return norm(x).trim(); });
    if (cab.indexOf('fecha') < 0 || cab.indexOf('cupo') < 0 || cab.indexOf('nombre') < 0) throw new Error('El archivo no tiene las columnas esperadas (fecha, cupo, expediente, nombre…). Use el archivo que viene con la instalación.');
    return filas.filter(function (x) { return x.some(function (v) { return String(v).trim(); }); }).map(function (x) {
      const o = {};
      COLUMNAS_CSV.forEach(function (k) { const i = cab.indexOf(k); o[k] = i >= 0 ? String(x[i] || '').trim() : ''; });
      return o;
    });
  }
  function panelImportar() {
    const I = S.importacion;
    const err = cajaError();
    const archivo = h('input', { type: 'file', id: 'imp-archivo', accept: '.csv,text/csv', onchange: function (ev) {
      const f = ev.target.files && ev.target.files[0];
      if (!f) return;
      const lector = new FileReader();
      lector.onload = function () {
        try {
          const filas = leerCSV(String(lector.result));
          const fechas = filas.map(function (x) { return x.fecha; }).filter(esFecha).sort();
          const ya = filas.filter(function (x) { return citasDia(x.fecha).some(function (c) { return Number(c.cupo) === Number(x.cupo); }); }).length;
          S.importacion = { nombre: f.name, filas: filas, desde: fechas[0], hasta: fechas[fechas.length - 1], ya: ya };
        } catch (e) { S.importacion = { error: e.message }; }
        pintar();
      };
      lector.readAsText(f, 'utf-8');
    } });
    const importar = async function (btn) {
      const lotes = [];
      for (let i = 0; i < I.filas.length; i += 500) lotes.push(I.filas.slice(i, i + 500));
      let importadas = 0;
      const omitidas = [];
      try {
        await conBoton(btn, async function () {
          for (let k = 0; k < lotes.length; k++) {
            const r = await api('citas.importar', { filas: lotes[k] });
            importadas += r.importadas;
            r.omitidas.forEach(function (o) { omitidas.push({ fila: o.fila + k * 500, motivo: o.motivo }); });
          }
        });
        S.importacion = { resultado: { importadas: importadas, omitidas: omitidas } };
        await sincronizar(true);
        pintar();
        tostada(plural(importadas, 'cita importada', 'citas importadas') + '.');
      } catch (e) { mostrarError(err, e); }
    };
    let cuerpo;
    if (I && I.resultado) {
      cuerpo = [h('div', { class: 'aviso ok' }, h('strong', null, plural(I.resultado.importadas, 'cita importada', 'citas importadas')),
        I.resultado.omitidas.length ? plural(I.resultado.omitidas.length, 'fila omitida', 'filas omitidas') + ':' : 'No se omitió ninguna fila.'),
        I.resultado.omitidas.length ? h('ul', { class: 'omitidas' }, I.resultado.omitidas.slice(0, 30).map(function (o) { return h('li', null, 'Fila ' + o.fila + ': ' + o.motivo); })) : null,
        h('p', { class: 'tenue' }, 'Por privacidad, borre el archivo CSV de la computadora cuando termine.'),
        h('button', { class: 'btn', onclick: function () { S.importacion = null; pintar(); } }, 'Listo')];
    } else if (I && I.filas) {
      const btn = h('button', { class: 'btn primario', id: 'imp-confirmar', onclick: function (ev) { importar(ev.currentTarget); } }, 'Importar ' + plural(I.filas.length, 'cita', 'citas'));
      cuerpo = [h('div', { class: 'aviso info' }, h('strong', null, I.nombre + ': ' + plural(I.filas.length, 'cita', 'citas')),
        'Del ' + fechaCorta(I.desde) + ' al ' + fechaCorta(I.hasta) + '.' + (I.ya ? ' ' + plural(I.ya, 'cupo ya está ocupado', 'cupos ya están ocupados') + ' en la agenda: esas filas se omitirán.' : '')),
        err, h('div', { class: 'acciones-ficha' }, btn, h('button', { class: 'btn', onclick: function () { S.importacion = null; pintar(); } }, 'Cancelar'))];
    } else {
      cuerpo = [I && I.error ? h('div', { class: 'aviso error' }, I.error) : null, h('div', { class: 'campo' }, h('label', { for: 'imp-archivo' }, 'Archivo CSV'), archivo)];
    }
    return h('section', { class: 'panel', id: 'panel-importar' }, h('h3', null, 'Importar la agenda anterior'),
      h('p', { class: 'sub' }, 'Para pasar una sola vez las citas de la agenda en Excel. Use el archivo "citas_anteriores_holter.csv" que viene con la instalación. Si un cupo ya está ocupado, esa fila se omite: no se duplican citas.'),
      cuerpo);
  }

  /* ============================== arranque ============================== */
  let rutaAnterior = location.hash;
  let ignorarCambio = false;
  window.addEventListener('hashchange', function () {
    if (ignorarCambio) { ignorarCambio = false; return; }
    const F = S.form;
    const r = ruta();
    if (F && F.sucio && !F.enviado && F.clave !== r.join('/') && S.token) {
      if (!confirm('La cita no se ha guardado. ¿Salir de todos modos?')) { ignorarCambio = true; location.hash = rutaAnterior; return; }
    }
    if (!F || F.clave !== r.join('/')) S.form = null;
    if (r[0] !== 'admin') { S.usuarios = null; if (S.importacion && !S.importacion.filas) S.importacion = null; }
    if (r[0] !== 'dia' && r[0] !== 'buscar') S.resaltar = '';
    rutaAnterior = location.hash;
    $capas.textContent = '';
    document.body.style.overflow = '';
    window.scrollTo(0, 0);
    pintar();
  });
  window.addEventListener('beforeunload', function (ev) { if (S.form && S.form.sucio && !S.form.enviado) { ev.preventDefault(); ev.returnValue = ''; } });
  document.addEventListener('visibilitychange', function () { if (!document.hidden && S.token && S.sincronizado) sincronizar(true); });
  setInterval(function () { if (!document.hidden && S.token && S.sincronizado && !modalesAbiertos()) sincronizar(true); }, 120000);

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () { /* sin modo offline */ }); });
  }

  /* ---- Entrada directa desde SIC (inicio de sesión único) ----
     SIC abre esta app con #pase=…: el pase se borra de la dirección al instante y se canjea por una sesión normal.
     La plataforma decide con su propia hoja si la persona está activa y qué rol tiene. */
  const paseSIC = (function () {
    const m = /^#pase=([A-Za-z0-9_\-.]+)/.exec(location.hash);
    if (!m) return '';
    try { history.replaceState(null, '', location.pathname + location.search + '#/'); } catch (e) { /* navegador antiguo */ }
    rutaAnterior = '#/';
    return m[1];
  })();
  if (paseSIC) {
    $app.textContent = '';
    $app.appendChild(h('p', { class: 'cargando-inicial' }, 'Entrando desde SIC…'));
    guardarToken('');
    api('sso.canjear', { pase: paseSIC }).then(function (r) {
      return entrar(r).catch(function (e) {
        if (e.code === 'SESION') return;
        if (e.code === 'RED') pintarAcceso(e.message); else cerrarSesion(e.message);
      });
    }, function (e) {
      S.token = '';
      S.usuario = null;
      pintarAcceso('No se pudo entrar directamente desde SIC: ' + e.message + ' Ingrese con su usuario y contraseña de esta plataforma.');
    });
  } else {
    S.token = leerToken();
    if (S.token) { $app.textContent = ''; $app.appendChild(h('p', { class: 'cargando-inicial' }, 'Cargando…')); iniciar(); } else pintarAcceso();
  }
})();
