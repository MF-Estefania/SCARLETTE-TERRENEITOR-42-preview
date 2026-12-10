// Hub de 4 Modalidades integradas en CONTROL (Práctica 5.4 — SCARLETTE):
// 1. Joystick y botones (4.1)
// 2. Visión por computadora / Gestos (5.1)
// 3. Giroscopio / Sensores (5.2)
// 4. IA por voz Gemini / Groq con confirmación explícita (5.3)
// Garantiza selección exclusiva (1 modalidad activa a la vez) y STOP automático al cambiar.

import { CONTROL_MODALITIES } from "./twin-sync.js";

const VOICE_API_URL = "https://api-terreneitor-km2026.duckdns.org/voice";

function stripAccents(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function localVoiceParser(text) {
  const plain = stripAccents(text).trim();
  if (!plain || /\bno\s+(?:avances|retrocedas|gires|te\s+muevas)\b/.test(plain)) {
    return { valido: false, transcripcion: text, codigo: null, duracion_ms: 0, motivo: "Orden negada o vacía." };
  }
  if (/\b(lo\s+contrario|lo\s+opuesto)\b/.test(plain)) {
    if (/izquierda/.test(plain)) return { valido: true, transcripcion: text, codigo: /gira/.test(plain) ? "N" : "I", duracion_ms: 700, motivo: "Opuesto -> derecha" };
    if (/derecha/.test(plain)) return { valido: true, transcripcion: text, codigo: /gira/.test(plain) ? "M" : "G", duracion_ms: 700, motivo: "Opuesto -> izquierda" };
    if (/avanz/.test(plain)) return { valido: true, transcripcion: text, codigo: "C", duracion_ms: 700, motivo: "Opuesto -> RETROCEDER" };
    if (/retroced/.test(plain)) return { valido: true, transcripcion: text, codigo: "B", duracion_ms: 700, motivo: "Opuesto -> AVANZAR" };
  }
  const rules = [
    ["STOP", /\b(detente|detener|alto|para|stop|frena)\b/],
    ["D", /\bdiagonal\s+(?:a\s+la\s+)?izquierda\b/],
    ["F", /\bdiagonal\s+(?:a\s+la\s+)?derecha\b/],
    ["G", /\b(?:recto|lateral)\s+(?:a\s+la\s+)?izquierda\b/],
    ["I", /\b(?:recto|lateral)\s+(?:a\s+la\s+)?derecha\b/],
    ["L", /\b(360|vuelta\s+completa|trompo)\b/],
    ["M", /\b(?:gira|girar|vuelta)\s+(?:a\s+la\s+)?izquierda\b/],
    ["N", /\b(?:gira|girar|vuelta)\s+(?:a\s+la\s+)?derecha\b/],
    ["H", /\b(endereza|joroba|postura)\b/],
    ["E", /\b(luces|luz|faros)\b/],
    ["K", /\b(musica|cancion)\b/],
    ["J", /\b(demo|demostracion)\b/],
    ["B", /\b(avanza|adelante|frente)\b/],
    ["C", /\b(retrocede|atras|reversa)\b/]
  ];
  for (const [code, re] of rules) {
    if (re.test(plain)) {
      return { valido: true, transcripcion: text, codigo: code, duracion_ms: 700, motivo: "Simulador local DEMO" };
    }
  }
  return { valido: false, transcripcion: text, codigo: null, duracion_ms: 0, motivo: "Instrucción ambigua o fuera del catálogo." };
}

export class ModalitiesHub {
  constructor({ mountEl, syncController, getAuthToken, joystickEl = null, joystickInfoEl = null, onNeedArmReal = null, onLog = () => {} }) {
    this.mountEl = mountEl;
    this.sync = syncController;
    this.getAuthToken = getAuthToken;
    this.joystickEl = joystickEl;
    this.joystickInfoEl = joystickInfoEl;
    this.onNeedArmReal = onNeedArmReal;
    this.onLog = onLog;

    // Estado de cámara / visión (5.1)
    this.visionStream = null;
    this.visionHandLandmarker = null;
    this.visionRaf = null;
    this.lastGestureCode = null;
    this.lastGestureAtMs = 0;

    // Estado de sensores / giroscopio (5.2)
    this.sensorActive = false;
    this.sensorZero = { beta: 0, gamma: 0, alpha: 0 };
    this.sensorLastReading = { beta: 0, gamma: 0, alpha: 0 };
    this.sensorHandler = null;
    this.lastSensorCode = null;

    // Estado de voz IA (5.3)
    this.voiceRecorder = null;
    this.voiceStream = null;
    this.voiceChunks = [];
    this.voiceTimer = null;
    this.voiceStartedAtMs = 0;
    this.pendingVoiceProposal = null;

    this.#render();
    this.#bindEvents();
  }

  #render() {
    this.mountEl.className = "modalities-inline";
    this.mountEl.innerHTML = `
      <div class="modalities-tabs" role="tablist" aria-label="Modalidad de control">
        <button type="button" class="modality-tab is-active" data-modality="joystick" role="tab" aria-selected="true">Joystick</button>
        <button type="button" class="modality-tab" data-modality="vision" role="tab" aria-selected="false">Gestos</button>
        <button type="button" class="modality-tab" data-modality="sensors" role="tab" aria-selected="false">Sensores</button>
        <button type="button" class="modality-tab" data-modality="voice" role="tab" aria-selected="false">Voz IA</button>
      </div>

      <!-- 1. Joystick (usa la palanca nativa de la tarjeta sin duplicar controles) -->
      <div class="modality-pane" data-pane="joystick" hidden></div>

      <!-- 2. Visión por computadora (5.1) -->
      <div class="modality-pane" data-pane="vision" hidden>
        <div class="d-flex flex-wrap gap-1 align-items-center">
          <button type="button" id="hub-vision-start" class="twin-btn twin-btn-primary">Activar cámara</button>
          <button type="button" id="hub-vision-stop" class="twin-btn" disabled>Detener</button>
          <span id="hub-vision-status" class="twin-badge">Cámara inactiva</span>
        </div>
        <div class="vision-video-wrap">
          <video id="hub-vision-video" playsinline muted></video>
        </div>
        <div class="d-flex flex-wrap gap-1">
          <button type="button" class="twin-btn" data-vision-sim="B">1 dedo (B)</button>
          <button type="button" class="twin-btn" data-vision-sim="C">2 dedos (C)</button>
          <button type="button" class="twin-btn" data-vision-sim="H">3 dedos (H)</button>
          <button type="button" class="twin-btn" data-vision-sim="E">4 dedos (E)</button>
          <button type="button" class="twin-btn" data-vision-sim="L">Puño (L)</button>
          <button type="button" class="twin-btn twin-btn-danger" data-vision-sim="STOP">STOP</button>
        </div>
        <div class="gesture-legend-card" aria-label="Guía de gestos de mano">
          <div class="gesture-legend-title">Guía de gestos (MediaPipe)</div>
          <table class="gesture-legend-table">
            <thead>
              <tr>
                <th scope="col">Gesto</th>
                <th scope="col">Cód.</th>
                <th scope="col">Movimiento</th>
              </tr>
            </thead>
            <tbody>
              <tr data-gesture-row="B"><td>1 dedo</td><td><span class="gesture-code-pill">B</span></td><td>Avanzar</td></tr>
              <tr data-gesture-row="C"><td>2 dedos</td><td><span class="gesture-code-pill">C</span></td><td>Retroceder</td></tr>
              <tr data-gesture-row="H"><td>3 dedos</td><td><span class="gesture-code-pill">H</span></td><td>Enderezar / Jorobar</td></tr>
              <tr data-gesture-row="E"><td>4 dedos</td><td><span class="gesture-code-pill">E</span></td><td>Control / Luces</td></tr>
              <tr data-gesture-row="L"><td>Puño (0)</td><td><span class="gesture-code-pill">L</span></td><td>Giro 360°</td></tr>
              <tr data-gesture-row="STOP"><td>Palma (5)</td><td><span class="gesture-code-pill is-stop">STOP</span></td><td>Detener</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- 3. Giroscopio / Sensores (5.2) -->
      <div class="modality-pane" data-pane="sensors" hidden>
        <div class="d-flex flex-wrap gap-1 align-items-center">
          <button type="button" id="hub-sensor-start" class="twin-btn twin-btn-primary">Giroscopio</button>
          <button type="button" id="hub-sensor-cal" class="twin-btn" disabled>Calibrar</button>
          <button type="button" id="hub-sensor-stop" class="twin-btn" disabled>Apagar</button>
          <span id="hub-sensor-status" class="twin-badge">Simulador listo</span>
        </div>
        <div class="sensor-sliders-vertical">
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
      </div>

      <!-- 4. IA por voz (5.3) con confirmación explícita -->
      <div class="modality-pane" data-pane="voice" hidden>
        <div class="d-flex flex-wrap gap-1 align-items-center">
          <select id="hub-voice-provider" class="form-select form-select-sm voice-mini-input" style="width:auto; padding:2px 24px 2px 6px">
            <option value="gemini">Gemini</option>
            <option value="groq">Groq</option>
          </select>
          <button type="button" id="hub-voice-rec" class="twin-btn twin-btn-primary">Grabar (8 s)</button>
          <button type="button" id="hub-voice-stop-rec" class="twin-btn twin-btn-mint" disabled>Fin</button>
        </div>
        <span id="hub-voice-status" class="twin-badge">Confirmación explícita obligatoria</span>
        <form id="hub-voice-text-form" class="d-flex gap-1">
          <input id="hub-voice-text" type="text" class="form-control form-control-sm voice-mini-input" placeholder="Ej. jorobar, avanza, contrario izq..." autocapitalize="none" autocorrect="off">
          <button type="submit" id="hub-voice-send" class="twin-btn twin-btn-primary">IA</button>
        </form>
        <div class="voice-proposal-strip">
          <span id="hub-voice-proposal-text" style="font-size:0.71rem; color:#f4e6fb">Sin propuesta de IA pendiente.</span>
          <div class="d-flex gap-1">
            <button type="button" id="hub-voice-confirm" class="twin-btn twin-btn-mint flex-grow-1" disabled>Confirmar</button>
            <button type="button" id="hub-voice-discard" class="twin-btn" disabled>Descartar</button>
          </div>
        </div>
        <div class="voice-examples-card">
          <div class="gesture-legend-title">Ejemplos de comandos de voz</div>
          <div class="voice-example-chips">
            <button type="button" class="twin-btn" data-voice-sample="avanza">Avanza</button>
            <button type="button" class="twin-btn" data-voice-sample="jorobar">Jorobar</button>
            <button type="button" class="twin-btn" data-voice-sample="enciende las luces">Luces</button>
            <button type="button" class="twin-btn" data-voice-sample="haz lo contrario de girar a la izquierda">Contrario izq.</button>
            <button type="button" class="twin-btn" data-voice-sample="giro de 360 grados">Giro 360°</button>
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
    this.mountEl.querySelector("#hub-vision-stop")?.addEventListener("click", () => this.#stopVision());
    this.mountEl.querySelectorAll("[data-vision-sim]").forEach(btn => {
      btn.addEventListener("click", () => {
        const code = btn.getAttribute("data-vision-sim");
        this.#highlightGestureRow(code);
        void this.#emitFrom(CONTROL_MODALITIES.VISION, code);
      });
    });

    // --- Sensores (5.2) ---
    this.mountEl.querySelector("#hub-sensor-start")?.addEventListener("click", () => void this.#startSensors());
    this.mountEl.querySelector("#hub-sensor-cal")?.addEventListener("click", () => {
      this.sensorZero = { ...this.sensorLastReading };
      const st = this.mountEl.querySelector("#hub-sensor-status");
      if (st) st.textContent = "Neutral calibrado";
    });
    this.mountEl.querySelector("#hub-sensor-stop")?.addEventListener("click", () => this.#stopSensors());

    const bindSlider = (id, labelId, posCode, negCode, threshold) => {
      const input = this.mountEl.querySelector(id);
      const lbl = this.mountEl.querySelector(labelId);
      input?.addEventListener("input", () => {
        const val = Number(input.value);
        if (lbl) lbl.textContent = `${val}°`;
        if (Math.abs(val) < threshold) {
          void this.#emitFrom(CONTROL_MODALITIES.SENSORS, "STOP");
        } else {
          void this.#emitFrom(CONTROL_MODALITIES.SENSORS, val > 0 ? posCode : negCode);
        }
      });
    };
    bindSlider("#hub-sim-beta", "#hub-val-beta", "B", "C", 10);
    bindSlider("#hub-sim-gamma", "#hub-val-gamma", "I", "G", 10);
    bindSlider("#hub-sim-alpha", "#hub-val-alpha", "N", "M", 15);

    this.mountEl.querySelector("#hub-sim-shake-up")?.addEventListener("click", () => void this.#emitFrom(CONTROL_MODALITIES.SENSORS, "H"));
    this.mountEl.querySelector("#hub-sim-shake-down")?.addEventListener("click", () => void this.#emitFrom(CONTROL_MODALITIES.SENSORS, "L"));
    this.mountEl.querySelector("#hub-sim-neutral")?.addEventListener("click", () => {
      ["#hub-sim-beta", "#hub-sim-gamma", "#hub-sim-alpha"].forEach(sel => {
        const el = this.mountEl.querySelector(sel);
        if (el) el.value = "0";
      });
      ["#hub-val-beta", "#hub-val-gamma", "#hub-val-alpha"].forEach(sel => {
        const el = this.mountEl.querySelector(sel);
        if (el) el.textContent = "0°";
      });
      void this.#emitFrom(CONTROL_MODALITIES.SENSORS, "STOP");
    });

    // --- Voz IA (5.3) ---
    this.mountEl.querySelector("#hub-voice-rec")?.addEventListener("click", () => void this.#startVoiceRec());
    this.mountEl.querySelector("#hub-voice-stop-rec")?.addEventListener("click", () => this.#finishVoiceRec());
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
      this.#renderVoiceProposal("Propuesta descartada manualmente.");
    });
  }

  selectModalityUI(activeModality) {
    this.#updateTabsUI(activeModality);
  }

  #highlightGestureRow(code) {
    const norm = String(code || "").trim().toUpperCase();
    this.mountEl.querySelectorAll("[data-gesture-row]").forEach(row => {
      row.classList.toggle("is-active", row.getAttribute("data-gesture-row") === norm);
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

  // ---------------- VISIÓN (5.1) ----------------
  async #startVision() {
    const statusEl = this.mountEl.querySelector("#hub-vision-status");
    const videoEl = this.mountEl.querySelector("#hub-vision-video");
    const btnStart = this.mountEl.querySelector("#hub-vision-start");
    const btnStop = this.mountEl.querySelector("#hub-vision-stop");

    try {
      if (statusEl) statusEl.textContent = "Abriendo cámara...";
      this.visionStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: 320, height: 240 } });
      videoEl.srcObject = this.visionStream;
      await videoEl.play();
      if (btnStart) btnStart.disabled = true;
      if (btnStop) btnStop.disabled = false;

      if (!this.visionHandLandmarker) {
        if (statusEl) statusEl.textContent = "Cargando MediaPipe Hands...";
        const vision = await import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs");
        const fileset = await vision.FilesetResolver.forVisionTasks(
          "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
        );
        this.visionHandLandmarker = await vision.HandLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath:
              "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task"
          },
          runningMode: "VIDEO",
          numHands: 1
        });
      }

      if (statusEl) statusEl.textContent = "MediaPipe activo";
      const loop = () => {
        if (!this.visionStream) return;
        this.visionRaf = requestAnimationFrame(loop);
        if (videoEl.readyState < 2 || !this.visionHandLandmarker) return;
        const res = this.visionHandLandmarker.detectForVideo(videoEl, performance.now());
        const lm = res?.landmarks?.[0];
        if (!lm) return;

        const fingers = this.#countRaisedFingers(lm);
        const map = { 0: "L", 1: "B", 2: "C", 3: "H", 4: "E", 5: "STOP" };
        const code = map[fingers];
        const now = performance.now();
        if (code && (code !== this.lastGestureCode || now - this.lastGestureAtMs > 1800)) {
          this.lastGestureCode = code;
          this.lastGestureAtMs = now;
          this.#highlightGestureRow(code);
          if (statusEl) statusEl.textContent = `Gesto: ${fingers} dedos -> ${code}`;
          void this.#emitFrom(CONTROL_MODALITIES.VISION, code).catch(() => {});
        }
      };
      this.visionRaf = requestAnimationFrame(loop);
    } catch (err) {
      if (statusEl) statusEl.textContent = `Cámara no disponible: ${err?.message || "permiso denegado"}`;
      this.#stopVision();
    }
  }

  #countRaisedFingers(lm) {
    let count = 0;
    const tips = [8, 12, 16, 20];
    const pips = [6, 10, 14, 18];
    for (let i = 0; i < 4; i += 1) {
      if (lm[tips[i]].y < lm[pips[i]].y - 0.02) count += 1;
    }
    if (Math.abs(lm[4].x - lm[2].x) > 0.055) count += 1;
    return count;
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
    const btnStart = this.mountEl.querySelector("#hub-vision-start");
    const btnStop = this.mountEl.querySelector("#hub-vision-stop");
    if (btnStart) btnStart.disabled = false;
    if (btnStop) btnStop.disabled = true;
  }

  // ---------------- SENSORES (5.2) ----------------
  async #startSensors() {
    const statusEl = this.mountEl.querySelector("#hub-sensor-status");
    try {
      if (typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function") {
        const perm = await DeviceOrientationEvent.requestPermission();
        if (perm !== "granted") throw new Error("Permiso de sensores denegado en iOS.");
      }
      this.sensorActive = true;
      this.sensorHandler = evt => {
        if (!this.sensorActive || this.sync.modality !== CONTROL_MODALITIES.SENSORS) return;
        const beta = Number(evt.beta) || 0;
        const gamma = Number(evt.gamma) || 0;
        const alpha = Number(evt.alpha) || 0;
        this.sensorLastReading = { beta, gamma, alpha };

        const dBeta = beta - this.sensorZero.beta;
        const dGamma = gamma - this.sensorZero.gamma;
        let code = "STOP";
        if (Math.abs(dBeta) >= 12 && Math.abs(dBeta) >= Math.abs(dGamma)) {
          code = dBeta > 0 ? "B" : "C";
        } else if (Math.abs(dGamma) >= 12) {
          code = dGamma > 0 ? "I" : "G";
        }
        if (code !== this.lastSensorCode) {
          this.lastSensorCode = code;
          if (statusEl) statusEl.textContent = `Giroscopio activo (${code})`;
          void this.#emitFrom(CONTROL_MODALITIES.SENSORS, code);
        }
      };
      window.addEventListener("deviceorientation", this.sensorHandler);
      if (statusEl) statusEl.textContent = "Giroscopio activo · Pulsa Calibrar neutral";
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

  #stopSensors() {
    this.sensorActive = false;
    if (this.sensorHandler) {
      window.removeEventListener("deviceorientation", this.sensorHandler);
      this.sensorHandler = null;
    }
    const btnStart = this.mountEl.querySelector("#hub-sensor-start");
    const btnCal = this.mountEl.querySelector("#hub-sensor-cal");
    const btnStop = this.mountEl.querySelector("#hub-sensor-stop");
    if (btnStart) btnStart.disabled = false;
    if (btnCal) btnCal.disabled = true;
    if (btnStop) btnStop.disabled = true;
  }

  // ---------------- VOZ IA (5.3) ----------------
  async #startVoiceRec() {
    const statusEl = this.mountEl.querySelector("#hub-voice-status");
    const btnRec = this.mountEl.querySelector("#hub-voice-rec");
    const btnStop = this.mountEl.querySelector("#hub-voice-stop-rec");

    try {
      this.voiceStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find(m => MediaRecorder.isTypeSupported?.(m)) || "";
      this.voiceChunks = [];
      this.voiceRecorder = mime ? new MediaRecorder(this.voiceStream, { mimeType: mime }) : new MediaRecorder(this.voiceStream);

      this.voiceRecorder.addEventListener("dataavailable", e => {
        if (e.data && e.data.size > 0) this.voiceChunks.push(e.data);
      });
      this.voiceRecorder.addEventListener("stop", () => {
        const durationMs = Math.max(200, Math.min(8000, Math.round(performance.now() - this.voiceStartedAtMs)));
        const mimeType = this.voiceRecorder?.mimeType || mime || "audio/webm";
        const blob = new Blob(this.voiceChunks, { type: mimeType });
        this.#cleanupVoiceMic();
        if (blob.size > 0 && blob.size <= 2 * 1024 * 1024) {
          void this.#interpretVoiceAudio(blob, durationMs);
        } else if (statusEl) {
          statusEl.textContent = blob.size === 0 ? "Audio vacío. Intenta de nuevo." : "Audio supera 2 MB.";
        }
      });

      this.voiceStartedAtMs = performance.now();
      this.voiceRecorder.start(200);
      if (statusEl) statusEl.textContent = "Grabando voz (máx. 8 s)...";
      if (btnRec) btnRec.disabled = true;
      if (btnStop) btnStop.disabled = false;

      this.voiceTimer = setTimeout(() => this.#finishVoiceRec(), 8000);
    } catch (err) {
      if (statusEl) statusEl.textContent = `Micrófono no disponible (${err?.name || "error"}). Usa texto.`;
      this.#cleanupVoiceMic();
    }
  }

  #finishVoiceRec() {
    if (this.voiceRecorder && this.voiceRecorder.state !== "inactive") {
      this.voiceRecorder.stop();
    } else {
      this.#cleanupVoiceMic();
    }
  }

  #cleanupVoiceMic() {
    if (this.voiceTimer) {
      clearTimeout(this.voiceTimer);
      this.voiceTimer = null;
    }
    if (this.voiceStream) {
      this.voiceStream.getTracks().forEach(t => t.stop());
      this.voiceStream = null;
    }
    this.voiceRecorder = null;
    this.voiceChunks = [];
    const btnRec = this.mountEl.querySelector("#hub-voice-rec");
    const btnStop = this.mountEl.querySelector("#hub-voice-stop-rec");
    if (btnRec) btnRec.disabled = false;
    if (btnStop) btnStop.disabled = true;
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

    try {
      if (statusEl) statusEl.textContent = `Interpretando audio con ${provider.toUpperCase()}...`;
      const resp = await fetch(`${VOICE_API_URL}/interpret`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        body: fd
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data?.detail || `Error HTTP ${resp.status}`);
      this.#setVoiceProposal(data);
    } catch (err) {
      if (statusEl) statusEl.textContent = `Error IA: ${err?.message || err}`;
      this.pendingVoiceProposal = null;
      this.#renderVoiceProposal(`Error al consultar IA: ${err?.message || err}`);
      this.onLog("error", `Voz IA (${provider}): ${err?.message || err}`);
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
        try {
          if (statusEl) statusEl.textContent = `Consultando ${provider.toUpperCase()}...`;
          const resp = await fetch(`${VOICE_API_URL}/interpret`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
            body: fd
          });
          const data = await resp.json().catch(() => ({}));
          if (resp.ok) {
            this.#setVoiceProposal(data);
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
          this.onLog("warn", `IA remota devolvió ${detail}; usando respaldo DEMO local.`);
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
      this.#setVoiceProposal(localRes);
    } finally {
      if (btnSend) btnSend.disabled = false;
    }
  }

  #setVoiceProposal(data) {
    const statusEl = this.mountEl.querySelector("#hub-voice-status");
    const provTag = data?.proveedor ? String(data.proveedor).toUpperCase() : "LOCAL";
    const latTag = Number.isFinite(Number(data?.latencia_ms)) ? ` · ${data.latencia_ms} ms` : "";

    if (!data?.valido || !data?.codigo) {
      this.pendingVoiceProposal = null;
      if (statusEl) statusEl.textContent = `Rechazada (${provTag}${latTag})`;
      this.#renderVoiceProposal(`Rechazada ("${data?.transcripcion || ""}"): ${data?.motivo || "inválida"}`, false);
      return;
    }
    this.pendingVoiceProposal = data;
    if (statusEl) statusEl.textContent = `${provTag}${latTag} -> ${data.codigo}`;
    const reason = data.razonamiento || data.motivo ? ` (${data.razonamiento || data.motivo})` : "";
    this.#renderVoiceProposal(
      `"${data.transcripcion}" -> ${data.codigo} · ${data.duracion_ms || 700} ms${reason}. Pulsa Confirmar.`,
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

    // En modo REAL desarmado: conservar propuesta y avisar explícitamente al usuario
    if (this.sync.mode === "REAL" && !this.sync.realArmed) {
      if (statusEl) statusEl.textContent = "REAL DESARMADO · Pulsa Habilitar REAL";
      this.#renderVoiceProposal(
        `Propuesta lista (${p.codigo}). Pulsa 'Habilitar REAL' arriba en el Gemelo 3D y luego Confirmar.`,
        true
      );
      this.onLog("warn", "[BLOQUEADO] Modo REAL desarmado. Pulsa 'Habilitar REAL' antes de confirmar la orden de voz.");
      this.onNeedArmReal?.();
      return;
    }

    this.pendingVoiceProposal = null;
    this.#renderVoiceProposal(`Ejecutando: ${p.codigo} ("${p.transcripcion}")...`, false);
    try {
      await this.#emitFrom(CONTROL_MODALITIES.VOICE, p.codigo, {
        durationMs: p.duracion_ms || 700,
        confirmedByUser: true,
        rethrow: true
      });
      if (statusEl) statusEl.textContent = `Confirmada: ${p.codigo}`;
      this.#renderVoiceProposal(`Confirmada: ${p.codigo} ("${p.transcripcion}").`, false);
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
    this.#cleanupVoiceMic();
    this.pendingVoiceProposal = null;
    this.#renderVoiceProposal("Sin propuesta de IA pendiente.", false);
  }
}
