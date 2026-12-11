// Controlador PURO de sincronización WSS, modos DEMO/REAL y arbitraje de 4 modalidades (Práctica 5.4).
// Sin dependencias de DOM: reutilizable en CONTROL y MONITOREO y verificable con pruebas unitarias.
// Reglas obligatorias:
// 1. DEMO es el modo predeterminado (local sin peticiones físicas).
// 2. REAL inicia DESARMADO y exige habilitación explícita + API y WSS disponibles.
// 3. En REAL, el gemelo 3D se actualiza EXCLUSIVAMENTE con eventos WSS válidos (nunca solo por clic/HTTP).
// 4. Solo una modalidad activa a la vez (joystick | vision | sensors | voice) con STOP automático al cambiar.
// 5. Filtra vehículo/tipo, ignora duplicados y eventos obsoletos, y no reenvía órdenes tras reconectar.

import { COMMAND_KINEMATICS } from "./twin-motion.js?v=54-12";

export const TWIN_MODES = Object.freeze({
  DEMO: "DEMO",
  REAL: "REAL"
});

export const CONTROL_MODALITIES = Object.freeze({
  JOYSTICK: "joystick",
  VISION: "vision",
  SENSORS: "sensors",
  VOICE: "voice"
});

const VALID_WS_EVENT_TYPES = new Set([
  "estado_inicial",
  "movimiento_individual",
  "detener_vehiculo",
  "demo_inicio",
  "demo_movimiento",
  "demo_fin",
  "demo_cancelada",
  "demo_error"
]);

export class TwinSyncController {
  constructor({
    motionEngine,
    vehicleId = 1,
    readOnly = false,
    onStateChange = () => {},
    onSendRemoteCommand = null,
    onSendRemoteStop = null,
    onLog = () => {}
  } = {}) {
    this.motion = motionEngine;
    this.vehicleId = Number(vehicleId) || 1;
    this.readOnly = Boolean(readOnly);
    this.onStateChange = onStateChange;
    this.onSendRemoteCommand = onSendRemoteCommand;
    this.onSendRemoteStop = onSendRemoteStop;
    this.onLog = onLog;

    this.mode = readOnly ? TWIN_MODES.REAL : TWIN_MODES.DEMO;
    this.realArmed = false;
    this.modality = CONTROL_MODALITIES.JOYSTICK;

    this.apiReady = false;
    this.wsConnected = false;
    this.authenticated = false;
    this.catalogByCode = new Map();

    // Trazabilidad solicitada -> aceptada -> reportada (distinguiendo siempre pose estimada)
    this.requestedState = "—";
    this.acceptedState = "—";
    this.reportedState = "—";
    this.lastWsReceivedAtMs = null;
    this.lastRenderLatencyMs = null;

    // Deduplicación y detección de eventos obsoletos
    this.seenEventKeys = new Set();
    this.seenOrder = [];
    this.lastEventTimestampMs = 0;
    this.lastMovementId = 0;
  }

  setVehicleId(vehicleId) {
    const id = Number(vehicleId);
    if (!Number.isInteger(id) || id <= 0 || id === this.vehicleId) return;
    this.vehicleId = id;
    this.seenEventKeys.clear();
    this.seenOrder = [];
    this.lastEventTimestampMs = 0;
    this.lastMovementId = 0;
    this.disarmReal("Cambio de vehículo", { sendStop: false });
    this.motion?.markPoseUnknown(`Cambio a unidad #${id}`);
    this.#emit();
  }

  updateConnectivity({ apiReady, wsConnected, authenticated } = {}) {
    if (typeof apiReady === "boolean") this.apiReady = apiReady;
    if (typeof wsConnected === "boolean") this.wsConnected = wsConnected;
    if (typeof authenticated === "boolean") this.authenticated = authenticated;
    this.#emit();
  }

  updateCatalog(comandos) {
    this.catalogByCode.clear();
    if (!Array.isArray(comandos)) return;
    for (const c of comandos) {
      if (c && c.activo && c.codigo && Number.isInteger(Number(c.id_comando))) {
        const code = String(c.codigo).trim().toUpperCase();
        this.catalogByCode.set(code, {
          id_comando: Number(c.id_comando),
          codigo: code,
          nombre: String(c.nombre || code)
        });
      }
    }
    this.#emit();
  }

