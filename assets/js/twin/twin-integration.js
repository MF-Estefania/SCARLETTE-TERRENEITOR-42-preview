// Integración del Gemelo Digital 3D en CONTROL y MONITOREO (Práctica 5.4 — SCARLETTE).
// Reutiliza los contratos existentes (window.SCARLETTE_API, SCARLETTE_CONTROLS, SCARLETTE_WS),
// reemplaza la imagen estática de CONTROL por el visor 3D articulado + hub de 4 modalidades,
// y monta un visor 3D sincronizado en tiempo real dentro de MONITOREO.

import { TwinMotionEngine } from "./twin-motion.js";
import { TwinSyncController, TWIN_MODES, CONTROL_MODALITIES } from "./twin-sync.js";
import { TwinModelViewer } from "./twin-model.js?v=54-3";
import { ModalitiesHub } from "./modalities-hub.js";

const BASE_ID_TO_CODE = Object.freeze({
  1: "B",
  2: "C",
  3: "D",
  4: "E",
  5: "F",
  6: "G",
  7: "H",
  8: "I",
  9: "J",
  10: "K",
  11: "L",
  12: "M",
  13: "N"
});

function buildTwinCardHtml({ prefix, readOnly, inlineTrace = true }) {
  const modeControls = readOnly
    ? `<span class="twin-badge twin-badge-real-armed">WSS · SOLO LECTURA</span>`
    : `
      <div class="twin-toolbar">
        <button type="button" id="${prefix}-mode-demo" class="twin-btn is-active">DEMO</button>
        <button type="button" id="${prefix}-mode-real" class="twin-btn">REAL</button>
        <button type="button" id="${prefix}-arm-real" class="twin-btn twin-btn-mint" disabled>Habilitar REAL</button>
        <button type="button" id="${prefix}-stop" class="twin-btn twin-btn-danger" title="Parada prioritaria STOP (Esc)">STOP</button>
      </div>
    `;

  const traceHtml = inlineTrace
    ? `
      <div class="twin-trace-grid is-compact">
        <div class="twin-trace-item"><span>Estado WSS</span><strong id="${prefix}-trace-wss">—</strong></div>
        <div class="twin-trace-item"><span>Postura · Luces</span><strong id="${prefix}-trace-posture">ENDEREZADO · ON</strong></div>
      </div>
      <div id="${prefix}-log-line" class="twin-log-strip">Gemelo Digital sincronizado en MONITOREO (solo lectura por WSS).</div>
    `
    : "";

  return `
    <div class="twin-header">
      <div class="twin-title-row">
        <h2 class="twin-title">${readOnly ? "Gemelo 3D · Monitoreo WSS" : "Gemelo Digital 3D · Terreneitor"}</h2>
        <span id="${prefix}-mode-badge" class="twin-badge ${readOnly ? "twin-badge-real-armed" : "twin-badge-demo"}">${readOnly ? "MONITOREO" : "DEMO LOCAL"}</span>
        <span id="${prefix}-pose-badge" class="twin-badge twin-badge-pose">Pose estimada</span>
      </div>
      ${modeControls}
    </div>

    <div class="twin-stage-wrap ${readOnly ? "is-monitoring" : "is-control"}" id="${prefix}-stage-wrap">
      <div class="twin-loading-banner" id="${prefix}-loading">Cargando Terreneitor 3D articulado...</div>
      <div class="twin-canvas-host" id="${prefix}-canvas-host"></div>

      <div class="twin-overlay-top">
        <span id="${prefix}-cmd-chip" class="twin-hud-chip">Comando: DETENIDO</span>
        <span id="${prefix}-metrics-chip" class="twin-hud-chip">FPS: -- · WSS→3D: -- ms</span>
      </div>

      <div class="twin-overlay-bottom">
        <div class="twin-cam-pills">
          <button type="button" class="twin-btn" data-cam="iso">45°</button>
          <button type="button" class="twin-btn" data-cam="front">Frente</button>
          <button type="button" class="twin-btn" data-cam="side">Lateral</button>
          <button type="button" class="twin-btn" data-cam="top">Arriba</button>
          <button type="button" class="twin-btn" id="${prefix}-reset-view">Vista</button>
          <button type="button" class="twin-btn" id="${prefix}-reset-pose" title="Solo reinicio visual; no afecta al vehículo físico">Reset</button>
          <button type="button" class="twin-btn" id="${prefix}-fullscreen">Full</button>
        </div>
      </div>
    </div>
    ${traceHtml}
  `;
}

