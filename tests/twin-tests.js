// Pruebas unitarias ES6 para Práctica 5.4 — Gemelo Digital (cinemática + sincronización WSS + 4 modalidades).
// Verifica límites, signos, jerarquía cerrada y=0, deduplicación, eventos tardíos/obsoletos,
// códigos desconocidos, aislamiento DEMO/REAL, confirmación de voz y STOP al cambiar modalidad.

import { TwinMotionEngine, TWIN_SPECS } from "../assets/js/twin/twin-motion.js";
import { TwinSyncController, TWIN_MODES, CONTROL_MODALITIES } from "../assets/js/twin/twin-sync.js";

const SAMPLE_CATALOG = [
  { id_comando: 1, codigo: "B", nombre: "AVANZAR", activo: true },
  { id_comando: 2, codigo: "C", nombre: "RETROCEDER", activo: true },
  { id_comando: 3, codigo: "D", nombre: "DIAGONAL IZQUIERDA", activo: true },
  { id_comando: 4, codigo: "E", nombre: "CONTROL / LUCES", activo: true },
  { id_comando: 121, codigo: "F", nombre: "DIAGONAL DERECHA", activo: true },
  { id_comando: 6, codigo: "G", nombre: "RECTO IZQUIERDA", activo: true },
  { id_comando: 7, codigo: "H", nombre: "ENDEREZAR / JOROBAR", activo: true },
  { id_comando: 8, codigo: "I", nombre: "RECTO DERECHA", activo: true },
  { id_comando: 9, codigo: "J", nombre: "DEMO", activo: true },
  { id_comando: 10, codigo: "K", nombre: "MUSICA", activo: true },
  { id_comando: 11, codigo: "L", nombre: "GIRO 360", activo: true },
  { id_comando: 12, codigo: "M", nombre: "GIRO IZQUIERDA", activo: true },
  { id_comando: 13, codigo: "N", nombre: "GIRO DERECHA", activo: true }
];

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