  setMode(nextMode) {
    if (this.readOnly) return;
    const norm = nextMode === TWIN_MODES.REAL ? TWIN_MODES.REAL : TWIN_MODES.DEMO;
    if (norm === this.mode) return;

    this.motion?.stop(`Cambio a modo ${norm}`);
    if (this.mode === TWIN_MODES.REAL && this.realArmed) {
      void this.triggerPriorityStop("Cambio de modo REAL -> DEMO");
    }
    this.realArmed = false;
    this.mode = norm;
    this.onLog(
      "info",
      norm === TWIN_MODES.DEMO
        ? "Modo DEMO activo: comandos locales sobre el gemelo 3D sin tráfico físico."
        : "Modo REAL seleccionado (inicia DESARMADO). Habilita REAL explícitamente para enviar órdenes a AWS."
    );
    this.#emit();
  }

  armReal() {
    if (this.readOnly) return;
    if (this.mode !== TWIN_MODES.REAL) {
      throw new Error("Cambia primero a modo REAL antes de armar.");
    }
    if (!this.authenticated) {
      throw new Error("Inicia sesión en AWS antes de habilitar el modo REAL.");
    }
    if (!this.apiReady || !this.wsConnected) {
      throw new Error("Se requieren API AWS y canal WSS activos para habilitar REAL.");
    }
    this.realArmed = true;
    this.onLog("ok", "Modo REAL ARMADO. El gemelo 3D se sincronizará solo con eventos WSS válidos.");
    this.#emit();
  }

  disarmReal(reason = "Desarme manual", { sendStop = true } = {}) {
    const wasArmed = this.realArmed;
    this.realArmed = false;
    this.motion?.stop(reason);
    if (wasArmed && sendStop && this.apiReady && this.authenticated && this.onSendRemoteStop) {
      void this.onSendRemoteStop(reason).catch(err => {
        this.onLog("warn", `No se pudo confirmar STOP remoto al desarmar: ${err?.message || err}`);
      });
    }
    this.onLog("warn", `Modo REAL desarmado: ${reason}.`);
    this.#emit();
  }

  /**
   * Selección exclusiva de modalidad (joystick | vision | sensors | voice).
   * Siempre detiene el movimiento activo antes de cambiar de fuente.
   */
  async setModality(nextModality) {
    if (this.readOnly) return;
    const valid = Object.values(CONTROL_MODALITIES);
    if (!valid.includes(nextModality) || nextModality === this.modality) return;

    await this.triggerPriorityStop(`Cambio de modalidad (${this.modality} -> ${nextModality})`);
    this.modality = nextModality;
    this.onLog("info", `Modalidad activa cambiada a: ${nextModality.toUpperCase()}.`);
    this.#emit();
  }

  /**
   * Emite una orden desde cualquiera de las 4 modalidades.
   * - En DEMO: anima el gemelo 3D localmente sin escribir en AWS.
   * - En REAL: exige estar armado y envía REST; NO anima el gemelo hasta recibir evento WSS válido.
   */
  async dispatchFromModality(modality, rawCode, { durationMs = null, confirmedByUser = true, customCalibrated = false } = {}) {
    if (this.readOnly) {
      throw new Error("Este visor está en modo solo lectura (MONITOREO).");
    }
    if (modality !== this.modality) {
      return { ignored: true, reason: `Modalidad '${modality}' inactiva (activa: '${this.modality}').` };
    }
    if (modality === CONTROL_MODALITIES.VOICE && !confirmedByUser) {
      throw new Error("La modalidad de voz requiere confirmación explícita antes de ejecutar.");
    }

    const code = String(rawCode || "").trim().toUpperCase();
    if (!COMMAND_KINEMATICS[code]) {
      throw new Error(`Código de comando no autorizado: ${code}`);
    }

    if (code === "STOP") {
      return this.triggerPriorityStop(`STOP desde ${modality}`);
    }

    this.requestedState = `${code} (${modality})`;

    if (this.mode === TWIN_MODES.DEMO) {
      const res = this.motion.applyCommand(code, {
        durationMs,
        poseNote: "DEMO LOCAL · Pose simulada (sin tráfico físico)"
      });
      this.acceptedState = `DEMO local (${code})`;
      this.reportedState = `Simulado (${code})`;
      this.onLog("info", `[DEMO · ${modality}] ${code} aplicado solo al gemelo 3D local.`);
      this.#emit();
      return { mode: TWIN_MODES.DEMO, applied: res.accepted, code };
    }

    // Modo REAL: nunca anima por clic ni respuesta HTTP sola; espera evento WSS
    if (!this.realArmed) {
      throw new Error("Modo REAL está DESARMADO. Habilítalo explícitamente para enviar órdenes.");
    }
    if (!this.authenticated || !this.apiReady || !this.wsConnected) {
      this.disarmReal("Pérdida de canal API/WSS", { sendStop: this.apiReady });
      throw new Error("Canal API/WSS no disponible; control desarmado.");
    }
    if (!this.onSendRemoteCommand) {
      throw new Error("Adaptador REST no disponible.");
    }

    const realCmd = this.catalogByCode.get(code);
    if (!realCmd) {
      throw new Error(`El código ${code} no está activo en el catálogo real de la unidad #${this.vehicleId}.`);
    }

    this.#emit();
    const httpRes = await this.onSendRemoteCommand(realCmd, modality, durationMs, { customCalibrated });
    this.acceptedState = `HTTP aceptado (${code} · #${realCmd.id_comando})`;
    this.onLog(
      "ok",
      `[REAL · ${modality}] HTTP aceptado para ${code} (${realCmd.nombre}). Esperando evento WSS para animar gemelo...`
    );
    this.#emit();
    return { mode: TWIN_MODES.REAL, code, httpRes };
  }

