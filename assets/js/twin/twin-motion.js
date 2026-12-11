// Motor cinemático PURO del Gemelo Digital — Terreneitor 4WD Rosa (Práctica 5.4).
// Sin dependencias de DOM ni Three.js: 100% reutilizable y verificable con pruebas unitarias.
// Implementa cinemática Mecanum real + articulación central H (ENDEREZAR / JOROBAR)
// garantizando que las 4 ruedas permanezcan apoyadas en y = 0 sin interpenetraciones.

export const TWIN_SPECS = Object.freeze({
  FLAT_LENGTH_M: 0.300,
  TOTAL_WIDTH_M: 0.180,
  WHEEL_RADIUS_M: 0.040,
  WHEEL_WIDTH_M: 0.044,
  TRACK_WIDTH_M: 0.136,
  HULL_PIVOT_Z_M: 0.054,
  ARM_LENGTH_M: 0.056,
  ARCH_MAX_RAD: (38 * Math.PI) / 180, // 38 grados exactos (params.scad)
  ARCH_SPEED_RAD_S: 1.9,
  ARENA_LIMIT_M: 0.95,
  LINEAR_SPEED_M_S: 0.34,
  STRAFE_SPEED_M_S: 0.28,
  // Calibración física real de giro (SCARLETTE Personalizado):
  // t(θ) = 55 ms arranque RF/motor + (θ / 360) * 910 ms -> 45°=169ms, 90°=283ms, 180°=510ms, 360°=965ms
  TURN_STARTUP_S: 0.055,
  TURN_360_S: 0.910,
  YAW_SPEED_RAD_S: (2 * Math.PI) / 0.910,
  SPIN360_SPEED_RAD_S: (2 * Math.PI) / 0.910,
  DEFAULT_MOVE_DURATION_S: 1.6,
  MIN_COMMAND_DURATION_S: 0.10,
  MAX_COMMAND_DURATION_S: 10.0,
  MAX_DT_S: 0.05
});

// Tabla oficial de los 13 códigos reales del Terreneitor (#1) + STOP
export const COMMAND_KINEMATICS = Object.freeze({
  B: { nombre: "AVANZAR", kind: "drive", vx: 0, vz: -1, yaw: 0, wheels: [1, 1, 1, 1], durationS: 1.6 },
  C: { nombre: "RETROCEDER", kind: "drive", vx: 0, vz: 1, yaw: 0, wheels: [-1, -1, -1, -1], durationS: 1.6 },
  D: { nombre: "DIAGONAL IZQUIERDA", kind: "drive", vx: -0.707, vz: -0.707, yaw: 0, wheels: [0, 1.2, 1.2, 0], durationS: 1.6 },
  F: { nombre: "DIAGONAL DERECHA", kind: "drive", vx: 0.707, vz: -0.707, yaw: 0, wheels: [1.2, 0, 0, 1.2], durationS: 1.6 },
  G: { nombre: "RECTO IZQUIERDA", kind: "strafe", vx: -1, vz: 0, yaw: 0, wheels: [-1, 1, 1, -1], durationS: 1.5 },
  I: { nombre: "RECTO DERECHA", kind: "strafe", vx: 1, vz: 0, yaw: 0, wheels: [1, -1, -1, 1], durationS: 1.5 },
  M: { nombre: "GIRO IZQUIERDA", kind: "turn", vx: 0, vz: 0, yaw: 1, wheels: [-1, 1, -1, 1], durationS: 1.2 },
  N: { nombre: "GIRO DERECHA", kind: "turn", vx: 0, vz: 0, yaw: -1, wheels: [1, -1, 1, -1], durationS: 1.2 },
  L: { nombre: "GIRO 360", kind: "spin360", vx: 0, vz: 0, yaw: -1, wheels: [1.8, -1.8, 1.8, -1.8], durationS: 0.965 },
  H: { nombre: "ENDEREZAR / JOROBAR", kind: "posture", vx: 0, vz: 0, yaw: 0, wheels: [0, 0, 0, 0], durationS: 0.8 },
  E: { nombre: "CONTROL / LUCES", kind: "lights", vx: 0, vz: 0, yaw: 0, wheels: [0, 0, 0, 0], durationS: 0.3 },
  K: { nombre: "MUSICA", kind: "music", vx: 0, vz: 0, yaw: 0, wheels: [0, 0, 0, 0], durationS: 2.5 },
  J: { nombre: "DEMO", kind: "demo_seq", vx: 0, vz: 0, yaw: 0, wheels: [0, 0, 0, 0], durationS: 3.6 },
  STOP: { nombre: "DETENER", kind: "stop", vx: 0, vz: 0, yaw: 0, wheels: [0, 0, 0, 0], durationS: 0 }
});

