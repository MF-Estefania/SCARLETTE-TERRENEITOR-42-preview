// Integración del Gemelo Digital 3D en CONTROL y MONITOREO (Práctica 5.4 — SCARLETTE).
// Reutiliza los contratos existentes (window.SCARLETTE_API, SCARLETTE_CONTROLS, SCARLETTE_WS),
// reemplaza la imagen estática de CONTROL por el visor 3D articulado + hub de 4 modalidades,
// y monta un visor 3D sincronizado en tiempo real dentro de MONITOREO.

import { TwinMotionEngine } from "./twin-motion.js?v=54-12";
import { TwinSyncController, TWIN_MODES, CONTROL_MODALITIES } from "./twin-sync.js?v=54-13";
import { TwinModelViewer } from "./twin-model.js?v=54-11";
import { ModalitiesHub } from "./modalities-hub.js?v=54-13";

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
    onSendRemoteCommand: async (realCmd, modality, durationMs = null, opts = {}) => {
      const api = window.SCARLETTE_API;
      const vId = Number(window.SCARLETTE_CONFIG?.VEHICLE_ID) || controlSync.vehicleId;
      const codeUpper = String(realCmd.codigo || "").toUpperCase();
      // Enviar duracion_ms calibrada únicamente para comandos de desplazamiento/giro (no para pulsos E/H/K/J)
      const isTimedMotion = !["E", "H", "K", "J"].includes(codeUpper);
      // El firmware ESP8266 v1.10 aplica el temporizador local exacto duracion_ms (100–12000 ms)
      // cuando origen === "scarlette_personalizado". Para órdenes de Voz IA con grados o segundos
      // calibrados usamos ese origen para que el Terreneitor físico ejecute el tiempo exacto sin re-flashear.
      const origen =
        modality === CONTROL_MODALITIES.VOICE && opts?.customCalibrated && isTimedMotion
          ? "scarlette_personalizado"
          : `scarlette_${modality}`;
      const payload = { id_comando: realCmd.id_comando, origen };
      if (isTimedMotion && durationMs && Number.isFinite(Number(durationMs))) {
        payload.duracion_ms = Math.max(100, Math.min(12000, Math.round(Number(durationMs))));
      }
      const req = api.solicitar(`/vehiculos/${vId}/movimientos`, {
        method: "POST",
        body: JSON.stringify(payload)
      });
      if (codeUpper === "E") {
        window.SCARLETTE_LIGHTS?.observeRequest?.(req);
      }
      return req;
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

  function pulseArmRealButton() {
    const btnArm = document.getElementById("ctrl-twin-arm-real");
    if (!btnArm) return;
    btnArm.classList.remove("twin-btn-pulse");
    void btnArm.offsetWidth;
    btnArm.classList.add("twin-btn-pulse");
    setTimeout(() => btnArm.classList.remove("twin-btn-pulse"), 1400);
  }

  const modalitiesHub = new ModalitiesHub({
    mountEl: hubMount,
    syncController: controlSync,
    joystickEl,
    joystickInfoEl,
    getAuthToken: () => window.SCARLETTE_API?.obtenerToken?.() || sessionStorage.getItem("scarlette_access_token") || null,
    onNeedArmReal: pulseArmRealButton,
    onExecuteCustomDemo: async (idDemo, nombreDemo) => {
      if (controlSync.mode !== TWIN_MODES.REAL || !controlSync.realArmed) {
        pulseArmRealButton();
        throw new Error("Modo REAL debe estar ARMADO para ejecutar DEMOs personalizadas en AWS.");
      }
      const api = window.SCARLETTE_API;
      const vId = Number(window.SCARLETTE_CONFIG?.VEHICLE_ID) || controlSync.vehicleId;
      controlSync.requestedState = `DEMO #${idDemo} (voice)`;
      updateControlUI(controlSync.getState());
      const res = await api.solicitar(`/vehiculos/${vId}/demos/${idDemo}/iniciar`, { method: "POST" });
      controlSync.acceptedState = `HTTP aceptado (DEMO #${idDemo})`;
      const el = document.getElementById("ctrl-twin-log-line");
      if (el) el.textContent = `[${new Date().toLocaleTimeString("es-MX")}] [REAL · voice] DEMO #${idDemo} (${nombreDemo}) iniciada en AWS.`;
      updateControlUI(controlSync.getState());
      return res;
    },
    onCancelCustomDemo: async () => {
      controlMotion.stop("Cancelar DEMO (voice)");
      if (controlSync.mode === TWIN_MODES.DEMO) {
        controlSync.acceptedState = "STOP local";
        updateControlUI(controlSync.getState());
        return;
      }
      const api = window.SCARLETTE_API;
      const vId = Number(window.SCARLETTE_CONFIG?.VEHICLE_ID) || controlSync.vehicleId;
      await api.solicitar(`/vehiculos/${vId}/demos/cancelar`, { method: "POST" });
      controlSync.acceptedState = "Cancelar DEMO HTTP";
      updateControlUI(controlSync.getState());
    },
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
        const musicSuffix =
          pose.musicTrack === 1
            ? " · Música 1/2"
            : pose.musicTrack === 2
              ? " · Música 2/2"
              : pose.musicTrack === 3
                ? " · Sonido OFF"
                : "";
        if (pEl) pEl.textContent = `${pose.postureMode} (${pose.archDeg.toFixed(0)}°) · ${pose.lightsOn ? "LED ON" : "LED OFF"}${musicSuffix}`;
        const bEl = document.getElementById("ctrl-twin-pose-badge");
        if (bEl) bEl.textContent = pose.poseStatus;
        const musicBtn = document.querySelector('.movement[data-command="10"]');
        if (musicBtn) {
          musicBtn.classList.toggle("music-active", Boolean(pose.musicActive));
          musicBtn.dataset.musicTrack = String(pose.musicTrack || 0);
        }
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

  function logControl(msg) {
    const el = document.getElementById("ctrl-twin-log-line");
    if (el) el.textContent = `[${new Date().toLocaleTimeString("es-MX")}] ${msg}`;
  }

  function ensureJoystickModalityForButton(code) {
    if (controlSync.modality === CONTROL_MODALITIES.JOYSTICK) return;
    modalitiesHub.stopAllActiveInputs();
    controlSync.modality = CONTROL_MODALITIES.JOYSTICK;
    modalitiesHub.selectModalityUI(CONTROL_MODALITIES.JOYSTICK);
    logControl(`Modalidad cambiada a JOYSTICK para ejecutar ${code}.`);
  }

  function resolveCodeFromRealId(idComandoReal) {
    const numId = Number(idComandoReal);
    for (const [code, item] of controlSync.catalogByCode.entries()) {
      if (Number(item.id_comando) === numId) return code;
    }
    return BASE_ID_TO_CODE[numId] || null;
  }

  // Enlazar botones SOLO en vista previa sin sesión para modo DEMO (evita doble disparo cuando controls.js está activo)
  const previewDispatch = code => {
    if (window.SCARLETTE_USUARIO || controlSync.mode !== TWIN_MODES.DEMO) return;
    ensureJoystickModalityForButton(code);
    void controlSync.dispatchFromModality(CONTROL_MODALITIES.JOYSTICK, code);
  };
  document.querySelector(".joystick .up")?.addEventListener("click", () => previewDispatch("B"));
  document.querySelector(".joystick .down")?.addEventListener("click", () => previewDispatch("C"));
  document.querySelector(".joystick .left")?.addEventListener("click", () => previewDispatch("M"));
  document.querySelector(".joystick .right")?.addEventListener("click", () => previewDispatch("N"));
  document.querySelectorAll(".movement[data-command]").forEach(btn => {
    btn.addEventListener("click", () => {
      const baseId = Number(btn.getAttribute("data-command"));
      const code = BASE_ID_TO_CODE[baseId];
      if (code) previewDispatch(code);
    });
  });
  document.querySelector(".emergency-stop")?.addEventListener("click", () => {
    if (window.SCARLETTE_USUARIO) return; // Con sesión, SCARLETTE_CONTROLS.detenerVehiculo + handleControlStop gestiona STOP una sola vez
    modalitiesHub.stopAllActiveInputs();
    void controlSync.triggerPriorityStop("Botón DETENER de CONTROL");
  });

  // 6. Puente con SCARLETTE_CONTROLS y panel-navigation para DEMO / REAL / Movimientos adicionales / Personalizado
  window.SCARLETTE_TWIN_BRIDGE = {
    getSync: () => controlSync,
    getMotion: () => controlMotion,
    handleControlCommand(idComandoLogico) {
      const code = BASE_ID_TO_CODE[idComandoLogico];
      if (!code) return { handled: false };

      ensureJoystickModalityForButton(code);

      if (controlSync.mode === TWIN_MODES.DEMO) {
        void controlSync.dispatchFromModality(CONTROL_MODALITIES.JOYSTICK, code);
        return { handled: true }; // No envía REST físico en DEMO
      }
      if (!controlSync.realArmed) {
        logControl("[BLOQUEADO] Modo REAL desarmado. Pulsa 'Habilitar REAL' antes de enviar comandos físicos.");
        pulseArmRealButton();
        return { handled: true };
      }
      controlSync.requestedState = `${code} (joystick)`;
      updateControlUI(controlSync.getState());
      return { handled: false }; // Permite que SCARLETTE_CONTROLS envíe REST real al ESP8266
    },
    notifyControlHttpAccepted(idComandoLogico, idComandoReal) {
      const code = BASE_ID_TO_CODE[idComandoLogico] || resolveCodeFromRealId(idComandoReal) || String(idComandoReal);
      controlSync.acceptedState = `HTTP aceptado (${code} · #${idComandoReal})`;
      logControl(`[REAL · joystick] HTTP aceptado para ${code} (#${idComandoReal}). Esperando evento WSS...`);
      updateControlUI(controlSync.getState());
    },
    handleControlStop() {
      modalitiesHub.stopAllActiveInputs();
      controlMotion.stop("DETENER (CONTROL)");
      controlSync.requestedState = "STOP";
      if (controlSync.mode === TWIN_MODES.DEMO) {
        controlSync.acceptedState = "STOP local";
        controlSync.reportedState = "Detenido (DEMO)";
        logControl("[DEMO] Botón DETENER ejecutado localmente.");
        updateControlUI(controlSync.getState());
        return { handled: true };
      }
      controlSync.acceptedState = "STOP enviado a AWS";
      updateControlUI(controlSync.getState());
      return { handled: false }; // Permite que SCARLETTE_CONTROLS envíe POST /detener una sola vez
    },
    handleDemoAction(action, idDemo = null) {
      if (action === "cancel") {
        modalitiesHub.stopAllActiveInputs();
        controlMotion.stop("Cancelar DEMO");
        if (controlSync.mode === TWIN_MODES.DEMO) {
          logControl("[DEMO] Simulación detenida localmente.");
          updateControlUI(controlSync.getState());
          return { handled: true };
        }
        // En modo REAL, cancelar DEMO siempre se permite por seguridad (armado o desarmado)
        return { handled: false };
      }
      if (action === "start") {
        if (controlSync.mode === TWIN_MODES.DEMO) {
          logControl("[DEMO] Cambia a REAL y pulsa 'Habilitar REAL' para ejecutar secuencias DEMO de RDS en el vehículo.");
          alert("Estás en modo DEMO local (sin tráfico físico). Cambia a REAL y pulsa 'Habilitar REAL' en el Gemelo 3D para ejecutar una secuencia DEMO en AWS/vehículo.");
          return { handled: true };
        }
        if (!controlSync.realArmed) {
          logControl("[BLOQUEADO] Modo REAL desarmado. Pulsa 'Habilitar REAL' antes de iniciar una DEMO física.");
          pulseArmRealButton();
          return { handled: true };
        }
        ensureJoystickModalityForButton(`DEMO #${idDemo}`);
        controlSync.requestedState = `DEMO #${idDemo}`;
        updateControlUI(controlSync.getState());
        return { handled: false };
      }
      return { handled: false };
    },
    handleCustomCommand(idComandoReal, duracionMs) {
      const code = resolveCodeFromRealId(idComandoReal);
      if (controlSync.mode === TWIN_MODES.DEMO) {
        const simCode = code || "B";
        ensureJoystickModalityForButton(simCode);
        void controlSync.dispatchFromModality(CONTROL_MODALITIES.JOYSTICK, simCode, { durationMs: duracionMs });
        return { handled: true, simulated: true, code: simCode };
      }
      if (!controlSync.realArmed) {
        const message = "Modo REAL desarmado: pulsa 'Habilitar REAL' arriba en el Gemelo 3D.";
        logControl(`[BLOQUEADO] ${message}`);
        pulseArmRealButton();
        return { handled: true, blocked: true, message };
      }
      ensureJoystickModalityForButton(code || `#${idComandoReal}`);
      controlSync.requestedState = `${code || `#${idComandoReal}`} (${duracionMs} ms)`;
      updateControlUI(controlSync.getState());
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
    monMotion.setLightsState(controlMotion.lightsOn);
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
          const musicSuffix =
            pose.musicTrack === 1
              ? " · Música 1/2"
              : pose.musicTrack === 2
                ? " · Música 2/2"
                : pose.musicTrack === 3
                  ? " · Sonido OFF"
                  : "";
          if (pEl) pEl.textContent = `${pose.postureMode} (${pose.archDeg.toFixed(0)}°) · ${pose.lightsOn ? "LED ON" : "LED OFF"}${musicSuffix}`;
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

  document.addEventListener("scarlette:panel-cambiado", evt => {
    const nextId = Number(evt.detail?.vehiculoId);
    if (nextId > 0) {
      controlSync.setVehicleId(nextId);
      monSync?.setVehicleId(nextId);
    }
    if (evt.detail?.panel === "monitoring") {
      ensureMonitoringTwin();
      setTimeout(() => monViewer?.resize(), 60);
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

  // Sincronización de referencia inicial de Control/Luces con ambos visores 3D (PC y móvil)
  // Al confirmar que el control remoto está apagado en estado inicial, las luces del gemelo
  // pasan a OFF para que la 1.ª pulsación de E encienda control y luces en fase con el carro físico.
  document.getElementById("lights-estimation-form")?.addEventListener("submit", () => {
    const est = window.SCARLETTE_LIGHTS?.getEstimatedState?.();
    if (est && est.step === 0) {
      controlMotion.setLightsState(false, "LUCES: SINCRONIZADAS (INICIAL OFF)");
      monMotion?.setLightsState(false, "LUCES: SINCRONIZADAS (INICIAL OFF)");
      logControl("Indicador Control/Luces sincronizado (inicial OFF): la 1.ª pulsación encenderá luces en el gemelo 3D.");
    }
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

  // Sincronización inicial por si este módulo ES terminó de cargar después de los eventos de sesión/WSS
  function syncExistingRuntimeState() {
    const hasSession = Boolean(window.SCARLETTE_USUARIO || window.SCARLETTE_API?.obtenerToken?.());
    const wsOpen = Boolean(window.SCARLETTE_WS?.estaConectado?.());
    if (hasSession || wsOpen) {
      controlSync.updateConnectivity({
        authenticated: hasSession,
        apiReady: hasSession || wsOpen,
        wsConnected: wsOpen
      });
      monSync?.updateConnectivity({
        authenticated: hasSession,
        apiReady: hasSession || wsOpen,
        wsConnected: wsOpen
      });
    }
    const existingCmds = window.SCARLETTE_CONTROLS?.obtenerComandos?.();
    if (Array.isArray(existingCmds) && existingCmds.length > 0) {
      controlSync.updateCatalog(existingCmds);
    }
    const currentVehicle = Number(window.SCARLETTE_CONFIG?.VEHICLE_ID);
    if (currentVehicle > 0 && currentVehicle !== controlSync.vehicleId) {
      controlSync.setVehicleId(currentVehicle);
      monSync?.setVehicleId(currentVehicle);
    }
  }

  // Observar creación dinámica de #user-monitoring-panel si aún no existe en el DOM
  const appShell = document.querySelector(".app-shell");
  if (appShell && !document.getElementById("user-monitoring-panel")) {
    const shellObserver = new MutationObserver(() => {
      if (document.getElementById("user-monitoring-panel")) {
        ensureMonitoringTwin();
        syncExistingRuntimeState();
        shellObserver.disconnect();
      }
    });
    shellObserver.observe(appShell, { childList: true });
  }

  // Intentar montar MONITOREO y sincronizar estado vivo si ya existía en el DOM
  ensureMonitoringTwin();
  syncExistingRuntimeState();
  updateControlUI(controlSync.getState());
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initTwinSystem);
} else {
  initTwinSystem();
}
