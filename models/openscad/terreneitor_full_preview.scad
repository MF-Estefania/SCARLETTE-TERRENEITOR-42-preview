// ============================================================================
// Ensamble completo interactivo en OpenSCAD — Terreneitor 4WD Rosa (Práctica 5.4)
// Abre este archivo en OpenSCAD para girar el vehículo o probar la articulación
// H · ENDEREZAR (posture_angle = 0) <-> JOROBAR (posture_angle = 38).
// ============================================================================

include <params.scad>
use <terreneitor_parts.scad>

// Parámetros interactivos (Customizer de OpenSCAD)
posture_angle = 0;   // [0:1:38] 0 = Enderezado (300 mm), 38 = Jorobado (elevado)
wheel_spin    = 0;   // [0:5:360] Rotación de las 4 ruedas Mecanum
lights_on     = true;

// Elevación exacta cerrada para mantener las 4 ruedas apoyadas en Z = 0
hull_z = WHEEL_RADIUS + ARM_LENGTH * sin(posture_angle);

module full_wheel(angle_sign = 1) {
    rotate([wheel_spin, 0, 0]) {
        color([0.08, 0.08, 0.11]) part_wheel_rim_black();
        color([0.92, 0.09, 0.49]) part_wheel_rollers_pink(angle_sign);
        color(lights_on ? [0.10, 0.98, 0.30, 0.94] : [0.35, 0.45, 0.38, 0.85])
            part_wheel_led_green();
        color(lights_on ? [1.0, 0.12, 0.16, 0.94] : [0.48, 0.30, 0.32, 0.85])
            part_wheel_led_red();
        color([0.10, 0.10, 0.13]) part_wheel_hub_center();
    }
}

module axle_assembly(is_front = true) {
    // En OpenSCAD: +Y = frente, -Y = atrás; girar -posture_angle en X baja el brazo delantero hacia Z=0
    dir = is_front ? 1 : -1;
    translate([0, dir * HULL_PIVOT_Y, 0])
        rotate([0, 0, is_front ? 0 : 180])
            rotate([-posture_angle, 0, 0]) {
                color([0.11, 0.11, 0.14]) part_hinge_ribs();
                color([0.09, 0.09, 0.12]) part_axle_pod_black();
                color([0.92, 0.09, 0.49]) part_axle_emblem_pink();

                // Ruedas en patrón Mecanum X (+45° / -45°)
                translate([-TRACK_HALF, ARM_LENGTH, 0]) full_wheel(is_front ? 1 : -1);
                translate([ TRACK_HALF, ARM_LENGTH, 0]) full_wheel(is_front ? -1 : 1);
            }
}

module terreneitor_assembly() {
    translate([0, 0, hull_z]) {
        color([0.92, 0.09, 0.49]) part_hull_body_pink();
        color([0.09, 0.09, 0.12]) part_hull_decal_plate();
        color([0.95, 0.95, 0.98]) part_hull_white_accents();
        color(lights_on ? [1.0, 1.0, 1.0] : [0.70, 0.70, 0.72])
            part_hull_led_strips();

        axle_assembly(true);
        axle_assembly(false);
    }
}

terreneitor_assembly();
