# Práctica 5.4 — Gemelo Digital 3D (Terreneitor 4WD Rosa · SCARLETTE)

Documentación técnica de geometría CAD en **OpenSCAD**, jerarquía cinemática articulada (`GLB`), integración multimodal (**Joystick 4.1 + Gestos 5.1 + Giroscopio 5.2 + Voz IA 5.3**) en **CONTROL** y visor 3D sincronizado por **WSS** en **MONITOREO**.

**Autora:** Karen Marín — *Ingeniería en Sistemas Computacionales · Implementación de Soluciones I © 2026*  
**Rama:** `practica-5-4-gemelo-digital` · **Vehículo real:** Terreneitor 4WD Rosa (`#1`, escala 1:16, 13 comandos activos + `STOP`)

---

## 1. Tabla de dimensiones reales vs. modelo OpenSCAD/GLB (desviaciones)

> Referencia de dimensiones: ficha técnica de la unidad Terreneitor 4WD Rosa (`11.80 in` en postura plana) y contraste visual en 5 fotografías reales (frontal, lateral plano/jorobado, 45° escalada, superior 360° y modo nocturno LED). Si se midiera una variación física con vernier/regla en la unidad específica, basta ajustar el parámetro en `models/openscad/params.scad` y recompilar con `python scripts/build_terreneitor_glb.py`.

| Parámetro dimensional | Referencia vehículo | Modelo OpenSCAD / GLB | Error relativo |
| :--- | :---: | :---: | :---: |
| Largo total en postura plana (`ENDEREZADO`, `0°`) | `300.0 mm` (`11.80 in`) | `300.0 mm` (`0.300 m`) | `0.0 %` |
| Largo total en postura elevada (`JOROBADO`, `38°`) | `~275 mm` (estimado) | `276.2 mm` (`0.276 m`) | `< 1.0 %` |
| Ancho total exterior (rueda izq. a rueda der.) | `~180 mm` (estimado) | `180.0 mm` (`0.180 m`) | `< 1.0 %` |
| Alto total en postura plana (`ENDEREZADO`) | `~82 mm` (estimado) | `80.0 mm` (`0.080 m`) | `< 2.5 %` |
| Alto total en postura elevada (`JOROBADO`) | `~110 mm` (estimado) | `105.5 mm` (`0.106 m`) | `< 4.1 %` |
| Diámetro de rueda Mecanum (con 8 rodillos rosas) | `~80 mm` | `80.0 mm` (`0.080 m`) | `< 1.0 %` |
| Ancho de rueda Mecanum | `~44 mm` | `44.0 mm` (`0.044 m`) | `< 1.0 %` |
| Separación entre ejes plana (`wheelbase`) | `~220 mm` | `220.0 mm` (`0.220 m`) | `< 1.0 %` |
| Separación lateral entre centros (`track`) | `~136 mm` | `136.0 mm` (`0.136 m`) | `< 1.0 %` |
| Peso del archivo binario `assets/models/terreneitor.glb` | Objetivo `< 10 MB` | **`954.7 KB` (`0.93 MB`)** | Cumplido |

---

## 2. Jerarquía cinemática, pivotes reales y límites

```text
terreneitor_root            (traslación X/Z en arena ±0.95 m + guiñada Y)
 └── chassis_hull           (elevación exacta y = 0.040 + 0.056·sin(θ) para apoyo continuo en y=0)
      ├── hull_body_pink    (fuselaje rosa magenta con aletas y rótulas)
      ├── hull_decal_plate  (placa dorsal negra brillante + simétrica inferior)
      ├── hull_white_accents(franjas blancas + 3 puntos laterales)
      ├── hull_led_strips   (tiras LED laterales — emisivo controlado por E · LUCES)
      ├── front_hinge_pivot (pasador real en z = -0.054 m; rotación X ∈ [-38°, 0°])
      │    ├── front_hinge_ribs, front_axle_pod, front_emblem_pink
      │    ├── wheel_fl_pivot ([-0.068, 0, -0.056], giro independiente X, 8 rodillos +45°)
      │    └── wheel_fr_pivot ([+0.068, 0, -0.056], giro independiente X, 8 rodillos -45°)
      └── rear_hinge_pivot  (pasador real en z = +0.054 m; rotación X ∈ [0°, +38°])
           └── rear_axle_orient (180° en Y)
                ├── rear_hinge_ribs, rear_axle_pod, rear_emblem_pink
                ├── wheel_rl_pivot (giro independiente X, 8 rodillos -45°)
                └── wheel_rr_pivot (giro independiente X, 8 rodillos +45°)
```

