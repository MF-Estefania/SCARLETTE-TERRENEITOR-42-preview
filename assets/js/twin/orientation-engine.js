// Motor PURO de interpretación de orientación (giroscopio: alpha, beta, gamma).
// Sin dependencias de DOM ni red: 100 % reutilizable en CONTROL y verificable con muestras sintéticas.

export function createDefaultOrientationConfig(overrides = {}) {
  return {
    tiltDeadzoneEnterDeg: 10,
    tiltDeadzoneExitDeg: 6,
    yawDeadzoneEnterDeg: 15,
    yawDeadzoneExitDeg: 9,
    smoothingAlpha: 0.35,
    invertBeta: false,
    invertGamma: false,
    invertAlpha: false,
    ...overrides
  };
}

/**
 * Normaliza cualquier ángulo o diferencia angular al intervalo (-180, 180].
 * Resuelve correctamente el cruce circular 359° <-> 0°.
 */
export function normalizeAngle180(deg) {
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  if (d === -180) d = 180;
  return d;
}

/**
 * Normaliza beta y gamma según la rotación actual de la pantalla (0°, 90°, -90°/270°, 180°).
 */
export function remapAxesByScreenOrientation(beta, gamma, screenAngle = 0) {
  const angle = ((Math.round(screenAngle / 90) * 90) % 360 + 360) % 360;
  if (angle === 90) {
    return { beta: -gamma, gamma: beta };
  }
  if (angle === 270) {
    return { beta: gamma, gamma: -beta };
  }
  if (angle === 180) {
    return { beta: -beta, gamma: -gamma };
  }
  return { beta, gamma };
}

export function createOrientationCalibration(sample, nowMs = Date.now()) {
  if (
    !sample ||
    !Number.isFinite(sample.alpha) ||
    !Number.isFinite(sample.beta) ||
    !Number.isFinite(sample.gamma)
  ) {
    return null;
  }
  const mapped = remapAxesByScreenOrientation(sample.beta, sample.gamma, sample.screenAngle || 0);
  return Object.freeze({
    calibrated: true,
    alpha: Number(sample.alpha.toFixed(2)),
    beta: Number(mapped.beta.toFixed(2)),
    gamma: Number(mapped.gamma.toFixed(2)),
    screenAngle: sample.screenAngle || 0,
    timestamp: nowMs
  });
}

export class OrientationEngine {
  constructor(config = {}) {
    this.config = createDefaultOrientationConfig(config);
    this.calibration = null;
    this.filtered = null;
    this.lastTimestampMs = -Infinity;
    this.lastSymbol = "NEUTRAL";
  }

  updateConfig(overrides = {}) {
    this.config = createDefaultOrientationConfig({ ...this.config, ...overrides });
  }

  setCalibration(calibration) {
    this.calibration = calibration || null;
    this.filtered = null;
    this.lastSymbol = "NEUTRAL";
  }

  reset() {
    this.filtered = null;
    this.lastTimestampMs = -Infinity;
    this.lastSymbol = "NEUTRAL";
  }