  /**
   * Parada prioritaria STOP: detiene inmediatamente animaciones y solicita STOP físico en REAL.
   */
  async triggerPriorityStop(reason = "STOP prioritario") {
    this.motion?.stop(reason);
    this.requestedState = "STOP";

    if (this.mode === TWIN_MODES.DEMO || this.readOnly) {
      this.acceptedState = "STOP local";
      this.reportedState = "Detenido (DEMO)";
      this.onLog("warn", `[DEMO] ${reason}.`);
      this.#emit();
      return { stopped: true, mode: this.mode };
    }

    if (!this.apiReady || !this.authenticated || !this.onSendRemoteStop) {
      this.realArmed = false;
      this.acceptedState = "STOP sin confirmación (sin red)";
      this.onLog("error", `${reason}: sin conectividad REST para confirmar parada física; desarmado localmente.`);
      this.#emit();
      return { stopped: false, mode: TWIN_MODES.REAL };
    }

    try {
      await this.onSendRemoteStop(reason);
      this.acceptedState = "STOP HTTP aceptado";
      this.onLog("warn", `[REAL] ${reason} -> POST /detener enviado a AWS.`);
      this.#emit();
      return { stopped: true, mode: TWIN_MODES.REAL };
    } catch (error) {
      this.realArmed = false;
      this.acceptedState = "STOP NO confirmado";
      this.onLog("error", `No se pudo confirmar STOP en AWS (${error?.message || error}). Reintenta DETENER.`);
      this.#emit();
      return { stopped: false, mode: TWIN_MODES.REAL, error };
    }
  }

