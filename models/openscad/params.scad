// ============================================================================
// Parámetros dimensionales reales — Terreneitor 4WD Rosa (Escala 1:16 / 11.80 in)
// Práctica 5.4: Gemelo Digital (SCARLETTE)
// Todas las unidades en milímetros (mm). El ensamblador GLB escala 0.001 -> metros.
// ============================================================================

$fn = 28;

// Dimensiones globales verificadas contra ficha y 5 vistas de referencia
FLAT_LENGTH     = 300.0;  // 11.80 pulgadas exactas en postura enderezada (0 deg)
TOTAL_WIDTH     = 180.0;  // De extremo de rueda izquierda a rueda derecha
WHEEL_DIAM      = 80.0;   // Diámetro exterior incluyendo rodillos Mecanum rosas
WHEEL_RADIUS    = WHEEL_DIAM / 2.0; // 40.0 mm
WHEEL_WIDTH     = 44.0;   // Ancho de cada rueda Mecanum
TRACK_HALF      = 68.0;   // Centro de rueda en X (+68 / -68 mm => ancho total 180 mm)

// Geometría cinemática (garantiza 2 * (HULL_PIVOT_Y + ARM_LENGTH) + WHEEL_DIAM = 300 mm)
HULL_PIVOT_Y    = 54.0;   // Distancia desde centro del chasis al pasador de articulación
ARM_LENGTH      = 56.0;   // Distancia desde pasador al eje de la rueda (54+56 = 110 mm => wheelbase 220 mm)
ARCH_MAX_DEG    = 38.0;   // Inclinación máxima de brazos en postura JOROBADO

// Fuselaje central rosa magenta
HULL_LEN        = 114.0;  // Longitud del cuerpo central (sin contar las rótulas)
HULL_WIDTH      = 92.0;   // Ancho máximo central
HULL_HEIGHT     = 54.0;   // Espesor vertical del cuerpo central

// Rodillos Mecanum
ROLLER_COUNT    = 8;      // 8 rodillos rosas inclinados a +-45° por rueda
ROLLER_LEN      = 34.0;
ROLLER_RAD      = 7.2;
RIM_OUTER_RAD   = 33.5;
CORE_LED_RAD    = 22.0;
