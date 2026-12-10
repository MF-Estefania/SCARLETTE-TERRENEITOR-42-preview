"use strict";

document.addEventListener("scarlette:sesion-verificada", async evento => {
  const usuario = evento.detail?.usuario;
  if (!usuario || document.getElementById("user-panel-tabs")) return;

  const rol = usuario.rol;
  const shell = document.querySelector(".app-shell");

  // Añadir la clase fundamental para activar todos los estilos de navegación de SCARLETTE
  document.body.classList.add("user-navigation");

  // Modo Invitado (demostración temporal + catálogo comercial)
  if (rol === "invitado") {
    await configurarModoInvitado(shell);
    return;
  }

  // 1. Crear el HUD de Vehículo Conectado (Cabina de Control)
  const esAdmin = rol === "administradora" || rol === "administrador";
  const hud = document.createElement("div");
  hud.id = "vehicle-hud-banner";
  hud.className = "vehicle-hud glass-card mb-3";
  hud.innerHTML = `
    <div class="d-flex align-items-center gap-3">
      <div class="hud-icon-box">
        <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M5 13 8 7h8l3 6M3 13h18v5h-2m-14 0H3v-5m5 5h8M9 10h6"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="18" r="3"/></svg>
      </div>
      <div>
        <div class="d-flex align-items-center flex-wrap gap-2">
          <span class="hud-title">Unidad Conectada:</span>
          <span id="hud-unit-name" class="hud-name">Cargando unidad...</span>
          <span id="hud-unit-badge" class="badge-scarlette-vendido">Verificando</span>
        </div>
        <div class="hud-meta">
          <span>Serie: <span id="hud-unit-sn" class="hud-sn">—</span></span> · 
          <span>Control: <strong id="hud-unit-control" style="color:#ffffff">ESP8266</strong></span> · 
          <span>Propietario: <strong id="hud-unit-owner" style="color:var(--pink-light)">${usuario.nombre_usuario || "usuario"}</strong></span>
        </div>
      </div>
    </div>
    <div class="d-flex align-items-center gap-2">
      <label for="hud-unit-select" class="small text-muted m-0" style="color:#d5cbe0 !important">Cambiar Unidad:</label>
      <select id="hud-unit-select" class="form-select form-select-sm hud-select">
        <option value="">Cargando unidades...</option>
      </select>
    </div>
  `;

  // 2. Contenedor de Pestañas
  const navigation = document.createElement("div");
  navigation.id = "user-panel-tabs";
  navigation.className = "user-panel-tabs";
  navigation.setAttribute("role", "tablist");
  navigation.setAttribute("aria-label", "Navegación del sistema");

  // Configuración de pestañas según rol
  let tabConfigs = [];
  if (rol === "administradora" || rol === "administrador") {
    tabConfigs = [
      { id: "admin", label: "ADMINISTRACIÓN", className: "user-admin-panel" },
      { id: "control", label: "CONTROL", className: "user-control-panel" },
      { id: "monitoring", label: "MONITOREO", className: "user-monitoring-panel glass-card" }
    ];
  } else {
    tabConfigs = [
      { id: "control", label: "CONTROL", className: "user-control-panel" },
      { id: "monitoring", label: "MONITOREO", className: "user-monitoring-panel glass-card" },
      { id: "demos", label: "MIS DEMOS", className: "user-demos-panel" }
    ];
  }

  const panels = tabConfigs.map(cfg => {
    const p = document.createElement("section");
    // El panel de monitoreo DEBE llamarse 'user-monitoring-panel' para heredar el layout completo de 4.2
    p.id = cfg.id === "monitoring" ? "user-monitoring-panel" : `panel-${cfg.id}`;
    p.className = cfg.className;
    p.setAttribute("role", "tabpanel");
    p.setAttribute("aria-labelledby", `tab-${cfg.id}`);
    p.tabIndex = 0;
    p.hidden = true;
    return p;
  });

  const layout = shell.querySelector(".control-layout");
  const stopBand = shell.querySelector(".stop-band");
  const events = shell.querySelector(".events-disclosure");

  shell.insertBefore(hud, layout);
  shell.insertBefore(navigation, layout);
  panels.forEach(p => shell.insertBefore(p, layout));

  // Control panel alberga el joystick y controles
  const controlPanel = panels.find(p => p.id === "panel-control");
  if (controlPanel && layout) {
    controlPanel.append(layout, stopBand);
    configurarControlesAvanzados(layout, shell);
  }

  // Monitoring panel: ocultar la bandeja de eventos WebSocket repetitiva para dar espacio completo a las 10 filas
  const monitorPanel = panels.find(p => p.id === "user-monitoring-panel");
  if (events) {
    events.hidden = true;
    events.style.display = "none";
  }

  // Selector de HUD dinámico según rol y asignaciones reales en RDS
  const hudSelect = hud.querySelector("#hud-unit-select");
  let unidadesDisponibles = [];
  let selectedIndex = 0;
  let switching = false;

  function etiquetaEstadoOpcion(estado) {
    if (estado === "exhibicion") return "Demo";
    if (estado === "vendido") return "Vendido";
    if (estado === "mantenimiento") return "Mant.";
    return "Stock";
  }

  function aplicarBloqueoControlAdmin(bloqueado) {
    window.SCARLETTE_CONFIG = Object.assign({}, window.SCARLETTE_CONFIG, {
      ADMIN_CONTROL_BLOQUEADO: Boolean(bloqueado)
    });
    if (!controlPanel) return;

    controlPanel.classList.toggle("admin-control-locked", Boolean(bloqueado));
    const selectores = [
      ".direction",
      ".joystick-center",
      ".movement[data-command]",
      ".emergency-stop",
      ".demo-card .neon-button",
      ".demo-card .outline-button",
      "#btn-ejecutar-custom"
    ];
    selectores.forEach(sel => {
      controlPanel.querySelectorAll(sel).forEach(el => {
        el.disabled = Boolean(bloqueado);
      });
    });

    const joyCard = controlPanel.querySelector(".joystick-card");
    if (!joyCard) return;
    let overlay = joyCard.querySelector("#admin-sold-lock-overlay");
    if (bloqueado) {
      if (!overlay) {
        overlay = document.createElement("div");
        overlay.id = "admin-sold-lock-overlay";
        overlay.className = "admin-sold-lock-overlay";
        overlay.setAttribute("role", "status");
        overlay.innerHTML = `
          <div class="admin-sold-lock-box">
            <span class="admin-sold-lock-title">🔒 Control exclusivo del propietario</span>
            <p class="admin-sold-lock-desc">Unidad vendida (monitoreo en solo lectura). Cambia el estado a <strong>Mantenimiento</strong> en Administración para soporte técnico.</p>
          </div>
        `;
        joyCard.appendChild(overlay);
      }
      overlay.hidden = false;
    } else if (overlay) {
      overlay.hidden = true;
    }
  }

  function aplicarUnidadHUD(u) {
    const estado = String(u.estado_comercial || "").toLowerCase();
    const nombreBase = u.nombre || "Terreneitor";
    const modelo = (u.nombre_modelo || u.modelo) ? String(u.nombre_modelo || u.modelo).trim() : "";
    const titulo = modelo && modelo.toUpperCase().includes(nombreBase.toUpperCase())
      ? `#${u.id_vehiculo} ${modelo}`
      : (modelo && !nombreBase.toUpperCase().includes(modelo.toUpperCase())
          ? `#${u.id_vehiculo} ${nombreBase} · ${modelo}`
          : `#${u.id_vehiculo} ${nombreBase}`);

    hud.querySelector("#hud-unit-name").textContent = titulo;
    hud.querySelector("#hud-unit-sn").textContent = u.numero_serie || "S/N";
    const ctrlEl = hud.querySelector("#hud-unit-control");
    if (ctrlEl) ctrlEl.textContent = u.microcontrolador || "ESP8266";

    const badge = hud.querySelector("#hud-unit-badge");
    if (estado === "exhibicion") {
      badge.className = "badge-scarlette-exhibicion";
      badge.textContent = "Unidad de Exhibición";
    } else if (estado === "vendido") {
      badge.className = "badge-scarlette-vendido";
      badge.textContent = esAdmin ? "Vendido · Solo monitoreo" : "Vendido · Asignado";
    } else if (estado === "mantenimiento") {
      badge.className = "badge-scarlette-exhibicion";
      badge.textContent = "Mantenimiento";
    } else {
      badge.className = "badge-scarlette-disponible";
      badge.textContent = "Disponible · Stock";
    }

    const propietario = u.propietario
      || (!esAdmin ? (usuario.nombre_usuario || "usuario") : (estado === "exhibicion" ? "Empresa (Demo)" : "Stock Empresa"));
    hud.querySelector("#hud-unit-owner").textContent = propietario;

    // Actualizar imagen central de CONTROL según el modelo de la unidad activa
    const artBox = controlPanel?.querySelector(".vehicle-art");
    const artImg = artBox?.querySelector("img");
    if (artBox && artImg) {
      const imgModelo = String(u.imagen_url || "").trim();
      const usarBannerTerreneitor = !imgModelo
        || imgModelo.endsWith("scarlette-terreneitor.png")
        || (Number(u.id_modelo) === 1 && imgModelo.endsWith("vehiculo-terreneitor.jpg"));
      if (usarBannerTerreneitor) {
        artBox.classList.remove("custom-vehicle-photo");
        artImg.src = "assets/img/scarlette-terreneitor.png";
        artImg.alt = "Terreneitor rosa y negro sobre una plataforma luminosa, junto al logotipo Scarlette";
      } else {
        artBox.classList.add("custom-vehicle-photo");
        artImg.src = imgModelo.startsWith("assets/img/") ? `${imgModelo}?v=neon-1` : imgModelo;
        artImg.alt = `${u.nombre || u.nombre_modelo || "Vehículo IoT"}`;
      }
    }

    if (esAdmin) {
      aplicarBloqueoControlAdmin(estado === "vendido");
    }
  }

  async function cargarUnidadesHUD() {
    const endpoint = esAdmin ? "/admin/unidades" : "/mis-vehiculos";
    try {
      const resp = await window.SCARLETTE_API.solicitar(endpoint, { method: "GET" });
      unidadesDisponibles = Array.isArray(resp) ? resp : [];
    } catch (e) {
      console.warn("SCARLETTE: no se pudo obtener la lista de unidades:", e);
      unidadesDisponibles = [];
    }

    if (!hudSelect) return;
    hudSelect.replaceChildren();

    if (unidadesDisponibles.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "Sin unidades asignadas";
      hudSelect.appendChild(opt);
      hudSelect.disabled = true;

      hud.querySelector("#hud-unit-name").textContent = "Sin unidad asignada";
      hud.querySelector("#hud-unit-sn").textContent = "—";
      const badge = hud.querySelector("#hud-unit-badge");
      badge.className = "badge-scarlette-exhibicion";
      badge.textContent = "Sin asignación";
      hud.querySelector("#hud-unit-owner").textContent = usuario.nombre_usuario || "usuario";

      window.SCARLETTE_CONFIG = Object.assign({}, window.SCARLETTE_CONFIG, { VEHICLE_ID: null });
      window.SCARLETTE_CONTROLS?.cargarDemos?.();
      return;
    }

    unidadesDisponibles.forEach(u => {
      const opt = document.createElement("option");
      opt.value = String(u.id_vehiculo);
      opt.textContent = `#${u.id_vehiculo} ${u.nombre} (${etiquetaEstadoOpcion(u.estado_comercial)})`;
      hudSelect.appendChild(opt);
    });
    hudSelect.disabled = false;

    const idActual = Number(window.SCARLETTE_CONFIG?.VEHICLE_ID);
    const unidadInicial = unidadesDisponibles.find(u => Number(u.id_vehiculo) === idActual) || unidadesDisponibles[0];
    const idAnterior = idActual;

    hudSelect.value = String(unidadInicial.id_vehiculo);
    window.SCARLETTE_CONFIG = Object.assign({}, window.SCARLETTE_CONFIG, { VEHICLE_ID: Number(unidadInicial.id_vehiculo) });
    aplicarUnidadHUD(unidadInicial);

    if (Number(unidadInicial.id_vehiculo) !== idAnterior) {
      window.SCARLETTE_WS?.reconectar?.();
      window.SCARLETTE_CONNECTIONS?.solicitarActualizacion?.();
      window.SCARLETTE_CONTROLS?.cargarDemos?.();
      document.dispatchEvent(new CustomEvent("scarlette:panel-cambiado", {
        detail: { panel: tabConfigs[selectedIndex]?.id || "control", vehiculoId: Number(unidadInicial.id_vehiculo) }
      }));
    }
  }

  hudSelect?.addEventListener("change", async () => {
    const nuevoId = parseInt(hudSelect.value, 10);
    const unidad = unidadesDisponibles.find(u => Number(u.id_vehiculo) === nuevoId);
    if (!unidad) return;

    window.SCARLETTE_CONFIG = Object.assign({}, window.SCARLETTE_CONFIG, { VEHICLE_ID: nuevoId });
    aplicarUnidadHUD(unidad);

    // Actualizar telemetría, WebSocket, DEMOs y vista activa
    window.SCARLETTE_WS?.reconectar?.();
    window.SCARLETTE_CONNECTIONS?.solicitarActualizacion?.();
    window.SCARLETTE_CONTROLS?.cargarDemos?.();

    if (tabConfigs[selectedIndex]?.id === "demos" && window.SCARLETTE_DEMOS_EDITOR) {
      await window.SCARLETTE_DEMOS_EDITOR.renderizarEn(panels[selectedIndex], nuevoId);
    }

    document.dispatchEvent(new CustomEvent("scarlette:panel-cambiado", {
      detail: { panel: tabConfigs[selectedIndex]?.id || "control", vehiculoId: nuevoId }
    }));
  });

  const buttons = tabConfigs.map((cfg, index) => {
    const tab = document.createElement("button");
    tab.type = "button";
    tab.id = `tab-${cfg.id}`;
    tab.textContent = cfg.label;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", panels[index].id);
    tab.setAttribute("aria-selected", String(index === 0));
    tab.tabIndex = index === 0 ? 0 : -1;
    navigation.append(tab);

    tab.addEventListener("click", async () => {
      if (switching || selectedIndex === index) return;
      switching = true;
      try {
        if (tabConfigs[selectedIndex]?.id === "control" && window.SCARLETTE_CONTROLS?.prepararOcultacion) {
          try {
            await window.SCARLETTE_CONTROLS.prepararOcultacion();
          } catch (e) {
            console.warn("Aviso en prepararOcultacion:", e);
          }
        }

        panels[selectedIndex].hidden = true;
        selectedIndex = index;
        panels[selectedIndex].hidden = false;

        buttons.forEach((b, i) => {
          b.setAttribute("aria-selected", String(i === selectedIndex));
          b.tabIndex = i === selectedIndex ? 0 : -1;
        });

        tab.focus();

        if (cfg.id === "admin" && window.SCARLETTE_ADMIN) {
          await window.SCARLETTE_ADMIN.renderizarEn(panels[index]);
        } else if (cfg.id === "demos" && window.SCARLETTE_DEMOS_EDITOR) {
          const vId = window.SCARLETTE_CONFIG?.VEHICLE_ID;
          if (vId) {
            await window.SCARLETTE_DEMOS_EDITOR.renderizarEn(panels[index], vId);
          } else {
            panels[index].innerHTML = '<div class="glass-card p-3 text-center text-muted">Aún no tienes una unidad asignada para administrar DEMOs.</div>';
          }
        }

        document.dispatchEvent(new CustomEvent("scarlette:panel-cambiado", {
          detail: { panel: cfg.id }
        }));
      } finally {
        switching = false;
      }
    });

    return tab;
  });

  // Mostrar el panel inicial
  panels[0].hidden = false;
  document.addEventListener("scarlette:unidades-actualizadas", () => {
    void cargarUnidadesHUD();
  });
  await cargarUnidadesHUD();
  if (tabConfigs[0].id === "admin" && window.SCARLETTE_ADMIN) {
    await window.SCARLETTE_ADMIN.renderizarEn(panels[0]);
  }
});

