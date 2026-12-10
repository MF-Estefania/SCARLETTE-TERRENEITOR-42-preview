"""Compilador OpenSCAD -> GLB articulado (glTF 2.0 binario) con materiales PBR.

Práctica 5.4 — Gemelo Digital (SCARLETTE · Terreneitor 4WD Rosa)
1. Invoca OpenSCAD CLI para exportar cada pieza paramétrica de models/openscad/terreneitor_parts.scad a STL.
2. Convierte mm -> metros y ejes OpenSCAD (Z-up) -> glTF/Three.js (Y-up, mano derecha, determinante +1).
3. Ensambla el archivo único articulado assets/models/terreneitor.glb con jerarquía padre-hijo real,
   pivotes en pasadores reales y materiales PBR (sin dependencias externas de Python).
4. Genera además 7 vistas de validación desde OpenSCAD (6 vistas ortogonales/45° + postura jorobada).
"""

from __future__ import annotations

import json
import math
import os
import shutil
import struct
import subprocess
import tempfile
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[1]
OPENSCAD_DIR = ROOT_DIR / "models" / "openscad"
PARTS_SCAD = OPENSCAD_DIR / "terreneitor_parts.scad"
PREVIEW_SCAD = OPENSCAD_DIR / "terreneitor_full_preview.scad"
OUT_GLB = ROOT_DIR / "assets" / "models" / "terreneitor.glb"
RENDERS_DIR = ROOT_DIR / "docs" / "renders"

# Parámetros cinemáticos en metros (idénticos a params.scad * 0.001)
WHEEL_RADIUS = 0.040
TRACK_HALF = 0.068
HULL_PIVOT_Z = 0.054
ARM_LENGTH = 0.056

PARTS_SPEC = [
    ("hull_body_pink", "pink_gloss"),
    ("hull_decal_plate", "black_piano"),
    ("hull_white_accents", "white_accent"),
    ("hull_led_strips", "led_strip_mat"),
    ("hinge_ribs", "black_matte"),
    ("axle_pod_black", "black_piano"),
    ("axle_emblem_pink", "pink_gloss"),
    ("wheel_rim_black", "black_matte"),
    ("wheel_rollers_pos", "pink_gloss"),
    ("wheel_rollers_neg", "pink_gloss"),
    ("wheel_led_green", "led_wheel_green_mat"),
    ("wheel_led_red", "led_wheel_red_mat"),
    ("wheel_hub_center", "black_piano"),
]

MATERIALS = [
    {
        "name": "pink_gloss",
        "pbrMetallicRoughness": {
            "baseColorFactor": [0.88, 0.06, 0.42, 1.0],
            "metallicFactor": 0.16,
            "roughnessFactor": 0.24,
        },
    },
    {
        "name": "black_piano",
        "pbrMetallicRoughness": {
            "baseColorFactor": [0.06, 0.06, 0.08, 1.0],
            "metallicFactor": 0.25,
            "roughnessFactor": 0.26,
        },
    },
    {
        "name": "black_matte",
        "pbrMetallicRoughness": {
            "baseColorFactor": [0.09, 0.09, 0.12, 1.0],
            "metallicFactor": 0.15,
            "roughnessFactor": 0.50,
        },
    },
    {
        "name": "white_accent",
        "pbrMetallicRoughness": {
            "baseColorFactor": [0.95, 0.95, 0.97, 1.0],
            "metallicFactor": 0.05,
            "roughnessFactor": 0.35,
        },
    },
    {
        "name": "led_strip_mat",
        "pbrMetallicRoughness": {
            "baseColorFactor": [1.0, 1.0, 1.0, 1.0],
            "metallicFactor": 0.02,
            "roughnessFactor": 0.15,
        },
        "emissiveFactor": [1.0, 0.98, 0.99],
    },
    {
        "name": "led_wheel_green_mat",
        "pbrMetallicRoughness": {
            "baseColorFactor": [0.12, 0.96, 0.30, 1.0],
            "metallicFactor": 0.10,
            "roughnessFactor": 0.18,
        },
        "emissiveFactor": [0.10, 0.95, 0.28],
    },
    {
        "name": "led_wheel_red_mat",
        "pbrMetallicRoughness": {
            "baseColorFactor": [1.0, 0.14, 0.18, 1.0],
            "metallicFactor": 0.10,
            "roughnessFactor": 0.18,
        },
        "emissiveFactor": [1.0, 0.12, 0.16],
    },
]
MAT_INDEX = {m["name"]: idx for idx, m in enumerate(MATERIALS)}


