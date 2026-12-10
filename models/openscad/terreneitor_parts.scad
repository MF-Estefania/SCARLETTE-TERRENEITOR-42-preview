// ============================================================================
// Piezas articuladas paramétricas — Terreneitor 4WD Rosa (OpenSCAD)
// Cada módulo genera una sub-malla independiente centrada en su pivote local
// para ensamblarse en jerarquía padre-hijo (GLB / Three.js) sin fusionar juntas.
// ============================================================================

include <params.scad>

// Selector CLI para compilación individual por pieza: openscad -D PART="..."
PART = "preview";

// ----------------------------------------------------------------------------
// 1. FUSELAJE CENTRAL ROSA MAGENTA (centrado en [0,0,0] = centro del chasis)
// ----------------------------------------------------------------------------
module part_hull_body_pink() {
    difference() {
        union() {
            // Cuerpo central aerodinámico tipo cápsula facetada (fiel a fotos 1-5)
            hull() {
                // Sección central ancha con laterales inclinados
                scale([1.0, 1.0, 0.58])
                    sphere(r = HULL_WIDTH / 2.0, $fn = 36);
                // Extremo delantero estrecho
                translate([0, 44, 0])
                    scale([0.52, 0.45, 0.44])
                        sphere(r = 34, $fn = 28);
                // Extremo trasero estrecho
                translate([0, -44, 0])
                    scale([0.52, 0.45, 0.44])
                        sphere(r = 34, $fn = 28);
            }

            // Aletas laterales esculpidas (perfil hexagonal del Terreneitor rosa)
            for (sx = [-1, 1]) {
                hull() {
                    translate([sx * 41, 14, 2])  scale([0.45, 1.4, 0.65]) sphere(r = 12, $fn = 20);
                    translate([sx * 41, -14, 2]) scale([0.45, 1.4, 0.65]) sphere(r = 12, $fn = 20);
                    translate([sx * 24, 38, 1])  scale([0.5, 0.8, 0.6])   sphere(r = 10, $fn = 18);
                    translate([sx * 24, -38, 1]) scale([0.5, 0.8, 0.6])   sphere(r = 10, $fn = 18);
                }
            }

            // Rótulas cilíndricas rosa delantera y trasera en los pasadores reales (+-54 mm)
            for (sy = [-1, 1]) {
                translate([0, sy * (HULL_PIVOT_Y - 3), 0])
                    rotate([0, 90, 0])
                        cylinder(h = 24, r = 11.5, center = true, $fn = 24);
                translate([0, sy * (HULL_PIVOT_Y - 3), 0])
                    for (sx = [-1, 1])
                        translate([sx * 12, 0, 0])
                            sphere(r = 11.5, $fn = 20);
            }
        }

        // Ranuras laterales donde encajan las tiras LED luminosas
        for (sx = [-1, 1]) {
            translate([sx * 45.5, 0, -2.5])
                cube([5, 58, 7.5], center = true);
        }

        // Huecos en extremos para alojar el cuello articulado acanalado negro
        for (sy = [-1, 1]) {
            translate([0, sy * (HULL_PIVOT_Y + 6), 0])
                cube([21, 16, 20], center = true);
        }
    }
}

// ----------------------------------------------------------------------------
// 2. PLACA SUPERIOR OSCURA TIPO "STUNT" + COSTILLAS + DETALLES LATERALES
// ----------------------------------------------------------------------------
module part_hull_decal_plate() {
    // Placa dorsal negra brillante curvada sobre la cúpula del fuselaje (sin interpenetración)
    hull() {
        translate([0, 0, 26.8])   scale([0.96, 1.55, 0.14]) cylinder(h = 10, r = 22, center = true, $fn = 30);
        translate([0, 28, 22.8])  scale([0.66, 0.66, 0.14]) cylinder(h = 9, r = 15, center = true, $fn = 24);
        translate([0, -28, 22.8]) scale([0.66, 0.66, 0.14]) cylinder(h = 9, r = 15, center = true, $fn = 24);
    }

    // Placa inferior simétrica (vehículo reversible de doble cara)
    hull() {
        translate([0, 0, -26.8])  scale([0.92, 1.48, 0.14]) cylinder(h = 9, r = 21, center = true, $fn = 28);
        translate([0, 26, -22.8]) scale([0.62, 0.62, 0.14]) cylinder(h = 8, r = 14, center = true, $fn = 20);
        translate([0, -26, -22.8]) scale([0.62, 0.62, 0.14]) cylinder(h = 8, r = 14, center = true, $fn = 20);
    }
}