  /**
   * Procesa un evento entrante de WSS y actualiza el gemelo 3D en modo REAL (o MONITOREO).
   * Valida vehículo, tipo, deduplica e ignora eventos obsoletos.
   */
  handleWsEvent(rawEvent, receivedAtMs = Date.now()) {
    if (!rawEvent || typeof rawEvent !== "object") {
      return { processed: false, reason: "Evento WSS inválido" };
    }

    const tipo = String(rawEvent.tipo_evento || rawEvent.tipo || "").trim();
    if (!VALID_WS_EVENT_TYPES.has(tipo)) {
      return { processed: false, reason: `Tipo WSS no reconocido: ${tipo}` };
    }

    const evtVehicle = rawEvent.id_vehiculo !== undefined ? Number(rawEvent.id_vehiculo) : this.vehicleId;
    if (evtVehicle !== this.vehicleId) {
      return { processed: false, reason: `Evento de otro vehículo (#${evtVehicle})` };
    }

    const rawCode = String(
      rawEvent.codigo || rawEvent.ultimo_movimiento?.codigo || ""
    ).trim().toUpperCase();
    const idMov = Number(rawEvent.id_movimiento ?? rawEvent.ultimo_movimiento?.id_movimiento ?? 0) || 0;
    const rawTs = rawEvent.marca_temporal || rawEvent.fecha_hora || rawEvent.ultimo_movimiento?.fecha_hora || "";
    const parsedTsMs = rawTs ? Date.parse(rawTs) : NaN;

    // Clave de deduplicación estable
    const dedupKey = idMov > 0
      ? `id:${tipo}:${idMov}`
      : `ts:${tipo}:${rawCode}:${rawTs}`;

    if (dedupKey !== `ts:${tipo}::` && this.seenEventKeys.has(dedupKey)) {
      return { processed: false, reason: "Evento WSS duplicado ignorado" };
    }

    // Detección de eventos obsoletos (fuera de orden por ID o marca temporal)
    if (tipo !== "estado_inicial") {
      if (idMov > 0 && this.lastMovementId > 0 && idMov < this.lastMovementId) {
        return { processed: false, reason: `Evento obsoleto ignorado (id ${idMov} < ${this.lastMovementId})` };
      }
      if (Number.isFinite(parsedTsMs) && this.lastEventTimestampMs > 0 && parsedTsMs < this.lastEventTimestampMs - 500) {
        return { processed: false, reason: "Evento WSS obsoleto por marca temporal ignorado" };
      }
    }

    this.#rememberEventKey(dedupKey);
    if (idMov > this.lastMovementId) this.lastMovementId = idMov;
    if (Number.isFinite(parsedTsMs) && parsedTsMs > this.lastEventTimestampMs) {
      this.lastEventTimestampMs = parsedTsMs;
    }

    this.lastWsReceivedAtMs = receivedAtMs;

    // En modo DEMO (no solo-lectura), no mezclar eventos externos con la simulación local
    if (this.mode === TWIN_MODES.DEMO && !this.readOnly) {
      return { processed: false, reason: "Modo DEMO activo: evento WSS registrado sin alterar simulación local" };
    }

    if (tipo === "estado_inicial") {
      this.reportedState = rawCode ? `Estado inicial WSS (${rawCode})` : "Estado inicial WSS";
      this.motion?.markPoseUnknown("Estado inicial WSS sin sensores físicos");
      this.#emit();
      return { processed: true, tipo };
    }

    if (tipo === "detener_vehiculo" || tipo === "demo_fin" || tipo === "demo_cancelada" || tipo === "demo_error") {
      this.reportedState = `WSS ${tipo}`;
      this.motion?.stop(`WSS ${tipo}`);
      this.#emit();
      return { processed: true, tipo, code: "STOP" };
    }

    if ((tipo === "movimiento_individual" || tipo === "demo_movimiento") && rawCode) {
      if (!COMMAND_KINEMATICS[rawCode]) {
        return { processed: false, reason: `Código WSS desconocido ignorado: ${rawCode}` };
      }
      const wsDurationMs = Number(rawEvent.duracion_ms);
      const calibratedDurationMs = Number.isFinite(wsDurationMs) && wsDurationMs > 0 ? wsDurationMs : null;
      this.reportedState = `WSS ${tipo}: ${rawCode}${idMov ? ` #${idMov}` : ""}${calibratedDurationMs ? ` (${calibratedDurationMs} ms)` : ""}`;
      this.motion?.applyCommand(rawCode, {
        durationMs: calibratedDurationMs,
        poseNote: "REAL · Pose estimada desde evento WSS (sin sensores físicos)"
      });
      this.#emit();
      return { processed: true, tipo, code: rawCode, durationMs: calibratedDurationMs };
    }

    this.#emit();
    return { processed: true, tipo };
  }

  handleWsDisconnect(reason = "Conexión WSS perdida") {
    this.wsConnected = false;
    if (!this.readOnly && this.mode === TWIN_MODES.DEMO) {
      this.#emit();
      return;
    }
    this.motion?.markPoseUnknown(reason);
    if (!this.readOnly && this.mode === TWIN_MODES.REAL) {
      this.disarmReal(reason, { sendStop: this.apiReady && this.authenticated });
    } else {
      this.#emit();
    }
  }

  recordRenderCompleted(nowMs = performance.now()) {
    if (this.lastWsReceivedAtMs !== null) {
      this.lastRenderLatencyMs = Math.max(0, Math.round(nowMs - this.lastWsReceivedAtMs));
      this.lastWsReceivedAtMs = null;
    }
  }

  getState() {
    return {
      mode: this.mode,
      realArmed: this.realArmed,
      modality: this.modality,
      vehicleId: this.vehicleId,
      readOnly: this.readOnly,
      apiReady: this.apiReady,
      wsConnected: this.wsConnected,
      authenticated: this.authenticated,
      catalogSize: this.catalogByCode.size,
      requestedState: this.requestedState,
      acceptedState: this.acceptedState,
      reportedState: this.reportedState,
      lastRenderLatencyMs: this.lastRenderLatencyMs
    };
  }

  #rememberEventKey(key) {
    this.seenEventKeys.add(key);
    this.seenOrder.push(key);
    if (this.seenOrder.length > 200) {
      const oldest = this.seenOrder.shift();
      if (oldest) this.seenEventKeys.delete(oldest);
    }
  }

  #emit() {
    this.onStateChange(this.getState());
  }
}