def find_openscad() -> str:
    candidates = [
        shutil.which("openscad"),
        r"C:\Program Files\OpenSCAD\openscad.exe",
        r"C:\Program Files (x86)\OpenSCAD\openscad.exe",
    ]
    for cand in candidates:
        if cand and Path(cand).exists():
            return str(cand)
    raise FileNotFoundError("No se encontró openscad.exe en el sistema.")


def read_binary_stl(stl_path: Path) -> tuple[bytes, bytes, int, list[float], list[float]]:
    """Lee un STL binario, convierte mm -> metros y mapea (x, y, z)_cad -> (x, z, -y)_gltf."""
    raw = stl_path.read_bytes()
    if len(raw) < 84:
        raise ValueError(f"STL inválido o vacío: {stl_path}")

    tri_count = struct.unpack_from("<I", raw, 80)[0]
    expected = 84 + tri_count * 50
    if len(raw) < expected:
        raise ValueError(f"STL truncado ({len(raw)} < {expected}): {stl_path}")

    pos_buf = bytearray(tri_count * 3 * 12)
    nrm_buf = bytearray(tri_count * 3 * 12)

    min_v = [float("inf"), float("inf"), float("inf")]
    max_v = [float("-inf"), float("-inf"), float("-inf")]

    offset = 84
    out_off = 0
    scale = 0.001

    for _ in range(tri_count):
        nx, ny, nz, x1, y1, z1, x2, y2, z2, x3, y3, z3 = struct.unpack_from("<12f", raw, offset)
        offset += 50

        # Conversión estrictamente de mano derecha (det = +1): (x, z, -y)
        verts = (
            (x1 * scale, z1 * scale, -y1 * scale),
            (x2 * scale, z2 * scale, -y2 * scale),
            (x3 * scale, z3 * scale, -y3 * scale),
        )

        # Recalcular normal unitaria desde la geometría convertida para sombreado PBR impecable
        ax, ay, az = verts[1][0] - verts[0][0], verts[1][1] - verts[0][1], verts[1][2] - verts[0][2]
        bx, by, bz = verts[2][0] - verts[0][0], verts[2][1] - verts[0][1], verts[2][2] - verts[0][2]
        cx = ay * bz - az * by
        cy = az * bx - ax * bz
        cz = ax * by - ay * bx
        clen = math.sqrt(cx * cx + cy * cy + cz * cz)
        if clen > 1e-12:
            gnx, gny, gnz = cx / clen, cy / clen, cz / clen
        else:
            gnx, gny, gnz = nx, nz, -ny
            glen = math.sqrt(gnx * gnx + gny * gny + gnz * gnz) or 1.0
            gnx, gny, gnz = gnx / glen, gny / glen, gnz / glen

        for vx, vy, vz in verts:
            if vx < min_v[0]: min_v[0] = vx
            if vy < min_v[1]: min_v[1] = vy
            if vz < min_v[2]: min_v[2] = vz
            if vx > max_v[0]: max_v[0] = vx
            if vy > max_v[1]: max_v[1] = vy
            if vz > max_v[2]: max_v[2] = vz

            struct.pack_into("<3f", pos_buf, out_off, vx, vy, vz)
            struct.pack_into("<3f", nrm_buf, out_off, gnx, gny, gnz)
            out_off += 12

    return bytes(pos_buf), bytes(nrm_buf), tri_count * 3, min_v, max_v


def pad4(buf: bytearray, pad_byte: bytes = b"\x00") -> None:
    rem = len(buf) % 4
    if rem:
        buf.extend(pad_byte * (4 - rem))