// ----------------------------------------------------------------------------
// 3. DETALLES BLANCOS EN LA PLACA Y PUNTOS HEXAGONALES LATERALES
// ----------------------------------------------------------------------------
module part_hull_white_accents() {
    // Franjas gráficas blancas tipo "STUNT" sobre la placa superior negra
    translate([0, 0, 27.6])
        rotate([0, 0, -14])
            cube([28, 3.0, 1.4], center = true);
    for (offset_y = [-15, 15]) {
        translate([0, offset_y, 26.4])
            rotate([0, 0, -14])
                cube([24, 2.6, 1.4], center = true);
    }
    // 3 puntos blancos característicos en los flancos traseros/delanteros (fotos 1, 2, 3, 5)
    for (sx = [-1, 1]) {
        for (sy = [-1, 1]) {
            translate([sx * 33, sy * 28, 12])  sphere(r = 2.4, $fn = 12);
            translate([sx * 36, sy * 23, 9.5]) sphere(r = 1.9, $fn = 12);
            translate([sx * 30, sy * 32, 13])  sphere(r = 1.6, $fn = 12);
        }
    }
}

// ----------------------------------------------------------------------------
// 4. TIRAS LED LATERALES DEL FUSELAJE (se iluminan con E · CONTROL / LUCES)
// ----------------------------------------------------------------------------
module part_hull_led_strips() {
    for (sx = [-1, 1]) {
        hull() {
            translate([sx * 43.2, 23, -2.5])  sphere(r = 3.2, $fn = 16);
            translate([sx * 45.2, 0, -2.5])   sphere(r = 3.5, $fn = 16);
            translate([sx * 43.2, -23, -2.5]) sphere(r = 3.2, $fn = 16);
        }
    }
}

// ----------------------------------------------------------------------------
// 5. CUELLO ARTICULADO ACANALADO NEGRO (origen en el pasador real [0,0,0])
//    Se extiende hacia +Y (en el eje delantero) o se rota 180° en Z para el trasero
// ----------------------------------------------------------------------------
module part_hinge_ribs() {
    // Pasador cilíndrico central
    rotate([0, 90, 0])
        cylinder(h = 26, r = 9.5, center = true, $fn = 24);

    // Cilindro acanalado de articulación entre chasis y pod 4WD
    translate([0, 14, 0])
        rotate([90, 0, 0])
            cylinder(h = 26, r = 11.5, center = true, $fn = 24);

    // 6 costillas radiales características del cuello articulado (fotos 2, 3, 4)
    for (ang = [0 : 60 : 300]) {
        translate([0, 13, 0])
            rotate([0, ang, 0])
                translate([0, 0, 11.5])
                    cube([3.2, 22, 3.0], center = true);
    }
}

// ----------------------------------------------------------------------------
// 6. POD DE EJE 4WD NEGRO BRILLANTE (origen en pasador [0,0,0], centro de rueda en Y = +ARM_LENGTH)
// ----------------------------------------------------------------------------
module part_axle_pod_black() {
    // Carcasa central esculpida del diferencial y motor 4WD
    hull() {
        translate([0, ARM_LENGTH - 12, 0])
            scale([1.15, 0.92, 0.76])
                sphere(r = 28, $fn = 30);
        translate([0, ARM_LENGTH + 10, 0])
            scale([1.0, 0.72, 0.66])
                sphere(r = 25, $fn = 28);
        translate([0, 20, 0])
            scale([0.65, 0.6, 0.55])
                sphere(r = 18, $fn = 20);
    }

    // Brazo transversal robusto que une rueda izquierda y derecha (en Y = +ARM_LENGTH)
    translate([0, ARM_LENGTH, 0])
        rotate([0, 90, 0])
            cylinder(h = TRACK_HALF * 2.0 - 16, r = 20.5, center = true, $fn = 28);

    // Guardabarros internos moldeados con costillas
    for (sx = [-1, 1]) {
        translate([sx * 36, ARM_LENGTH, 0])
            rotate([0, 90, 0])
                cylinder(h = 24, r = 23.5, center = true, $fn = 24);
        // Costillas longitudinales superiores e inferiores de armadura
        for (sz = [-1, 1]) {
            translate([sx * 16, ARM_LENGTH + 2, sz * 19.5])
                cube([7, 36, 4.5], center = true);
        }
    }

    // Semiejes metálicos donde montan las ruedas
    translate([0, ARM_LENGTH, 0])
        rotate([0, 90, 0])
            cylinder(h = TRACK_HALF * 2.0 + 10, r = 7.5, center = true, $fn = 20);
}

// ----------------------------------------------------------------------------
// 7. EMBLEMA CIRCULAR ROSA EN LA CARCASA 4WD (característico de fotos 1-5)
// ----------------------------------------------------------------------------
module part_axle_emblem_pink() {
    for (sz = [-1, 1]) {
        translate([0, ARM_LENGTH - 4, sz * 21.8]) {
            difference() {
                cylinder(h = 2.6, r = 10.5, center = true, $fn = 24);
                cylinder(h = 3.2, r = 6.2, center = true, $fn = 24);
            }
            cylinder(h = 2.6, r = 3.2, center = true, $fn = 16);
        }
    }
}

