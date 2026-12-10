// Motor PURO de detección de sacudida vertical (arriba/abajo) en el eje vertical del mundo.
// Reconoce la primera fase de aceleración (>= 5 m/s²) y su frenado contrario (100-300 ms) sin doble conteo,
// aplica bloqueo de 800 ms y prepara pulso simulado de 500 ms. Sin dependencias de DOM ni red.

export function createDefaultShakeConfig(overrides = {}) {
  return {
    thresholdMs2: 2.8,
    brakeFactor: 0.35,
    minWindowMs: 50,
    maxWindowMs: 450,
    lockoutMs: 900,
    pulseMs: 800,
    ...overrides
  };
}

/**
 * Proyecta la aceleración lineal en coordenadas del dispositivo (ax, ay, az)
 * sobre el eje vertical del mundo (Z_mundo apuntando hacia arriba) usando beta y gamma.
 * Vector unitario Z_mundo en marco del dispositivo (W3C Z-X'-Y''):
 *   uz = (-cos(beta) * sin(gamma), sin(beta), cos(beta) * cos(gamma))
 */
export function projectToWorldVertical(ax, ay, az, betaDeg, gammaDeg) {
  if (
    !Number.isFinite(ax) ||
    !Number.isFinite(ay) ||
    !Number.isFinite(az) ||
    !Number.isFinite(betaDeg) ||
    !Number.isFinite(gammaDeg)
  ) {
    return null;
  }
  const b = (betaDeg * Math.PI) / 180;
  const g = (gammaDeg * Math.PI) / 180;
  const uzX = -Math.cos(b) * Math.sin(g);
  const uzY = Math.sin(b);
  const uzZ = Math.cos(b) * Math.cos(g);
  return ax * uzX + ay * uzY + az * uzZ;
}

export class ShakeEngine {
  constructor(config = {}) {
    this.config = createDefaultShakeConfig(config);
    this.phase = "IDLE"; // IDLE | AWAITING_BRAKE | LOCKED_OUT
    this.direction = 0; // +1 = arriba, -1 = abajo
    this.peakMs = 0;
    this.peakValue = 0;
    this.lockoutUntilMs = -Infinity;
    this.lastTimestampMs = -Infinity;
  }

  updateConfig(overrides = {}) {
    this.config = createDefaultShakeConfig({ ...this.config, ...overrides });
  }

  reset() {
    this.phase = "IDLE";
    this.direction = 0;
    this.peakMs = 0;
    this.peakValue = 0;
    this.lockoutUntilMs = -Infinity;
    this.lastTimestampMs = -Infinity;
  }

  /**
   * Evalúa una muestra de aceleración lineal { ax, ay, az, beta, gamma, timestampMs, reliable? }.
   */
  evaluate(sample) {
    if (!sample || sample.reliable === false) {
      return {
        detected: false,
        symbol: null,
        worldZ: null,
        recognizing: false,
        lockedOut: false,
        phase: "DISABLED",
        reason: "Aceleración lineal no fiable para sacudidas"
      };
    }

    const timestampMs = Number.isFinite(sample.timestampMs) ? sample.timestampMs : 0;
    if (timestampMs < this.lastTimestampMs) {
      return {
        detected: false,
        symbol: null,
        worldZ: null,
        recognizing: this.phase === "AWAITING_BRAKE",
        lockedOut: timestampMs < this.lockoutUntilMs,
        phase: this.phase,
        stale: true,
        reason: "Muestra de movimiento atrasada ignorada"
      };
    }
    this.lastTimestampMs = timestampMs;

    const worldZ = projectToWorldVertical(sample.ax, sample.ay, sample.az, sample.beta, sample.gamma);
    if (worldZ === null) {
      return {
        detected: false,
        symbol: null,
        worldZ: null,
        recognizing: false,
        lockedOut: false,
        phase: "INVALID",
        reason: "Lectura de aceleración o postura inválida"
      };
    }

    const worldZRounded = Number(worldZ.toFixed(2));

    // Periodo de bloqueo (800 ms): ignora frenado residual para no contar dos veces
    if (timestampMs < this.lockoutUntilMs) {
      this.phase = "LOCKED_OUT";
      return {
        detected: false,
        symbol: null,
        worldZ: worldZRounded,
        recognizing: false,
        lockedOut: true,
        phase: "LOCKED_OUT",
        reason: `Bloqueo post-sacudida activo (${Math.ceil(this.lockoutUntilMs - timestampMs)} ms)`
      };
    }

    if (this.phase === "LOCKED_OUT") {
      this.phase = "IDLE";
    }

    const thr = this.config.thresholdMs2;
    const brakeThr = thr * this.config.brakeFactor;

    if (this.phase === "IDLE") {
      if (Math.abs(worldZ) >= thr) {
        this.phase = "AWAITING_BRAKE";
        this.direction = worldZ > 0 ? 1 : -1;
        this.peakMs = timestampMs;
        this.peakValue = worldZ;
        return {
          detected: false,
          symbol: null,
          worldZ: worldZRounded,
          recognizing: true,
          lockedOut: false,
          phase: "AWAITING_BRAKE",
          reason: `Fase 1 sacudida ${this.direction > 0 ? "arriba" : "abajo"} (${worldZRounded} m/s²), esperando frenado`
        };
      }
      return {
        detected: false,
        symbol: null,
        worldZ: worldZRounded,
        recognizing: false,
        lockedOut: false,
        phase: "IDLE",
        reason: `Aceleración vertical ${worldZRounded} m/s²`
      };
    }

    // Fase 2: esperar frenado contrario dentro de [minWindowMs, maxWindowMs]
    const elapsed = timestampMs - this.peakMs;

    if (elapsed > this.config.maxWindowMs) {
      this.phase = "IDLE";
      this.direction = 0;
      this.peakValue = 0;
      return {
        detected: false,
        symbol: null,
        worldZ: worldZRounded,
        recognizing: false,
        lockedOut: false,
        phase: "IDLE",
        reason: "Ventana de sacudida expirada sin frenado contrario"
      };
    }

    // Actualizar pico si la primera fase aún está creciendo antes del frenado
    if (elapsed < this.config.minWindowMs && worldZ * this.direction > Math.abs(this.peakValue)) {
      this.peakValue = worldZ;
    }

    // Frenado en sentido contrario dentro de ventana válida -> confirmar UNA sola sacudida
    if (elapsed >= this.config.minWindowMs && worldZ * this.direction <= -brakeThr) {
      const symbol = this.direction > 0 ? "SHAKE_UP" : "SHAKE_DOWN";
      const peakOut = Number(this.peakValue.toFixed(2));
      this.phase = "LOCKED_OUT";
      this.lockoutUntilMs = timestampMs + this.config.lockoutMs;
      this.direction = 0;
      this.peakValue = 0;
      return {
        detected: true,
        symbol,
        worldZ: worldZRounded,
        peakValue: peakOut,
        brakeValue: worldZRounded,
        pulseMs: this.config.pulseMs,
        recognizing: false,
        lockedOut: true,
        phase: "CONFIRMED",
        reason: `Sacudida ${symbol === "SHAKE_UP" ? "arriba" : "abajo"} confirmada (pico ${peakOut}, freno ${worldZRounded} m/s²)`
      };
    }

    return {
      detected: false,
      symbol: null,
      worldZ: worldZRounded,
      recognizing: true,
      lockedOut: false,
      phase: "AWAITING_BRAKE",
      reason: `Evaluando frenado (${Math.round(elapsed)} ms)`
    };
  }
}