def build_glb(openscad_bin: str) -> None:
    OUT_GLB.parent.mkdir(parents=True, exist_ok=True)
    bin_blob = bytearray()
    buffer_views = []
    accessors = []
    meshes = []
    mesh_index: dict[str, int] = {}

    with tempfile.TemporaryDirectory(prefix="terreneitor_scad_") as tmp:
        tmp_dir = Path(tmp)
        for part_name, mat_name in PARTS_SPEC:
            stl_out = tmp_dir / f"{part_name}.stl"
            cmd = [
                openscad_bin,
                "-o",
                str(stl_out),
                "-D",
                f'PART="{part_name}"',
                "--export-format",
                "binstl",
                str(PARTS_SCAD),
            ]
            proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
            if proc.returncode != 0 or not stl_out.exists():
                raise RuntimeError(f"OpenSCAD falló en {part_name}:\n{proc.stderr}\n{proc.stdout}")

            pos_bytes, nrm_bytes, vert_count, min_v, max_v = read_binary_stl(stl_out)

            pad4(bin_blob)
            pos_off = len(bin_blob)
            bin_blob.extend(pos_bytes)
            pos_bv = len(buffer_views)
            buffer_views.append(
                {
                    "buffer": 0,
                    "byteOffset": pos_off,
                    "byteLength": len(pos_bytes),
                    "target": 34962,
                }
            )
            pos_acc = len(accessors)
            accessors.append(
                {
                    "bufferView": pos_bv,
                    "componentType": 5126,
                    "count": vert_count,
                    "type": "VEC3",
                    "min": [round(v, 6) for v in min_v],
                    "max": [round(v, 6) for v in max_v],
                }
            )

            pad4(bin_blob)
            nrm_off = len(bin_blob)
            bin_blob.extend(nrm_bytes)
            nrm_bv = len(buffer_views)
            buffer_views.append(
                {
                    "buffer": 0,
                    "byteOffset": nrm_off,
                    "byteLength": len(nrm_bytes),
                    "target": 34962,
                }
            )
            nrm_acc = len(accessors)
            accessors.append(
                {
                    "bufferView": nrm_bv,
                    "componentType": 5126,
                    "count": vert_count,
                    "type": "VEC3",
                }
            )

            mesh_index[part_name] = len(meshes)
            meshes.append(
                {
                    "name": part_name,
                    "primitives": [
                        {
                            "attributes": {"POSITION": pos_acc, "NORMAL": nrm_acc},
                            "material": MAT_INDEX[mat_name],
                        }
                    ],
                }
            )
            print(f"  [OK] {part_name:20s} -> {vert_count // 3:5d} triángulos")

    # Construcción de la jerarquía cinemática articulada (nombres estables)
    nodes: list[dict] = []

    def add_node(node: dict) -> int:
        idx = len(nodes)
        nodes.append(node)
        return idx

    def build_wheel_node(prefix: str, pos: list[float], roller_part: str) -> int:
        n_rim = add_node({"name": f"{prefix}_rim_black", "mesh": mesh_index["wheel_rim_black"]})
        n_rol = add_node({"name": f"{prefix}_rollers_pink", "mesh": mesh_index[roller_part]})
        n_led_g = add_node({"name": f"{prefix}_led_green", "mesh": mesh_index["wheel_led_green"]})
        n_led_r = add_node({"name": f"{prefix}_led_red", "mesh": mesh_index["wheel_led_red"]})
        n_hub = add_node({"name": f"{prefix}_hub_center", "mesh": mesh_index["wheel_hub_center"]})
        return add_node(
            {
                "name": f"{prefix}_pivot",
                "translation": pos,
                "children": [n_rim, n_rol, n_led_g, n_led_r, n_hub],
            }
        )

    # Eje delantero (en OpenSCAD +Y -> en glTF -Z)
    n_fl = build_wheel_node("wheel_fl", [-TRACK_HALF, 0.0, -ARM_LENGTH], "wheel_rollers_pos")
    n_fr = build_wheel_node("wheel_fr", [TRACK_HALF, 0.0, -ARM_LENGTH], "wheel_rollers_neg")
    n_front_ribs = add_node({"name": "front_hinge_ribs", "mesh": mesh_index["hinge_ribs"]})
    n_front_pod = add_node({"name": "front_axle_pod", "mesh": mesh_index["axle_pod_black"]})
    n_front_emb = add_node({"name": "front_emblem_pink", "mesh": mesh_index["axle_emblem_pink"]})
    n_front_pivot = add_node(
        {
            "name": "front_hinge_pivot",
            "translation": [0.0, 0.0, -HULL_PIVOT_Z],
            "children": [n_front_ribs, n_front_pod, n_front_emb, n_fl, n_fr],
        }
    )

    # Eje trasero: rotado 180° en Y alrededor de su pasador trasero (+HULL_PIVOT_Z)
    # Así las piezas apuntan hacia +Z (atrás) y las ruedas mantienen patrón X Mecanum exacto
    n_rl = build_wheel_node("wheel_rl", [TRACK_HALF, 0.0, -ARM_LENGTH], "wheel_rollers_neg")
    n_rr = build_wheel_node("wheel_rr", [-TRACK_HALF, 0.0, -ARM_LENGTH], "wheel_rollers_pos")
    n_rear_ribs = add_node({"name": "rear_hinge_ribs", "mesh": mesh_index["hinge_ribs"]})
    n_rear_pod = add_node({"name": "rear_axle_pod", "mesh": mesh_index["axle_pod_black"]})
    n_rear_emb = add_node({"name": "rear_emblem_pink", "mesh": mesh_index["axle_emblem_pink"]})
    n_rear_inner = add_node(
        {
            "name": "rear_axle_orient",
            "rotation": [0.0, 1.0, 0.0, 0.0],  # 180 deg around Y
            "children": [n_rear_ribs, n_rear_pod, n_rear_emb, n_rl, n_rr],
        }
    )
    n_rear_pivot = add_node(
        {
            "name": "rear_hinge_pivot",
            "translation": [0.0, 0.0, HULL_PIVOT_Z],
            "children": [n_rear_inner],
        }
    )

    # Fuselaje central
    n_hull_pink = add_node({"name": "hull_body_pink", "mesh": mesh_index["hull_body_pink"]})
    n_hull_decal = add_node({"name": "hull_decal_plate", "mesh": mesh_index["hull_decal_plate"]})
    n_hull_white = add_node({"name": "hull_white_accents", "mesh": mesh_index["hull_white_accents"]})
    n_hull_leds = add_node({"name": "hull_led_strips", "mesh": mesh_index["hull_led_strips"]})

    n_chassis = add_node(
        {
            "name": "chassis_hull",
            "translation": [0.0, WHEEL_RADIUS, 0.0],
            "children": [
                n_hull_pink,
                n_hull_decal,
                n_hull_white,
                n_hull_leds,
                n_front_pivot,
                n_rear_pivot,
            ],
        }
    )

    n_root = add_node(
        {
            "name": "terreneitor_root",
            "children": [n_chassis],
        }
    )

    pad4(bin_blob)
    gltf_doc = {
        "asset": {
            "version": "2.0",
            "generator": "SCARLETTE OpenSCAD -> GLB Builder (Practica 5.4)",
        },
        "scene": 0,
        "scenes": [{"name": "TerreneitorScene", "nodes": [n_root]}],
        "nodes": nodes,
        "meshes": meshes,
        "materials": MATERIALS,
        "buffers": [{"byteLength": len(bin_blob)}],
        "bufferViews": buffer_views,
        "accessors": accessors,
    }

    json_bytes = bytearray(json.dumps(gltf_doc, separators=(",", ":")).encode("utf-8"))
    pad4(json_bytes, b" ")

    total_length = 12 + 8 + len(json_bytes) + 8 + len(bin_blob)
    header = struct.pack("<3I", 0x46546C67, 2, total_length)
    json_chunk = struct.pack("<2I", len(json_bytes), 0x4E4F534A) + bytes(json_bytes)
    bin_chunk = struct.pack("<2I", len(bin_blob), 0x004E4942) + bytes(bin_blob)

    OUT_GLB.write_bytes(header + json_chunk + bin_chunk)
    size_kb = OUT_GLB.stat().st_size / 1024.0
    print(f"\nGLB articulado generado: {OUT_GLB} ({size_kb:.1f} KB)")