const DEMO_SEQUENCE_STEPS = [
  { code: "B", dur: 0.8 },
  { code: "H", dur: 0.7 },
  { code: "L", dur: 1.2 },
  { code: "H", dur: 0.7 },
  { code: "C", dur: 0.8 }
];

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export class TwinMotionEngine {
  constructor(specs = TWIN_SPECS) {
    this.specs = { ...TWIN_SPECS, ...specs };
    this.resetPose({ clearCommand: true });
  }

  /**
   * Restablece únicamente la vista/pose virtual en el simulador.
   * No envía órdenes físicas ni reinicia el vehículo real.
   */
  resetPose({ clearCommand = true } = {}) {
    this.x = 0;
    this.z = 0;
    this.yaw = 0;
    this.archRad = 0;
    this.archTargetRad = 0;
    this.postureMode = "ENDEREZADO";
    this.lightsOn = true;
    // Ciclo real de 4 pulsaciones del Terreneitor físico:
    // 0 (inicial al prender / pulsación 4) = Ruido de motor (sin aro musical)
    // 1 (pulsación 1) = Música 1 (efecto visual 1)
    // 2 (pulsación 2) = Música 2 (efecto visual 2)
    // 3 (pulsación 3) = Apagado (sin efecto visual)
    this.musicTrack = 0;
    this.musicActive = false;
    this.musicPhase = 0;

    this.wheelAngles = { fl: 0, fr: 0, rl: 0, rr: 0 };
    this.wheelSpeeds = { fl: 0, fr: 0, rl: 0, rr: 0 };

    if (clearCommand) {
      this.activeCode = null;
      this.activeLabel = "DETENIDO";
      this.remainingDurationS = 0;
      this.turnStartupRemainingS = 0;
      this.demoQueue = [];
      this.poseStatus = "ESTIMADA (sin sensores físicos)";
    }
  }

  markPoseUnknown(reason = "Reconexión sin telemetría medida") {
    this.stop(reason);
    this.poseStatus = `POSE DESCONOCIDA / ESTIMADA (${reason})`;
  }

  /**
   * Sincroniza manualmente el estado estimado de luces (sin enviar comandos físicos).
   * Usado por "Sincronizar indicador Control/Luces" para alinear el estado inicial del gemelo 3D.
   */
  setLightsState(on, note = null) {
    this.lightsOn = Boolean(on);
    if (note) {
      this.activeLabel = note;
    }
    return this.lightsOn;
  }

  /**
   * Aplica un comando real autorizado (B..N o STOP) acotado por duración.
   * Nunca inventa códigos fuera de COMMAND_KINEMATICS.
   */
  applyCommand(rawCode, { durationMs = null, poseNote = null } = {}) {
    const code = String(rawCode || "").trim().toUpperCase();
    const spec = COMMAND_KINEMATICS[code];
    if (!spec) {
      return { accepted: false, reason: `Código desconocido en cinemática: ${code}` };
    }

    if (poseNote) {
      this.poseStatus = poseNote;
    }

    if (spec.kind === "stop") {
      this.stop("STOP recibido");
      return { accepted: true, code: "STOP", nombre: spec.nombre };
    }

    if (spec.kind === "lights") {
      this.lightsOn = !this.lightsOn;
      this.activeLabel = `LUCES: ${this.lightsOn ? "ENCENDIDAS" : "APAGADAS"}`;
      return { accepted: true, code, nombre: spec.nombre, lightsOn: this.lightsOn };
    }

    if (spec.kind === "posture") {
      const nextArched = this.archTargetRad < this.specs.ARCH_MAX_RAD * 0.5;
      this.archTargetRad = nextArched ? this.specs.ARCH_MAX_RAD : 0;
      this.postureMode = nextArched ? "JOROBADO" : "ENDEREZADO";
      this.activeLabel = `POSTURA: ${this.postureMode}`;
      return { accepted: true, code, nombre: spec.nombre, postureMode: this.postureMode };
    }

    if (spec.kind === "music") {
      // Ciclo real de 4 pulsaciones de Música (K) en el Terreneitor físico:
      // Inicial (0) / 4ª pulsación -> Ruido de motor (sin efecto de música en 3D)
      // 1ª pulsación -> Música 1 (efecto visual 1)
      // 2ª pulsación -> Música 2 (efecto visual 2)
      // 3ª pulsación -> Apagado (sin efecto visual)
      this.musicTrack = (this.musicTrack + 1) % 4;
      this.musicActive = this.musicTrack === 1 || this.musicTrack === 2;
      if (this.musicTrack === 1) {
        this.activeLabel = "MUSICA: PISTA 1/2";
      } else if (this.musicTrack === 2) {
        this.activeLabel = "MUSICA: PISTA 2/2";
      } else if (this.musicTrack === 3) {
        this.activeLabel = "MUSICA: APAGADA";
      } else {
        this.activeLabel = "SONIDO: MOTOR";
      }
      return {
        accepted: true,
        code,
        nombre: spec.nombre,
        musicActive: this.musicActive,
        musicTrack: this.musicTrack
      };
    }

    if (spec.kind === "demo_seq") {
      this.demoQueue = DEMO_SEQUENCE_STEPS.map(s => ({ ...s }));
      this.#advanceDemoQueue();
      return { accepted: true, code, nombre: spec.nombre };
    }

    const durS =
      Number.isFinite(durationMs) && durationMs > 0
        ? clamp(durationMs / 1000, this.specs.MIN_COMMAND_DURATION_S, this.specs.MAX_COMMAND_DURATION_S)
        : spec.durationS;

    this.demoQueue = [];
    this.activeCode = code;
    this.activeLabel = `${code} · ${spec.nombre}`;
    this.remainingDurationS = durS;
    this.turnStartupRemainingS =
      spec.kind === "turn" || spec.kind === "spin360"
        ? Math.min(durS, this.specs.TURN_STARTUP_S)
        : 0;
    return { accepted: true, code, nombre: spec.nombre, durationS: durS };
  }

  stop(reason = "DETENER") {
    this.activeCode = null;
    this.remainingDurationS = 0;
    this.turnStartupRemainingS = 0;
    this.demoQueue = [];
    this.wheelSpeeds = { fl: 0, fr: 0, rl: 0, rr: 0 };
    this.activeLabel = `STOP (${reason})`;
  }

  #advanceDemoQueue() {
    if (this.demoQueue.length === 0) {
      this.activeCode = null;
      this.remainingDurationS = 0;
      return;
    }
    const next = this.demoQueue.shift();
    if (next.code === "H") {
      const nextArched = this.archTargetRad < this.specs.ARCH_MAX_RAD * 0.5;
      this.archTargetRad = nextArched ? this.specs.ARCH_MAX_RAD : 0;
      this.postureMode = nextArched ? "JOROBADO" : "ENDEREZADO";
      this.activeCode = "H";
      this.activeLabel = `DEMO -> ${this.postureMode}`;
      this.remainingDurationS = next.dur;
      return;
    }
    const spec = COMMAND_KINEMATICS[next.code];
    this.activeCode = next.code;
    this.activeLabel = `DEMO -> ${next.code} · ${spec.nombre}`;
    this.remainingDurationS = next.dur;
  }

  /**
   * Avanza la simulación de forma continua por delta de tiempo acotado (segundos).
   */
  step(rawDtSec) {
    const dt = Number.isFinite(rawDtSec) ? clamp(rawDtSec, 0, this.specs.MAX_DT_S) : 0;
    if (dt === 0) return this.getPose();

    // 1. Integración suave de articulación central H (ENDEREZAR <-> JOROBAR)
    const archDiff = this.archTargetRad - this.archRad;
    if (Math.abs(archDiff) > 1e-4) {
      const maxStep = this.specs.ARCH_SPEED_RAD_S * dt;
      this.archRad += clamp(archDiff, -maxStep, maxStep);
      this.archRad = clamp(this.archRad, 0, this.specs.ARCH_MAX_RAD);
    }

    // 2. Pulso visual de música (K) solo en Música 1 (suave) y Música 2 (rítmico)
    if (this.musicActive) {
      const trackSpeed = this.musicTrack === 2 ? 8.6 : 5.4;
      this.musicPhase = (this.musicPhase + dt * trackSpeed) % (Math.PI * 2);
    }

    // 3. Integración de movimiento activo acotado con precisión exacta de duración
    if (this.activeCode && this.remainingDurationS > 0) {
      const spec = COMMAND_KINEMATICS[this.activeCode];
      const stepDt = Math.min(dt, this.remainingDurationS);
      this.remainingDurationS = Math.max(0, this.remainingDurationS - stepDt);

      if (spec && (spec.kind === "drive" || spec.kind === "strafe" || spec.kind === "turn" || spec.kind === "spin360")) {
        const linSpeed = spec.kind === "strafe" ? this.specs.STRAFE_SPEED_M_S : this.specs.LINEAR_SPEED_M_S;
        const yawSpeed = spec.kind === "spin360" ? this.specs.SPIN360_SPEED_RAD_S : this.specs.YAW_SPEED_RAD_S;

        // Descontar tiempo muerto de arranque RF/motor (55 ms) en giros calibrados por grados
        let turnDt = stepDt;
        if ((spec.kind === "turn" || spec.kind === "spin360") && this.turnStartupRemainingS > 0) {
          const consumed = Math.min(stepDt, this.turnStartupRemainingS);
          this.turnStartupRemainingS = Math.max(0, this.turnStartupRemainingS - consumed);
          turnDt = Math.max(0, stepDt - consumed);
        }

        // Velocidad local del chasis rotada al marco del mundo
        const localVx = spec.vx * linSpeed;
        const localVz = spec.vz * linSpeed;
        const cosY = Math.cos(this.yaw);
        const sinY = Math.sin(this.yaw);

        const worldVx = localVx * cosY + localVz * sinY;
        const worldVz = -localVx * sinY + localVz * cosY;

        this.x = clamp(this.x + worldVx * stepDt, -this.specs.ARENA_LIMIT_M, this.specs.ARENA_LIMIT_M);
        this.z = clamp(this.z + worldVz * stepDt, -this.specs.ARENA_LIMIT_M, this.specs.ARENA_LIMIT_M);
        this.yaw += spec.yaw * yawSpeed * turnDt;

        // Velocidad angular de las 4 ruedas Mecanum (rad/s)
        const baseOmega = linSpeed / this.specs.WHEEL_RADIUS_M;
        const [wFL, wFR, wRL, wRR] = spec.wheels;
        this.wheelSpeeds = {
          fl: wFL * baseOmega,
          fr: wFR * baseOmega,
          rl: wRL * baseOmega,
          rr: wRR * baseOmega
        };

        this.wheelAngles.fl += this.wheelSpeeds.fl * stepDt;
        this.wheelAngles.fr += this.wheelSpeeds.fr * stepDt;
        this.wheelAngles.rl += this.wheelSpeeds.rl * stepDt;
        this.wheelAngles.rr += this.wheelSpeeds.rr * stepDt;
      }

      if (this.remainingDurationS <= 0) {
        if (this.demoQueue.length > 0) {
          this.#advanceDemoQueue();
        } else {
          this.activeCode = null;
          this.wheelSpeeds = { fl: 0, fr: 0, rl: 0, rr: 0 };
        }
      }
    } else {
      this.wheelSpeeds = { fl: 0, fr: 0, rl: 0, rr: 0 };
    }

    return this.getPose();
  }

  getPose() {
    // Altura exacta cerrada para mantener las 4 ruedas apoyadas en y = 0 sin flotar ni atravesar suelo
    const hullY = this.specs.WHEEL_RADIUS_M + this.specs.ARM_LENGTH_M * Math.sin(this.archRad);
    const wheelbaseM = 2 * (this.specs.HULL_PIVOT_Z_M + this.specs.ARM_LENGTH_M * Math.cos(this.archRad));

    return {
      x: this.x,
      z: this.z,
      yaw: this.yaw,
      hullY,
      archRad: this.archRad,
      archDeg: (this.archRad * 180) / Math.PI,
      wheelbaseM,
      postureMode: this.postureMode,
      lightsOn: this.lightsOn,
      musicTrack: this.musicTrack,
      musicMode:
        this.musicTrack === 1
          ? "MUSICA_1"
          : this.musicTrack === 2
            ? "MUSICA_2"
            : this.musicTrack === 3
              ? "APAGADA"
              : "MOTOR",
      musicActive: this.musicActive,
      musicPulse: this.musicActive ? 0.5 + 0.5 * Math.sin(this.musicPhase) : 0,
      wheelAngles: { ...this.wheelAngles },
      activeCode: this.activeCode,
      activeLabel: this.activeLabel,
      isMoving: Boolean(this.activeCode && this.remainingDurationS > 0),
      poseStatus: this.poseStatus,
      measuredTelemetry: false
    };
  }
}