function buildRightTraceBoxHtml(prefix) {
  return `
    <div class="twin-side-trace" id="${prefix}-side-trace">
      <div class="twin-side-trace-title">Trazabilidad del Gemelo 3D</div>
      <div class="twin-trace-grid is-side">
        <div class="twin-trace-item"><span>Solicitado</span><strong id="${prefix}-trace-req">—</strong></div>
        <div class="twin-trace-item"><span>HTTP</span><strong id="${prefix}-trace-http">—</strong></div>
        <div class="twin-trace-item"><span>WSS</span><strong id="${prefix}-trace-wss">—</strong></div>
        <div class="twin-trace-item"><span>Postura · Luces</span><strong id="${prefix}-trace-posture">ENDEREZADO · ON</strong></div>
      </div>
      <div id="${prefix}-log-line" class="twin-log-strip">Gemelo Digital iniciado en modo DEMO local (sin peticiones físicas).</div>
    </div>
  `;
}

function initTwinSystem() {
  const vehicleArt = document.querySelector(".center-column .vehicle-art");
  if (!vehicleArt || document.getElementById("control-twin-shell")) return;

  // 1. Motor y controlador principal para CONTROL
  const controlMotion = new TwinMotionEngine();
  const controlSync = new TwinSyncController({
    motionEngine: controlMotion,
    vehicleId: Number(window.SCARLETTE_CONFIG?.VEHICLE_ID) || 1,
    readOnly: false,
    onSendRemoteCommand: async (realCmd, modality) => {
      const api = window.SCARLETTE_API;
      const vId = Number(window.SCARLETTE_CONFIG?.VEHICLE_ID) || controlSync.vehicleId;
      return api.solicitar(`/vehiculos/${vId}/movimientos`, {
        method: "POST",
        body: JSON.stringify({ id_comando: realCmd.id_comando, origen: `scarlette_${modality}` })
      });
    },
    onSendRemoteStop: async () => {
      const api = window.SCARLETTE_API;
      const vId = Number(window.SCARLETTE_CONFIG?.VEHICLE_ID) || controlSync.vehicleId;
      return api.solicitar(`/vehiculos/${vId}/detener`, { method: "POST" });
    },
    onStateChange: state => updateControlUI(state),
    onLog: (_lvl, msg) => {
      const el = document.getElementById("ctrl-twin-log-line");
      if (el) el.textContent = `[${new Date().toLocaleTimeString("es-MX")}] ${msg}`;
    }
  });

  // 2. Reemplazar la imagen estática en CONTROL por el Gemelo Digital 3D compacto
  const controlShell = document.createElement("section");
  controlShell.id = "control-twin-shell";
  controlShell.className = "glass-card twin-shell";
  controlShell.innerHTML = buildTwinCardHtml({ prefix: "ctrl-twin", readOnly: false, inlineTrace: false });
  vehicleArt.replaceWith(controlShell);

  // 3. Montar Hub de 4 Modalidades dentro de la columna izquierda (Control de movimiento)
  //    y Trazabilidad del Gemelo dentro del espacio libre inferior de la columna derecha (DEMO)
  const joystickCard = document.querySelector(".joystick-column .joystick-card");
  const joystickEl = joystickCard?.querySelector(".joystick") || null;
  const joystickInfoEl = joystickCard?.querySelector(".info-box") || null;
  const hubMount = document.createElement("div");
  hubMount.id = "control-modalities-hub";
  if (joystickCard && joystickEl) {
    joystickCard.insertBefore(hubMount, joystickEl);
  } else {
    controlShell.insertAdjacentElement("afterend", hubMount);
  }

  const demoCard = document.querySelector(".demo-column .demo-card");
  if (demoCard && !document.getElementById("ctrl-twin-side-trace")) {
    const traceWrapper = document.createElement("div");
    traceWrapper.innerHTML = buildRightTraceBoxHtml("ctrl-twin");
    demoCard.appendChild(traceWrapper.firstElementChild);
  }

  const modalitiesHub = new ModalitiesHub({
    mountEl: hubMount,
    syncController: controlSync,
    joystickEl,
    joystickInfoEl,
    getAuthToken: () => window.SCARLETTE_AUTH?.obtenerToken?.() || sessionStorage.getItem("scarlette_token") || null,
    onLog: (_lvl, msg) => {
      const el = document.getElementById("ctrl-twin-log-line");
      if (el) el.textContent = `[${new Date().toLocaleTimeString("es-MX")}] ${msg}`;
    }
  });

  // 4. Instanciar visor Three.js de CONTROL
  const controlViewer = new TwinModelViewer({
    container: document.getElementById("ctrl-twin-canvas-host"),
    motionEngine: controlMotion,
    syncController: controlSync,
    onLoadStatus: ({ state, message }) => {
      const banner = document.getElementById("ctrl-twin-loading");
      if (!banner) return;
      if (state === "ready") {
        banner.hidden = true;
      } else {
        banner.hidden = false;
        banner.textContent = message;
      }
    },
    onMetrics: ({ fps, pose, renderLatencyMs }) => {
      const mEl = document.getElementById("ctrl-twin-metrics-chip");
      if (mEl) {
        const lat = renderLatencyMs !== null ? `${renderLatencyMs} ms` : "-- ms";
        mEl.textContent = `FPS: ${fps} · WSS→3D: ${lat}`;
      }
      if (pose) {
        const cEl = document.getElementById("ctrl-twin-cmd-chip");
        if (cEl) cEl.textContent = `Comando: ${pose.activeLabel}`;
        const pEl = document.getElementById("ctrl-twin-trace-posture");
        if (pEl) pEl.textContent = `${pose.postureMode} (${pose.archDeg.toFixed(0)}°) · ${pose.lightsOn ? "LED ON" : "LED OFF"}`;
        const bEl = document.getElementById("ctrl-twin-pose-badge");
        if (bEl) bEl.textContent = pose.poseStatus;
      }
    }
  });

  function updateControlUI(state) {
    const modeBadge = document.getElementById("ctrl-twin-mode-badge");
    const btnDemo = document.getElementById("ctrl-twin-mode-demo");
    const btnReal = document.getElementById("ctrl-twin-mode-real");
    const btnArm = document.getElementById("ctrl-twin-arm-real");

    if (btnDemo) btnDemo.classList.toggle("is-active", state.mode === TWIN_MODES.DEMO);
    if (btnReal) btnReal.classList.toggle("is-active", state.mode === TWIN_MODES.REAL);

    if (modeBadge) {
      if (state.mode === TWIN_MODES.DEMO) {
        modeBadge.className = "twin-badge twin-badge-demo";
        modeBadge.textContent = "DEMO LOCAL";
      } else if (state.realArmed) {
        modeBadge.className = "twin-badge twin-badge-real-armed";
        modeBadge.textContent = "REAL ARMADO (WSS)";
      } else {
        modeBadge.className = "twin-badge twin-badge-real-disarmed";
        modeBadge.textContent = "REAL DESARMADO";
      }
    }

    if (btnArm) {
      btnArm.disabled = state.mode !== TWIN_MODES.REAL;
      btnArm.textContent = state.realArmed ? "Desarmar REAL" : "Habilitar REAL";
    }

    const req = document.getElementById("ctrl-twin-trace-req");
    const http = document.getElementById("ctrl-twin-trace-http");
    const wss = document.getElementById("ctrl-twin-trace-wss");
    if (req) req.textContent = state.requestedState;
    if (http) http.textContent = state.acceptedState;
    if (wss) wss.textContent = state.reportedState;
  }

  // Botones de control del visor CONTROL
  document.getElementById("ctrl-twin-mode-demo")?.addEventListener("click", () => controlSync.setMode(TWIN_MODES.DEMO));
  document.getElementById("ctrl-twin-mode-real")?.addEventListener("click", () => controlSync.setMode(TWIN_MODES.REAL));
  document.getElementById("ctrl-twin-arm-real")?.addEventListener("click", () => {
    if (controlSync.realArmed) {
      controlSync.disarmReal("Desarme manual");
    } else {
      try {
        controlSync.armReal();
      } catch (err) {
        const el = document.getElementById("ctrl-twin-log-line");
        if (el) el.textContent = `[AVISO] ${err.message}`;
      }
    }
  });
  document.getElementById("ctrl-twin-stop")?.addEventListener("click", () => {
    modalitiesHub.stopAllActiveInputs();
    void controlSync.triggerPriorityStop("STOP prioritario (botón Gemelo 3D)");
  });

  controlShell.querySelectorAll("[data-cam]").forEach(btn => {
    btn.addEventListener("click", () => controlViewer.setCameraPreset(btn.getAttribute("data-cam")));
  });
  document.getElementById("ctrl-twin-reset-view")?.addEventListener("click", () => controlViewer.resetView());
  document.getElementById("ctrl-twin-reset-pose")?.addEventListener("click", () => {
    controlMotion.resetPose({ clearCommand: true });
    controlViewer.resetView();
    const el = document.getElementById("ctrl-twin-log-line");
    if (el) el.textContent = "Pose visual restablecida en simulador (no reinicia el vehículo físico).";
  });
  document.getElementById("ctrl-twin-fullscreen")?.addEventListener("click", () => {
    void controlViewer.toggleFullscreen(document.getElementById("ctrl-twin-stage-wrap"));
  });

  // 5. Permitir DEMO local en los botones del Joystick y adicionales incluso antes de iniciar sesión
  function enableDemoButtonsWhenPreview() {
    if (controlSync.mode !== TWIN_MODES.DEMO) return;
    document.querySelectorAll(".joystick .direction, .joystick-center, .movement[data-command], .emergency-stop").forEach(btn => {
      if (btn.disabled) {
        btn.disabled = false;
        btn.dataset.twinDemoEnabled = "true";
      }
    });
  }
  enableDemoButtonsWhenPreview();

  // Enlazar botones en vista previa sin sesión para modo DEMO
  document.querySelector(".joystick .up")?.addEventListener("click", () => {
    if (controlSync.mode === TWIN_MODES.DEMO) void controlSync.dispatchFromModality(CONTROL_MODALITIES.JOYSTICK, "B");
  });
  document.querySelector(".joystick .down")?.addEventListener("click", () => {
    if (controlSync.mode === TWIN_MODES.DEMO) void controlSync.dispatchFromModality(CONTROL_MODALITIES.JOYSTICK, "C");
  });
  document.querySelector(".joystick .left")?.addEventListener("click", () => {
    if (controlSync.mode === TWIN_MODES.DEMO) void controlSync.dispatchFromModality(CONTROL_MODALITIES.JOYSTICK, "M");
  });
  document.querySelector(".joystick .right")?.addEventListener("click", () => {
    if (controlSync.mode === TWIN_MODES.DEMO) void controlSync.dispatchFromModality(CONTROL_MODALITIES.JOYSTICK, "N");
  });
  document.querySelectorAll(".movement[data-command]").forEach(btn => {
    btn.addEventListener("click", () => {
      if (controlSync.mode !== TWIN_MODES.DEMO) return;
      const baseId = Number(btn.getAttribute("data-command"));
      const code = BASE_ID_TO_CODE[baseId];
      if (code) void controlSync.dispatchFromModality(CONTROL_MODALITIES.JOYSTICK, code);
    });
  });
  document.querySelector(".emergency-stop")?.addEventListener("click", () => {
    modalitiesHub.stopAllActiveInputs();
    void controlSync.triggerPriorityStop("Botón DETENER de CONTROL");
  });

  // 6. Puente con SCARLETTE_CONTROLS para interceptar DEMO y bloquear REAL desarmado
  window.SCARLETTE_TWIN_BRIDGE = {
    getSync: () => controlSync,
    getMotion: () => controlMotion,
    handleControlCommand(idComandoLogico) {
      const code = BASE_ID_TO_CODE[idComandoLogico];
      if (!code) return { handled: false };

      if (controlSync.mode === TWIN_MODES.DEMO) {
        void controlSync.dispatchFromModality(CONTROL_MODALITIES.JOYSTICK, code);
        return { handled: true }; // No envía REST físico en DEMO
      }
      if (!controlSync.realArmed) {
        const el = document.getElementById("ctrl-twin-log-line");
        if (el) el.textContent = "[BLOQUEADO] Modo REAL desarmado. Pulsa 'Habilitar REAL' antes de enviar comandos físicos.";
        return { handled: true };
      }
      if (controlSync.modality !== CONTROL_MODALITIES.JOYSTICK) {
        const el = document.getElementById("ctrl-twin-log-line");
        if (el) el.textContent = `[BLOQUEADO] Cambia a modalidad Joystick (activa: ${controlSync.modality}).`;
        return { handled: true };
      }
      controlSync.requestedState = `${code} (joystick)`;
      updateControlUI(controlSync.getState());
      return { handled: false }; // Permite que SCARLETTE_CONTROLS envíe REST real
    },
    handleControlStop() {
      controlMotion.stop("DETENER (CONTROL)");
      if (controlSync.mode === TWIN_MODES.DEMO) {
        return { handled: true };
      }
      return { handled: false };
    }
  };

  // 7. Visor 3D sincronizado en tiempo real dentro de MONITOREO (#user-monitoring-panel)
  let monMotion = null;
  let monSync = null;
  let monViewer = null;

  function ensureMonitoringTwin() {
    const monPanel = document.getElementById("user-monitoring-panel");
    if (!monPanel || document.getElementById("mon-twin-shell")) return;

    monPanel.classList.add("has-twin-layout");
    const card = document.createElement("section");
    card.id = "mon-twin-shell";
    card.className = "glass-card twin-shell monitoring-twin-card";
    card.innerHTML = buildTwinCardHtml({ prefix: "mon-twin", readOnly: true, inlineTrace: true });
    monPanel.appendChild(card);

    monMotion = new TwinMotionEngine();
    monSync = new TwinSyncController({
      motionEngine: monMotion,
      vehicleId: controlSync.vehicleId,
      readOnly: true,
      onStateChange: st => {
        const req = document.getElementById("mon-twin-trace-req");
        const http = document.getElementById("mon-twin-trace-http");
        const wss = document.getElementById("mon-twin-trace-wss");
        if (req) req.textContent = "Solo lectura (MONITOREO)";
        if (http) http.textContent = st.wsConnected ? "Canal WSS activo" : "Sin conexión WSS";
        if (wss) wss.textContent = st.reportedState;
      },
      onLog: (_lvl, msg) => {
        const el = document.getElementById("mon-twin-log-line");
        if (el) el.textContent = `[${new Date().toLocaleTimeString("es-MX")}] ${msg}`;
      }
    });

    monViewer = new TwinModelViewer({
      container: document.getElementById("mon-twin-canvas-host"),
      motionEngine: monMotion,
      syncController: monSync,
      onLoadStatus: ({ state, message }) => {
        const banner = document.getElementById("mon-twin-loading");
        if (!banner) return;
        if (state === "ready") banner.hidden = true;
        else {
          banner.hidden = false;
          banner.textContent = message;
        }
      },
      onMetrics: ({ fps, pose, renderLatencyMs }) => {
        const mEl = document.getElementById("mon-twin-metrics-chip");
        if (mEl) mEl.textContent = `FPS: ${fps} · WSS→3D: ${renderLatencyMs !== null ? `${renderLatencyMs} ms` : "-- ms"}`;
        if (pose) {
          const cEl = document.getElementById("mon-twin-cmd-chip");
          if (cEl) cEl.textContent = `Comando: ${pose.activeLabel}`;
          const pEl = document.getElementById("mon-twin-trace-posture");
          if (pEl) pEl.textContent = `${pose.postureMode} (${pose.archDeg.toFixed(0)}°) · ${pose.lightsOn ? "LED ON" : "LED OFF"}`;
        }
      }
    });

    card.querySelectorAll("[data-cam]").forEach(btn => {
      btn.addEventListener("click", () => monViewer.setCameraPreset(btn.getAttribute("data-cam")));
    });
    document.getElementById("mon-twin-reset-view")?.addEventListener("click", () => monViewer.resetView());
    document.getElementById("mon-twin-reset-pose")?.addEventListener("click", () => {
      monMotion.resetPose({ clearCommand: true });
      monViewer.resetView();
    });
    document.getElementById("mon-twin-fullscreen")?.addEventListener("click", () => {
      void monViewer.toggleFullscreen(document.getElementById("mon-twin-stage-wrap"));
    });

    // Pausar render de MONITOREO cuando su pestaña esté oculta y reanudar al abrirla
    const tabObserver = new MutationObserver(() => {
      const hidden = monPanel.hidden;
      monViewer?.setPaused(hidden);
      if (!hidden) {
        setTimeout(() => monViewer?.resize(), 60);
      }
    });
    tabObserver.observe(monPanel, { attributes: true, attributeFilter: ["hidden"] });
    monViewer.setPaused(monPanel.hidden);
  }

  // 8. Escuchar eventos reales del ecosistema SCARLETTE (sesión, catálogo, WSS, vehículo)
  document.addEventListener("scarlette:sesion-verificada", () => {
    controlSync.updateConnectivity({ authenticated: true, apiReady: true });
    setTimeout(() => {
      ensureMonitoringTwin();
      const cmds = window.SCARLETTE_CONTROLS?.obtenerComandos?.();
      if (Array.isArray(cmds) && cmds.length > 0) controlSync.updateCatalog(cmds);
    }, 250);
  });

  document.addEventListener("scarlette:catalogo-cargado", evt => {
    const cmds = evt.detail?.comandos || window.SCARLETTE_CONTROLS?.obtenerComandos?.();
    if (Array.isArray(cmds)) controlSync.updateCatalog(cmds);
  });

  document.addEventListener("scarlette:comandos-actualizados", () => {
    const cmds = window.SCARLETTE_CONTROLS?.obtenerComandos?.();
    if (Array.isArray(cmds)) controlSync.updateCatalog(cmds);
  });

  document.addEventListener("scarlette:vehiculo-cambiado", evt => {
    const nextId = Number(evt.detail?.idVehiculo || window.SCARLETTE_CONFIG?.VEHICLE_ID);
    if (nextId > 0) {
      controlSync.setVehicleId(nextId);
      monSync?.setVehicleId(nextId);
    }
  });

  document.addEventListener("scarlette:ws-estado", evt => {
    const connected = Boolean(evt.detail?.conectado);
    const motivo = evt.detail?.motivo || "Desconexión WSS";
    if (connected) {
      controlSync.updateConnectivity({ wsConnected: true, apiReady: true, authenticated: true });
      monSync?.updateConnectivity({ wsConnected: true, apiReady: true, authenticated: true });
      const cmds = window.SCARLETTE_CONTROLS?.obtenerComandos?.();
      if (Array.isArray(cmds) && cmds.length > 0) controlSync.updateCatalog(cmds);
    } else {
      controlSync.handleWsDisconnect(motivo);
      monSync?.handleWsDisconnect(motivo);
    }
  });

  document.addEventListener("scarlette:evento-ws", evt => {
    const now = performance.now();
    controlSync.handleWsEvent(evt.detail, now);
    monSync?.handleWsEvent(evt.detail, now);
  });

  // Atajo global Escape para STOP prioritario
  document.addEventListener("keydown", evt => {
    if (evt.key === "Escape") {
      modalitiesHub.stopAllActiveInputs();
      void controlSync.triggerPriorityStop("STOP prioritario por teclado (Esc)");
    }
  });

  // Seguridad al ocultar pantalla
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      modalitiesHub.stopAllActiveInputs();
      if (controlSync.realArmed) {
        controlSync.disarmReal("Pantalla oculta (visibilitychange)");
      }
    }
  });

  // Intentar montar MONITOREO si ya existía en el DOM
  ensureMonitoringTwin();
  updateControlUI(controlSync.getState());
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initTwinSystem);
} else {
  initTwinSystem();
}