---

## 3. Mapeo completo de los 13 códigos reales (`#1 Terreneitor`) + `STOP`

| Código | Comando RDS | Cinemática en el Gemelo Digital 3D |
| :--- | :--- | :--- |
| `B` | `AVANZAR` | 4 ruedas `+ω`, traslación `-Z` (`0.34 m/s`, acotado por duración) |
| `C` | `RETROCEDER` | 4 ruedas `-ω`, traslación `+Z` (`0.34 m/s`) |
| `D` | `DIAGONAL IZQUIERDA` | Ruedas `FR/RL +1.2ω`, `FL/RR 0`, traslación 45° adelante-izquierda |
| `F` | `DIAGONAL DERECHA` | Ruedas `FL/RR +1.2ω`, `FR/RL 0`, traslación 45° adelante-derecha |
| `G` | `RECTO IZQUIERDA` | Patrón Mecanum `FL(-), FR(+), RL(+), RR(-)`, desplazamiento puro `-X` |
| `I` | `RECTO DERECHA` | Patrón Mecanum `FL(+), FR(-), RL(-), RR(+)`, desplazamiento puro `+X` |
| `M` | `GIRO IZQUIERDA` | Diferencial izquierda, guiñada `+Y` (`1.85 rad/s`) |
| `N` | `GIRO DERECHA` | Diferencial derecha, guiñada `-Y` (`1.85 rad/s`) |
| `L` | `GIRO 360` | Rotación acrobática rápida (`4.2 rad/s`) |
| `H` | `ENDEREZAR / JOROBAR` | Articulación suave de ambos pasadores `0° ↔ 38°` y elevación del fuselaje |
| `E` | `CONTROL / LUCES` | Conmuta emisivo en tiras LED laterales, núcleos LED de ruedas y luz inferior |
| `K` | `MUSICA` | Activa anillo neón pulsante y modulación LED |
| `J` | `DEMO` | Secuencia acotada en DEMO local o seguimiento de `demo_movimiento` en WSS |
| `STOP` | `DETENER` | Parada inmediata prioritaria de todas las ruedas y desplazamiento |

---

## 4. Seguridad, DEMO vs REAL y telemetría estimada

- **DEMO predeterminado:** simula todas las articulaciones, ruedas y las 4 modalidades localmente sin peticiones físicas a AWS.
- **REAL desarmado por defecto:** requiere sesión autenticada, `API` y `WSS` disponibles, y habilitación manual explícita. En REAL, el gemelo **solo** se anima al recibir eventos WSS válidos (`movimiento_individual`, `demo_movimiento`, `detener_vehiculo`), filtrados por `id_vehiculo` y deduplicados.
- **Pose estimada vs. telemetría medida:** al no existir encoders ni IMU física montada en el Terreneitor, la interfaz etiqueta permanentemente la posición como **pose estimada (sin sensores físicos)** y la marca como **desconocida/estimada** tras desconexiones WSS sin reproducir órdenes antiguas.
- **Integración en MONITOREO:** la pestaña `MONITOREO` incluye un segundo visor 3D en modo solo lectura sincronizado en vivo con el flujo WSS.
- **Pruebas reales con hardware:** exigir zona despejada, *watchdog* físico en firmware `ESP8266`, parada local independiente y autorización docente antes de habilitar REAL con motores encendidos.