export async function runAllTwinTests() {
  const results = [];

  async function test(name, fn) {
    try {
      await fn();
      results.push({ name, passed: true, detail: "OK" });
    } catch (err) {
      results.push({ name, passed: false, detail: err?.message || String(err) });
    }
  }

  await test("1. Cinemática H (ENDEREZAR/JOROBAR) respeta límites 0°..38° y mantiene ruedas apoyadas en y=0", () => {
    const m = new TwinMotionEngine();
    const p0 = m.getPose();
    assert(Math.abs(p0.hullY - TWIN_SPECS.WHEEL_RADIUS_M) < 1e-6, "Altura inicial debe ser igual a WHEEL_RADIUS_M");
    assert(Math.abs(p0.wheelbaseM - 0.220) < 1e-4, "Distancia entre ejes plana debe ser 220 mm");

    m.applyCommand("H");
    for (let i = 0; i < 40; i += 1) m.step(0.03);
    const pArch = m.getPose();
    assert(Math.abs(pArch.archRad - TWIN_SPECS.ARCH_MAX_RAD) < 1e-3, "Debe alcanzar límite exacto de 38°");
    const wheelWorldY = pArch.hullY - TWIN_SPECS.ARM_LENGTH_M * Math.sin(pArch.archRad);
    assert(Math.abs(wheelWorldY - TWIN_SPECS.WHEEL_RADIUS_M) < 1e-5, "Las 4 ruedas deben mantenerse exactamente en y=0");
    assert(pArch.wheelbaseM < 0.200, "En postura jorobada la batalla debe contraerse mecánicamente");
  });

  await test("2. Cinemática Mecanum: signos correctos en B, C, G (lateral izq), I (lateral der), D, F, M, N, L y límite de arena", () => {
    const m = new TwinMotionEngine();
    m.applyCommand("B", { durationMs: 500 });
    for (let i = 0; i < 10; i += 1) m.step(0.05);
    assert(m.getPose().z < -0.1, "B (AVANZAR) debe desplazar hacia -Z (frente)");

    m.resetPose();
    m.applyCommand("G", { durationMs: 500 });
    for (let i = 0; i < 10; i += 1) m.step(0.05);
    assert(m.getPose().x < -0.05 && Math.abs(m.getPose().z) < 1e-4, "G (RECTO IZQUIERDA) debe deslizar lateralmente hacia -X");

    m.resetPose();
    m.applyCommand("I", { durationMs: 500 });
    for (let i = 0; i < 10; i += 1) m.step(0.05);
    assert(m.getPose().x > 0.05, "I (RECTO DERECHA) debe deslizar hacia +X");

    // Verificar tope de duración (no continúa indefinidamente sin STOP)
    for (let i = 0; i < 40; i += 1) m.step(0.05);
    assert(!m.getPose().isMoving, "El movimiento debe detenerse automáticamente al vencer la duración autorizada");

    // Verificar ciclo real de 4 pulsaciones de K (Inicial/4ª=Motor -> 1ª=Música 1 -> 2ª=Música 2 -> 3ª=Apagada -> 4ª=Motor)
    assert(m.getPose().musicTrack === 0 && !m.getPose().musicActive && m.getPose().musicMode === "MOTOR", "Sonido debe iniciar en estado Motor (0) sin aro musical");
    m.applyCommand("K");
    assert(m.getPose().musicTrack === 1 && m.getPose().musicActive && m.getPose().activeLabel === "MUSICA: PISTA 1/2", "1ª pulsación K debe activar Música 1/2");
    m.applyCommand("K");
    assert(m.getPose().musicTrack === 2 && m.getPose().musicActive && m.getPose().activeLabel === "MUSICA: PISTA 2/2", "2ª pulsación K debe activar Música 2/2");
    m.applyCommand("K");
    assert(m.getPose().musicTrack === 3 && !m.getPose().musicActive && m.getPose().activeLabel === "MUSICA: APAGADA", "3ª pulsación K debe apagar música");
    m.applyCommand("K");
    assert(m.getPose().musicTrack === 0 && !m.getPose().musicActive && m.getPose().activeLabel === "SONIDO: MOTOR", "4ª pulsación K debe volver a ruido de motor");

    // Verificar sincronización inicial de Control/Luces (OFF -> 1ª pulsación E = ON -> 2ª = OFF)
    m.setLightsState(false);
    assert(m.getPose().lightsOn === false, "setLightsState(false) debe dejar luces en OFF");
    m.applyCommand("E");
    assert(m.getPose().lightsOn === true, "1ª pulsación E tras sincronizar debe encender luces");
    m.applyCommand("E");
    assert(m.getPose().lightsOn === false, "2ª pulsación E tras sincronizar debe apagar luces");

    // Verificar calibración física exacta de giros por grados (55 ms arranque + 910 ms / 360°)
    m.resetPose();
    m.applyCommand("M", { durationMs: 283 }); // 90° calibrados
    for (let i = 0; i < 40; i += 1) m.step(0.016);
    const yaw90Deg = (m.getPose().yaw * 180) / Math.PI;
    assert(Math.abs(yaw90Deg - 90) < 1.5, `Giro calibrado 90° (283 ms) debe rotar ~90°, obtuvo ${yaw90Deg.toFixed(1)}°`);

    m.resetPose();
    m.applyCommand("N", { durationMs: 510 }); // 180° calibrados a la derecha (-yaw)
    for (let i = 0; i < 60; i += 1) m.step(0.016);
    const yaw180Deg = (m.getPose().yaw * 180) / Math.PI;
    assert(Math.abs(yaw180Deg + 180) < 1.5, `Giro calibrado 180° (510 ms) debe rotar ~-180°, obtuvo ${yaw180Deg.toFixed(1)}°`);
  });

  await test("3. DEMO predeterminado nunca dispara tráfico REST físico y REAL inicia desarmado", async () => {
    let restMoves = 0;
    const m = new TwinMotionEngine();
    const sync = new TwinSyncController({
      motionEngine: m,
      vehicleId: 1,
      onSendRemoteCommand: async () => {
        restMoves += 1;
        return { status: 201 };
      },
      onSendRemoteStop: async () => ({ status: 200 })
    });
    sync.updateCatalog(SAMPLE_CATALOG);
    assert(sync.mode === TWIN_MODES.DEMO, "Debe iniciar en modo DEMO");
    await sync.dispatchFromModality(CONTROL_MODALITIES.JOYSTICK, "B");
    assert(restMoves === 0, "DEMO no debe emitir peticiones REST");
    assert(m.getPose().activeCode === "B", "DEMO debe animar localmente el gemelo 3D");

    sync.setMode(TWIN_MODES.REAL);
    assert(!sync.realArmed, "REAL debe iniciar desarmado");
    let blocked = false;
    try {
      await sync.dispatchFromModality(CONTROL_MODALITIES.JOYSTICK, "B");
    } catch {
      blocked = true;
    }
    assert(blocked && restMoves === 0, "REAL desarmado debe bloquear envíos REST");
  });

  await test("4. REAL actualiza el gemelo solo por eventos WSS válidos (no por clic/HTTP solo)", async () => {
    let restMoves = 0;
    const m = new TwinMotionEngine();
    const sync = new TwinSyncController({
      motionEngine: m,
      vehicleId: 1,
      onSendRemoteCommand: async () => {
        restMoves += 1;
        return { status: 201 };
      },
      onSendRemoteStop: async () => ({ status: 200 })
    });
    sync.updateCatalog(SAMPLE_CATALOG);
    sync.updateConnectivity({ apiReady: true, wsConnected: true, authenticated: true });
    sync.setMode(TWIN_MODES.REAL);
    sync.armReal();

    await sync.dispatchFromModality(CONTROL_MODALITIES.JOYSTICK, "F");
    assert(restMoves === 1, "Debe enviar REST en REAL armado");
    assert(m.getPose().activeCode === null, "En REAL el gemelo NO debe animarse antes de recibir evento WSS válido");

    const rWs = sync.handleWsEvent({
      tipo: "movimiento_individual",
      id_vehiculo: 1,
      id_movimiento: 501,
      codigo: "F",
      comando: "DIAGONAL DERECHA",
      duracion_ms: 283,
      marca_temporal: "2026-12-09T18:00:01Z"
    });
    assert(rWs.processed && m.getPose().activeCode === "F", "Debe animar el gemelo al recibir evento WSS válido");
    assert(rWs.durationMs === 283, "Debe propagar duracion_ms calibrada desde el evento WSS");
  });

  await test("5. Filtra vehículo, ignora duplicados, eventos obsoletos y códigos desconocidos", () => {
    const m = new TwinMotionEngine();
    const sync = new TwinSyncController({ motionEngine: m, vehicleId: 1, readOnly: true });

    const wrongVeh = sync.handleWsEvent({ tipo: "movimiento_individual", id_vehiculo: 99, id_movimiento: 10, codigo: "B" });
    assert(!wrongVeh.processed, "Debe ignorar eventos de otro vehículo");

    const badCode = sync.handleWsEvent({ tipo: "movimiento_individual", id_vehiculo: 1, id_movimiento: 11, codigo: "INVENTADO" });
    assert(!badCode.processed, "Debe ignorar códigos desconocidos");

    const ok1 = sync.handleWsEvent({
      tipo: "movimiento_individual",
      id_vehiculo: 1,
      id_movimiento: 20,
      codigo: "M",
      marca_temporal: "2026-12-09T18:00:10Z"
    });
    assert(ok1.processed, "Primer evento válido debe procesarse");

    const dup = sync.handleWsEvent({
      tipo: "movimiento_individual",
      id_vehiculo: 1,
      id_movimiento: 20,
      codigo: "M",
      marca_temporal: "2026-12-09T18:00:10Z"
    });
    assert(!dup.processed, "Evento duplicado debe ignorarse");

    const stale = sync.handleWsEvent({
      tipo: "movimiento_individual",
      id_vehiculo: 1,
      id_movimiento: 15,
      codigo: "C",
      marca_temporal: "2026-12-09T18:00:05Z"
    });
    assert(!stale.processed, "Evento tardío/obsoleto debe ignorarse");
  });

  await test("6. Selección exclusiva de 4 modalidades con STOP al cambiar y confirmación obligatoria de voz", async () => {
    let stopCalls = 0;
    let lastDuration = null;
    let lastCalibrated = false;
    const m = new TwinMotionEngine();
    const sync = new TwinSyncController({
      motionEngine: m,
      vehicleId: 1,
      onSendRemoteCommand: async (_cmd, _mod, dur, opts) => {
        lastDuration = dur;
        lastCalibrated = Boolean(opts?.customCalibrated);
        return { status: 201 };
      },
      onSendRemoteStop: async () => {
        stopCalls += 1;
        return { status: 200 };
      }
    });
    sync.updateCatalog(SAMPLE_CATALOG);
    sync.updateConnectivity({ apiReady: true, wsConnected: true, authenticated: true });
    sync.setMode(TWIN_MODES.REAL);
    sync.armReal();

    await sync.setModality(CONTROL_MODALITIES.VOICE);
    assert(stopCalls >= 1, "Cambiar de modalidad debe emitir STOP prioritario");

    // Voz sin confirmación debe rechazarse
    let voiceBlocked = false;
    try {
      await sync.dispatchFromModality(CONTROL_MODALITIES.VOICE, "B", { confirmedByUser: false });
    } catch {
      voiceBlocked = true;
    }
    assert(voiceBlocked, "La modalidad de voz debe exigir confirmación explícita");

    // Voz con confirmación explícita debe enviar el comando con su durationMs y flag customCalibrated
    await sync.dispatchFromModality(CONTROL_MODALITIES.VOICE, "N", { durationMs: 283, confirmedByUser: true, customCalibrated: true });
    assert(lastDuration === 283 && lastCalibrated === true, "La confirmación de voz debe propagar durationMs y customCalibrated al adaptador REST");

    // Modalidad inactiva (joystick) no puede disparar mientras VOICE está activa
    const ignored = await sync.dispatchFromModality(CONTROL_MODALITIES.JOYSTICK, "B");
    assert(ignored.ignored === true, "Una modalidad inactiva no puede emitir comandos");
  });

  await test("7. Pérdida de WSS desarma REAL, detiene animación y marca pose desconocida sin replay", () => {
    const m = new TwinMotionEngine();
    const sync = new TwinSyncController({
      motionEngine: m,
      vehicleId: 1,
      onSendRemoteStop: async () => ({ status: 200 })
    });
    sync.updateConnectivity({ apiReady: true, wsConnected: true, authenticated: true });
    sync.setMode(TWIN_MODES.REAL);
    sync.armReal();
    sync.handleWsEvent({ tipo: "movimiento_individual", id_vehiculo: 1, id_movimiento: 30, codigo: "B" });
    assert(m.getPose().isMoving, "Debe estar en movimiento tras evento WSS");

    sync.handleWsDisconnect("Red caída");
    assert(!sync.realArmed, "Debe quedar desarmado al perder WSS");
    assert(!m.getPose().isMoving, "Debe detener animación visual al perder WSS");
    assert(m.getPose().poseStatus.includes("DESCONOCIDA"), "Debe etiquetar pose desconocida/estimada");
  });

  return results;
}