  /**
   * Procesa una muestra de orientación { alpha, beta, gamma, screenAngle?, timestampMs }.
   * Retorna estado neutral, comando candidato o conflicto/invalidez.
   */
  evaluate(sample) {
    if (!sample || typeof sample !== "object") {
      return this.#invalidResult("Muestra de orientación ausente");
    }

    const { alpha, beta, gamma } = sample;
    const timestampMs = Number.isFinite(sample.timestampMs) ? sample.timestampMs : 0;

    if (!Number.isFinite(alpha) || !Number.isFinite(beta) || !Number.isFinite(gamma)) {
      return this.#invalidResult("Lectura de orientación nula o inválida");
    }

    if (timestampMs < this.lastTimestampMs) {
      return {
        symbol: this.lastSymbol,
        stale: true,
        valid: false,
        immediateStop: false,
        reason: "Muestra de orientación atrasada ignorada",
        rel: this.filtered ? { ...this.filtered } : { alpha: 0, beta: 0, gamma: 0 }
      };
    }
    this.lastTimestampMs = timestampMs;

    const mapped = remapAxesByScreenOrientation(beta, gamma, sample.screenAngle || 0);
    const cal = this.calibration;

    const rawRelAlpha = cal?.calibrated ? normalizeAngle180(alpha - cal.alpha) : 0;
    const rawRelBeta = cal?.calibrated ? mapped.beta - cal.beta : mapped.beta;
    const rawRelGamma = cal?.calibrated ? mapped.gamma - cal.gamma : mapped.gamma;

    // Filtro pasa-bajas exponencial para atenuar ruido del sensor (circular en alpha)
    const a = Math.min(1, Math.max(0.05, this.config.smoothingAlpha));
    if (!this.filtered) {
      this.filtered = {
        alpha: rawRelAlpha,
        beta: rawRelBeta,
        gamma: rawRelGamma
      };
    } else {
      const alphaDiff = normalizeAngle180(rawRelAlpha - this.filtered.alpha);
      this.filtered = {
        alpha: normalizeAngle180(this.filtered.alpha + a * alphaDiff),
        beta: this.filtered.beta + a * (rawRelBeta - this.filtered.beta),
        gamma: this.filtered.gamma + a * (rawRelGamma - this.filtered.gamma)
      };
    }

    const relAlpha = (this.config.invertAlpha ? -1 : 1) * this.filtered.alpha;
    const relBeta = (this.config.invertBeta ? -1 : 1) * this.filtered.beta;
    const relGamma = (this.config.invertGamma ? -1 : 1) * this.filtered.gamma;

    const rel = {
      alpha: Number(relAlpha.toFixed(1)),
      beta: Number(relBeta.toFixed(1)),
      gamma: Number(relGamma.toFixed(1))
    };

    if (!cal?.calibrated) {
      this.lastSymbol = "NEUTRAL";
      return {
        symbol: "NEUTRAL",
        valid: true,
        stale: false,
        immediateStop: false,
        reason: "Pendiente calibración neutral",
        rel
      };
    }

    const prev = this.lastSymbol;
    const betaThresh =
      prev === "TILT_FORWARD" || prev === "TILT_BACKWARD"
        ? this.config.tiltDeadzoneExitDeg
        : this.config.tiltDeadzoneEnterDeg;
    const gammaThresh =
      prev === "TILT_LEFT" || prev === "TILT_RIGHT"
        ? this.config.tiltDeadzoneExitDeg
        : this.config.tiltDeadzoneEnterDeg;
    const yawThresh =
      prev === "YAW_LEFT" || prev === "YAW_RIGHT"
        ? this.config.yawDeadzoneExitDeg
        : this.config.yawDeadzoneEnterDeg;

    const absBeta = Math.abs(relBeta);
    const absGamma = Math.abs(relGamma);
    const absAlpha = Math.abs(relAlpha);

    const betaActive = absBeta >= betaThresh;
    const gammaActive = absGamma >= gammaThresh;
    const yawActive = absAlpha >= yawThresh;

    // Detección de conflicto fuerte entre ejes simultáneos -> DETENER inmediato
    const strongBeta = absBeta >= this.config.tiltDeadzoneEnterDeg * 1.4;
    const strongGamma = absGamma >= this.config.tiltDeadzoneEnterDeg * 1.4;
    const strongYaw = absAlpha >= this.config.yawDeadzoneEnterDeg * 1.4;

    const activeStrongAxes = (strongBeta ? 1 : 0) + (strongGamma ? 1 : 0) + (strongYaw ? 1 : 0);
    if (activeStrongAxes >= 2) {
      const ratios = [
        strongBeta ? absBeta / this.config.tiltDeadzoneEnterDeg : 0,
        strongGamma ? absGamma / this.config.tiltDeadzoneEnterDeg : 0,
        strongYaw ? absAlpha / this.config.yawDeadzoneEnterDeg : 0
      ].sort((x, y) => y - x);
      if (ratios[1] >= ratios[0] * 0.72) {
        this.lastSymbol = "CONFLICT";
        return {
          symbol: "CONFLICT",
          valid: true,
          stale: false,
          immediateStop: true,
          reason: `Conflicto entre ejes simultáneos (β=${rel.beta}°, γ=${rel.gamma}°, α=${rel.alpha}°) -> DETENER`,
          rel
        };
      }
    }

    // Elegir el eje dominante normalizado por su umbral
    const scores = [
      {
        axis: "beta",
        active: betaActive,
        strength: absBeta / Math.max(betaThresh, 1),
        // En retrato estándar: inclinar adelante reduce beta (< 0); inclinar atrás aumenta beta (> 0)
        symbol: relBeta < 0 ? "TILT_FORWARD" : "TILT_BACKWARD",
        detail: `Beta relativo ${rel.beta}° (umbral ±${betaThresh}°)`
      },
      {
        axis: "gamma",
        active: gammaActive,
        strength: absGamma / Math.max(gammaThresh, 1),
        // En retrato estándar: inclinar izquierda reduce gamma (< 0); derecha aumenta gamma (> 0)
        symbol: relGamma < 0 ? "TILT_LEFT" : "TILT_RIGHT",
        detail: `Gamma relativo ${rel.gamma}° (umbral ±${gammaThresh}°)`
      },
      {
        axis: "alpha",
        active: yawActive,
        strength: absAlpha / Math.max(yawThresh, 1),
        // En W3C/iOS: rotar horizontalmente a la izquierda (antihorario) incrementa alpha (> 0)
        symbol: relAlpha > 0 ? "YAW_LEFT" : "YAW_RIGHT",
        detail: `Alpha circular ${rel.alpha}° (umbral ±${yawThresh}°)`
      }
    ].filter(item => item.active);

    if (scores.length === 0) {
      this.lastSymbol = "NEUTRAL";
      return {
        symbol: "NEUTRAL",
        valid: true,
        stale: false,
        immediateStop: false,
        reason: `Posición neutral (β=${rel.beta}°, γ=${rel.gamma}°, α=${rel.alpha}°)`,
        rel
      };
    }

    scores.sort((x, y) => y.strength - x.strength);
    const winner = scores[0];
    this.lastSymbol = winner.symbol;

    return {
      symbol: winner.symbol,
      valid: true,
      stale: false,
      immediateStop: false,
      reason: winner.detail,
      rel
    };
  }

  #invalidResult(reason) {
    this.lastSymbol = "SENSOR_INVALID";
    return {
      symbol: "SENSOR_INVALID",
      valid: false,
      stale: false,
      immediateStop: true,
      reason,
      rel: { alpha: 0, beta: 0, gamma: 0 }
    };
  }
}
