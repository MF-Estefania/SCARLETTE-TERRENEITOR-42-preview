// Hub completo de 4 Modalidades integradas en CONTROL (Práctica 5.4 — SCARLETTE):
// 1. Joystick y Movimientos adicionales (4.1)
// 2. Visión por computadora / Gestos 2 manos — 13 movimientos + STOP (5.1)
// 3. Giroscopio + Acelerómetro / Sacudidas + tabla completa (5.2)
// 4. IA por voz Gemini / Groq con conversación continua VAD, opuestos, confirmación y "adiós" (5.3)
// Garantiza selección exclusiva (1 modalidad activa a la vez) y STOP automático al cambiar.

import { CONTROL_MODALITIES } from "./twin-sync.js?v=54-13";
import {
  evaluateHands,
  createNeutralCalibration,
  createDefaultGestureConfig,
  HAND_CONNECTIONS,
  LANDMARK
} from "./gesture-engine.js?v=54-6";
import { OrientationEngine, createOrientationCalibration } from "./orientation-engine.js?v=54-6";
import { ShakeEngine } from "./shake-engine.js?v=54-6";
import { AudioManager } from "./audio-manager.js?v=54-6";

const VOICE_API_URL = "https://api-terreneitor-km2026.duckdns.org/voice";

// Tabla completa Práctica 5.1 (13 movimientos reales + STOP prioritario)
const GESTURE_LEGEND_ROWS = Object.freeze([
  { symbol: "MOVE_FORWARD", hand: "Izq.", gesture: "Palma abierta arriba", code: "B", name: "Avanzar" },
  { symbol: "MOVE_BACKWARD", hand: "Izq.", gesture: "Pulgar abajo", code: "C", name: "Retroceder" },
  { symbol: "TURN_LEFT", hand: "Izq.", gesture: "Palma inclinada izq.", code: "M", name: "Giro izq." },
  { symbol: "TURN_RIGHT", hand: "Izq.", gesture: "Palma inclinada der.", code: "N", name: "Giro der." },
  { symbol: "STRAFE_LEFT", hand: "Izq.", gesture: "1 dedo apuntando izq.", code: "G", name: "Recto izq." },
  { symbol: "STRAFE_RIGHT", hand: "Izq.", gesture: "1 dedo apuntando der.", code: "I", name: "Recto der." },
  { symbol: "DIAG_LEFT", hand: "Izq.", gesture: "2 dedos (V) izq.", code: "D", name: "Diag. izq." },
  { symbol: "DIAG_RIGHT", hand: "Izq.", gesture: "2 dedos (V) der.", code: "F", name: "Diag. der." },
  { symbol: "MECH_LIGHTS", hand: "Der.", gesture: "Pinza / OK (4-8)", code: "E", name: "Control/Luces" },
  { symbol: "MECH_POSTURE", hand: "Der.", gesture: "1 dedo (índice)", code: "H", name: "End./Jorobar" },
  { symbol: "MECH_MUSIC", hand: "Der.", gesture: "2 dedos (V)", code: "K", name: "Música" },
  { symbol: "MECH_SPIN_360", hand: "Der.", gesture: "Pulgar arriba", code: "L", name: "Giro 360°" },
  { symbol: "MECH_DEMO", hand: "Der.", gesture: "Palma abierta der.", code: "J", name: "DEMO" },
  { symbol: "STOP_BOTH_FISTS", hand: "Ambas", gesture: "Ambos puños / Puño izq.", code: "STOP", name: "Detener" }
]);

const GESTURE_SYMBOL_TO_CODE = Object.freeze(
  Object.fromEntries(GESTURE_LEGEND_ROWS.map(r => [r.symbol, r.code]))
);

// Tabla completa Práctica 5.2 (orientación + sacudidas + seguridad)
const SENSOR_LEGEND_ROWS = Object.freeze([
  { symbol: "TILT_FORWARD", axis: "β (-)", gesture: "Inclinar adelante", code: "B", name: "Avanzar" },
  { symbol: "TILT_BACKWARD", axis: "β (+)", gesture: "Inclinar atrás", code: "C", name: "Retroceder" },
  { symbol: "TILT_LEFT", axis: "γ (-)", gesture: "Inclinar izquierda", code: "G", name: "Recto izq." },
  { symbol: "TILT_RIGHT", axis: "γ (+)", gesture: "Inclinar derecha", code: "I", name: "Recto der." },
  { symbol: "YAW_LEFT", axis: "α (+)", gesture: "Rotar horiz. izq.", code: "M", name: "Giro izq." },
  { symbol: "YAW_RIGHT", axis: "α (-)", gesture: "Rotar horiz. der.", code: "N", name: "Giro der." },
  { symbol: "SHAKE_UP", axis: "+Z", gesture: "Sacudir arriba (800 ms)", code: "H", name: "End./Jorobar" },
  { symbol: "SHAKE_DOWN", axis: "-Z", gesture: "Sacudir abajo (800 ms)", code: "L", name: "Giro 360°" },
  { symbol: "NEUTRAL", axis: "0°", gesture: "Neutral / conflicto", code: "STOP", name: "Detener" }
]);

const SENSOR_SYMBOL_TO_CODE = Object.freeze(
  Object.fromEntries(SENSOR_LEGEND_ROWS.map(r => [r.symbol, r.code]))
);

// Patrones conversacionales completos (Práctica 5.3)
const CLIENT_STOP_LISTENING_RE =
  /\b(?:deja\s+de\s+escuchar|dejar\s+de\s+escuchar|para\s+de\s+escuchar|deten(?:er)?\s+la\s+escucha|apaga(?:r)?\s+(?:el\s+)?microfono|cierra(?:r)?\s+(?:el\s+)?microfono|termina(?:r)?\s+(?:la\s+)?conversacion|ya\s+no\s+escuches|silenciar\s+microfono|adios|hasta\s+luego|nos\s+vemos|chao|chau|bye)\b/i;

const CLIENT_CONFIRM_RE =
  /^\s*(?:scarlette[\s,]+)?(?:si|confirmar|confirmo|confirmado|ejecutar|ejecuta|aprobado|dale|si\s+confirmo|si\s+ejecuta|de\s+acuerdo|aceptar|acepto)\s*[.!]?\s*$/i;

const CLIENT_DISCARD_RE =
  /^\s*(?:scarlette[\s,]+)?(?:descartar|descarta|cancelar|cancela|cancela\s+la\s+propuesta|olvidalo|rechazar|no\s+confirmar|anular)\s*[.!]?\s*$/i;