async function configurarModoInvitado(shell) {
  const api = window.SCARLETTE_API;
  const idInicial = window.SCARLETTE_CONFIG.EXHIBITION_VEHICLE_ID || 2;
  window.SCARLETTE_CONFIG = Object.assign({}, window.SCARLETTE_CONFIG, {
    VEHICLE_ID: idInicial
  });

  const layout = shell.querySelector(".control-layout");
  const stopBand = shell.querySelector(".stop-band");
  const events = shell.querySelector(".events-disclosure");

  // Ocultar la bandeja repetitiva de eventos WebSocket (igual que en Admin/Usuario) para garantizar 0 scroll
  if (events) {
    events.hidden = true;
    events.style.display = "none";
  }

  // 1. Banner HUD de Invitado (mismas clases que Admin/Usuario para heredar 100% la responsiva)
  let segundosRestantes = 900; // 15 minutos
  let intervalo = null;
  let tokenReservaActual = api.obtenerTokenInvitado?.() || null;

  const banner = document.createElement("div");
  banner.id = "vehicle-hud-banner";
  banner.className = "vehicle-hud glass-card mb-3";
  banner.innerHTML = `
    <div class="d-flex align-items-center gap-3">
      <div class="hud-icon-box">
        <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M5 13 8 7h8l3 6M3 13h18v5h-2m-14 0H3v-5m5 5h8M9 10h6"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="18" r="3"/></svg>
      </div>
      <div>
        <div class="d-flex align-items-center flex-wrap gap-2">
          <span class="badge-scarlette-exhibicion">Invitado</span>
          <span id="hud-unit-name" class="hud-name">Unidad #${idInicial} Terreneitor Exhibición</span>
        </div>
        <div class="hud-meta">
          <span>Tiempo Restante: <strong id="timer-invitado" style="color:#ffc107">15:00</strong></span> ·
          <span id="guest-session-state">Conectando demostración en vivo...</span>
        </div>
      </div>
    </div>
    <div class="d-flex align-items-center gap-2">
      <button id="btn-finalizar-demo-invitado" type="button" class="outline-button-sm" style="white-space:nowrap">Finalizar Demostración</button>
    </div>
  `;

  // 2. Pestañas de Invitado: libre cambio entre DEMO EN VIVO y CATÁLOGO en cualquier momento
  const navigation = document.createElement("div");
  navigation.id = "user-panel-tabs";
  navigation.className = "user-panel-tabs";
  navigation.setAttribute("role", "tablist");
  navigation.setAttribute("aria-label", "Navegación de invitado");

  const guestTabs = [
    { id: "control", label: "DEMO EN VIVO", panelId: "panel-control", className: "user-control-panel" },
    { id: "catalogo", label: "CATÁLOGO", panelId: "panel-catalogo", className: "guest-catalog-panel" }
  ];

  const panels = guestTabs.map(cfg => {
    const sec = document.createElement("section");
    sec.id = cfg.panelId;
    sec.className = cfg.className;
    sec.setAttribute("role", "tabpanel");
    sec.setAttribute("aria-labelledby", `tab-${cfg.id}`);
    sec.tabIndex = 0;
    sec.hidden = true;
    return sec;
  });

  shell.insertBefore(banner, layout);
  shell.insertBefore(navigation, layout);
  panels.forEach(p => shell.insertBefore(p, layout));

  // Mover el control existente al panel DEMO EN VIVO (conserva 100% la responsiva de Control)
  const controlPanel = panels[0];
  if (controlPanel && layout) {
    controlPanel.append(layout, stopBand);
  }
  const catalogPanel = panels[1];

  let selectedIndex = 0;
  const tabButtons = guestTabs.map((cfg, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = `tab-${cfg.id}`;
    btn.textContent = cfg.label;
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-controls", cfg.panelId);
    btn.setAttribute("aria-selected", String(idx === 0));
    btn.tabIndex = idx === 0 ? 0 : -1;
    navigation.append(btn);
    btn.addEventListener("click", () => activarPestana(idx));
    return btn;
  });

  async function activarPestana(idx) {
    if (selectedIndex === idx && !panels[idx].hidden) return;
    if (guestTabs[selectedIndex]?.id === "control" && window.SCARLETTE_CONTROLS?.prepararOcultacion) {
      try {
        await window.SCARLETTE_CONTROLS.prepararOcultacion();
      } catch (e) {
        console.warn("Aviso al pausar control invitado:", e);
      }
    }
    panels[selectedIndex].hidden = true;
    selectedIndex = idx;
    panels[selectedIndex].hidden = false;
    tabButtons.forEach((b, i) => {
      b.setAttribute("aria-selected", String(i === selectedIndex));
      b.tabIndex = i === selectedIndex ? 0 : -1;
    });
    if (guestTabs[idx].id === "catalogo") {
      await cargarCatalogoInvitado();
    }
  }

  function actualizarReloj() {
    const timerElem = banner.querySelector("#timer-invitado");
    if (!timerElem) return;
    const mins = String(Math.floor(Math.max(segundosRestantes, 0) / 60)).padStart(2, "0");
    const secs = String(Math.max(segundosRestantes, 0) % 60).padStart(2, "0");
    timerElem.textContent = `${mins}:${secs}`;
  }

  async function finalizarYRedirigir(motivoAlerta = null) {
    if (intervalo) {
      clearInterval(intervalo);
      intervalo = null;
    }
    if (motivoAlerta) alert(motivoAlerta);
    const vId = window.SCARLETTE_CONFIG?.VEHICLE_ID || idInicial;
    try {
      if (tokenReservaActual) {
        await api.solicitar("/invitado/liberar-demo", {
          method: "POST",
          body: JSON.stringify({ id_vehiculo: vId, token_sesion: tokenReservaActual })
        });
      } else {
        await api.solicitar(`/vehiculos/${vId}/detener`, { method: "POST" });
      }
    } catch (e) {
      console.warn("Aviso al liberar demostración:", e);
    } finally {
      try {
        await window.SCARLETTE_AUTH?.cerrarSesion?.();
      } catch {
        // continuar al login
      }
      api.limpiarToken();
      window.location.replace("index.html");
    }
  }

  async function iniciarReservaVehiculo(idVehiculo, nombreUnidad = null) {
    const estadoEl = banner.querySelector("#guest-session-state");
    const nombreEl = banner.querySelector("#hud-unit-name");
    const vAnterior = window.SCARLETTE_CONFIG?.VEHICLE_ID;

    // Si cambia de unidad en exhibición, liberar reserva previa primero
    if (tokenReservaActual && vAnterior && vAnterior !== idVehiculo) {
      await api.solicitar("/invitado/liberar-demo", {
        method: "POST",
        body: JSON.stringify({ id_vehiculo: vAnterior, token_sesion: tokenReservaActual })
      }).catch(() => {});
      tokenReservaActual = null;
      api.establecerTokenInvitado(null);
    }

    window.SCARLETTE_CONFIG = Object.assign({}, window.SCARLETTE_CONFIG, { VEHICLE_ID: idVehiculo });
    if (nombreEl) {
      nombreEl.textContent = nombreUnidad
        ? `Unidad #${idVehiculo} ${nombreUnidad}`
        : `Unidad #${idVehiculo} Terreneitor Exhibición`;
    }

    try {
      const res = await api.solicitar("/invitado/solicitar-demo", {
        method: "POST",
        body: JSON.stringify({ id_vehiculo: idVehiculo })
      });
      tokenReservaActual = res.token_sesion;
      api.establecerTokenInvitado(tokenReservaActual);
      segundosRestantes = Number(res.duracion_segundos) || 900;
      actualizarReloj();
      if (estadoEl) estadoEl.textContent = "Comandos habilitados en vivo";

      if (intervalo) clearInterval(intervalo);
      intervalo = setInterval(() => {
        segundosRestantes--;
        actualizarReloj();
        if (segundosRestantes <= 0) {
          void finalizarYRedirigir("Tu tiempo de demostración (15 min) ha concluido. El vehículo se detuvo con seguridad.");
        }
      }, 1000);
    } catch (err) {
      if (estadoEl) {
        estadoEl.textContent = err.message || "Unidad temporalmente ocupada — explora el Catálogo";
      }
    }

    // Reconectar WebSocket y cargar comandos + DEMOs reales de la unidad en exhibición
    window.SCARLETTE_WS?.reconectar?.();
    window.SCARLETTE_CONNECTIONS?.solicitarActualizacion?.();
    await window.SCARLETTE_CONTROLS?.cargarComandos?.();
    await window.SCARLETTE_CONTROLS?.cargarDemos?.();
  }

  async function cargarCatalogoInvitado() {
    catalogPanel.innerHTML = `
      <div class="glass-card guest-catalog-card">
        <div class="d-flex justify-content-between align-items-center mb-2 pb-2 border-bottom" style="border-color:#60405b !important">
          <h2 class="card-heading m-0" style="border:none; font-size:16px">
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M5 13 8 7h8l3 6M3 13h18v5h-2m-14 0H3v-5m5 5h8M9 10h6"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="18" r="3"/></svg>
            Catálogo Comercial de Vehículos IoT
          </h2>
          <button id="btn-refrescar-catalogo" type="button" class="neon-button py-1 px-3" style="width:auto; font-size:12px">↻ Actualizar</button>
        </div>
        <div id="guest-catalog-grid" class="guest-catalog-grid">
          <div class="text-center p-3 text-muted">Cargando catálogo comercial...</div>
        </div>
      </div>
    `;

    catalogPanel.querySelector("#btn-refrescar-catalogo")?.addEventListener("click", () => {
      void cargarCatalogoInvitado();
    });

    const grid = catalogPanel.querySelector("#guest-catalog-grid");
    try {
      const modelos = await api.solicitar("/invitado/catalogo", { method: "GET" });
      if (!Array.isArray(modelos) || modelos.length === 0) {
        grid.innerHTML = '<div class="text-center p-3 text-muted">No hay modelos disponibles en el catálogo por el momento.</div>';
        return;
      }

      grid.innerHTML = modelos.map(m => {
        const tieneExhibicion = Number(m.unidades_exhibicion) > 0 && m.id_vehiculo_exhibicion;
        const rawUrl = m.imagen_url || "assets/img/vehiculo-terreneitor.jpg";
        const imgUrl = rawUrl.startsWith("assets/img/") ? `${rawUrl}?v=neon-1` : rawUrl;
        return `
          <article class="guest-model-card">
            <div class="guest-model-media">
              <img src="${imgUrl}" alt="${m.nombre_modelo}" loading="lazy">
            </div>
            <div class="d-flex justify-content-between align-items-center gap-2 mb-1">
              <span class="badge" style="background:#2a1a2b; border:1px solid #614765; color:var(--pink-light); font-size:10px">Modelo #${m.id_modelo}</span>
              <span class="badge" style="background:#1f192b; border:1px solid #5a4163; color:#e0d2ea; font-size:10px">${m.microcontrolador || "ESP8266"}</span>
            </div>
            <h3 class="guest-model-title">${m.nombre_modelo}</h3>
            <p class="guest-model-desc">${m.descripcion || "Vehículo IoT con control bidireccional y telemetría en tiempo real."}</p>
            <div class="guest-model-footer">
              ${tieneExhibicion
                ? `<span class="badge-scarlette-exhibicion" style="font-size:10px; padding:2px 8px">En Exhibición (${m.unidades_exhibicion})</span>
                   <button type="button" class="neon-button py-1 px-3 btn-probar-modelo" data-vehiculo="${m.id_vehiculo_exhibicion}" data-nombre="${m.nombre_modelo}" style="width:auto; font-size:11px">▶ Probar en Vivo</button>`
                : `<span class="badge-scarlette-disponible" style="font-size:10px; padding:2px 8px">Disponible para compra</span>
                   <span class="guest-order-hint">Solicita con administración</span>`
              }
            </div>
          </article>
        `;
      }).join("");

      grid.querySelectorAll(".btn-probar-modelo").forEach(btn => {
        btn.addEventListener("click", async () => {
          const vId = parseInt(btn.getAttribute("data-vehiculo"), 10);
          const nom = btn.getAttribute("data-nombre");
          await iniciarReservaVehiculo(vId, nom);
          await activarPestana(0);
        });
      });
    } catch (e) {
      grid.innerHTML = '<div class="text-center p-3 text-danger">No se pudo consultar el catálogo comercial.</div>';
    }
  }

  banner.querySelector("#btn-finalizar-demo-invitado")?.addEventListener("click", () => {
    void finalizarYRedirigir(null);
  });

  // Mostrar DEMO EN VIVO inicialmente y pre-cargar reserva + WebSocket + catálogo
  panels[0].hidden = false;
  await iniciarReservaVehiculo(idInicial, "Terreneitor Exhibición");
  void cargarCatalogoInvitado();
}