// ----------------------------------------------------------------------------
// 8. RIN NEGRO FESTONEADO DE RUEDA MECANUM (origen [0,0,0], eje de giro en X)
// ----------------------------------------------------------------------------
module part_wheel_rim_black() {
    // Tambor central negro
    rotate([0, 90, 0])
        cylinder(h = WHEEL_WIDTH - 4, r = RIM_OUTER_RAD - 4.5, center = true, $fn = 32);

    // Discos laterales festoneados con 8 brazos porta-rodillos
    for (sx = [-1, 1]) {
        translate([sx * (WHEEL_WIDTH / 2.0 - 4.5), 0, 0])
            rotate([0, 90, 0])
                cylinder(h = 6.0, r = RIM_OUTER_RAD - 2.0, center = true, $fn = 28);
    }

    // 8 pares de soportes angulares para los rodillos Mecanum
    for (i = [0 : ROLLER_COUNT - 1]) {
        ang = i * (360.0 / ROLLER_COUNT);
        rotate([ang, 0, 0]) {
            for (sx = [-1, 1]) {
                translate([sx * (WHEEL_WIDTH / 2.0 - 4.0), 0, RIM_OUTER_RAD - 1.5])
                    rotate([0, 90, 0])
                        cylinder(h = 5.0, r = 6.8, center = true, $fn = 14);
            }
        }
    }
}

// ----------------------------------------------------------------------------
// 9. 8 RODILLOS MECANUM ROSA MAGENTA A +-45° (angle_sign = +1 o -1)
// ----------------------------------------------------------------------------
module part_wheel_rollers_pink(angle_sign = 1) {
    roller_orbit = WHEEL_RADIUS - ROLLER_RAD; // 32.8 mm => diámetro exterior exacto 80.0 mm
    for (i = [0 : ROLLER_COUNT - 1]) {
        ang = i * (360.0 / ROLLER_COUNT);
        rotate([ang, 0, 0])
            translate([0, 0, roller_orbit])
                rotate([0, 0, angle_sign * 45])
                    rotate([0, 90, 0])
                        hull() {
                            cylinder(h = ROLLER_LEN - 10, r = ROLLER_RAD, center = true, $fn = 16);
                            for (ex = [-1, 1])
                                translate([0, 0, ex * (ROLLER_LEN / 2.0 - 3.5)])
                                    sphere(r = ROLLER_RAD * 0.74, $fn = 12);
                        }
    }
}

// ----------------------------------------------------------------------------
// 10. NÚCLEO LED BICOLOR (VERDE + ROJO) EN CADA RUEDA (fiel a fotos físicas)
// ----------------------------------------------------------------------------
module _wheel_led_ring_raw() {
    for (sx = [-1, 1]) {
        translate([sx * (WHEEL_WIDTH / 2.0 - 1.2), 0, 0])
            rotate([0, 90, 0])
                difference() {
                    cylinder(h = 4.2, r = CORE_LED_RAD, center = true, $fn = 28);
                    cylinder(h = 5.0, r = 7.5, center = true, $fn = 20);
                }
    }
}

module part_wheel_led_green() {
    intersection() {
        _wheel_led_ring_raw();
        translate([0, 0, 20]) cube([60, 60, 40], center = true);
    }
}

module part_wheel_led_red() {
    intersection() {
        _wheel_led_ring_raw();
        translate([0, 0, -20]) cube([60, 60, 40], center = true);
    }
}

module part_wheel_hub_center() {
    rotate([0, 90, 0])
        cylinder(h = WHEEL_WIDTH + 1.2, r = 7.8, center = true, $fn = 20);
}

// ----------------------------------------------------------------------------
// DESPACHO CLI PARA EXPORTACIÓN POR PIEZA
// ----------------------------------------------------------------------------
if (PART == "hull_body_pink")       part_hull_body_pink();
if (PART == "hull_decal_plate")     part_hull_decal_plate();
if (PART == "hull_white_accents")   part_hull_white_accents();
if (PART == "hull_led_strips")      part_hull_led_strips();
if (PART == "hinge_ribs")           part_hinge_ribs();
if (PART == "axle_pod_black")       part_axle_pod_black();
if (PART == "axle_emblem_pink")     part_axle_emblem_pink();
if (PART == "wheel_rim_black")      part_wheel_rim_black();
if (PART == "wheel_rollers_pos")    part_wheel_rollers_pink(1);
if (PART == "wheel_rollers_neg")    part_wheel_rollers_pink(-1);
if (PART == "wheel_led_green")      part_wheel_led_green();
if (PART == "wheel_led_red")        part_wheel_led_red();
if (PART == "wheel_hub_center")     part_wheel_hub_center();