def render_validation_views(openscad_bin: str) -> None:
    """Renderiza las 6 vistas de validación + vista jorobada directamente desde OpenSCAD."""
    RENDERS_DIR.mkdir(parents=True, exist_ok=True)
    views = [
        ("01_frente.png", "0,0,42,90,0,180,460", 0),
        ("02_atras.png", "0,0,42,90,0,0,460", 0),
        ("03_lateral_izq.png", "0,0,42,90,0,90,620", 0),
        ("04_lateral_der.png", "0,0,42,90,0,270,620", 0),
        ("05_superior.png", "0,0,42,0,0,90,640", 0),
        ("06_isometrica_45.png", "0,0,45,60,0,38,560", 0),
        ("07_jorobado_38deg.png", "0,0,58,68,0,65,580", 38),
    ]
    for filename, cam, posture in views:
        out_png = RENDERS_DIR / filename
        cmd = [
            openscad_bin,
            "-o",
            str(out_png),
            f"--camera={cam}",
            "--imgsize=900,600",
            "--colorscheme=Tomorrow Night",
            "-D",
            f"posture_angle={posture}",
            str(PREVIEW_SCAD),
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
        if proc.returncode != 0:
            print(f"  [WARN] Render {filename} falló: {proc.stderr.strip()}")
        else:
            print(f"  [RENDER] {out_png.name}")


if __name__ == "__main__":
    scad = find_openscad()
    print(f"Usando OpenSCAD: {scad}")
    build_glb(scad)
    render_validation_views(scad)