function configurarControlesAvanzados(layout, shell) {
  const demoCard = layout.querySelector(".demo-card");
  if (!demoCard || demoCard.querySelector("#tab-toggle-demo")) return;

  // 1. Modal Flotante para el Editor de DEMOs
  let modalDemos = document.getElementById("modal-demos-overlay");
  if (!modalDemos) {
    modalDemos = document.createElement("div");
    modalDemos.id = "modal-demos-overlay";
    modalDemos.style.cssText = "display:none; position:fixed; inset:0; z-index:99999; background:rgba(0,0,0,0.85); backdrop-filter:blur(6px); padding:20px; overflow-y:auto;";
    modalDemos.innerHTML = `
      <div class="glass-card" style="max-width:1100px; margin:20px auto; padding:20px; border:2px solid var(--pink); border-radius:24px; background:#120e17; box-shadow:0 0 40px rgba(242,11,131,0.4);">
        <div class="d-flex justify-content-between align-items-center mb-3 pb-2 border-bottom" style="border-color:#4d3b55 !important">
          <h2 class="card-heading m-0" style="border:none; font-size:18px">
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="m7 3 14 9-14 9Z"/></svg>
            Diseñador Interactivo de Secuencias DEMO
          </h2>
          <button id="btn-cerrar-modal-demos" class="outline-button-sm">✕ Cerrar Editor</button>
        </div>
        <div id="modal-demos-mount-point"></div>
      </div>
    `;
    document.body.appendChild(modalDemos);

    modalDemos.querySelector("#btn-cerrar-modal-demos").addEventListener("click", () => {
      modalDemos.style.display = "none";
      window.SCARLETTE_CONTROLS?.cargarDemos?.();
    });
  }

  // 2. Modificar el interior de demoCard para integrar subpestañas sin aumentar altura
  const heading = demoCard.querySelector(".card-heading");
  if (heading) {
    heading.innerHTML = `
      <div class="d-flex justify-content-between align-items-center w-100">
        <span class="d-flex align-items-center gap-2" style="font-size:16px">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="m7 3 14 9-14 9Z"/></svg>
          DEMO & Rutinas
        </span>
      </div>
    `;
  }

  // Sub-tabs switcher en la tarjeta
  const switcher = document.createElement("div");
  switcher.className = "scarlette-pills my-2 pb-1";
  switcher.style.cssText = "border:none; gap:6px; margin:0;";
  switcher.innerHTML = `
    <button type="button" id="tab-toggle-demo" class="scarlette-pill active" style="padding:2px 10px; font-size:11px">Secuencia DEMO</button>
    <button type="button" id="tab-toggle-custom" class="scarlette-pill" style="padding:2px 10px; font-size:11px">Personalizado</button>
  `;

  // Contenedor DEMO existente
  const subviewDemo = document.createElement("div");
  subviewDemo.id = "subview-demo";
  subviewDemo.style.display = "flex";
  subviewDemo.style.flexDirection = "column";
  subviewDemo.style.height = "100%";

  // Mover elementos de DEMO al contenedor
  const elementosDemo = Array.from(demoCard.children).filter(el => el !== heading);
  elementosDemo.forEach(el => subviewDemo.appendChild(el));

  // Botón para abrir el diseñador de DEMOs dentro de subviewDemo
  const btnAbrirDemos = document.createElement("button");
  btnAbrirDemos.id = "btn-abrir-editor-demos";
  btnAbrirDemos.type = "button";
  btnAbrirDemos.className = "outline-button-sm w-100 mt-2 mb-2";
  btnAbrirDemos.style.fontSize = "11px";
  btnAbrirDemos.innerHTML = `⚙ Diseñar / Editar DEMOs`;
  btnAbrirDemos.addEventListener("click", async () => {
    modalDemos.style.display = "block";
    const vId = window.SCARLETTE_CONFIG?.VEHICLE_ID || 1;
    const mount = modalDemos.querySelector("#modal-demos-mount-point");
    if (window.SCARLETTE_DEMOS_EDITOR) {
      await window.SCARLETTE_DEMOS_EDITOR.renderizarEn(mount, vId);
    }
  });

  const outlineBtn = subviewDemo.querySelector(".outline-button");
  if (outlineBtn) {
    outlineBtn.after(btnAbrirDemos);
  } else {
    subviewDemo.appendChild(btnAbrirDemos);
  }

  // Contenedor Movimiento Personalizado
  const subviewCustom = document.createElement("div");
  subviewCustom.id = "subview-custom";
  subviewCustom.style.display = "none";
  subviewCustom.style.flexDirection = "column";
  subviewCustom.innerHTML = `
    <label class="small text-muted mb-1 d-block" style="font-size:11px">Movimiento:</label>
    <select id="custom-mov-comando" class="form-select form-select-sm mb-2" style="font-size:12px; padding:6px 10px">
      <option value="1">Avanzar (Recto)</option>
      <option value="2">Retroceder (Recto)</option>
      <option value="12">Girar a la Izquierda</option>
      <option value="13">Girar a la Derecha</option>
      <option value="6">Desplazar a la Izquierda</option>
      <option value="8">Desplazar a la Derecha</option>
      <option value="3">Diagonal Izquierda</option>
      <option value="5">Diagonal Derecha</option>
      <option value="11">Giro 360° Continuo</option>
      <option value="7">Enderezar / Jorobar Postura</option>
    </select>

    <div class="d-flex justify-content-between align-items-center mb-1">
      <label class="small text-muted m-0" style="font-size:11px">Modo:</label>
      <div class="d-flex gap-1">
        <button type="button" id="btn-modo-tiempo" class="chip-btn active" style="padding:2px 8px; font-size:10px">Segundos</button>
        <button type="button" id="btn-modo-grados" class="chip-btn" style="padding:2px 8px; font-size:10px">Grados</button>
      </div>
    </div>

    <!-- Ajuste por Segundos -->
    <div id="seccion-tiempo">
      <div class="chip-grid my-1" style="gap:4px">
        <button type="button" class="chip-btn chip-tiempo" data-segundos="0.5" style="padding:2px 6px; font-size:10px">0.5s</button>
        <button type="button" class="chip-btn chip-tiempo" data-segundos="1.0" style="padding:2px 6px; font-size:10px">1.0s</button>
        <button type="button" class="chip-btn chip-tiempo active" data-segundos="2.0" style="padding:2px 6px; font-size:10px">2.0s</button>
        <button type="button" class="chip-btn chip-tiempo" data-segundos="3.0" style="padding:2px 6px; font-size:10px">3.0s</button>
        <button type="button" class="chip-btn chip-tiempo" data-segundos="5.0" style="padding:2px 6px; font-size:10px">5.0s</button>
      </div>
      <div class="d-flex align-items-center gap-2 mt-1">
        <input type="number" id="input-tiempo-seg" class="form-control form-control-sm text-center" min="0.2" max="10.0" step="0.1" value="2.0" style="width:70px; padding:4px; font-size:12px">
        <span class="small text-muted" style="font-size:11px">segundos</span>
      </div>
    </div>

    <!-- Ajuste por Grados -->
    <div id="seccion-grados" style="display:none">
      <div class="chip-grid my-1" style="gap:4px">
        <button type="button" class="chip-btn chip-grados" data-grados="45" style="padding:2px 6px; font-size:10px">45°</button>
        <button type="button" class="chip-btn chip-grados active" data-grados="90" style="padding:2px 6px; font-size:10px">90°</button>
        <button type="button" class="chip-btn chip-grados" data-grados="180" style="padding:2px 6px; font-size:10px">180°</button>
        <button type="button" class="chip-btn chip-grados" data-grados="360" style="padding:2px 6px; font-size:10px">360°</button>
      </div>
      <div class="d-flex align-items-center gap-2 mt-1">
        <input type="number" id="input-grados" class="form-control form-control-sm text-center" min="15" max="720" step="15" value="90" style="width:70px; padding:4px; font-size:12px">
        <span class="small text-muted" style="font-size:11px">grados (≈ <span id="lbl-ms-estimado" style="color:var(--pink-light)">283</span> ms)</span>
      </div>
    </div>

    <div class="execution-progress my-1" id="progreso-ejecucion" style="display:none">
      <div class="execution-progress-bar" id="barra-progreso"></div>
    </div>

    <button id="btn-ejecutar-custom" class="neon-button py-2 w-100 mt-2" style="font-size:14px">
      ▶ Ejecutar Movimiento
    </button>
    <div id="status-custom-mov" class="small text-center mt-1" style="color:var(--muted); min-height:16px; font-size:11px"></div>
  `;

  // Insertar en demoCard
  demoCard.appendChild(switcher);
  demoCard.appendChild(subviewDemo);
  demoCard.appendChild(subviewCustom);

  // Manejador del toggle de subpestañas
  const tabDemo = switcher.querySelector("#tab-toggle-demo");
  const tabCustom = switcher.querySelector("#tab-toggle-custom");
  tabDemo.addEventListener("click", () => {
    tabDemo.classList.add("active");
    tabCustom.classList.remove("active");
    subviewDemo.style.display = "flex";
    subviewCustom.style.display = "none";
  });
  tabCustom.addEventListener("click", () => {
    tabCustom.classList.add("active");
    tabDemo.classList.remove("active");
    subviewDemo.style.display = "none";
    subviewCustom.style.display = "flex";
    void cargarComandosPersonalizados();
  });

  // Cargar comandos reales del vehículo activo para Movimiento Personalizado
  const selCustomCmd = subviewCustom.querySelector("#custom-mov-comando");
  async function cargarComandosPersonalizados() {
    const vId = window.SCARLETTE_CONFIG?.VEHICLE_ID;
    if (!selCustomCmd || !vId) return;
    try {
      const lista = await window.SCARLETTE_API.solicitar(`/vehiculos/${vId}/comandos`, { method: "GET" });
      if (!Array.isArray(lista) || lista.length === 0) return;
      const activos = lista.filter(c => c.activo && String(c.codigo || "").toUpperCase() !== "J");
      if (activos.length === 0) return;
      const previo = selCustomCmd.value;
      selCustomCmd.innerHTML = activos.map(c =>
        `<option value="${c.id_comando}">${c.nombre} (${c.codigo})</option>`
      ).join("");
      if (activos.some(c => String(c.id_comando) === previo)) {
        selCustomCmd.value = previo;
      }
    } catch (e) {
      console.warn("SCARLETTE: no se pudieron cargar comandos personalizados:", e);
    }
  }
  void cargarComandosPersonalizados();
  document.addEventListener("scarlette:panel-cambiado", ev => {
    if (ev.detail?.vehiculoId) void cargarComandosPersonalizados();
  });
  document.addEventListener("scarlette:comandos-actualizados", () => {
    void cargarComandosPersonalizados();
  });

  // Lógica interactiva de Movimiento Personalizado
  let modoActual = "tiempo";
  const btnTiempo = subviewCustom.querySelector("#btn-modo-tiempo");
  const btnGrados = subviewCustom.querySelector("#btn-modo-grados");
  const secTiempo = subviewCustom.querySelector("#seccion-tiempo");
  const secGrados = subviewCustom.querySelector("#seccion-grados");
  const inputTiempo = subviewCustom.querySelector("#input-tiempo-seg");
  const inputGrados = subviewCustom.querySelector("#input-grados");
  const lblMs = subviewCustom.querySelector("#lbl-ms-estimado");

  btnTiempo.addEventListener("click", () => {
    modoActual = "tiempo";
    btnTiempo.classList.add("active");
    btnGrados.classList.remove("active");
    secTiempo.style.display = "block";
    secGrados.style.display = "none";
  });

  btnGrados.addEventListener("click", () => {
    modoActual = "grados";
    btnGrados.classList.add("active");
    btnTiempo.classList.remove("active");
    secGrados.style.display = "block";
    secTiempo.style.display = "none";
  });

  subviewCustom.querySelectorAll(".chip-tiempo").forEach(chip => {
    chip.addEventListener("click", () => {
      subviewCustom.querySelectorAll(".chip-tiempo").forEach(c => c.classList.remove("active"));
      chip.classList.add("active");
      inputTiempo.value = chip.getAttribute("data-segundos");
    });
  });

  // Calibración física con compensación de arranque RF/motor:
  // t(θ) = t0 + (θ / 360) * T_giro -> 45°=169ms, 90°=283ms, 180°=510ms, 360°=965ms
  const MS_ARRANQUE_GIRO = 55;
  const MS_GIRO_360 = 910;
  const calcularMsGrados = g => (g > 0 ? Math.round(MS_ARRANQUE_GIRO + (g / 360) * MS_GIRO_360) : 0);

  subviewCustom.querySelectorAll(".chip-grados").forEach(chip => {
    chip.addEventListener("click", () => {
      subviewCustom.querySelectorAll(".chip-grados").forEach(c => c.classList.remove("active"));
      chip.classList.add("active");
      const g = parseInt(chip.getAttribute("data-grados"), 10);
      inputGrados.value = g;
      lblMs.textContent = calcularMsGrados(g);
    });
  });

  inputGrados.addEventListener("input", () => {
    const g = parseInt(inputGrados.value, 10) || 0;
    lblMs.textContent = calcularMsGrados(g);
  });

  let ejecutandoCustom = false;
  const btnEjecutar = subviewCustom.querySelector("#btn-ejecutar-custom");
  const statusLbl = subviewCustom.querySelector("#status-custom-mov");
  const progBox = subviewCustom.querySelector("#progreso-ejecucion");
  const progBar = subviewCustom.querySelector("#barra-progreso");

  btnEjecutar.addEventListener("click", async () => {
    if (ejecutandoCustom || window.SCARLETTE_CONFIG?.ADMIN_CONTROL_BLOQUEADO) return;
    const vId = window.SCARLETTE_CONFIG?.VEHICLE_ID || 1;
    const idComando = parseInt(subviewCustom.querySelector("#custom-mov-comando").value, 10);

    let duracionMs = 2000;
    if (modoActual === "tiempo") {
      duracionMs = Math.round(parseFloat(inputTiempo.value || 2.0) * 1000);
    } else {
      const g = parseInt(inputGrados.value || 90, 10);
      duracionMs = calcularMsGrados(g);
    }

    if (duracionMs < 100) duracionMs = 100;
    if (duracionMs > 12000) duracionMs = 12000;

    const puenteCustom = window.SCARLETTE_TWIN_BRIDGE?.handleCustomCommand?.(idComando, duracionMs);
    if (puenteCustom?.handled) {
      if (puenteCustom.blocked) {
        statusLbl.style.color = "#ffbe5c";
        statusLbl.textContent = puenteCustom.message || "Habilita modo REAL antes de enviar al vehículo.";
        return;
      }
      if (puenteCustom.simulated) {
        ejecutandoCustom = true;
        btnEjecutar.disabled = true;
        btnEjecutar.textContent = `Simulando (${(duracionMs / 1000).toFixed(2)}s)...`;
        statusLbl.style.color = "#9be0ff";
        statusLbl.textContent = `DEMO local: ${puenteCustom.code} (${duracionMs} ms, sin tráfico físico).`;
        progBox.style.display = "block";
        progBar.style.width = "0%";
        const inicioSim = Date.now();
        const simTimer = setInterval(() => {
          const pct = Math.min(100, ((Date.now() - inicioSim) / duracionMs) * 100);
          progBar.style.width = `${pct}%`;
          if (pct >= 100) clearInterval(simTimer);
        }, 30);
        await new Promise(res => setTimeout(res, duracionMs));
        clearInterval(simTimer);
        progBar.style.width = "100%";
        statusLbl.style.color = "#39e6a3";
        statusLbl.textContent = `Simulación completada (${puenteCustom.code} · ${duracionMs} ms).`;
        ejecutandoCustom = false;
        btnEjecutar.disabled = false;
        btnEjecutar.textContent = "▶ Ejecutar Movimiento";
        setTimeout(() => {
          progBox.style.display = "none";
          progBar.style.width = "0%";
        }, 1800);
        return;
      }
    }

    ejecutandoCustom = true;
    btnEjecutar.disabled = true;
    btnEjecutar.textContent = `⏳ Ejecutando (${(duracionMs / 1000).toFixed(2)}s)...`;
    statusLbl.style.color = "var(--pink-light)";
    statusLbl.textContent = `Enviando comando #${idComando} a unidad #${vId}...`;
    progBox.style.display = "block";
    progBar.style.width = "0%";

    let animInterval = null;
    try {
      await window.SCARLETTE_API.solicitar(`/vehiculos/${vId}/movimientos`, {
        method: "POST",
        body: JSON.stringify({
          id_comando: idComando,
          origen: "scarlette_personalizado",
          duracion_ms: duracionMs
        })
      });

      statusLbl.textContent = `Movimiento activo (${duracionMs} ms exactos en ESP8266).`;

      const inicio = Date.now();
      animInterval = setInterval(() => {
        const transcurrido = Date.now() - inicio;
        const pct = Math.min(100, (transcurrido / duracionMs) * 100);
        progBar.style.width = `${pct}%`;
        if (transcurrido >= duracionMs) {
          clearInterval(animInterval);
          animInterval = null;
        }
      }, 30);

      // Esperar la duración exacta + margen breve (150 ms) sin disparar STOP prematuro
      // para no competir con el temporizador local duracion_ms del ESP8266.
      await new Promise(res => setTimeout(res, duracionMs + 150));
      progBar.style.width = "100%";
      statusLbl.style.color = "#39e6a3";
      statusLbl.textContent = `✓ Movimiento completado (${duracionMs} ms).`;
    } catch (err) {
      statusLbl.style.color = "#ff6b6b";
      statusLbl.textContent = `Error: ${err.message || "desconocido"}`;
      await window.SCARLETTE_API.solicitar(`/vehiculos/${vId}/detener`, { method: "POST" }).catch(() => {});
    } finally {
      if (animInterval) clearInterval(animInterval);
      ejecutandoCustom = false;
      btnEjecutar.disabled = false;
      btnEjecutar.textContent = "▶ Ejecutar Movimiento";
      setTimeout(() => {
        progBox.style.display = "none";
        progBar.style.width = "0%";
      }, 2500);
    }
  });
}