function stripAccents(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function localVoiceParser(text) {
  const plain = stripAccents(text).trim();
  if (!plain) {
    return { valido: false, transcripcion: text, codigo: null, duracion_ms: 0, motivo: "Silencio o texto vacío." };
  }
  if (CLIENT_STOP_LISTENING_RE.test(plain)) {
    return { valido: false, transcripcion: text, codigo: null, duracion_ms: 0, accion_conversacion: "DEJAR_DE_ESCUCHAR", motivo: "Orden para dejar de escuchar." };
  }
  if (CLIENT_CONFIRM_RE.test(plain)) {
    return { valido: false, transcripcion: text, codigo: null, duracion_ms: 0, accion_conversacion: "CONFIRMAR", motivo: "Confirmación por voz." };
  }
  if (CLIENT_DISCARD_RE.test(plain)) {
    return { valido: false, transcripcion: text, codigo: null, duracion_ms: 0, accion_conversacion: "DESCARTAR", motivo: "Descarte por voz." };
  }

  // Cancelar DEMO personalizada ("cancela la demo", "detén la demo")
  if (/\b(?:cancela|cancelar|deten|detener|para|parar)\s+(?:la\s+)?demo\b/.test(plain)) {
    return {
      valido: true,
      transcripcion: text,
      tipo_accion: "cancelar_demo",
      codigo: "CANCELAR_DEMO",
      duracion_ms: 0,
      motivo: "Cancelar DEMO activa (respaldo local)"
    };
  }

  // Extraer segundos o grados calibrados (idénticos a Personalizado: t(θ)=55+(θ/360)*910 ms, seg: 0.2..10 s)
  let customDurationMs = 700;
  let customDegrees = null;
  const secMatch = plain.match(/(\d+(?:[.,]\d+)?)\s*(?:segundos?|seg\b|s\b)/);
  if (secMatch) {
    const secs = parseFloat(secMatch[1].replace(",", "."));
    if (Number.isFinite(secs) && secs >= 0.2 && secs <= 10) {
      customDurationMs = Math.round(secs * 1000);
    }
  } else if (/\bmedio\s+segundo\b/.test(plain)) {
    customDurationMs = 500;
  } else if (/\bun\s+segundo\b/.test(plain)) {
    customDurationMs = 1000;
  }
  const degMatch = plain.match(/(\d+(?:[.,]\d+)?)\s*(?:grados?|°)/);
  if (degMatch) {
    const deg = Math.round(parseFloat(degMatch[1].replace(",", ".")));
    if (deg >= 15 && deg <= 720) {
      customDegrees = deg;
      customDurationMs = Math.max(100, Math.round(55 + (deg / 360) * 910));
    }
  } else if (/\b(?:un\s+)?cuarto\s+de\s+(?:vuelta|giro)\b/.test(plain)) {
    customDegrees = 90;
    customDurationMs = Math.round(55 + (90 / 360) * 910);
  } else if (/\b(?:media\s+vuelta|medio\s+giro)\b/.test(plain)) {
    customDegrees = 180;
    customDurationMs = Math.round(55 + (180 / 360) * 910);
  } else if (/\b(?:vuelta\s+completa|giro\s+completo|giro\s+360|360)\b/.test(plain)) {
    customDegrees = 360;
    customDurationMs = Math.round(55 + (360 / 360) * 910);
  }

  // Razonamiento de opuestos / frases contradictorias (incluyendo vocativo "scarlette")
  const hasOpposite = /\b(lo\s+contrario|lo\s+opuesto|al\s+reves|sentido\s+contrario|lado\s+contrario|lado\s+opuesto|direccion\s+contraria|direccion\s+opuesta)\b/.test(plain);
  if (hasOpposite) {
    if (/diagonal.*izquierda|izquierda.*diagonal/.test(plain)) {
      return { valido: true, transcripcion: text, tipo_accion: "movimiento", codigo: "F", duracion_ms: customDurationMs, grados: customDegrees, motivo: "Opuesto de diagonal izquierda -> DIAGONAL DERECHA" };
    }
    if (/diagonal.*derecha|derecha.*diagonal/.test(plain)) {
      return { valido: true, transcripcion: text, tipo_accion: "movimiento", codigo: "D", duracion_ms: customDurationMs, grados: customDegrees, motivo: "Opuesto de diagonal derecha -> DIAGONAL IZQUIERDA" };
    }
    if (/izquierda/.test(plain)) {
      const turn = /\b(gira|girar|dobla|doblar|vuelta)\b/.test(plain) || customDegrees !== null;
      return {
        valido: true,
        transcripcion: text,
        tipo_accion: "movimiento",
        codigo: turn ? "N" : "I",
        duracion_ms: customDurationMs,
        grados: customDegrees,
        motivo: turn ? "Opuesto de girar izquierda -> GIRO DERECHA" : "Opuesto de ir a la izquierda -> RECTO DERECHA"
      };
    }
    if (/derecha/.test(plain)) {
      const turn = /\b(gira|girar|dobla|doblar|vuelta)\b/.test(plain) || customDegrees !== null;
      return {
        valido: true,
        transcripcion: text,
        tipo_accion: "movimiento",
        codigo: turn ? "M" : "G",
        duracion_ms: customDurationMs,
        grados: customDegrees,
        motivo: turn ? "Opuesto de girar derecha -> GIRO IZQUIERDA" : "Opuesto de ir a la derecha -> RECTO IZQUIERDA"
      };
    }
    if (/\b(avanz|adelante|frente)\b/.test(plain)) {
      return { valido: true, transcripcion: text, tipo_accion: "movimiento", codigo: "C", duracion_ms: customDurationMs, motivo: "Opuesto de avanzar -> RETROCEDER" };
    }
    if (/\b(retroced|atras|reversa)\b/.test(plain)) {
      return { valido: true, transcripcion: text, tipo_accion: "movimiento", codigo: "B", duracion_ms: customDurationMs, motivo: "Opuesto de retroceder -> AVANZAR" };
    }
  }

  // Negación pura sin alternativa -> rechazar por seguridad
  if (/\bno\s+(?:te\s+)?(?:avances|retrocedas|gires|te\s+muevas|muevas|vayas|desplaces)\b/.test(plain)) {
    return { valido: false, transcripcion: text, codigo: null, duracion_ms: 0, motivo: "Instrucción negada rechazada por seguridad." };
  }

  const rules = [
    ["STOP", /\b(detente|detener|alto|para|stop|frena)\b/],
    ["D", /\bdiagonal\s+(?:a\s+la\s+)?izquierda\b/],
    ["F", /\bdiagonal\s+(?:a\s+la\s+)?derecha\b/],
    ["G", /\b(?:recto|lateral|ir|ve|desplaza(?:te|r)?|muevete)\s+(?:a\s+la\s+)?izquierda\b/],
    ["I", /\b(?:recto|lateral|ir|ve|desplaza(?:te|r)?|muevete)\s+(?:a\s+la\s+)?derecha\b/],
    ["L", /\b(360|vuelta\s+completa|trompo)\b/],
    ["M", /\b(?:gira|girar|vuelta|dobla)\b.*\bizquierda\b/],
    ["N", /\b(?:gira|girar|vuelta|dobla)\b.*\bderecha\b/],
    ["H", /\b(endereza|joroba|postura|chasis)\b/],
    ["E", /\b(luces|luz|faros)\b/],
    ["K", /\b(musica|cancion|sonido)\b/],
    ["J", /\b(demo|demostracion)\b/],
    ["B", /\b(avanza|adelante|frente)\b/],
    ["C", /\b(retrocede|atras|reversa)\b/]
  ];
  for (const [code, re] of rules) {
    if (re.test(plain)) {
      return {
        valido: true,
        transcripcion: text,
        tipo_accion: "movimiento",
        codigo: code,
        duracion_ms: customDurationMs,
        grados: customDegrees,
        motivo: "Respaldo local DEMO"
      };
    }
  }
  return { valido: false, transcripcion: text, codigo: null, duracion_ms: 0, motivo: "Instrucción ambigua o fuera del catálogo." };
}

function getScreenOrientationAngle() {
  if (typeof screen !== "undefined" && screen.orientation && Number.isFinite(screen.orientation.angle)) {
    return screen.orientation.angle;
  }
  if (typeof window !== "undefined" && Number.isFinite(window.orientation)) {
    return window.orientation;
  }
  return 0;
}

export class ModalitiesHub {
  constructor({
    mountEl,
    syncController,
    getAuthToken,
    joystickEl = null,
    joystickInfoEl = null,
    onNeedArmReal = null,
    onExecuteCustomDemo = null,
    onCancelCustomDemo = null,
    onLog = () => {}
  }) {
    this.mountEl = mountEl;
    this.sync = syncController;
    this.getAuthToken = getAuthToken;
    this.joystickEl = joystickEl;
    this.joystickInfoEl = joystickInfoEl;
    this.onNeedArmReal = onNeedArmReal;
    this.onExecuteCustomDemo = onExecuteCustomDemo;
    this.onCancelCustomDemo = onCancelCustomDemo;
    this.onLog = onLog;

    // Estado completo de Visión / Gestos (Práctica 5.1 — 2 manos, 13 movs + STOP)
    this.visionStream = null;
    this.visionHandLandmarker = null;
    this.visionRaf = null;
    this.visionConfig = createDefaultGestureConfig();
    this.visionCalibration = null;
    this.visionLastLeftHand = null;
    this.visionPrevSymbol = null;
    this.visionCandidateSymbol = null;
    this.visionCandidateSinceMs = 0;
    this.visionActiveCode = null;
    this.visionLostSinceMs = 0;
    this.visionLastTs = 0;

    // Estado completo de Sensores (Práctica 5.2 — OrientationEngine + ShakeEngine + iOS/Android)
    this.sensorActive = false;
    this.orientationEngine = new OrientationEngine();
    this.shakeEngine = new ShakeEngine();
    this.sensorLatestOrientation = null;
    this.sensorOrientHandler = null;
    this.sensorMotionHandler = null;
    this.sensorCandidateSymbol = null;
    this.sensorCandidateSinceMs = 0;
    this.sensorActiveCode = null;
    this.sensorShakePulseTimer = null;
    this.sensorGravity = { x: 0, y: 0, z: 0 };
    this.sensorGravitySamples = 0;

    // Estado completo de Voz IA (Práctica 5.3 — AudioManager VAD continuo + grabación única)
    this.pendingVoiceProposal = null;
    this.voiceAbortController = null;
    this.audioManager = new AudioManager({
      onWaveform: (_samples, rms) => this.#updateVoiceMeter(rms),
      onProgress: (elapsedMs, maxMs) => this.#updateVoiceTimer(elapsedMs, maxMs),
      onStateChange: state => this.#updateVoiceMicUI(state)
    });

    this.#render();
    this.#bindEvents();
  }

  #render() {
    this.mountEl.className = "modalities-inline";

    const gestureRowsHtml = GESTURE_LEGEND_ROWS.map(r => {
      const handClass = r.hand === "Izq." ? "is-left" : r.hand === "Der." ? "is-right" : "is-both";
      const pillClass = r.code === "STOP" ? "gesture-code-pill is-stop" : "gesture-code-pill";
      return `<tr data-gesture-row="${r.code}" data-vision-sim="${r.code}" title="Clic para probar ${r.code} (${r.name})">
        <td><span class="hand-tag ${handClass}">${r.hand}</span></td>
        <td>${r.gesture}</td>
        <td><span class="${pillClass}">${r.code}</span></td>
        <td>${r.name}</td>
      </tr>`;
    }).join("");

    const sensorRowsHtml = SENSOR_LEGEND_ROWS.map(r => {
      const pillClass = r.code === "STOP" ? "gesture-code-pill is-stop" : "gesture-code-pill";
      return `<tr data-sensor-row="${r.code}" data-sensor-sim="${r.code}" title="Clic para probar ${r.code} (${r.name})">
        <td><span class="hand-tag is-right">${r.axis}</span></td>
        <td>${r.gesture}</td>
        <td><span class="${pillClass}">${r.code}</span></td>
        <td>${r.name}</td>
      </tr>`;
    }).join("");

    this.mountEl.innerHTML = `
      <div class="modalities-tabs" role="tablist" aria-label="Modalidad de control">
        <button type="button" class="modality-tab is-active" data-modality="joystick" role="tab" aria-selected="true">Joystick</button>
        <button type="button" class="modality-tab" data-modality="vision" role="tab" aria-selected="false">Gestos</button>
        <button type="button" class="modality-tab" data-modality="sensors" role="tab" aria-selected="false">Sensores</button>
        <button type="button" class="modality-tab" data-modality="voice" role="tab" aria-selected="false">Voz IA</button>
      </div>

      <!-- 1. Joystick (usa la palanca nativa de la tarjeta sin duplicar controles) -->
      <div class="modality-pane" data-pane="joystick" hidden></div>

      <!-- 2. Visión por computadora completa (Práctica 5.1: 2 manos, 13 movimientos + STOP) -->
      <div class="modality-pane" data-pane="vision" hidden>
        <div class="d-flex flex-wrap gap-1 align-items-center">
          <button type="button" id="hub-vision-start" class="twin-btn twin-btn-primary">Cámara</button>
          <button type="button" id="hub-vision-cal" class="twin-btn" disabled title="Calibra la inclinación neutral de tu mano izquierda">Calibrar</button>
          <button type="button" id="hub-vision-stop" class="twin-btn" disabled>Detener</button>
          <span id="hub-vision-status" class="twin-badge">Cámara inactiva</span>
        </div>
        <div class="vision-video-wrap">
          <video id="hub-vision-video" playsinline muted></video>
          <canvas id="hub-vision-canvas" class="vision-overlay-canvas"></canvas>
        </div>
        <div class="gesture-legend-card" aria-label="Guía completa de gestos 5.1">
          <div class="gesture-legend-head">
            <span class="gesture-legend-title">Guía de gestos (13 movs + STOP)</span>
            <span class="gesture-legend-hint">Clic en fila = probar</span>
          </div>
          <div class="legend-scroll-box is-vision">
            <table class="gesture-legend-table">
              <thead>
                <tr>
                  <th scope="col">Mano</th>
                  <th scope="col">Gesto</th>
                  <th scope="col">Cód.</th>
                  <th scope="col">Acción</th>
                </tr>
              </thead>
              <tbody>${gestureRowsHtml}</tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- 3. Sensores inerciales completos (Práctica 5.2: orientación + sacudidas + tabla completa) -->
      <div class="modality-pane" data-pane="sensors" hidden>
        <div class="d-flex flex-wrap gap-1 align-items-center">
          <button type="button" id="hub-sensor-start" class="twin-btn twin-btn-primary">Giroscopio</button>
          <button type="button" id="hub-sensor-cal" class="twin-btn" disabled>Calibrar</button>
          <button type="button" id="hub-sensor-stop" class="twin-btn" disabled>Apagar</button>
          <span id="hub-sensor-status" class="twin-badge">Simulador listo</span>
        </div>
        <div class="sensor-sliders-grid">
          <div class="sensor-slider-box">
            <label for="hub-sim-beta">β (B/C): <span id="hub-val-beta">0°</span></label>
            <input id="hub-sim-beta" type="range" class="form-range" min="-35" max="35" value="0">
          </div>
          <div class="sensor-slider-box">
            <label for="hub-sim-gamma">γ (G/I): <span id="hub-val-gamma">0°</span></label>
            <input id="hub-sim-gamma" type="range" class="form-range" min="-35" max="35" value="0">
          </div>
          <div class="sensor-slider-box">
            <label for="hub-sim-alpha">α (M/N): <span id="hub-val-alpha">0°</span></label>
            <input id="hub-sim-alpha" type="range" class="form-range" min="-40" max="40" value="0">
          </div>
        </div>
        <div class="d-flex gap-1 flex-wrap">
          <button type="button" id="hub-sim-shake-up" class="twin-btn">Sacudir ↑ (H)</button>
          <button type="button" id="hub-sim-shake-down" class="twin-btn">Sacudir ↓ (L)</button>
          <button type="button" id="hub-sim-neutral" class="twin-btn twin-btn-danger">Neutral (STOP)</button>
        </div>
        <div class="gesture-legend-card" aria-label="Guía completa de sensores 5.2">
          <div class="gesture-legend-head">
            <span class="gesture-legend-title">Guía de sensores (5.2)</span>
            <span class="gesture-legend-hint">Clic en fila = probar</span>
          </div>
          <div class="legend-scroll-box is-sensors">
            <table class="gesture-legend-table">
              <thead>
                <tr>
                  <th scope="col">Eje</th>
                  <th scope="col">Movimiento móvil</th>
                  <th scope="col">Cód.</th>
                  <th scope="col">Acción</th>
                </tr>
              </thead>
              <tbody>${sensorRowsHtml}</tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- 4. IA por voz completa (Práctica 5.3: conversación continua VAD, opuestos, confirmación y "adiós") -->
      <div class="modality-pane" data-pane="voice" hidden>
        <div class="d-flex flex-wrap gap-1 align-items-center">
          <select id="hub-voice-provider" class="form-select form-select-sm voice-mini-input" style="width:auto; padding:2px 22px 2px 6px">
            <option value="gemini">Gemini</option>
            <option value="groq">Groq</option>
          </select>
          <button type="button" id="hub-voice-converse" class="twin-btn twin-btn-primary">Escuchar</button>
          <button type="button" id="hub-voice-rec" class="twin-btn">Grabar 1</button>
          <button type="button" id="hub-voice-stop-rec" class="twin-btn twin-btn-mint" disabled>Fin</button>
        </div>
        <div class="voice-meter-row">
          <div class="voice-meter-track"><div id="hub-voice-meter-fill" class="voice-meter-fill"></div></div>
          <span id="hub-voice-timer" class="voice-timer-txt">0.0/8.0s</span>
        </div>
        <span id="hub-voice-status" class="twin-badge">Conversación continua o texto · Confirmación obligatoria</span>
        <form id="hub-voice-text-form" class="d-flex gap-1">
          <input id="hub-voice-text" type="text" class="form-control form-control-sm voice-mini-input" placeholder="Ej. Scarlette haz lo contrario de ir a la derecha..." autocapitalize="none" autocorrect="off">
          <button type="submit" id="hub-voice-send" class="twin-btn twin-btn-primary">IA</button>
        </form>
        <div class="voice-proposal-strip">
          <span id="hub-voice-proposal-text" style="font-size:0.69rem; color:#f4e6fb; line-height:1.25">Di una orden o usa "Escuchar". Di "confirmar" o "adiós" para cerrar micrófono.</span>
          <div class="d-flex gap-1">
            <button type="button" id="hub-voice-confirm" class="twin-btn twin-btn-mint flex-grow-1" disabled>Confirmar</button>
            <button type="button" id="hub-voice-discard" class="twin-btn" disabled>Descartar</button>
          </div>
        </div>
        <div class="voice-examples-card">
          <div class="gesture-legend-title">Pruebas rápidas (opuestos y conversación)</div>
          <div class="voice-example-chips">
            <button type="button" class="twin-btn" data-voice-sample="scarlette haz lo contrario de ir a la derecha">Contrario der.</button>
            <button type="button" class="twin-btn" data-voice-sample="haz lo contrario de girar a la izquierda">Opuesto giro izq.</button>
            <button type="button" class="twin-btn" data-voice-sample="avanza">Avanza</button>
            <button type="button" class="twin-btn" data-voice-sample="jorobar">Jorobar</button>
            <button type="button" class="twin-btn" data-voice-sample="enciende las luces">Luces</button>
            <button type="button" class="twin-btn twin-btn-danger" data-voice-sample="detente">Detente</button>
          </div>
        </div>
      </div>
    `;
  }

  #bindEvents() {
    // Selector exclusivo de modalidad con STOP automático al cambiar
    this.mountEl.querySelectorAll(".modality-tab").forEach(btn => {
      btn.addEventListener("click", async () => {
        const next = btn.getAttribute("data-modality");
        if (!next || next === this.sync.modality) return;
        this.stopAllActiveInputs();
        await this.sync.setModality(next);
        this.#updateTabsUI(next);
      });
    });

    // --- Visión (5.1) ---
    this.mountEl.querySelector("#hub-vision-start")?.addEventListener("click", () => void this.#startVision());
    this.mountEl.querySelector("#hub-vision-cal")?.addEventListener("click", () => this.#calibrateVision());
    this.mountEl.querySelector("#hub-vision-stop")?.addEventListener("click", () => this.#stopVision());
    this.mountEl.querySelectorAll("[data-vision-sim]").forEach(el => {
      el.addEventListener("click", () => {
        const code = el.getAttribute("data-vision-sim");
        this.#highlightGestureRow(code);
        void this.#emitFrom(CONTROL_MODALITIES.VISION, code);
      });
    });

    // --- Sensores (5.2) ---
    this.mountEl.querySelector("#hub-sensor-start")?.addEventListener("click", () => void this.#startSensors());
    this.mountEl.querySelector("#hub-sensor-cal")?.addEventListener("click", () => this.#calibrateSensors());
    this.mountEl.querySelector("#hub-sensor-stop")?.addEventListener("click", () => this.#stopSensors());

    const bindSlider = (id, labelId, posCode, negCode, threshold) => {
      const input = this.mountEl.querySelector(id);
      const lbl = this.mountEl.querySelector(labelId);
      input?.addEventListener("input", () => {
        const val = Number(input.value);
        if (lbl) lbl.textContent = `${val}°`;
        const code = Math.abs(val) < threshold ? "STOP" : (val > 0 ? posCode : negCode);
        this.#highlightSensorRow(code);
        void this.#emitFrom(CONTROL_MODALITIES.SENSORS, code);
      });
    };
    // En 5.2 estándar: beta < 0 adelante (B), beta > 0 atrás (C); gamma < 0 izq (G), gamma > 0 der (I); alpha > 0 izq (M), alpha < 0 der (N)
    bindSlider("#hub-sim-beta", "#hub-val-beta", "C", "B", 10);
    bindSlider("#hub-sim-gamma", "#hub-val-gamma", "I", "G", 10);
    bindSlider("#hub-sim-alpha", "#hub-val-alpha", "M", "N", 15);

    this.mountEl.querySelector("#hub-sim-shake-up")?.addEventListener("click", () => this.#triggerShakePulse("H", "Sacudida arriba simulada"));
    this.mountEl.querySelector("#hub-sim-shake-down")?.addEventListener("click", () => this.#triggerShakePulse("L", "Sacudida abajo simulada"));
    this.mountEl.querySelector("#hub-sim-neutral")?.addEventListener("click", () => {
      ["#hub-sim-beta", "#hub-sim-gamma", "#hub-sim-alpha"].forEach(sel => {
        const el = this.mountEl.querySelector(sel);
        if (el) el.value = "0";
      });
      ["#hub-val-beta", "#hub-val-gamma", "#hub-val-alpha"].forEach(sel => {
        const el = this.mountEl.querySelector(sel);
        if (el) el.textContent = "0°";
      });
      this.#highlightSensorRow("STOP");
      void this.#emitFrom(CONTROL_MODALITIES.SENSORS, "STOP");
    });

    this.mountEl.querySelectorAll("[data-sensor-sim]").forEach(el => {
      el.addEventListener("click", () => {
        const code = el.getAttribute("data-sensor-sim");
        this.#highlightSensorRow(code);
        if (code === "H" || code === "L") {
          this.#triggerShakePulse(code, `Prueba sensorial ${code}`);
        } else {
          void this.#emitFrom(CONTROL_MODALITIES.SENSORS, code);
        }
      });
    });

    // --- Voz IA (5.3) ---
    this.mountEl.querySelector("#hub-voice-converse")?.addEventListener("click", () => void this.#toggleVoiceConversation());
    this.mountEl.querySelector("#hub-voice-rec")?.addEventListener("click", () => void this.#startSingleVoiceRec());
    this.mountEl.querySelector("#hub-voice-stop-rec")?.addEventListener("click", () => this.audioManager.stopRecording());
    this.mountEl.querySelector("#hub-voice-text-form")?.addEventListener("submit", e => {
      e.preventDefault();
      const input = this.mountEl.querySelector("#hub-voice-text");
      const text = input?.value?.trim() || "";
      if (text) void this.#interpretVoiceText(text);
    });
    this.mountEl.querySelectorAll("[data-voice-sample]").forEach(btn => {
      btn.addEventListener("click", () => {
        const sample = btn.getAttribute("data-voice-sample") || "";
        const input = this.mountEl.querySelector("#hub-voice-text");
        if (input) input.value = sample;
        if (sample) void this.#interpretVoiceText(sample);
      });
    });
    this.mountEl.querySelector("#hub-voice-confirm")?.addEventListener("click", () => void this.#confirmVoiceProposal());
    this.mountEl.querySelector("#hub-voice-discard")?.addEventListener("click", () => {
      this.pendingVoiceProposal = null;
      this.#renderVoiceProposal("Propuesta descartada manualmente.", false);
    });
  }

  selectModalityUI(activeModality) {
    this.#updateTabsUI(activeModality);
  }

  #highlightGestureRow(code) {
    const norm = String(code || "").trim().toUpperCase();
    this.mountEl.querySelectorAll("[data-gesture-row]").forEach(row => {
      const match = row.getAttribute("data-gesture-row") === norm;
      row.classList.toggle("is-active", match);
    });
  }

  #highlightSensorRow(code) {
    const norm = String(code || "").trim().toUpperCase();
    this.mountEl.querySelectorAll("[data-sensor-row]").forEach(row => {
      const match = row.getAttribute("data-sensor-row") === norm;
      row.classList.toggle("is-active", match);
    });
  }

  #updateTabsUI(activeModality) {
    const isJoystick = activeModality === CONTROL_MODALITIES.JOYSTICK;
    if (this.joystickEl) this.joystickEl.hidden = !isJoystick;
    if (this.joystickInfoEl) this.joystickInfoEl.hidden = !isJoystick;

    this.mountEl.querySelectorAll(".modality-tab").forEach(btn => {
      const on = btn.getAttribute("data-modality") === activeModality;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    this.mountEl.querySelectorAll(".modality-pane").forEach(pane => {
      const paneName = pane.getAttribute("data-pane");
      pane.hidden = isJoystick || paneName !== activeModality;
    });
  }

  async #emitFrom(modality, code, opts = {}) {
    const { rethrow = false, ...dispatchOpts } = opts;
    try {
      return await this.sync.dispatchFromModality(modality, code, dispatchOpts);
    } catch (err) {
      const msg = err?.message || String(err);
      this.onLog("error", msg);
      if (/DESARMADO/i.test(msg)) {
        this.onNeedArmReal?.();
      }
      if (rethrow) throw err;
      return null;
    }
  }

  // =========================================================================
  // 2. VISIÓN POR COMPUTADORA COMPLETA (PRÁCTICA 5.1 — 2 MANOS, 13 MOVS + STOP)
  // =========================================================================
  async #startVision() {
    const statusEl = this.mountEl.querySelector("#hub-vision-status");
    const videoEl = this.mountEl.querySelector("#hub-vision-video");
    const canvasEl = this.mountEl.querySelector("#hub-vision-canvas");
    const btnStart = this.mountEl.querySelector("#hub-vision-start");
    const btnCal = this.mountEl.querySelector("#hub-vision-cal");
    const btnStop = this.mountEl.querySelector("#hub-vision-stop");

    try {
      if (statusEl) statusEl.textContent = "Abriendo cámara...";
      this.visionStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 360 } }
      });
      videoEl.srcObject = this.visionStream;
      await videoEl.play();
      if (canvasEl) {
        canvasEl.width = videoEl.videoWidth || 320;
        canvasEl.height = videoEl.videoHeight || 180;
      }
      if (btnStart) btnStart.disabled = true;
      if (btnCal) btnCal.disabled = false;
      if (btnStop) btnStop.disabled = false;

      if (!this.visionHandLandmarker) {
        if (statusEl) statusEl.textContent = "Cargando MediaPipe (2 manos)...";
        const vision = await import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs");
        const fileset = await vision.FilesetResolver.forVisionTasks(
          "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
        );
        const opts = {
          baseOptions: {
            modelAssetPath:
              "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
            delegate: "GPU"
          },
          runningMode: "VIDEO",
          numHands: 2,
          minHandDetectionConfidence: 0.6,
          minHandPresenceConfidence: 0.6,
          minTrackingConfidence: 0.6
        };
        try {
          this.visionHandLandmarker = await vision.HandLandmarker.createFromOptions(fileset, opts);
        } catch {
          this.visionHandLandmarker = await vision.HandLandmarker.createFromOptions(fileset, {
            ...opts,
            baseOptions: { ...opts.baseOptions, delegate: "CPU" }
          });
        }
      }

      this.visionPrevSymbol = null;
      this.visionCandidateSymbol = null;
      this.visionCandidateSinceMs = 0;
      this.visionActiveCode = null;
      this.visionLostSinceMs = 0;
      if (statusEl) statusEl.textContent = "2 manos activas (5.1)";

      const loop = () => {
        if (!this.visionStream) return;
        this.visionRaf = requestAnimationFrame(loop);
        if (videoEl.readyState < 2 || !this.visionHandLandmarker || videoEl.videoWidth === 0) return;

        const now = performance.now();
        const ts = Math.max(Math.round(now), this.visionLastTs + 1);
        this.visionLastTs = ts;

        const raw = this.visionHandLandmarker.detectForVideo(videoEl, ts);
        const hands = [];
        const lms = raw?.landmarks || [];
        const hds = raw?.handednesses || [];
        for (let i = 0; i < lms.length; i += 1) {
          const info = hds[i]?.[0];
          hands.push({
            handedness: info?.categoryName || "Unknown",
            handednessScore: typeof info?.score === "number" ? info.score : 0,
            landmarks: lms[i].map(pt => ({ x: 1 - pt.x, y: pt.y, z: pt.z ?? 0 }))
          });
        }

        const evalRes = evaluateHands(hands, {
          config: this.visionConfig,
          calibration: this.visionCalibration,
          previousSymbol: this.visionPrevSymbol
        });
        this.visionLastLeftHand = evalRes.left || null;
        this.#drawVisionOverlay(canvasEl, hands);

        // Prioridad máxima: ambos puños o conflicto -> STOP inmediato
        if (evalRes.immediateStop) {
          this.visionCandidateSymbol = null;
          this.visionPrevSymbol = evalRes.symbol;
          if (this.visionActiveCode !== "STOP") {
            this.visionActiveCode = "STOP";
            this.#highlightGestureRow("STOP");
            if (statusEl) statusEl.textContent = `STOP (${evalRes.symbol === "CONFLICT" ? "conflicto" : "puños"})`;
            void this.#emitFrom(CONTROL_MODALITIES.VISION, "STOP");
          }
          return;
        }

        // Pérdida de manos o reposo (puño izquierdo) -> STOP tras 200 ms si había movimiento activo
        if (evalRes.symbol === "NO_HANDS" || evalRes.symbol === "NEUTRAL") {
          this.visionCandidateSymbol = null;
          this.visionPrevSymbol = evalRes.symbol;
          if (!this.visionLostSinceMs) this.visionLostSinceMs = now;
          if (this.visionActiveCode && this.visionActiveCode !== "STOP" && now - this.visionLostSinceMs >= 200) {
            this.visionActiveCode = "STOP";
            this.#highlightGestureRow("STOP");
            if (statusEl) statusEl.textContent = evalRes.symbol === "NO_HANDS" ? "Sin manos -> STOP" : "Reposo -> STOP";
            void this.#emitFrom(CONTROL_MODALITIES.VISION, "STOP");
          }
          return;
        }

        this.visionLostSinceMs = 0;
        const code = GESTURE_SYMBOL_TO_CODE[evalRes.symbol];
        if (!code) return;

        // Filtro de estabilidad 250 ms (exacto a Práctica 5.1)
        if (evalRes.symbol !== this.visionCandidateSymbol) {
          this.visionCandidateSymbol = evalRes.symbol;
          this.visionCandidateSinceMs = now;
          return;
        }
        if (now - this.visionCandidateSinceMs < 250) return;

        this.visionPrevSymbol = evalRes.symbol;
        if (code !== this.visionActiveCode) {
          this.visionActiveCode = code;
          this.#highlightGestureRow(code);
          if (statusEl) statusEl.textContent = `${evalRes.activeHand === "Right" ? "Der" : "Izq"}: ${code}`;
          void this.#emitFrom(CONTROL_MODALITIES.VISION, code);
        }
      };
      this.visionRaf = requestAnimationFrame(loop);
    } catch (err) {
      if (statusEl) statusEl.textContent = `Cámara no disponible: ${err?.message || "permiso denegado"}`;
      this.#stopVision();
    }
  }

  #calibrateVision() {
    const statusEl = this.mountEl.querySelector("#hub-vision-status");
    if (!this.visionLastLeftHand) {
      if (statusEl) statusEl.textContent = "Muestra mano izq. para calibrar";
      return;
    }
    this.visionCalibration = createNeutralCalibration(this.visionLastLeftHand, Date.now());
    if (statusEl) statusEl.textContent = `Calibrado (${this.visionCalibration.tiltAngleDeg}°)`;
    this.onLog("ok", `[Gestos] Neutral calibrado en ${this.visionCalibration.tiltAngleDeg}°.`);
  }

  #drawVisionOverlay(canvasEl, hands) {
    if (!canvasEl) return;
    const ctx = canvasEl.getContext("2d");
    if (!ctx) return;
    const w = canvasEl.width;
    const h = canvasEl.height;
    ctx.clearRect(0, 0, w, h);

    for (const hand of hands) {
      const isLeft = hand.handedness === "Left";
      const stroke = isLeft ? "#ff4da6" : "#39e6a3";
      const pts = hand.landmarks;
      ctx.save();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2;
      for (const [aIdx, bIdx] of HAND_CONNECTIONS) {
        const a = pts[aIdx];
        const b = pts[bIdx];
        ctx.beginPath();
        ctx.moveTo(a.x * w, a.y * h);
        ctx.lineTo(b.x * w, b.y * h);
        ctx.stroke();
      }
      // Vector 0 -> 9 en dorado
      const wrist = pts[LANDMARK.WRIST];
      const mcp9 = pts[LANDMARK.MIDDLE_MCP];
      ctx.strokeStyle = "#ffd166";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(wrist.x * w, wrist.y * h);
      ctx.lineTo(mcp9.x * w, mcp9.y * h);
      ctx.stroke();

      for (let i = 0; i < pts.length; i += 1) {
        const p = pts[i];
        ctx.beginPath();
        ctx.arc(p.x * w, p.y * h, i === 0 || i === 4 || i === 8 ? 3.5 : 2, 0, Math.PI * 2);
        ctx.fillStyle = i === 4 || i === 8 ? "#ffffff" : stroke;
        ctx.fill();
      }
      ctx.restore();
    }
  }

  #stopVision() {
    if (this.visionRaf) {
      cancelAnimationFrame(this.visionRaf);
      this.visionRaf = null;
    }
    if (this.visionStream) {
      this.visionStream.getTracks().forEach(t => t.stop());
      this.visionStream = null;
    }
    const videoEl = this.mountEl.querySelector("#hub-vision-video");
    if (videoEl) videoEl.srcObject = null;
    const canvasEl = this.mountEl.querySelector("#hub-vision-canvas");
    if (canvasEl) canvasEl.getContext("2d")?.clearRect(0, 0, canvasEl.width, canvasEl.height);
    const btnStart = this.mountEl.querySelector("#hub-vision-start");
    const btnCal = this.mountEl.querySelector("#hub-vision-cal");
    const btnStop = this.mountEl.querySelector("#hub-vision-stop");
    if (btnStart) btnStart.disabled = false;
    if (btnCal) btnCal.disabled = true;
    if (btnStop) btnStop.disabled = true;
    this.visionActiveCode = null;
    this.visionCandidateSymbol = null;
  }

  // =========================================================================
  // 3. SENSORES INERCIALES COMPLETOS (PRÁCTICA 5.2 — GIROSCOPIO + ACELERÓMETRO)
  // =========================================================================
  async #startSensors() {
    const statusEl = this.mountEl.querySelector("#hub-sensor-status");
    try {
      if (!window.isSecureContext && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
        throw new Error("Requiere HTTPS (GitHub Pages o localhost).");
      }
      // Solicitar permisos iOS 13+ para orientación Y acelerómetro (exacto a Práctica 5.2)
      let orientPerm = "granted";
      let motionPerm = "granted";
      if (typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function") {
        orientPerm = await DeviceOrientationEvent.requestPermission();
      }
      if (typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function") {
        motionPerm = await DeviceMotionEvent.requestPermission();
      }
      if (orientPerm !== "granted" || motionPerm !== "granted") {
        throw new Error("Permiso de sensores denegado en iOS.");
      }

      this.sensorActive = true;
      this.orientationEngine.reset();
      this.orientationEngine.setCalibration(null);
      this.shakeEngine.reset();
      this.sensorLatestOrientation = null;
      this.sensorActiveCode = null;
      this.sensorCandidateSymbol = null;
      this.sensorGravity = { x: 0, y: 0, z: 0 };
      this.sensorGravitySamples = 0;

      const isIOS =
        typeof navigator !== "undefined" &&
        (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
          (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
      const accelSign = isIOS ? -1 : 1;

      this.sensorOrientHandler = evt => {
        if (!this.sensorActive || this.sync.modality !== CONTROL_MODALITIES.SENSORS) return;
        if (evt.alpha === null || evt.beta === null || evt.gamma === null) return;
        const now = performance.now();
        const sample = {
          alpha: Number(evt.alpha),
          beta: Number(evt.beta),
          gamma: Number(evt.gamma),
          screenAngle: getScreenOrientationAngle(),
          timestampMs: now
        };
        this.sensorLatestOrientation = sample;

        // Auto-calibrar primera postura neutral si aún no se calibró manualmente
        if (!this.orientationEngine.calibration) {
          this.orientationEngine.setCalibration(createOrientationCalibration(sample, now));
          if (statusEl) statusEl.textContent = "Giroscopio calibrado (5.2)";
        }

        const res = this.orientationEngine.evaluate(sample);
        if (res.stale) return;

        if (res.immediateStop) {
          this.sensorCandidateSymbol = null;
          if (this.sensorActiveCode !== "STOP") {
            this.sensorActiveCode = "STOP";
            this.#highlightSensorRow("STOP");
            if (statusEl) statusEl.textContent = "Conflicto ejes -> STOP";
            void this.#emitFrom(CONTROL_MODALITIES.SENSORS, "STOP");
          }
          return;
        }

        const code = SENSOR_SYMBOL_TO_CODE[res.symbol] || "STOP";
        if (res.symbol !== this.sensorCandidateSymbol) {
          this.sensorCandidateSymbol = res.symbol;
          this.sensorCandidateSinceMs = now;
          return;
        }
        if (now - this.sensorCandidateSinceMs < 250) return;

        if (code !== this.sensorActiveCode) {
          this.sensorActiveCode = code;
          this.#highlightSensorRow(code);
          if (statusEl) statusEl.textContent = `Sensor: ${code} (β:${res.rel.beta}° γ:${res.rel.gamma}° α:${res.rel.alpha}°)`;
          void this.#emitFrom(CONTROL_MODALITIES.SENSORS, code);
        }
      };

      this.sensorMotionHandler = evt => {
        if (!this.sensorActive || this.sync.modality !== CONTROL_MODALITIES.SENSORS) return;
        const orient = this.sensorLatestOrientation;
        if (!orient) return;
        const now = performance.now();

        let ax = null;
        let ay = null;
        let az = null;
        let reliable = false;
        const acc = evt.acceleration;
        if (acc && Number.isFinite(acc.x) && Number.isFinite(acc.y) && Number.isFinite(acc.z)) {
          ax = acc.x * accelSign;
          ay = acc.y * accelSign;
          az = acc.z * accelSign;
          reliable = true;
        } else if (evt.accelerationIncludingGravity && Number.isFinite(evt.accelerationIncludingGravity.x)) {
          const g = evt.accelerationIncludingGravity;
          if (this.sensorGravitySamples === 0) {
            this.sensorGravity = { x: g.x, y: g.y, z: g.z };
          } else {
            this.sensorGravity.x = 0.85 * this.sensorGravity.x + 0.15 * g.x;
            this.sensorGravity.y = 0.85 * this.sensorGravity.y + 0.15 * g.y;
            this.sensorGravity.z = 0.85 * this.sensorGravity.z + 0.15 * g.z;
          }
          this.sensorGravitySamples += 1;
          const gMag = Math.hypot(this.sensorGravity.x, this.sensorGravity.y, this.sensorGravity.z);
          reliable = this.sensorGravitySamples >= 10 && gMag >= 7.5 && gMag <= 12.2;
          ax = g.x - this.sensorGravity.x;
          ay = g.y - this.sensorGravity.y;
          az = g.z - this.sensorGravity.z;
        }

        const shakeRes = this.shakeEngine.evaluate({
          ax,
          ay,
          az,
          beta: orient.beta,
          gamma: orient.gamma,
          reliable,
          timestampMs: now
        });

        if (shakeRes.detected && shakeRes.symbol) {
          const code = SENSOR_SYMBOL_TO_CODE[shakeRes.symbol];
          if (code) {
            this.#triggerShakePulse(code, shakeRes.reason, shakeRes.pulseMs || 800);
          }
        }
      };

      window.addEventListener("deviceorientation", this.sensorOrientHandler, true);
      window.addEventListener("devicemotion", this.sensorMotionHandler, true);

      if (statusEl) statusEl.textContent = "Esperando lecturas (móvil)...";
      const btnStart = this.mountEl.querySelector("#hub-sensor-start");
      const btnCal = this.mountEl.querySelector("#hub-sensor-cal");
      const btnStop = this.mountEl.querySelector("#hub-sensor-stop");
      if (btnStart) btnStart.disabled = true;
      if (btnCal) btnCal.disabled = false;
      if (btnStop) btnStop.disabled = false;
    } catch (err) {
      if (statusEl) statusEl.textContent = err?.message || "Sin sensor de orientación";
    }
  }

  #calibrateSensors() {
    const statusEl = this.mountEl.querySelector("#hub-sensor-status");
    if (this.sensorLatestOrientation) {
      this.orientationEngine.setCalibration(createOrientationCalibration(this.sensorLatestOrientation, performance.now()));
      if (statusEl) statusEl.textContent = "Neutral calibrado (0°)";
      this.onLog("ok", "[Sensores] Postura neutral calibrada.");
    } else if (statusEl) {
      statusEl.textContent = "Mueve el móvil o usa simulador";
    }
  }

  #triggerShakePulse(code, label, pulseMs = 800) {
    const statusEl = this.mountEl.querySelector("#hub-sensor-status");
    if (this.sensorShakePulseTimer) clearTimeout(this.sensorShakePulseTimer);
    this.#highlightSensorRow(code);
    if (statusEl) statusEl.textContent = `Sacudida -> ${code} (${pulseMs} ms)`;
    this.onLog("info", `[Sensores] ${label} -> ${code} (pulso ${pulseMs} ms + STOP).`);
    void this.#emitFrom(CONTROL_MODALITIES.SENSORS, code, { durationMs: pulseMs });
    this.sensorShakePulseTimer = setTimeout(() => {
      this.sensorShakePulseTimer = null;
      if (this.sync.modality === CONTROL_MODALITIES.SENSORS) {
        this.#highlightSensorRow("STOP");
        void this.#emitFrom(CONTROL_MODALITIES.SENSORS, "STOP");
      }
    }, pulseMs);
  }

  #stopSensors() {
    this.sensorActive = false;
    if (this.sensorShakePulseTimer) {
      clearTimeout(this.sensorShakePulseTimer);
      this.sensorShakePulseTimer = null;
    }
    if (this.sensorOrientHandler) {
      window.removeEventListener("deviceorientation", this.sensorOrientHandler, true);
      this.sensorOrientHandler = null;
    }
    if (this.sensorMotionHandler) {
      window.removeEventListener("devicemotion", this.sensorMotionHandler, true);
      this.sensorMotionHandler = null;
    }
    this.sensorActiveCode = null;
    this.sensorCandidateSymbol = null;
    const btnStart = this.mountEl.querySelector("#hub-sensor-start");
    const btnCal = this.mountEl.querySelector("#hub-sensor-cal");
    const btnStop = this.mountEl.querySelector("#hub-sensor-stop");
    if (btnStart) btnStart.disabled = false;
    if (btnCal) btnCal.disabled = true;
    if (btnStop) btnStop.disabled = true;
  }

  // =========================================================================
  // 4. VOZ IA COMPLETA (PRÁCTICA 5.3 — CONVERSACIÓN CONTINUA VAD + OPUESTOS)
  // =========================================================================
  #updateVoiceMeter(rms) {
    const fill = this.mountEl.querySelector("#hub-voice-meter-fill");
    if (!fill) return;
    const pct = Math.min(100, Math.round((rms || 0) * 650));
    fill.style.width = `${pct}%`;
  }

  #updateVoiceTimer(elapsedMs, maxMs) {
    const el = this.mountEl.querySelector("#hub-voice-timer");
    if (!el) return;
    el.textContent = `${(elapsedMs / 1000).toFixed(1)}/${(maxMs / 1000).toFixed(1)}s`;
  }

  #updateVoiceMicUI({ recording, conversing, phase }) {
    const btnConv = this.mountEl.querySelector("#hub-voice-converse");
    const btnRec = this.mountEl.querySelector("#hub-voice-rec");
    const btnStop = this.mountEl.querySelector("#hub-voice-stop-rec");
    const statusEl = this.mountEl.querySelector("#hub-voice-status");

    if (btnConv) {
      btnConv.textContent = conversing ? "Dejar de escuchar" : "Escuchar";
      btnConv.classList.toggle("twin-btn-danger", Boolean(conversing));
      btnConv.classList.toggle("twin-btn-primary", !conversing);
    }
    if (btnRec) btnRec.disabled = Boolean(recording || conversing);
    if (btnStop) btnStop.disabled = !(recording || (conversing && phase === "speaking"));

    if (statusEl) {
      if (conversing && phase === "speaking") {
        statusEl.textContent = "Escuchando frase...";
      } else if (conversing) {
        statusEl.textContent = 'Conversación activa · di "confirmar" o "adiós"';
      } else if (recording) {
        statusEl.textContent = "Grabando turno único (máx. 8 s)...";
      }
    }
  }

  async #toggleVoiceConversation() {
    const statusEl = this.mountEl.querySelector("#hub-voice-status");
    if (this.audioManager.isConversing()) {
      this.audioManager.stopConversation();
      this.voiceAbortController?.abort();
      if (statusEl) statusEl.textContent = "Micrófono apagado manualmente.";
      this.onLog("info", "[Voz IA] Escucha continua detenida por botón.");
      return;
    }

    const token = this.getAuthToken?.();
    if (!token) {
      if (statusEl) statusEl.textContent = "Inicia sesión para escucha continua con Gemini/Groq.";
      return;
    }

    try {
      this.onLog("ok", '[Voz IA] Conversación continua iniciada. Di "confirmar" para ejecutar o "adiós" / "deja de escuchar" para apagar micrófono.');
      await this.audioManager.startConversation({
        onUtterance: async capture => {
          try {
            await this.#interpretVoiceAudio(capture.blob, capture.durationMs);
          } finally {
            if (this.audioManager.isConversing()) {
              this.audioManager.resumeConversationListening();
            }
          }
        },
        onError: err => {
          if (statusEl) statusEl.textContent = err?.message || "Error de micrófono.";
        }
      });
    } catch (err) {
      if (statusEl) statusEl.textContent = err?.message || "Micrófono no disponible.";
    }
  }

  async #startSingleVoiceRec() {
    const statusEl = this.mountEl.querySelector("#hub-voice-status");
    if (this.audioManager.isRecording() || this.audioManager.isConversing()) return;

    try {
      const capture = await this.audioManager.startRecording();
      if (!capture || capture.cancelled) return;
      if (capture.likelySilent) {
        if (statusEl) statusEl.textContent = "Silencio detectado; intenta de nuevo.";
        return;
      }
      await this.#interpretVoiceAudio(capture.blob, capture.durationMs);
    } catch (err) {
      if (statusEl) statusEl.textContent = err?.message || "Error al grabar audio.";
    }
  }

  async #interpretVoiceAudio(blob, durationMs = 1500) {
    const token = this.getAuthToken?.();
    const statusEl = this.mountEl.querySelector("#hub-voice-status");
    if (!token) {
      if (statusEl) statusEl.textContent = "Inicia sesión para audio IA real o usa texto en DEMO.";
      this.#renderVoiceProposal("Sin sesión activa para audio IA. Usa texto en DEMO.", false);
      return;
    }
    const provider = this.mountEl.querySelector("#hub-voice-provider")?.value || "gemini";
    const fd = new FormData();
    const ext = blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
    fd.append("audio", blob, `voz.${ext}`);
    fd.append("provider", provider);
    fd.append("vehicle_id", String(this.sync.vehicleId));
    fd.append("duration_ms", String(Math.max(200, Math.min(8000, Math.round(durationMs)))));
    fd.append("extended_mode", "true");

    this.voiceAbortController = new AbortController();
    try {
      if (statusEl) statusEl.textContent = `Interpretando audio con ${provider.toUpperCase()}...`;
      const resp = await fetch(`${VOICE_API_URL}/interpret`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        body: fd,
        signal: this.voiceAbortController.signal
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data?.detail || `Error HTTP ${resp.status}`);
      await this.#handleVoiceProposalResult(data);
    } catch (err) {
      if (err?.name === "AbortError") return;
      if (statusEl) statusEl.textContent = `Error IA: ${err?.message || err}`;
      this.pendingVoiceProposal = null;
      this.#renderVoiceProposal(`Error al consultar IA: ${err?.message || err}`, false);
      this.onLog("error", `Voz IA (${provider}): ${err?.message || err}`);
    } finally {
      this.voiceAbortController = null;
    }
  }

  async #interpretVoiceText(text) {
    const token = this.getAuthToken?.();
    const statusEl = this.mountEl.querySelector("#hub-voice-status");
    const btnSend = this.mountEl.querySelector("#hub-voice-send");
    if (btnSend) btnSend.disabled = true;

    try {
      if (token) {
        const provider = this.mountEl.querySelector("#hub-voice-provider")?.value || "gemini";
        const fd = new FormData();
        fd.append("text", text);
        fd.append("provider", provider);
        fd.append("vehicle_id", String(this.sync.vehicleId));
        fd.append("extended_mode", "true");
        try {
          if (statusEl) statusEl.textContent = `Consultando ${provider.toUpperCase()}...`;
          const resp = await fetch(`${VOICE_API_URL}/interpret`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
            body: fd
          });
          const data = await resp.json().catch(() => ({}));
          if (resp.ok) {
            await this.#handleVoiceProposalResult(data);
            return;
          }
          const detail = data?.detail || `HTTP ${resp.status}`;
          if (this.sync.mode === "REAL") {
            if (statusEl) statusEl.textContent = `Error ${provider.toUpperCase()}: ${detail}`;
            this.pendingVoiceProposal = null;
            this.#renderVoiceProposal(`Error IA (${provider}): ${detail}`, false);
            this.onLog("error", `Voz IA (${provider}): ${detail}`);
            return;
          }
        } catch (err) {
          if (this.sync.mode === "REAL") {
            const msg = err?.message || "sin conexión con servicio Voz IA";
            if (statusEl) statusEl.textContent = `Sin respuesta IA: ${msg}`;
            this.pendingVoiceProposal = null;
            this.#renderVoiceProposal(`No se pudo contactar /voice/interpret: ${msg}`, false);
            this.onLog("error", `Voz IA: ${msg}`);
            return;
          }
        }
      }
      const localRes = localVoiceParser(text);
      await this.#handleVoiceProposalResult(localRes);
    } finally {
      if (btnSend) btnSend.disabled = false;
    }
  }

  async #handleVoiceProposalResult(data) {
    const statusEl = this.mountEl.querySelector("#hub-voice-status");
    const plain = stripAccents(data?.transcripcion || "").trim();

    // Acciones conversacionales fluidas (Práctica 5.3): DEJAR_DE_ESCUCHAR / CONFIRMAR / DESCARTAR
    let convAction = data?.accion_conversacion || null;
    if (!convAction && CLIENT_STOP_LISTENING_RE.test(plain)) convAction = "DEJAR_DE_ESCUCHAR";
    if (!convAction && CLIENT_CONFIRM_RE.test(plain)) convAction = "CONFIRMAR";
    if (!convAction && CLIENT_DISCARD_RE.test(plain)) convAction = "DESCARTAR";

    if (convAction === "DEJAR_DE_ESCUCHAR") {
      this.audioManager.stopConversation();
      if (statusEl) statusEl.textContent = `Micrófono apagado ("${data?.transcripcion || "adiós"}")`;
      this.#renderVoiceProposal(`Escucha finalizada por voz ("${data?.transcripcion || "adiós"}"). Micrófono liberado.`, false);
      this.onLog("info", `[Voz IA] Conversación detenida por orden de voz ("${data?.transcripcion || "adiós"}").`);
      return;
    }

    if (convAction === "CONFIRMAR") {
      if (this.pendingVoiceProposal) {
        this.onLog("ok", '[Voz IA] Confirmación explícita por voz ("confirmar"). Ejecutando...');
        await this.#confirmVoiceProposal();
      } else {
        if (statusEl) statusEl.textContent = 'Dijiste "confirmar" sin propuesta';
        this.#renderVoiceProposal('Dijiste "confirmar", pero no hay ninguna propuesta pendiente.', false);
      }
      return;
    }

    if (convAction === "DESCARTAR") {
      this.pendingVoiceProposal = null;
      if (statusEl) statusEl.textContent = "Propuesta descartada por voz";
      this.#renderVoiceProposal("Propuesta descartada por orden de voz.", false);
      return;
    }

    const provTag = data?.proveedor ? String(data.proveedor).toUpperCase() : "LOCAL";
    const latTag = Number.isFinite(Number(data?.latencia_ms)) ? ` · ${data.latencia_ms} ms` : "";
    const tipoAccion = data?.tipo_accion || "movimiento";

    if (!data?.valido || (!data?.codigo && tipoAccion === "movimiento")) {
      this.pendingVoiceProposal = null;
      if (statusEl) statusEl.textContent = `Rechazada (${provTag}${latTag})`;
      this.#renderVoiceProposal(`Rechazada ("${data?.transcripcion || ""}"): ${data?.motivo || "inválida"}`, false);
      return;
    }

    this.pendingVoiceProposal = data;
    const reason = data.razonamiento || data.motivo ? ` (${data.razonamiento || data.motivo})` : "";
    const confirmHint = this.audioManager.isConversing() ? 'Di "confirmar" o pulsa Confirmar.' : "Pulsa Confirmar.";

    if (tipoAccion === "demo_personalizada" && data.id_demo) {
      const demoLabel = data.nombre_demo || `DEMO #${data.id_demo}`;
      if (statusEl) statusEl.textContent = `${provTag}${latTag} -> DEMO #${data.id_demo}`;
      this.#renderVoiceProposal(
        `"${data.transcripcion}" -> DEMO #${data.id_demo} (${demoLabel}). ${confirmHint}`,
        true
      );
      return;
    }

    if (tipoAccion === "cancelar_demo") {
      if (statusEl) statusEl.textContent = `${provTag}${latTag} -> CANCELAR DEMO`;
      this.#renderVoiceProposal(
        `"${data.transcripcion}" -> Cancelar DEMO activa. ${confirmHint}`,
        true
      );
      return;
    }

    const timingLabel = Number.isInteger(data.grados)
      ? `${data.grados}° (≈ ${data.duracion_ms || 700} ms)`
      : `${data.duracion_ms || 700} ms`;
    if (statusEl) statusEl.textContent = `${provTag}${latTag} -> ${data.codigo}`;
    this.#renderVoiceProposal(
      `"${data.transcripcion}" -> ${data.codigo} · ${timingLabel}${reason}. ${confirmHint}`,
      true
    );
  }

  #renderVoiceProposal(message, canConfirm = false) {
    const txt = this.mountEl.querySelector("#hub-voice-proposal-text");
    const btnC = this.mountEl.querySelector("#hub-voice-confirm");
    const btnD = this.mountEl.querySelector("#hub-voice-discard");
    if (txt) txt.textContent = message;
    if (btnC) btnC.disabled = !canConfirm;
    if (btnD) btnD.disabled = !canConfirm;
  }

  async #confirmVoiceProposal() {
    if (!this.pendingVoiceProposal) return;
    const statusEl = this.mountEl.querySelector("#hub-voice-status");
    const p = this.pendingVoiceProposal;
    const tipoAccion = p.tipo_accion || "movimiento";

    // Cancelar DEMO siempre permitida por seguridad en REAL (o detiene simulación en DEMO)
    if (tipoAccion === "cancelar_demo") {
      this.pendingVoiceProposal = null;
      this.#renderVoiceProposal("Cancelando DEMO...", false);
      try {
        if (this.onCancelCustomDemo) {
          await this.onCancelCustomDemo();
        } else {
          await this.#emitFrom(CONTROL_MODALITIES.VOICE, "STOP", { confirmedByUser: true, rethrow: true });
        }
        if (statusEl) statusEl.textContent = "DEMO cancelada";
        this.#renderVoiceProposal("Cancelación de DEMO solicitada.", false);
      } catch (err) {
        this.pendingVoiceProposal = p;
        const msg = err?.message || String(err);
        if (statusEl) statusEl.textContent = "No cancelada · Reintenta";
        this.#renderVoiceProposal(`Error al cancelar DEMO: ${msg}`, true);
      }
      return;
    }

    if (this.sync.mode === "REAL" && !this.sync.realArmed) {
      if (statusEl) statusEl.textContent = "REAL DESARMADO · Pulsa Habilitar REAL";
      const targetTxt = tipoAccion === "demo_personalizada" ? `DEMO #${p.id_demo}` : p.codigo;
      this.#renderVoiceProposal(
        `Propuesta lista (${targetTxt}). Pulsa 'Habilitar REAL' arriba en el Gemelo 3D y luego Confirmar.`,
        true
      );
      this.onLog("warn", "[BLOQUEADO] Modo REAL desarmado. Pulsa 'Habilitar REAL' antes de confirmar la orden de voz.");
      this.onNeedArmReal?.();
      return;
    }

    // Ejecución de DEMO personalizada guardada en RDS (POST /vehiculos/{id}/demos/{id_demo}/iniciar)
    if (tipoAccion === "demo_personalizada" && p.id_demo) {
      if (this.sync.mode === "DEMO") {
        if (statusEl) statusEl.textContent = "Cambia a REAL para DEMO de RDS";
        this.#renderVoiceProposal(
          `DEMO #${p.id_demo} (${p.nombre_demo || ""}) es una rutina de RDS. Cambia a REAL y pulsa 'Habilitar REAL' para ejecutarla.`,
          true
        );
        this.onLog("warn", `[Voz IA] DEMO #${p.id_demo} requiere modo REAL ARMADO para ejecutarse en AWS/Terreneitor.`);
        return;
      }
      this.pendingVoiceProposal = null;
      this.#renderVoiceProposal(`Iniciando DEMO #${p.id_demo} (${p.nombre_demo || ""})...`, false);
      try {
        if (!this.onExecuteCustomDemo) throw new Error("Adaptador de DEMO personalizada no disponible.");
        await this.onExecuteCustomDemo(p.id_demo, p.nombre_demo || `DEMO #${p.id_demo}`);
        if (statusEl) statusEl.textContent = `DEMO #${p.id_demo} iniciada`;
        this.#renderVoiceProposal(`Confirmada: DEMO #${p.id_demo} (${p.nombre_demo || ""}).`, false);
      } catch (err) {
        this.pendingVoiceProposal = p;
        const msg = err?.message || String(err);
        if (statusEl) statusEl.textContent = "No ejecutada · Reintenta";
        this.#renderVoiceProposal(`Error al iniciar DEMO #${p.id_demo}: ${msg}`, true);
      }
      return;
    }

    this.pendingVoiceProposal = null;
    this.#renderVoiceProposal(`Ejecutando: ${p.codigo} ("${p.transcripcion}")...`, false);
    try {
      const plainTx = stripAccents(p.transcripcion || "");
      const hasExplicitSeconds =
        /\b(?:\d+(?:[.,]\d+)?|un|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|medio|media)\s*(?:segundos?|seg\b|s\b)/i.test(plainTx);
      const durNum = Number(p.duracion_ms);
      const hasCustomDuration = Number.isFinite(durNum) && durNum > 0 && (durNum < 500 || durNum > 1000);
      const useCalibratedOrigin = Number.isInteger(p.grados) || hasExplicitSeconds || hasCustomDuration;

      await this.#emitFrom(CONTROL_MODALITIES.VOICE, p.codigo, {
        durationMs: p.duracion_ms || 700,
        confirmedByUser: true,
        customCalibrated: useCalibratedOrigin,
        rethrow: true
      });
      const timingTag = Number.isInteger(p.grados) ? `${p.grados}°` : `${p.duracion_ms || 700} ms`;
      if (statusEl) statusEl.textContent = `Confirmada: ${p.codigo} (${timingTag})`;
      this.#renderVoiceProposal(`Confirmada: ${p.codigo} · ${timingTag} ("${p.transcripcion}").`, false);
    } catch (err) {
      this.pendingVoiceProposal = p;
      const msg = err?.message || String(err);
      if (statusEl) statusEl.textContent = "No ejecutada · Reintenta";
      this.#renderVoiceProposal(`Error al ejecutar ${p.codigo}: ${msg}`, true);
    }
  }

  stopAllActiveInputs() {
    this.#stopVision();
    this.#stopSensors();
    this.audioManager.stopConversation();
    this.audioManager.cancelRecording();
    this.voiceAbortController?.abort();
    this.pendingVoiceProposal = null;
    this.#renderVoiceProposal('Di una orden o usa "Escuchar". Di "confirmar" o "adiós" para cerrar micrófono.', false);
  }
}
