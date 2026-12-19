"""
Headless Blender 3.4 Procedural 3D Masterpiece Builder for Casimir "Chronos Resonator v2.3".
Top-to-bottom 16:9 framing calibrated directly against the Nano Banana 3 key concept art:
  - Continuous monolithic swept concrete barrel-vault arch ribs + Skylight Oculus & Truss Bridge
  - Safety-yellow box-girder overhead bridge gantry crane + hanging chain hoists
  - Crane-suspended monumental 4-ring nested astrolabe gyroscope + compact core & surgical pit filament
  - 5-tier stepped sunken octagonal reactor pit + 16 double-track golden-brass floor inlays
  - 6 angled 13-turn 3D-ribbed copper-coil containment pylons + needle-sharp collimated laser beams
  - Unobstructed Left Molten Forge crucible pouring liquid amber slag & Right Cleanroom portal
  - 8 frosted Dewar cryogenic tanks + 6 rear accumulators + smooth 18-point S-curve floor hoses
  - Twin curved foreground operator consoles, 12 CRT/OLED telemetry screens, amber beacons & 4 chairs
Exports 294 discrete named glTF 3D Mesh objects across 6 binary .glb assemblies.
"""
import math
import os
import bpy
import bmesh
from mathutils import Vector, Matrix

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", "assets", "models"))
os.makedirs(OUT_DIR, exist_ok=True)

CORE_Z = 3.32


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_pbr_material(name, base_color=(0.8, 0.8, 0.8, 1.0), metallic=0.0, roughness=0.5, emissive=(0.0, 0.0, 0.0), emissive_strength=0.0):
    mat = bpy.data.materials.get(name)
    if mat:
        return mat
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = base_color
        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Roughness"].default_value = roughness
        if "Emission" in bsdf.inputs:
            bsdf.inputs["Emission"].default_value = (*emissive, 1.0)
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = emissive_strength
    return mat


def get_materials():
    return {
        "BasaltFloor": make_pbr_material("Mat_BasaltFloor", (0.66, 0.69, 0.74, 1.0), metallic=0.18, roughness=0.16),
        "ConcreteVault": make_pbr_material("Mat_ConcreteVault", (0.56, 0.58, 0.61, 1.0), metallic=0.04, roughness=0.86),
        "TitaniumDark": make_pbr_material("Mat_TitaniumDark", (0.46, 0.51, 0.57, 1.0), metallic=0.86, roughness=0.30),
        "ForgedBrass": make_pbr_material("Mat_ForgedBrass", (0.92, 0.73, 0.42, 1.0), metallic=0.94, roughness=0.21),
        "CopperCoil": make_pbr_material("Mat_CopperCoil", (0.95, 0.50, 0.22, 1.0), metallic=0.96, roughness=0.20, emissive=(0.55, 0.16, 0.03), emissive_strength=0.8),
        "CryoSteel": make_pbr_material("Mat_CryoSteel", (0.76, 0.81, 0.86, 1.0), metallic=0.80, roughness=0.32),
        "YellowCrane": make_pbr_material("Mat_YellowCrane", (0.88, 0.64, 0.16, 1.0), metallic=0.24, roughness=0.42),
        "MirrorChrome": make_pbr_material("Mat_MirrorChrome", (0.94, 0.96, 0.99, 1.0), metallic=0.99, roughness=0.05),
        "GlazedCeramic": make_pbr_material("Mat_GlazedCeramic", (0.92, 0.89, 0.83, 1.0), metallic=0.04, roughness=0.24),
        "DarkUpholstery": make_pbr_material("Mat_DarkUpholstery", (0.14, 0.16, 0.19, 1.0), metallic=0.08, roughness=0.68),
        "WaveguideAmber": make_pbr_material("Mat_WaveguideAmber", (1.0, 0.56, 0.14, 1.0), metallic=0.2, roughness=0.2, emissive=(1.0, 0.50, 0.10), emissive_strength=5.0),
        "WaveguideCyan": make_pbr_material("Mat_WaveguideCyan", (0.18, 0.86, 1.0, 1.0), metallic=0.2, roughness=0.2, emissive=(0.14, 0.82, 1.0), emissive_strength=5.5),
        "MoltenSlag": make_pbr_material("Mat_MoltenSlag", (1.0, 0.46, 0.06, 1.0), metallic=0.05, roughness=0.22, emissive=(1.0, 0.42, 0.05), emissive_strength=8.0),
        "TelemetryScreen": make_pbr_material("Mat_TelemetryScreen", (0.06, 0.14, 0.18, 1.0), metallic=0.1, roughness=0.12, emissive=(0.38, 0.95, 0.98), emissive_strength=3.2),
        "LaserBeamCyan": make_pbr_material("Mat_LaserBeamCyan", (0.72, 0.98, 1.0, 1.0), metallic=0.0, roughness=0.08, emissive=(0.45, 0.94, 1.0), emissive_strength=4.8),
        "WarmLampBulb": make_pbr_material("Mat_WarmLampBulb", (1.0, 0.92, 0.78, 1.0), metallic=0.0, roughness=0.2, emissive=(1.0, 0.88, 0.70), emissive_strength=4.5),
        "SkylightGlow": make_pbr_material("Mat_SkylightGlow", (0.86, 0.94, 1.0, 1.0), metallic=0.0, roughness=0.35, emissive=(0.76, 0.88, 1.0), emissive_strength=1.8),
        "QuantumCore": make_pbr_material("Mat_QuantumCore", (0.82, 0.98, 1.0, 1.0), metallic=0.65, roughness=0.06, emissive=(0.60, 0.96, 1.0), emissive_strength=9.5),
    }


def finalize_mesh_object(name, bm, mat, parent=None, uv_scale=1.0, smooth=True, bevel_width=0.0, preserve_uv=False):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bevel_width > 0.0 and len(bm.edges) > 0:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bevel_width,
            segments=2,
            profile=0.5,
            affect='EDGES',
            clamp_overlap=True,
        )
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    uv_layer = bm.loops.layers.uv.verify()
    if not preserve_uv:
        for face in bm.faces:
            n = face.normal
            ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
            for loop in face.loops:
                co = loop.vert.co
                if az >= ax and az >= ay:
                    u, v = co.x * uv_scale, co.y * uv_scale
                elif ax >= ay and ax >= az:
                    u, v = co.y * uv_scale, co.z * uv_scale
                else:
                    u, v = co.x * uv_scale, co.z * uv_scale
                loop[uv_layer].uv = (u * 0.5 + 0.5, v * 0.5 + 0.5)

    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.to_mesh(mesh)
    bm.free()

    for poly in mesh.polygons:
        poly.use_smooth = smooth
    if smooth:
        mesh.use_auto_smooth = True
        mesh.auto_smooth_angle = math.radians(44.0)
    mesh.calc_normals_split()
    mesh.materials.append(mat)

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def make_empty(name, location=(0.0, 0.0, 0.0), parent=None):
    obj = bpy.data.objects.new(name, None)
    obj.location = location
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def add_polygonal_ring(bm, r_in, r_out, z0, z1, segs=8, rot_offset=0.0):
    vt_i, vt_o, vb_i, vb_o = [], [], [], []
    for i in range(segs):
        a = (i / segs) * math.tau + rot_offset
        ca, sa = math.cos(a), math.sin(a)
        vt_i.append(bm.verts.new((ca * r_in, sa * r_in, z1)))
        vt_o.append(bm.verts.new((ca * r_out, sa * r_out, z1)))
        vb_i.append(bm.verts.new((ca * r_in, sa * r_in, z0)))
        vb_o.append(bm.verts.new((ca * r_out, sa * r_out, z0)))
    for i in range(segs):
        j = (i + 1) % segs
        bm.faces.new((vt_i[i], vt_o[i], vt_o[j], vt_i[j]))
        bm.faces.new((vb_i[j], vb_o[j], vb_o[i], vb_i[i]))
        bm.faces.new((vt_i[i], vt_i[j], vb_i[j], vb_i[i]))
        bm.faces.new((vb_o[i], vb_o[j], vt_o[j], vt_o[i]))


def add_continuous_arch_rib_span(bm, ry, ang_start, ang_end, vault_base_z, vault_rise_z, span_x=11.22, half_y=0.25, half_rad=0.27, steps=28):
    """Sweeps a monolithic continuous curved rectangular concrete arch beam from ang_start to ang_end."""
    if ang_end - ang_start <= 1e-3:
        return
    rings = []
    y_vec = Vector((0.0, 1.0, 0.0))
    for i in range(steps + 1):
        t = i / float(steps)
        ang = ang_start + (ang_end - ang_start) * t
        cx = math.sin(ang) * span_x
        cz = vault_base_z + math.cos(ang) * vault_rise_z
        center = Vector((cx, ry, cz))
        # Normal to ellipse (span_x * sin(ang), vault_rise_z * cos(ang))
        nx = math.sin(ang) / max(span_x, 1e-4)
        nz = math.cos(ang) / max(vault_rise_z, 1e-4)
        rad_vec = Vector((nx, 0.0, nz)).normalized()
        v0 = bm.verts.new(center - y_vec * half_y - rad_vec * half_rad)
        v1 = bm.verts.new(center + y_vec * half_y - rad_vec * half_rad)
        v2 = bm.verts.new(center + y_vec * half_y + rad_vec * half_rad)
        v3 = bm.verts.new(center - y_vec * half_y + rad_vec * half_rad)
        rings.append((v0, v1, v2, v3))

    for i in range(steps):
        a0, a1, a2, a3 = rings[i]
        b0, b1, b2, b3 = rings[i + 1]
        bm.faces.new((a0, b0, b1, a1))  # Inner intrados soffit
        bm.faces.new((a1, b1, b2, a2))  # +Y side face
        bm.faces.new((a2, b2, b3, a3))  # Outer extrados back
        bm.faces.new((a3, b3, b0, a0))  # -Y side face

    s0, s1, s2, s3 = rings[0]
    bm.faces.new((s0, s1, s2, s3))
    e0, e1, e2, e3 = rings[-1]
    bm.faces.new((e3, e2, e1, e0))


def add_swept_concrete_arch_rib(bm, ry, vault_base_z, vault_rise_z, oculus_y, oculus_r):
    max_ang = math.pi * 0.435
    dy = abs(ry - oculus_y)
    cut_r = oculus_r + 0.14
    if dy < cut_r:
        x_cut = math.sqrt(max(0.0, cut_r * cut_r - dy * dy))
        ang_cut = math.asin(min(0.98, x_cut / 11.22))
        add_continuous_arch_rib_span(bm, ry, -max_ang, -ang_cut, vault_base_z, vault_rise_z, steps=20)
        add_continuous_arch_rib_span(bm, ry, ang_cut, max_ang, vault_base_z, vault_rise_z, steps=20)
    else:
        add_continuous_arch_rib_span(bm, ry, -max_ang, max_ang, vault_base_z, vault_rise_z, steps=40)


def add_gear_ring_bmesh(bm, radius, tube_w, thickness, teeth=24, tooth_h=0.08, segs=96):
    inner_r = radius - tube_w * 0.5
    outer_r = radius + tube_w * 0.5
    half_t = thickness * 0.5
    vt_in, vt_out, vb_in, vb_out = [], [], [], []
    for i in range(segs):
        ang = (i / segs) * math.tau
        ca, sa = math.cos(ang), math.sin(ang)
        wave = math.cos(ang * teeth)
        r_out = outer_r + (tooth_h if wave > 0.32 else (tooth_h * 0.45 if wave > 0.0 else 0.0))
        vt_in.append(bm.verts.new((ca * inner_r, sa * inner_r, half_t)))
        vt_out.append(bm.verts.new((ca * r_out, sa * r_out, half_t)))
        vb_in.append(bm.verts.new((ca * inner_r, sa * inner_r, -half_t)))
        vb_out.append(bm.verts.new((ca * r_out, sa * r_out, -half_t)))
    for i in range(segs):
        j = (i + 1) % segs
        bm.faces.new((vt_in[i], vt_out[i], vt_out[j], vt_in[j]))
        bm.faces.new((vb_in[j], vb_out[j], vb_out[i], vb_in[i]))
        bm.faces.new((vb_out[i], vb_out[j], vt_out[j], vt_out[i]))
        bm.faces.new((vt_in[i], vt_in[j], vb_in[j], vb_in[i]))


def eval_catmull_rom_chain(ctrl_pts, subdivisions=5):
    """Subdivides a control polyline into a smooth organic industrial hose spline."""
    pts = [Vector(p) for p in ctrl_pts]
    if len(pts) < 3:
        return pts
    padded = [pts[0]] + pts + [pts[-1]]
    out = []
    for i in range(len(pts) - 1):
        p0, p1, p2, p3 = padded[i], padded[i + 1], padded[i + 2], padded[i + 3]
        steps = subdivisions if i < len(pts) - 2 else subdivisions + 1
        for s in range(steps):
            t = s / float(subdivisions)
            t2, t3 = t * t, t * t * t
            q = 0.5 * (
                (2.0 * p1)
                + (-p0 + p2) * t
                + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
                + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
            )
            out.append(q)
    return out


def add_tube_along_points(bm, points, radius=0.09, segs=12, u_repeat=1.0, v_repeat=8.0):
    uv_layer = bm.loops.layers.uv.verify()
    rings = []
    n_pts = len(points)
    prev_up = Vector((0.0, 0.0, 1.0))

    for idx, pt in enumerate(points):
        p = Vector(pt)
        if idx == 0:
            tangent = (Vector(points[1]) - p).normalized()
        elif idx == n_pts - 1:
            tangent = (p - Vector(points[-2])).normalized()
        else:
            tangent = (Vector(points[idx + 1]) - Vector(points[idx - 1])).normalized()

        helper = Vector((1.0, 0.0, 0.0)) if abs(tangent.dot(prev_up)) > 0.94 else prev_up
        side = tangent.cross(helper).normalized()
        up = side.cross(tangent).normalized()
        prev_up = up

        ring = []
        for s in range(segs):
            ang = (s / segs) * math.tau
            offset = (side * math.cos(ang) + up * math.sin(ang)) * radius
            ring.append(bm.verts.new(p + offset))
        rings.append(ring)

    for i in range(n_pts - 1):
        v0 = (i / max(1, n_pts - 1)) * v_repeat
        v1 = ((i + 1) / max(1, n_pts - 1)) * v_repeat
        for s in range(segs):
            sn = (s + 1) % segs
            u0 = (s / segs) * u_repeat
            u1 = ((s + 1) / segs) * u_repeat
            f = bm.faces.new((rings[i][s], rings[i][sn], rings[i + 1][sn], rings[i + 1][s]))
            for loop, uv_val in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
                loop[uv_layer].uv = uv_val


def create_oriented_quad_screen(name, center, right_vec, up_vec, width, height, quadrant_idx, mat, parent):
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.verify()
    c = Vector(center)
    r = Vector(right_vec).normalized() * (width * 0.5)
    u = Vector(up_vec).normalized() * (height * 0.5)

    v_bl = bm.verts.new(c - r - u)
    v_br = bm.verts.new(c + r - u)
    v_tr = bm.verts.new(c + r + u)
    v_tl = bm.verts.new(c - r + u)
    face = bm.faces.new((v_bl, v_br, v_tr, v_tl))

    qx = quadrant_idx % 2
    qy = (quadrant_idx // 2) % 2
    u0, u1 = qx * 0.5 + 0.025, (qx + 1) * 0.5 - 0.025
    v0, v1 = qy * 0.5 + 0.025, (qy + 1) * 0.5 - 0.025
    for loop, uv in zip(face.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
        loop[uv_layer].uv = uv

    return finalize_mesh_object(name, bm, mat, parent=parent, smooth=False, preserve_uv=True)


def export_glb(filepath):
    mesh_count = sum(1 for o in bpy.context.collection.objects if o.type == 'MESH')
    tri_count = sum(len(o.data.polygons) for o in bpy.context.collection.objects if o.type == 'MESH')
    bpy.ops.export_scene.gltf(
        filepath=filepath,
        export_format='GLB',
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_texcoords=True,
        export_materials='EXPORT',
        export_cameras=False,
        export_lights=False,
    )
    print(f"[BLENDER] Exported {os.path.basename(filepath):26s} | {mesh_count:3d} meshes | {tri_count:6d} tris | {os.path.getsize(filepath)/1024:7.1f} KB")
    return mesh_count, tri_count


# ==============================================================================
# 1. FOUNDRY CHAMBER ARCHITECTURE, SUNKEN PIT, CRANE, FORGE & SKYLIGHT OCULUS
# ==============================================================================
def build_foundry_chamber():
    reset_scene()
    mats = get_materials()
    root = make_empty("FoundryChamberRoot")
    oct_rot = math.pi / 8.0

    # A. Wet Polished Basalt Main Floor with Central Octagonal Pit Opening (r_in = 3.35m, r_out = 19.5m)
    bm_floor = bmesh.new()
    add_polygonal_ring(bm_floor, 3.35, 19.5, -0.24, 0.0, segs=8, rot_offset=oct_rot)
    finalize_mesh_object("BasaltInspectionFloor", bm_floor, mats["BasaltFloor"], parent=root, uv_scale=0.44, smooth=False, bevel_width=0.012)

    # B. 5-Tier Stepped Octagonal Subterranean Reactor Pit (z = 0.0 down to -2.75m)
    pit_tiers = [
        (2.98, 3.40, -0.52, -0.02),
        (2.62, 3.02, -1.04, -0.50),
        (2.28, 2.66, -1.58, -1.02),
        (1.94, 2.32, -2.14, -1.56),
        (1.62, 1.98, -2.72, -2.12),
    ]
    for idx, (ri, ro, z0, z1) in enumerate(pit_tiers, start=1):
        bm_step = bmesh.new()
        add_polygonal_ring(bm_step, ri, ro, z0, z1, segs=8, rot_offset=oct_rot)
        finalize_mesh_object(f"ReactorPitStep_{idx:02d}", bm_step, mats["ConcreteVault"], parent=root, uv_scale=0.55, smooth=False, bevel_width=0.018)

    bm_abyss = bmesh.new()
    bmesh.ops.create_cone(bm_abyss, cap_ends=True, cap_tris=False, segments=8, radius1=1.75, radius2=1.75, depth=0.18,
                          matrix=Matrix.Translation((0, 0, -2.80)) @ Matrix.Rotation(oct_rot, 4, 'Z'))
    finalize_mesh_object("ReactorPitAbyssFloor", bm_abyss, mats["TitaniumDark"], parent=root, uv_scale=0.7, smooth=False)

    bm_pit_glow = bmesh.new()
    add_polygonal_ring(bm_pit_glow, 0.45, 1.52, -2.70, -2.62, segs=16, rot_offset=0.0)
    finalize_mesh_object("ReactorPitCherenkovCoreRing", bm_pit_glow, mats["WaveguideCyan"], parent=root, uv_scale=1.0, smooth=True)

    bm_pit_collar = bmesh.new()
    add_polygonal_ring(bm_pit_collar, 3.30, 3.56, -0.02, 0.038, segs=8, rot_offset=oct_rot)
    finalize_mesh_object("ReactorPitOctagonalBrassCollar", bm_pit_collar, mats["ForgedBrass"], parent=root, uv_scale=0.9, smooth=False, bevel_width=0.008)

    # C. 16 Double-Track Golden Brass Floor Inlay Channels
    for side_idx, sx in enumerate((-0.46, -0.28, 0.28, 0.46), start=1):
        bm_ch = bmesh.new()
        bmesh.ops.create_cube(bm_ch, size=1.0, matrix=Matrix.Translation((sx, -9.2, 0.009)) @ Matrix.Diagonal((0.068, 11.8, 0.018, 1.0)))
        finalize_mesh_object(f"BrassFloorChannel_Aisle_{side_idx:02d}", bm_ch, mats["ForgedBrass"], parent=root, uv_scale=1.1, smooth=False)

    track_angles = [-52, -26, -8, 18, 42, 90, 138, 162, 188, 206, 232, -90]
    for idx, deg in enumerate(track_angles, start=1):
        rad = math.radians(deg)
        rot = Matrix.Rotation(rad, 4, 'Z')
        bm_tr = bmesh.new()
        for off_y in (-0.09, 0.09):
            bmesh.ops.create_cube(
                bm_tr, size=1.0,
                matrix=rot @ Matrix.Translation((6.45, off_y, 0.008)) @ Matrix.Diagonal((5.8, 0.058, 0.016, 1.0))
            )
        finalize_mesh_object(f"BrassFloorChannel_Radial_{idx:02d}", bm_tr, mats["ForgedBrass"], parent=root, uv_scale=1.1, smooth=False)

    # D. Concrete Structural Piers, Walls & Monolithic Barrel-Vault Ceiling (Vault Crown z = 10.27m, Oculus at y = -4.35!)
    vault_base_z = 6.72
    vault_rise_z = 3.55
    oculus_y = -4.35
    oculus_r = 2.85

    pier_ys = [-14.2, -10.2, -6.2, -2.2, 1.8, 5.6, 9.4]
    for side_tag, sx in [("L", -10.55), ("R", 10.55)]:
        for p_idx, py in enumerate(pier_ys, start=1):
            bm_pier = bmesh.new()
            bmesh.ops.create_cube(bm_pier, size=1.0, matrix=Matrix.Translation((sx, py, 3.85)) @ Matrix.Diagonal((1.25, 0.92, 7.7, 1.0)))
            corbel_x = sx + (-0.58 if sx > 0 else 0.58)
            bmesh.ops.create_cube(bm_pier, size=1.0, matrix=Matrix.Translation((corbel_x, py, 6.28)) @ Matrix.Diagonal((0.85, 0.86, 0.64, 1.0)))
            finalize_mesh_object(f"ConcreteStructuralPier_{side_tag}{p_idx}", bm_pier, mats["ConcreteVault"], parent=root, uv_scale=0.34, smooth=False, bevel_width=0.022)

    for w_name, wx, wy, wz, dx, dy, dz in [
        ("ConcreteRearHallWall", 0.0, 10.55, 5.1, 23.2, 0.65, 10.6),
        ("ConcreteLeftOuterWall", -11.45, -2.2, 4.3, 0.55, 26.8, 8.8),
        ("ConcreteRightOuterWall", 11.45, -2.2, 4.3, 0.55, 26.8, 8.8),
    ]:
        bm_w = bmesh.new()
        bmesh.ops.create_cube(bm_w, size=1.0, matrix=Matrix.Translation((wx, wy, wz)) @ Matrix.Diagonal((dx, dy, dz, 1.0)))
        finalize_mesh_object(w_name, bm_w, mats["ConcreteVault"], parent=root, uv_scale=0.28, smooth=False)

    # Monolithic continuous curved concrete arch ribs (no disconnected blocks!)
    rib_ys = [-14.0, -10.8, -7.6, -4.35, -1.1, 2.2, 5.8, 9.4, 10.1]
    for r_idx, ry in enumerate(rib_ys, start=1):
        bm_rib = bmesh.new()
        add_swept_concrete_arch_rib(bm_rib, ry, vault_base_z, vault_rise_z, oculus_y, oculus_r)
        finalize_mesh_object(f"ConcreteBarrelVaultRib_{r_idx:02d}", bm_rib, mats["ConcreteVault"], parent=root, uv_scale=0.32, smooth=True)

    bm_shell = bmesh.new()
    shell_x_segs, shell_y_segs = 28, 26
    for ix in range(shell_x_segs):
        t0, t1 = ix / shell_x_segs, (ix + 1) / shell_x_segs
        a0, a1 = (t0 - 0.5) * math.pi * 0.88, (t1 - 0.5) * math.pi * 0.88
        x0, z0 = math.sin(a0) * 11.45, (vault_base_z + 0.12) + math.cos(a0) * (vault_rise_z + 0.10)
        x1, z1 = math.sin(a1) * 11.45, (vault_base_z + 0.12) + math.cos(a1) * (vault_rise_z + 0.10)
        for iy in range(shell_y_segs):
            y0 = -15.2 + (iy / shell_y_segs) * 26.0
            y1 = -15.2 + ((iy + 1) / shell_y_segs) * 26.0
            cx, cy = 0.5 * (x0 + x1), 0.5 * (y0 + y1)
            if math.hypot(cx, cy - oculus_y) < oculus_r - 0.05:
                continue
            v0 = bm_shell.verts.new((x0, y0, z0))
            v1 = bm_shell.verts.new((x1, y0, z1))
            v2 = bm_shell.verts.new((x1, y1, z1))
            v3 = bm_shell.verts.new((x0, y1, z0))
            bm_shell.faces.new((v0, v3, v2, v1))
    finalize_mesh_object("ConcreteBarrelVaultCeiling", bm_shell, mats["ConcreteVault"], parent=root, uv_scale=0.26, smooth=True)

    for p_idx, ang_deg in enumerate([-56, -34, -18, 18, 34, 56], start=1):
        ang = math.radians(ang_deg)
        px = math.sin(ang) * 11.20
        pz = vault_base_z + math.cos(ang) * vault_rise_z
        bm_pur = bmesh.new()
        if abs(px) < oculus_r + 0.15:
            bmesh.ops.create_cube(bm_pur, size=1.0, matrix=Matrix.Translation((px, -11.2, pz)) @ Matrix.Rotation(ang, 4, 'Y') @ Matrix.Diagonal((0.32, 7.8, 0.36, 1.0)))
            bmesh.ops.create_cube(bm_pur, size=1.0, matrix=Matrix.Translation((px, 4.5, pz)) @ Matrix.Rotation(ang, 4, 'Y') @ Matrix.Diagonal((0.32, 11.6, 0.36, 1.0)))
        else:
            bmesh.ops.create_cube(bm_pur, size=1.0, matrix=Matrix.Translation((px, -2.2, pz)) @ Matrix.Rotation(ang, 4, 'Y') @ Matrix.Diagonal((0.32, 25.6, 0.36, 1.0)))
        finalize_mesh_object(f"VaultLongitudinalPurlin_{p_idx:02d}", bm_pur, mats["ConcreteVault"], parent=root, uv_scale=0.35, smooth=False)

    # E. Circular Skylight Oculus Compression Ring, Spider-Web Mullions, Diffuser & Overhead Truss Bridge
    bm_oc_ring = bmesh.new()
    add_polygonal_ring(bm_oc_ring, oculus_r - 0.08, oculus_r + 0.52, 9.78, 10.62, segs=36)
    for v in bm_oc_ring.verts:
        v.co.y += oculus_y
    finalize_mesh_object("SkylightOculusConcreteRing", bm_oc_ring, mats["ConcreteVault"], parent=root, uv_scale=0.4, smooth=True, bevel_width=0.02)

    bm_mullions = bmesh.new()
    add_polygonal_ring(bm_mullions, 1.38, 1.48, 10.34, 10.46, segs=24)
    add_polygonal_ring(bm_mullions, oculus_r - 0.14, oculus_r - 0.02, 10.30, 10.48, segs=32)
    for v in bm_mullions.verts:
        v.co.y += oculus_y
    for k in range(8):
        a = (k / 8.0) * math.pi
        bmesh.ops.create_cube(bm_mullions, size=1.0, matrix=Matrix.Translation((0, oculus_y, 10.38)) @ Matrix.Rotation(a, 4, 'Z') @ Matrix.Diagonal((oculus_r * 2.0, 0.075, 0.09, 1.0)))
    finalize_mesh_object("SkylightMullionSpiderGrid", bm_mullions, mats["TitaniumDark"], parent=root, uv_scale=0.8, smooth=False)

    bm_sky_glass = bmesh.new()
    bmesh.ops.create_cone(bm_sky_glass, cap_ends=True, cap_tris=False, segments=32, radius1=oculus_r + 0.05, radius2=oculus_r + 0.05, depth=0.06,
                          matrix=Matrix.Translation((0, oculus_y, 10.56)))
    finalize_mesh_object("SkylightDaylightDiffuser", bm_sky_glass, mats["SkylightGlow"], parent=root, uv_scale=0.5, smooth=True)

    bm_oc_truss = bmesh.new()
    for sx in (-0.46, 0.46):
        bmesh.ops.create_cube(bm_oc_truss, size=1.0, matrix=Matrix.Translation((sx, -2.2, 9.38)) @ Matrix.Diagonal((0.09, 24.4, 0.11, 1.0)))
        bmesh.ops.create_cube(bm_oc_truss, size=1.0, matrix=Matrix.Translation((sx, -2.2, 9.78)) @ Matrix.Diagonal((0.07, 24.4, 0.08, 1.0)))
    for iy in range(-13, 11):
        yc = iy * 1.02
        bmesh.ops.create_cube(bm_oc_truss, size=1.0, matrix=Matrix.Translation((0.0, yc, 9.38)) @ Matrix.Diagonal((0.92, 0.08, 0.06, 1.0)))
        for sx in (-0.46, 0.46):
            bmesh.ops.create_cube(bm_oc_truss, size=1.0, matrix=Matrix.Translation((sx, yc + 0.5, 9.58)) @ Matrix.Rotation(0.65, 4, 'X') @ Matrix.Diagonal((0.05, 0.58, 0.05, 1.0)))
    finalize_mesh_object("OculusOverheadTrussBridge", bm_oc_truss, mats["TitaniumDark"], parent=root, uv_scale=0.8, smooth=False)

    # F. Overhead Yellow Box-Girder Bridge Gantry Crane (z = 6.82m, spanning x = -9.9 .. +9.9)
    for side_tag, sx in [("Left", -9.85), ("Right", 9.85)]:
        bm_rail = bmesh.new()
        bmesh.ops.create_cube(bm_rail, size=1.0, matrix=Matrix.Translation((sx, -2.2, 6.62)) @ Matrix.Diagonal((0.36, 25.4, 0.28, 1.0)))
        finalize_mesh_object(f"CraneRunwaySteelBeam_{side_tag}", bm_rail, mats["TitaniumDark"], parent=root, uv_scale=0.7, smooth=False)

        bm_truck = bmesh.new()
        bmesh.ops.create_cube(bm_truck, size=1.0, matrix=Matrix.Translation((sx, 0.0, 6.94)) @ Matrix.Diagonal((0.52, 2.25, 0.42, 1.0)))
        finalize_mesh_object(f"CraneYellowEndTruck_{side_tag}", bm_truck, mats["YellowCrane"], parent=root, uv_scale=0.85, smooth=False, bevel_width=0.012)

    for g_tag, gy in [("Front", -0.60), ("Rear", 0.60)]:
        bm_girder = bmesh.new()
        bmesh.ops.create_cube(bm_girder, size=1.0, matrix=Matrix.Translation((0.0, gy, 7.22)) @ Matrix.Diagonal((19.6, 0.26, 0.22, 1.0)))
        bmesh.ops.create_cube(bm_girder, size=1.0, matrix=Matrix.Translation((0.0, gy, 6.72)) @ Matrix.Diagonal((19.6, 0.24, 0.18, 1.0)))
        for ix in range(-9, 10):
            xc = ix * 1.02
            bmesh.ops.create_cube(bm_girder, size=1.0, matrix=Matrix.Translation((xc, gy, 6.97)) @ Matrix.Diagonal((0.12, 0.20, 0.46, 1.0)))
            if ix < 9:
                bmesh.ops.create_cube(bm_girder, size=1.0, matrix=Matrix.Translation((xc + 0.51, gy, 6.97)) @ Matrix.Rotation(0.75 if ix % 2 == 0 else -0.75, 4, 'Y') @ Matrix.Diagonal((0.08, 0.16, 0.66, 1.0)))
        finalize_mesh_object(f"CraneYellowBridgeGirder_{g_tag}", bm_girder, mats["YellowCrane"], parent=root, uv_scale=0.75, smooth=False, bevel_width=0.008)

    bm_trolley = bmesh.new()
    bmesh.ops.create_cube(bm_trolley, size=1.0, matrix=Matrix.Translation((0.0, 0.0, 7.00)) @ Matrix.Diagonal((2.15, 1.65, 0.54, 1.0)))
    bmesh.ops.create_cone(bm_trolley, cap_ends=True, cap_tris=False, segments=24, radius1=0.66, radius2=0.54, depth=0.42, matrix=Matrix.Translation((0.0, 0.0, 6.54)))
    finalize_mesh_object("CraneCenterSuspensionTrolley", bm_trolley, mats["YellowCrane"], parent=root, uv_scale=0.9, smooth=True, bevel_width=0.012)

    bm_aux = bmesh.new()
    bmesh.ops.create_cube(bm_aux, size=1.0, matrix=Matrix.Translation((4.45, -0.15, 6.58)) @ Matrix.Diagonal((1.05, 0.95, 0.46, 1.0)))
    finalize_mesh_object("CraneAuxHoistWinch", bm_aux, mats["TitaniumDark"], parent=root, uv_scale=0.9, smooth=False, bevel_width=0.01)

    for h_tag, hx, hy, hz_top, hz_bot in [
        ("Left", -7.35, -6.25, 7.85, 5.15),
        ("Right", 4.45, -0.15, 6.40, 4.45),
    ]:
        bm_pul = bmesh.new()
        bmesh.ops.create_cone(bm_pul, cap_ends=True, cap_tris=False, segments=16, radius1=0.24, radius2=0.24, depth=0.18,
                              matrix=Matrix.Translation((hx, hy, hz_top)) @ Matrix.Rotation(math.pi * 0.5, 4, 'X'))
        finalize_mesh_object(f"ChainHoistPulley_{h_tag}", bm_pul, mats["YellowCrane"], parent=root, uv_scale=1.2, smooth=True)

        bm_ch_links = bmesh.new()
        chain_len = hz_top - hz_bot
        for c_off in (-0.075, 0.075):
            bmesh.ops.create_cone(bm_ch_links, cap_ends=True, cap_tris=False, segments=8, radius1=0.024, radius2=0.024, depth=chain_len,
                                  matrix=Matrix.Translation((hx + c_off, hy, (hz_top + hz_bot) * 0.5)))
        finalize_mesh_object(f"ChainHoistSteelChains_{h_tag}", bm_ch_links, mats["TitaniumDark"], parent=root, uv_scale=1.5, smooth=True)

        bm_hook = bmesh.new()
        bmesh.ops.create_cube(bm_hook, size=1.0, matrix=Matrix.Translation((hx, hy, hz_bot)) @ Matrix.Diagonal((0.26, 0.18, 0.30, 1.0)))
        bmesh.ops.create_cone(bm_hook, cap_ends=True, cap_tris=False, segments=12, radius1=0.12, radius2=0.04, depth=0.26,
                              matrix=Matrix.Translation((hx, hy, hz_bot - 0.26)))
        finalize_mesh_object(f"ChainHoistYellowHook_{h_tag}", bm_hook, mats["YellowCrane"], parent=root, uv_scale=1.4, smooth=True, bevel_width=0.008)

    # G. Mezzanine Steel Catwalks (z = 4.25m), Yellow Tubular Safety Handrails & Wall Breaker Cabinets
    catwalk_defs = [
        ("Left", -9.25, -2.2, 2.35, 25.4),
        ("Right", 9.25, -2.2, 2.35, 25.4),
        ("Rear", 0.0, 9.25, 16.2, 1.95),
    ]
    for cw_tag, cx, cy, dx, dy in catwalk_defs:
        bm_cw = bmesh.new()
        bmesh.ops.create_cube(bm_cw, size=1.0, matrix=Matrix.Translation((cx, cy, 4.22)) @ Matrix.Diagonal((dx, dy, 0.18, 1.0)))
        finalize_mesh_object(f"MezzanineSteelDeck_{cw_tag}", bm_cw, mats["TitaniumDark"], parent=root, uv_scale=0.6, smooth=False, bevel_width=0.01)

    for side_tag, rx in [("Left", -8.12), ("Right", 8.12)]:
        bm_hr = bmesh.new()
        for rz, thick in [(5.22, 0.048), (4.78, 0.036), (4.38, 0.08)]:
            bmesh.ops.create_cube(bm_hr, size=1.0, matrix=Matrix.Translation((rx, -2.2, rz)) @ Matrix.Diagonal((0.048, 25.2, thick, 1.0)))
        for ip in range(21):
            py = -14.2 + ip * 1.22
            bmesh.ops.create_cube(bm_hr, size=1.0, matrix=Matrix.Translation((rx, py, 4.78)) @ Matrix.Diagonal((0.052, 0.052, 0.96, 1.0)))
        finalize_mesh_object(f"YellowCatwalkRailing_{side_tag}", bm_hr, mats["YellowCrane"], parent=root, uv_scale=0.9, smooth=False)

    bm_hr_rear = bmesh.new()
    for rz, thick in [(5.22, 0.048), (4.78, 0.036), (4.38, 0.08)]:
        bmesh.ops.create_cube(bm_hr_rear, size=1.0, matrix=Matrix.Translation((0.0, 8.28, rz)) @ Matrix.Diagonal((16.2, 0.048, thick, 1.0)))
    for ip in range(13):
        px = -7.8 + ip * 1.3
        bmesh.ops.create_cube(bm_hr_rear, size=1.0, matrix=Matrix.Translation((px, 8.28, 4.78)) @ Matrix.Diagonal((0.052, 0.052, 0.96, 1.0)))
    finalize_mesh_object("YellowCatwalkRailing_Rear", bm_hr_rear, mats["YellowCrane"], parent=root, uv_scale=0.9, smooth=False)

    cab_positions = [
        (-10.85, -11.2), (-10.85, -7.6), (-10.85, -3.8), (-10.85, 0.0), (-10.85, 4.0), (-10.85, 7.4),
        (10.85, -11.2), (10.85, -7.6), (10.85, -3.8), (10.85, 0.0), (10.85, 4.0), (10.85, 7.4),
    ]
    for idx, (bx, by) in enumerate(cab_positions, start=1):
        bm_cab = bmesh.new()
        bmesh.ops.create_cube(bm_cab, size=1.0, matrix=Matrix.Translation((bx, by, 5.42)) @ Matrix.Diagonal((0.45, 1.25, 1.42, 1.0)))
        finalize_mesh_object(f"MezzanineBreakerCabinet_{idx:02d}", bm_cab, mats["TitaniumDark"], parent=root, uv_scale=1.1, smooth=False, bevel_width=0.01)

    # H. Left Wall Molten Forge Blast-Furnace Alcove
    fy = 1.05
    bm_fhood = bmesh.new()
    bmesh.ops.create_cube(bm_fhood, size=1.0, matrix=Matrix.Translation((-9.45, fy, 3.55)) @ Matrix.Diagonal((1.95, 3.25, 0.62, 1.0)))
    bmesh.ops.create_cube(bm_fhood, size=1.0, matrix=Matrix.Translation((-9.75, fy - 1.55, 1.98)) @ Matrix.Diagonal((1.55, 0.42, 3.5, 1.0)))
    bmesh.ops.create_cube(bm_fhood, size=1.0, matrix=Matrix.Translation((-9.75, fy + 1.55, 1.98)) @ Matrix.Diagonal((1.55, 0.42, 3.5, 1.0)))
    finalize_mesh_object("MoltenForgeBlastHood", bm_fhood, mats["TitaniumDark"], parent=root, uv_scale=0.65, smooth=False, bevel_width=0.018)

    bm_cruc = bmesh.new()
    bmesh.ops.create_cone(bm_cruc, cap_ends=True, cap_tris=False, segments=20, radius1=0.58, radius2=0.72, depth=1.15,
                          matrix=Matrix.Translation((-9.25, fy, 2.42)) @ Matrix.Rotation(0.45, 4, 'Y'))
    finalize_mesh_object("MoltenForgeCrucible", bm_cruc, mats["TitaniumDark"], parent=root, uv_scale=0.9, smooth=True)

    bm_vat = bmesh.new()
    bmesh.ops.create_cone(bm_vat, cap_ends=True, cap_tris=False, segments=20, radius1=0.92, radius2=1.06, depth=0.72,
                          matrix=Matrix.Translation((-8.75, fy, 0.36)))
    finalize_mesh_object("MoltenForgeSlagCauldron", bm_vat, mats["TitaniumDark"], parent=root, uv_scale=0.85, smooth=True)

    bm_molten = bmesh.new()
    add_tube_along_points(bm_molten, eval_catmull_rom_chain([
        (-9.02, fy, 2.22),
        (-8.82, fy, 1.62),
        (-8.75, fy, 0.95),
        (-8.75, fy, 0.62),
    ], subdivisions=4), radius=0.16, segs=12)
    bmesh.ops.create_cone(bm_molten, cap_ends=True, cap_tris=False, segments=20, radius1=0.90, radius2=0.90, depth=0.14,
                          matrix=Matrix.Translation((-8.75, fy, 0.68)))
    bmesh.ops.create_cube(bm_molten, size=1.0, matrix=Matrix.Translation((-10.35, fy, 1.98)) @ Matrix.Diagonal((0.24, 2.55, 2.65, 1.0)))
    finalize_mesh_object("WestForgeBouncePanels", bm_molten, mats["MoltenSlag"], parent=root, uv_scale=0.6, smooth=True)

    # I. Right Wall Cleanroom Diagnostic Alcove
    bm_cframe = bmesh.new()
    bmesh.ops.create_cube(bm_cframe, size=1.0, matrix=Matrix.Translation((9.45, fy, 3.48)) @ Matrix.Diagonal((1.75, 3.25, 0.45, 1.0)))
    bmesh.ops.create_cube(bm_cframe, size=1.0, matrix=Matrix.Translation((9.75, fy - 1.55, 1.80)) @ Matrix.Diagonal((1.45, 0.38, 3.4, 1.0)))
    bmesh.ops.create_cube(bm_cframe, size=1.0, matrix=Matrix.Translation((9.75, fy + 1.55, 1.80)) @ Matrix.Diagonal((1.45, 0.38, 3.4, 1.0)))
    finalize_mesh_object("CleanroomDiagnosticPortalFrame", bm_cframe, mats["TitaniumDark"], parent=root, uv_scale=0.75, smooth=False, bevel_width=0.015)

    create_oriented_quad_screen(
        "CleanroomTelemetryWallScreen",
        center=(10.25, fy, 2.00),
        right_vec=(0.0, 1.0, 0.0),
        up_vec=(0.0, 0.0, 1.0),
        width=2.45,
        height=1.80,
        quadrant_idx=3,
        mat=mats["TelemetryScreen"],
        parent=root,
    )

    bm_east_glow = bmesh.new()
    bmesh.ops.create_cube(bm_east_glow, size=1.0, matrix=Matrix.Translation((10.15, fy, 3.12)) @ Matrix.Diagonal((0.26, 2.65, 0.24, 1.0)))
    bmesh.ops.create_cube(bm_east_glow, size=1.0, matrix=Matrix.Translation((10.15, fy, 0.88)) @ Matrix.Diagonal((0.26, 2.65, 0.24, 1.0)))
    finalize_mesh_object("EastCherenkovBouncePanels", bm_east_glow, mats["WaveguideCyan"], parent=root, uv_scale=0.8, smooth=False)

    # J. 10 Hanging Industrial High-Bay Dome Pendant Lamps + 6 Under-Catwalk Linear Strip Lights
    lamp_coords = [
        (-5.6, -8.8, 7.95), (5.6, -8.8, 7.95),
        (-5.8, -4.4, 7.95), (5.8, -4.4, 7.95),
        (-5.8, 0.2, 7.95), (5.8, 0.2, 7.95),
        (-5.4, 4.8, 7.85), (5.4, 4.8, 7.85),
        (-3.3, -6.6, 8.85), (3.3, -6.6, 8.85),
    ]
    for idx, (lx, ly, lz) in enumerate(lamp_coords, start=1):
        bm_sh = bmesh.new()
        bmesh.ops.create_cone(bm_sh, cap_ends=True, cap_tris=False, segments=20, radius1=0.34, radius2=0.10, depth=0.30,
                              matrix=Matrix.Translation((lx, ly, lz)))
        bmesh.ops.create_cone(bm_sh, cap_ends=True, cap_tris=False, segments=8, radius1=0.02, radius2=0.02, depth=1.25,
                              matrix=Matrix.Translation((lx, ly, lz + 0.72)))
        finalize_mesh_object(f"HighBayPendantShade_{idx:02d}", bm_sh, mats["TitaniumDark"], parent=root, uv_scale=1.2, smooth=True)

        bm_bulb = bmesh.new()
        bmesh.ops.create_uvsphere(bm_bulb, u_segments=16, v_segments=12, radius=0.14, matrix=Matrix.Translation((lx, ly, lz - 0.11)))
        finalize_mesh_object(f"HighBayPendantBulb_{idx:02d}", bm_bulb, mats["WarmLampBulb"], parent=root, uv_scale=1.0, smooth=True)

    for idx, (sx, sy) in enumerate([(-9.3, -9.2), (-9.3, -5.2), (-9.3, 4.8), (9.3, -9.2), (9.3, -5.2), (9.3, 4.8)], start=1):
        bm_strip = bmesh.new()
        bmesh.ops.create_cube(bm_strip, size=1.0, matrix=Matrix.Translation((sx, sy, 4.08)) @ Matrix.Diagonal((0.18, 1.45, 0.06, 1.0)))
        finalize_mesh_object(f"UnderCatwalkLinearLight_{idx:02d}", bm_strip, mats["WarmLampBulb"], parent=root, uv_scale=1.0, smooth=False)

    return export_glb(os.path.join(OUT_DIR, "foundry_chamber.glb"))


# ==============================================================================
# 2. SUSPENDED MONUMENTAL 4-RING CHRONOS GYROSCOPE (chronos_gyroscope.glb)
# ==============================================================================
def build_chronos_gyroscope():
    reset_scene()
    mats = get_materials()
    root = make_empty("ChronosGyroscopeRoot", location=(0.0, 0.0, 0.0))

    stator_node = make_empty("StatorBase", location=(0.0, 0.0, 0.0), parent=root)

    bm_top_col = bmesh.new()
    for r1, r2, h, zc in [(0.60, 0.52, 0.30, 6.32), (0.42, 0.42, 0.34, 6.02), (0.56, 0.46, 0.24, 5.78)]:
        bmesh.ops.create_cone(bm_top_col, cap_ends=True, cap_tris=False, segments=24, radius1=r1, radius2=r2, depth=h, matrix=Matrix.Translation((0, 0, zc)))
    finalize_mesh_object("GyroTopSuspensionTurret", bm_top_col, mats["ForgedBrass"], parent=stator_node, uv_scale=1.1, smooth=True, bevel_width=0.008)

    bm_cradle = bmesh.new()
    add_gear_ring_bmesh(bm_cradle, 2.38, 0.25, 0.28, teeth=56, tooth_h=0.045, segs=128)
    bmesh.ops.rotate(bm_cradle, verts=bm_cradle.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi * 0.5, 3, 'X'))
    for v in bm_cradle.verts:
        v.co.z += CORE_Z
    finalize_mesh_object("StatorCradleTitanium", bm_cradle, mats["TitaniumDark"], parent=stator_node, uv_scale=1.0, smooth=True, bevel_width=0.008)

    bm_cradle_brass = bmesh.new()
    add_gear_ring_bmesh(bm_cradle_brass, 2.38, 0.13, 0.34, teeth=28, tooth_h=0.025, segs=112)
    bmesh.ops.rotate(bm_cradle_brass, verts=bm_cradle_brass.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi * 0.5, 3, 'X'))
    for v in bm_cradle_brass.verts:
        v.co.z += CORE_Z
    for side in (-1.0, 1.0):
        bmesh.ops.create_cone(bm_cradle_brass, cap_ends=True, cap_tris=False, segments=24, radius1=0.30, radius2=0.25, depth=0.46,
                              matrix=Matrix.Translation((side * 2.62, 0.0, CORE_Z)) @ Matrix.Rotation(side * math.pi * 0.5, 4, 'Y'))
    finalize_mesh_object("StatorInductionRing", bm_cradle_brass, mats["ForgedBrass"], parent=stator_node, uv_scale=1.2, smooth=True, bevel_width=0.006)

    bm_spike = bmesh.new()
    bmesh.ops.create_cone(bm_spike, cap_ends=True, cap_tris=False, segments=20, radius1=0.36, radius2=0.44, depth=0.24, matrix=Matrix.Translation((0, 0, 0.84)))
    bmesh.ops.create_cone(bm_spike, cap_ends=True, cap_tris=False, segments=20, radius1=0.024, radius2=0.25, depth=0.48, matrix=Matrix.Translation((0, 0, 0.50)))
    finalize_mesh_object("GyroBottomPlumbSpike", bm_spike, mats["ForgedBrass"], parent=stator_node, uv_scale=1.3, smooth=True)

    # Surgical needle-thin central pit plasma guide filament (wrapped by live jagged pit lightning arcs)
    bm_pit_beam = bmesh.new()
    bmesh.ops.create_cone(bm_pit_beam, cap_ends=True, cap_tris=False, segments=12, radius1=0.0085, radius2=0.0045, depth=2.96,
                          matrix=Matrix.Translation((0, 0, -1.22)))
    finalize_mesh_object("StatorEmitterCyan", bm_pit_beam, mats["LaserBeamCyan"], parent=stator_node, uv_scale=1.0, smooth=True)

    pivot_hub = make_empty("GyroPivotCenter", location=(0.0, 0.0, CORE_Z), parent=root)

    outer_gimbal = make_empty("OuterGimbal", location=(0.0, 0.0, 0.0), parent=pivot_hub)
    bm_outer = bmesh.new()
    add_gear_ring_bmesh(bm_outer, 1.98, 0.20, 0.23, teeth=48, tooth_h=0.042, segs=112)
    bmesh.ops.rotate(bm_outer, verts=bm_outer.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(68.0), 3, 'X'))
    finalize_mesh_object("OuterGimbalBrassRing", bm_outer, mats["ForgedBrass"], parent=outer_gimbal, uv_scale=1.15, smooth=True, bevel_width=0.007)

    bm_outer_ti = bmesh.new()
    for side in (-1.0, 1.0):
        bmesh.ops.create_cone(bm_outer_ti, cap_ends=True, cap_tris=False, segments=20, radius1=0.15, radius2=0.15, depth=0.40,
                              matrix=Matrix.Translation((side * 2.18, 0, 0)) @ Matrix.Rotation(math.pi * 0.5, 4, 'Y'))
    finalize_mesh_object("OuterGimbalTitaniumAxles", bm_outer_ti, mats["TitaniumDark"], parent=outer_gimbal, uv_scale=1.2, smooth=True)

    bm_outer_glow = bmesh.new()
    add_gear_ring_bmesh(bm_outer_glow, 1.86, 0.036, 0.24, teeth=24, tooth_h=0.005, segs=96)
    bmesh.ops.rotate(bm_outer_glow, verts=bm_outer_glow.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(68.0), 3, 'X'))
    finalize_mesh_object("OuterGimbalAmberGlow", bm_outer_glow, mats["WaveguideAmber"], parent=outer_gimbal, uv_scale=1.2, smooth=True)

    middle_gimbal = make_empty("MiddleGimbal", location=(0.0, 0.0, 0.0), parent=outer_gimbal)
    bm_mid = bmesh.new()
    add_gear_ring_bmesh(bm_mid, 1.58, 0.17, 0.20, teeth=40, tooth_h=0.038, segs=104)
    bmesh.ops.rotate(bm_mid, verts=bm_mid.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(52.0), 3, 'Y'))
    finalize_mesh_object("MiddleGimbalTitaniumRing", bm_mid, mats["TitaniumDark"], parent=middle_gimbal, uv_scale=1.25, smooth=True, bevel_width=0.006)

    for k in range(4):
        a = k * (math.pi * 0.5) + math.pi * 0.25
        bm_pod = bmesh.new()
        bmesh.ops.create_cone(
            bm_pod, cap_ends=True, cap_tris=False, segments=18, radius1=0.13, radius2=0.09, depth=0.32,
            matrix=Matrix.Rotation(math.radians(52.0), 4, 'Y') @ Matrix.Translation((math.cos(a) * 1.58, math.sin(a) * 1.58, 0.0))
        )
        finalize_mesh_object(f"MiddleGimbalBrassPod_{k+1:02d}", bm_pod, mats["ForgedBrass"], parent=middle_gimbal, uv_scale=1.5, smooth=True)

    bm_mid_glow = bmesh.new()
    add_gear_ring_bmesh(bm_mid_glow, 1.46, 0.034, 0.21, teeth=20, tooth_h=0.004, segs=96)
    bmesh.ops.rotate(bm_mid_glow, verts=bm_mid_glow.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(52.0), 3, 'Y'))
    finalize_mesh_object("MiddleGimbalCyanGlow", bm_mid_glow, mats["WaveguideCyan"], parent=middle_gimbal, uv_scale=1.4, smooth=True)

    inner_cage = make_empty("InnerCage", location=(0.0, 0.0, 0.0), parent=middle_gimbal)
    bm_in_a = bmesh.new()
    add_gear_ring_bmesh(bm_in_a, 1.18, 0.105, 0.125, teeth=28, tooth_h=0.022, segs=96)
    finalize_mesh_object("InnerAstrolabeChrome_A", bm_in_a, mats["MirrorChrome"], parent=inner_cage, uv_scale=1.5, smooth=True, bevel_width=0.004)

    bm_in_b = bmesh.new()
    add_gear_ring_bmesh(bm_in_b, 1.11, 0.088, 0.105, teeth=28, tooth_h=0.02, segs=96)
    bmesh.ops.rotate(bm_in_b, verts=bm_in_b.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi * 0.5, 3, 'X'))
    finalize_mesh_object("InnerAstrolabeChrome_B", bm_in_b, mats["MirrorChrome"], parent=inner_cage, uv_scale=1.5, smooth=True, bevel_width=0.004)

    bm_in_c = bmesh.new()
    add_gear_ring_bmesh(bm_in_c, 1.04, 0.072, 0.09, teeth=24, tooth_h=0.015, segs=88)
    bmesh.ops.rotate(bm_in_c, verts=bm_in_c.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi * 0.5, 3, 'Y'))
    finalize_mesh_object("InnerAstrolabeBrass_C", bm_in_c, mats["ForgedBrass"], parent=inner_cage, uv_scale=1.5, smooth=True)

    # Compact, intense plasma singularity (r = 0.34m) leaving wide air gap for branching lightning arcs
    core_node = make_empty("QuantumCoreNode", location=(0.0, 0.0, 0.0), parent=inner_cage)
    bm_core = bmesh.new()
    bmesh.ops.create_icosphere(bm_core, subdivisions=4, radius=0.34)
    finalize_mesh_object("CasimirQuantumCore", bm_core, mats["QuantumCore"], parent=core_node, uv_scale=1.0, smooth=True)

    return export_glb(os.path.join(OUT_DIR, "chronos_gyroscope.glb"))


# ==============================================================================
# 3. SIX ANGLED 3D-RIBBED COPPER-COIL CONTAINMENT PYLONS & LASER ARMS
# ==============================================================================
def build_containment_pylons():
    reset_scene()
    mats = get_materials()
    root = make_empty("ContainmentPylonsRoot")
    core_target = Vector((0.0, 0.0, CORE_Z))

    pylon_angles_deg = [-52.0, -8.0, 42.0, 138.0, 188.0, 232.0]

    for idx, deg in enumerate(pylon_angles_deg, start=1):
        az = math.radians(deg)
        base_r = 4.28
        bx, by = math.cos(az) * base_r, math.sin(az) * base_r
        inward_az = az + math.pi
        rot_z = Matrix.Rotation(inward_az, 4, 'Z')

        bm_base = bmesh.new()
        bmesh.ops.create_cube(bm_base, size=1.0, matrix=Matrix.Translation((bx, by, 0.28)) @ rot_z @ Matrix.Diagonal((1.28, 1.04, 0.56, 1.0)))
        bmesh.ops.create_cube(bm_base, size=1.0, matrix=Matrix.Translation((bx, by, 0.62)) @ rot_z @ Matrix.Diagonal((0.96, 0.84, 0.24, 1.0)))
        finalize_mesh_object(f"PylonAnchorPedestal_{idx:02d}", bm_base, mats["TitaniumDark"], parent=root, uv_scale=0.95, smooth=False, bevel_width=0.018)

        tilt = 0.36
        coil_frame = Matrix.Translation((bx, by, 0.72)) @ rot_z @ Matrix.Rotation(tilt, 4, 'Y')

        bm_flange = bmesh.new()
        for local_z in (0.04, 1.28):
            bmesh.ops.create_cone(bm_flange, cap_ends=True, cap_tris=False, segments=24, radius1=0.45, radius2=0.45, depth=0.10,
                                  matrix=coil_frame @ Matrix.Translation((0, 0, local_z)))
        for sy in (-0.53, 0.53):
            bmesh.ops.create_cube(bm_flange, size=1.0, matrix=Matrix.Translation((bx, by, 0.30)) @ rot_z @ Matrix.Translation((0.05, sy, 0.0)) @ Matrix.Diagonal((0.76, 0.04, 0.34, 1.0)))
        finalize_mesh_object(f"PylonBrassFlanges_{idx:02d}", bm_flange, mats["ForgedBrass"], parent=root, uv_scale=1.3, smooth=True, bevel_width=0.006)

        bm_coil = bmesh.new()
        uv_layer = bm_coil.loops.layers.uv.verify()
        c_segs = 32
        turns = 13
        sub_per_turn = 4
        h_segs = turns * sub_per_turn
        h_coil = 1.18
        rings = []
        for ih in range(h_segs + 1):
            t_norm = ih / h_segs
            zf = 0.07 + t_norm * h_coil
            phase = (ih % sub_per_turn) / float(sub_per_turn)
            rib_r = 0.345 + 0.056 * math.sin(phase * math.pi)
            ring = []
            for ic in range(c_segs):
                a = (ic / c_segs) * math.tau
                pt_world = coil_frame @ Vector((math.cos(a) * rib_r, math.sin(a) * rib_r, zf))
                ring.append(bm_coil.verts.new(pt_world))
            rings.append(ring)
        for ih in range(h_segs):
            v0, v1 = (ih / h_segs) * 1.0, ((ih + 1) / h_segs) * 1.0
            for ic in range(c_segs):
                icn = (ic + 1) % c_segs
                u0, u1 = (ic / c_segs) * 2.0, ((ic + 1) / c_segs) * 2.0
                f = bm_coil.faces.new((rings[ih][ic], rings[ih][icn], rings[ih + 1][icn], rings[ih + 1][ic]))
                for loop, uv in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
                    loop[uv_layer].uv = uv
        finalize_mesh_object(f"PylonCopperCoilDrum_{idx:02d}", bm_coil, mats["CopperCoil"], parent=root, smooth=True, preserve_uv=True)

        shoulder_pos = coil_frame @ Vector((0.0, 0.0, 1.42))
        bm_knuckle = bmesh.new()
        bmesh.ops.create_cube(bm_knuckle, size=1.0, matrix=coil_frame @ Matrix.Translation((0, 0, 1.42)) @ Matrix.Diagonal((0.46, 0.52, 0.36, 1.0)))
        bmesh.ops.create_cone(bm_knuckle, cap_ends=True, cap_tris=False, segments=20, radius1=0.18, radius2=0.18, depth=0.60,
                              matrix=coil_frame @ Matrix.Translation((0, 0, 1.50)) @ Matrix.Rotation(math.pi * 0.5, 4, 'X'))
        finalize_mesh_object(f"PylonShoulderKnuckle_{idx:02d}", bm_knuckle, mats["TitaniumDark"], parent=root, uv_scale=1.2, smooth=True, bevel_width=0.01)

        to_core = core_target - shoulder_pos
        dist_to_core = to_core.length
        arm_dir = to_core.normalized()
        up_ref = Vector((0.0, 0.0, 1.0))
        arm_side = arm_dir.cross(up_ref).normalized()
        arm_up = arm_side.cross(arm_dir).normalized()
        arm_rot = Matrix((
            (arm_side.x, arm_up.x, arm_dir.x, 0.0),
            (arm_side.y, arm_up.y, arm_dir.y, 0.0),
            (arm_side.z, arm_up.z, arm_dir.z, 0.0),
            (0.0, 0.0, 0.0, 1.0),
        ))
        arm_len = 0.96
        arm_frame = Matrix.Translation(shoulder_pos) @ arm_rot

        bm_arm = bmesh.new()
        for sx in (-0.13, 0.13):
            bmesh.ops.create_cube(bm_arm, size=1.0, matrix=arm_frame @ Matrix.Translation((sx, 0.04, arm_len * 0.5)) @ Matrix.Diagonal((0.09, 0.22, arm_len, 1.0)))
        bmesh.ops.create_cube(bm_arm, size=1.0, matrix=arm_frame @ Matrix.Translation((0.0, 0.04, arm_len * 0.85)) @ Matrix.Diagonal((0.34, 0.26, 0.24, 1.0)))
        finalize_mesh_object(f"PylonArticulatedArm_{idx:02d}", bm_arm, mats["TitaniumDark"], parent=root, uv_scale=1.2, smooth=False, bevel_width=0.008)

        bm_pist = bmesh.new()
        bmesh.ops.create_cone(bm_pist, cap_ends=True, cap_tris=False, segments=16, radius1=0.065, radius2=0.065, depth=0.68,
                              matrix=arm_frame @ Matrix.Translation((0.0, -0.15, 0.36)))
        bmesh.ops.create_cone(bm_pist, cap_ends=True, cap_tris=False, segments=16, radius1=0.038, radius2=0.038, depth=0.62,
                              matrix=arm_frame @ Matrix.Translation((0.0, -0.15, 0.68)))
        finalize_mesh_object(f"PylonHydraulicPiston_{idx:02d}", bm_pist, mats["MirrorChrome"], parent=root, uv_scale=1.5, smooth=True)

        bm_noz = bmesh.new()
        bmesh.ops.create_cone(bm_noz, cap_ends=True, cap_tris=False, segments=20, radius1=0.14, radius2=0.085, depth=0.42,
                              matrix=arm_frame @ Matrix.Translation((0.0, 0.02, arm_len + 0.18)))
        bmesh.ops.create_cone(bm_noz, cap_ends=True, cap_tris=False, segments=20, radius1=0.07, radius2=0.045, depth=0.18,
                              matrix=arm_frame @ Matrix.Translation((0.0, 0.02, arm_len + 0.44)))
        finalize_mesh_object(f"PylonLaserEmitterNozzle_{idx:02d}", bm_noz, mats["ForgedBrass"], parent=root, uv_scale=1.5, smooth=True)

        # Needle-sharp collimated cyan confinement laser beam terminating cleanly at core boundary (r ~ 0.34m)
        nozzle_tip_dist = arm_len + 0.51
        beam_len = max(0.5, dist_to_core - nozzle_tip_dist - 0.34)
        bm_beam = bmesh.new()
        bmesh.ops.create_cone(
            bm_beam, cap_ends=True, cap_tris=False, segments=12,
            radius1=0.011, radius2=0.006, depth=beam_len,
            matrix=arm_frame @ Matrix.Translation((0.0, 0.02, nozzle_tip_dist + beam_len * 0.5))
        )
        finalize_mesh_object(f"PylonPlasmaConfinementBeam_{idx:02d}", bm_beam, mats["LaserBeamCyan"], parent=root, uv_scale=1.0, smooth=True)

    return export_glb(os.path.join(OUT_DIR, "containment_pylons.glb"))


# ==============================================================================
# 4. CRYOGENIC DEWAR TANKS, OVERHEAD MANIFOLDS, GAUGES & SMOOTH S-CURVE HOSES
# ==============================================================================
def build_cryo_infrastructure():
    reset_scene()
    mats = get_materials()
    root = make_empty("CryoInfrastructureRoot")

    tank_ys = [-8.25, -6.40, -4.55, -2.70]
    for side_tag, sx, face_sign in [("L", -8.35, 1.0), ("R", 8.35, -1.0)]:
        bm_hdr = bmesh.new()
        add_tube_along_points(bm_hdr, [
            (sx - face_sign * 0.55, -9.6, 3.82),
            (sx - face_sign * 0.55, -1.6, 3.82),
        ], radius=0.17, segs=16, v_repeat=6.0)
        finalize_mesh_object(f"CryoWallHeaderMain_{side_tag}", bm_hdr, mats["CryoSteel"], parent=root, smooth=True, preserve_uv=True)

        for t_idx, ty in enumerate(tank_ys, start=1):
            tag = f"{side_tag}{t_idx}"
            bm_tank = bmesh.new()
            bmesh.ops.create_cone(bm_tank, cap_ends=True, cap_tris=False, segments=28, radius1=0.76, radius2=0.76, depth=2.35,
                                  matrix=Matrix.Translation((sx, ty, 1.65)))
            bmesh.ops.create_uvsphere(bm_tank, u_segments=28, v_segments=14, radius=0.76,
                                      matrix=Matrix.Translation((sx, ty, 2.82)) @ Matrix.Diagonal((1.0, 1.0, 0.52, 1.0)))
            bmesh.ops.create_uvsphere(bm_tank, u_segments=28, v_segments=14, radius=0.76,
                                      matrix=Matrix.Translation((sx, ty, 0.48)) @ Matrix.Diagonal((1.0, 1.0, 0.42, 1.0)))
            for leg_ang in (0.4, 2.4, 4.4):
                lx = sx + math.cos(leg_ang) * 0.56
                ly = ty + math.sin(leg_ang) * 0.56
                bmesh.ops.create_cube(bm_tank, size=1.0, matrix=Matrix.Translation((lx, ly, 0.24)) @ Matrix.Diagonal((0.16, 0.16, 0.48, 1.0)))
            finalize_mesh_object(f"CryoDewarTank_{tag}", bm_tank, mats["CryoSteel"], parent=root, uv_scale=0.82, smooth=True)

            bm_goose = bmesh.new()
            add_tube_along_points(bm_goose, eval_catmull_rom_chain([
                (sx, ty, 3.16),
                (sx, ty, 3.58),
                (sx - face_sign * 0.22, ty, 3.80),
                (sx - face_sign * 0.55, ty, 3.82),
            ], subdivisions=4), radius=0.11, segs=12, v_repeat=3.0)
            finalize_mesh_object(f"CryoGooseneckPipe_{tag}", bm_goose, mats["TitaniumDark"], parent=root, smooth=True, preserve_uv=True)

            bm_gauges = bmesh.new()
            for gz in (2.25, 1.78, 1.32):
                gx = sx + face_sign * 0.78
                bmesh.ops.create_cone(bm_gauges, cap_ends=True, cap_tris=False, segments=18, radius1=0.115, radius2=0.115, depth=0.09,
                                      matrix=Matrix.Translation((gx, ty - 0.14, gz)) @ Matrix.Rotation(math.pi * 0.5, 4, 'Y'))
            bmesh.ops.create_cone(bm_gauges, cap_ends=True, cap_tris=False, segments=16, radius1=0.15, radius2=0.15, depth=0.045,
                                  matrix=Matrix.Translation((sx + face_sign * 0.82, ty + 0.26, 1.55)) @ Matrix.Rotation(math.pi * 0.5, 4, 'Y'))
            finalize_mesh_object(f"CryoBrassGauges_{tag}", bm_gauges, mats["ForgedBrass"], parent=root, uv_scale=1.6, smooth=True)

    for side_tag, sx in [("L", -7.35), ("R", 7.35)]:
        for r_idx, ry in enumerate([4.85, 6.15, 7.45], start=5):
            bm_rt = bmesh.new()
            bmesh.ops.create_cone(bm_rt, cap_ends=True, cap_tris=False, segments=22, radius1=0.52, radius2=0.52, depth=2.65,
                                  matrix=Matrix.Translation((sx, ry, 1.55)))
            bmesh.ops.create_uvsphere(bm_rt, u_segments=22, v_segments=12, radius=0.52,
                                      matrix=Matrix.Translation((sx, ry, 2.88)) @ Matrix.Diagonal((1.0, 1.0, 0.5, 1.0)))
            finalize_mesh_object(f"CryoRearAccumulator_{side_tag}{r_idx}", bm_rt, mats["CryoSteel"], parent=root, uv_scale=0.9, smooth=True)

    hose_ctrl_paths = [
        [(-7.62, -8.25, 0.68), (-7.35, -8.10, 0.22), (-6.85, -7.85, 0.08), (-5.65, -7.35, 0.08), (-4.65, -5.85, 0.08), (-3.55, -4.15, 0.08), (-2.85, -3.45, 0.16)],
        [(-7.62, -6.40, 0.68), (-7.30, -6.30, 0.20), (-6.65, -6.05, 0.075), (-5.45, -5.35, 0.075), (-4.25, -4.15, 0.075), (-3.15, -3.35, 0.15)],
        [(-7.62, -4.55, 0.68), (-7.28, -4.40, 0.20), (-6.60, -3.95, 0.075), (-5.65, -2.55, 0.075), (-4.85, -1.25, 0.075), (-4.35, -0.68, 0.16)],
        [(-7.62, -2.70, 0.68), (-7.25, -2.45, 0.20), (-6.65, -1.65, 0.075), (-5.75, 0.15, 0.075), (-4.45, 1.85, 0.075), (-3.45, 2.68, 0.16)],
        [(7.62, -8.25, 0.68), (7.35, -8.10, 0.22), (6.85, -7.85, 0.08), (5.65, -7.35, 0.08), (4.65, -5.85, 0.08), (3.55, -4.15, 0.08), (2.85, -3.45, 0.16)],
        [(7.62, -6.40, 0.68), (7.30, -6.30, 0.20), (6.65, -6.05, 0.075), (5.45, -5.35, 0.075), (4.25, -4.15, 0.075), (3.15, -3.35, 0.15)],
        [(7.62, -4.55, 0.68), (7.28, -4.40, 0.20), (6.60, -3.95, 0.075), (5.65, -2.55, 0.075), (4.85, -1.25, 0.075), (4.35, -0.68, 0.16)],
        [(7.62, -2.70, 0.68), (7.25, -2.45, 0.20), (6.65, -1.65, 0.075), (5.75, 0.15, 0.075), (4.45, 1.85, 0.075), (3.45, 2.68, 0.16)],
        [(-1.85, -9.15, 0.18), (-1.35, -9.55, 0.07), (-0.85, -10.45, 0.07), (-0.68, -11.95, 0.07), (-0.62, -14.2, 0.07)],
        [(-1.72, -9.45, 0.14), (-1.15, -9.95, 0.06), (-0.68, -10.95, 0.06), (-0.50, -12.45, 0.06), (-0.46, -14.2, 0.06)],
        [(1.85, -9.15, 0.18), (1.35, -9.55, 0.07), (0.85, -10.45, 0.07), (0.68, -11.95, 0.07), (0.62, -14.2, 0.07)],
        [(1.72, -9.45, 0.14), (1.15, -9.95, 0.06), (0.68, -10.95, 0.06), (0.50, -12.45, 0.06), (0.46, -14.2, 0.06)],
    ]
    for idx, ctrl in enumerate(hose_ctrl_paths, start=1):
        smooth_pts = eval_catmull_rom_chain(ctrl, subdivisions=5)
        bm_hose = bmesh.new()
        add_tube_along_points(bm_hose, smooth_pts, radius=0.078 if idx <= 8 else 0.056, segs=12, u_repeat=1.0, v_repeat=14.0)
        finalize_mesh_object(f"CryoBraidedFloorHose_{idx:02d}", bm_hose, mats["CryoSteel"] if idx <= 8 else mats["TitaniumDark"], parent=root, smooth=True, preserve_uv=True)

    return export_glb(os.path.join(OUT_DIR, "cryo_infrastructure.glb"))


# ==============================================================================
# 5. FOREGROUND TWIN CURVED OPERATOR CONSOLES, TELEMETRY SCREENS, CHAIRS & LOUVERS
# ==============================================================================
def build_control_deck():
    reset_scene()
    mats = get_materials()
    root = make_empty("ControlDeckRoot")

    for side_tag, sign_x in [("Left", -1.0), ("Right", 1.0)]:
        bay_configs = [
            (sign_x * 2.10, -8.95, sign_x * -14.0, 1.38),
            (sign_x * 3.48, -9.32, sign_x * -28.0, 1.46),
            (sign_x * 4.74, -10.02, sign_x * -45.0, 1.40),
        ]
        for b_idx, (bx, by, yaw_deg, bw) in enumerate(bay_configs, start=1):
            yaw = math.radians(yaw_deg)
            rot = Matrix.Rotation(yaw, 4, 'Z')
            bay_frame = Matrix.Translation((bx, by, 0.0)) @ rot

            bm_desk = bmesh.new()
            bmesh.ops.create_cube(bm_desk, size=1.0, matrix=bay_frame @ Matrix.Translation((0.0, 0.05, 0.34)) @ Matrix.Diagonal((bw, 0.74, 0.68, 1.0)))
            bmesh.ops.create_cube(bm_desk, size=1.0, matrix=bay_frame @ Matrix.Translation((0.0, -0.28, 0.71)) @ Matrix.Rotation(0.22, 4, 'X') @ Matrix.Diagonal((bw * 0.98, 0.58, 0.10, 1.0)))
            bmesh.ops.create_cube(bm_desk, size=1.0, matrix=bay_frame @ Matrix.Translation((0.0, 0.12, 0.92)) @ Matrix.Rotation(0.46, 4, 'X') @ Matrix.Diagonal((bw, 0.44, 0.46, 1.0)))
            finalize_mesh_object(f"ConsoleDeskBay_{side_tag}_{b_idx}", bm_desk, mats["TitaniumDark"], parent=root, uv_scale=1.1, smooth=False, bevel_width=0.014)

            bm_trim = bmesh.new()
            bmesh.ops.create_cube(bm_trim, size=1.0, matrix=bay_frame @ Matrix.Translation((0.0, -0.54, 0.67)) @ Matrix.Diagonal((bw, 0.05, 0.04, 1.0)))
            bmesh.ops.create_cube(bm_trim, size=1.0, matrix=bay_frame @ Matrix.Translation((0.0, 0.20, 1.13)) @ Matrix.Diagonal((bw, 0.18, 0.035, 1.0)))
            finalize_mesh_object(f"ConsoleBrassTrim_{side_tag}_{b_idx}", bm_trim, mats["ForgedBrass"], parent=root, uv_scale=1.6, smooth=False)

            bm_keys = bmesh.new()
            for kx in (-bw * 0.28, 0.0, bw * 0.28):
                bmesh.ops.create_cube(bm_keys, size=1.0, matrix=bay_frame @ Matrix.Translation((kx, -0.30, 0.768)) @ Matrix.Rotation(0.22, 4, 'X') @ Matrix.Diagonal((bw * 0.22, 0.24, 0.025, 1.0)))
            finalize_mesh_object(f"ConsoleKeyMatrix_{side_tag}_{b_idx}", bm_keys, mats["WaveguideAmber"] if b_idx == 2 else mats["WaveguideCyan"], parent=root, uv_scale=2.2, smooth=False)

            right_world = rot @ Vector((1.0, 0.0, 0.0))
            up_world = (rot @ Matrix.Rotation(0.46, 4, 'X')) @ Vector((0.0, 0.0, 1.0))
            for s_sub, sx_off in enumerate((-bw * 0.25, bw * 0.25), start=1):
                scr_center = bay_frame @ Vector((sx_off, -0.108, 0.945))
                quad_id = (b_idx * 2 + s_sub + (0 if sign_x < 0 else 1)) % 4
                create_oriented_quad_screen(
                    f"ConsoleTelemetryScreen_{side_tag}_{b_idx}_{s_sub}",
                    center=scr_center,
                    right_vec=right_world,
                    up_vec=up_world,
                    width=bw * 0.43,
                    height=0.32,
                    quadrant_idx=quad_id,
                    mat=mats["TelemetryScreen"],
                    parent=root,
                )

            if b_idx in (1, 3):
                beacon_pos = bay_frame @ Vector((0.0, 0.20, 1.21))
                bm_bc = bmesh.new()
                bmesh.ops.create_cone(bm_bc, cap_ends=True, cap_tris=False, segments=16, radius1=0.06, radius2=0.052, depth=0.12,
                                      matrix=Matrix.Translation(beacon_pos))
                finalize_mesh_object(f"ConsoleAmberBeacon_{side_tag}_{b_idx}", bm_bc, mats["WaveguideAmber"], parent=root, uv_scale=1.5, smooth=True)

    chair_spots = [
        (-2.65, -10.15, 0.35),
        (-4.15, -10.75, 0.62),
        (2.65, -10.15, -0.35),
        (4.15, -10.75, -0.62),
    ]
    for idx, (cx, cy, cyaw) in enumerate(chair_spots, start=1):
        c_frame = Matrix.Translation((cx, cy, 0.0)) @ Matrix.Rotation(cyaw, 4, 'Z')
        bm_cbase = bmesh.new()
        bmesh.ops.create_cone(bm_cbase, cap_ends=True, cap_tris=False, segments=14, radius1=0.035, radius2=0.035, depth=0.46,
                              matrix=c_frame @ Matrix.Translation((0, 0, 0.25)))
        for leg in range(5):
            la = (leg / 5.0) * math.tau
            bmesh.ops.create_cube(bm_cbase, size=1.0,
                                  matrix=c_frame @ Matrix.Rotation(la, 4, 'Z') @ Matrix.Translation((0.16, 0, 0.06)) @ Matrix.Diagonal((0.32, 0.035, 0.035, 1.0)))
        finalize_mesh_object(f"OperatorChairStarBase_{idx:02d}", bm_cbase, mats["MirrorChrome"], parent=root, uv_scale=1.4, smooth=True)

        bm_cseat = bmesh.new()
        bmesh.ops.create_cube(bm_cseat, size=1.0, matrix=c_frame @ Matrix.Translation((0, 0.02, 0.48)) @ Matrix.Diagonal((0.50, 0.48, 0.08, 1.0)))
        bmesh.ops.create_cube(bm_cseat, size=1.0, matrix=c_frame @ Matrix.Translation((0, -0.23, 0.81)) @ Matrix.Rotation(-0.12, 4, 'X') @ Matrix.Diagonal((0.46, 0.07, 0.58, 1.0)))
        for arm_x in (-0.26, 0.26):
            bmesh.ops.create_cube(bm_cseat, size=1.0, matrix=c_frame @ Matrix.Translation((arm_x, 0.02, 0.64)) @ Matrix.Diagonal((0.045, 0.28, 0.04, 1.0)))
            bmesh.ops.create_cube(bm_cseat, size=1.0, matrix=c_frame @ Matrix.Translation((arm_x, 0.02, 0.55)) @ Matrix.Diagonal((0.035, 0.04, 0.16, 1.0)))
        finalize_mesh_object(f"OperatorChairSeat_{idx:02d}", bm_cseat, mats["DarkUpholstery"], parent=root, uv_scale=1.2, smooth=True, bevel_width=0.012)

    cal_spots = [
        ("CalibrationMirrorChrome", (6.05, 3.25, 0.0), mats["MirrorChrome"]),
        ("CalibrationForgedBrass", (6.45, 3.95, 0.0), mats["ForgedBrass"]),
        ("CalibrationGlazedCeramic", (6.05, 4.65, 0.0), mats["GlazedCeramic"]),
        ("CalibrationBrushedTitanium", (6.45, 5.35, 0.0), mats["TitaniumDark"]),
    ]
    for label, (px, py, _), smat in cal_spots:
        bm_ped = bmesh.new()
        bmesh.ops.create_cone(bm_ped, cap_ends=True, cap_tris=False, segments=12, radius1=0.26, radius2=0.21, depth=0.88,
                              matrix=Matrix.Translation((px, py, 0.44)))
        finalize_mesh_object(label + "_Pedestal", bm_ped, mats["TitaniumDark"], parent=root, uv_scale=1.1, smooth=False, bevel_width=0.01)

        bm_col = bmesh.new()
        add_gear_ring_bmesh(bm_col, 0.19, 0.05, 0.05, teeth=16, tooth_h=0.01, segs=36)
        for v in bm_col.verts:
            v.co.x += px
            v.co.y += py
            v.co.z += 0.90
        finalize_mesh_object(label + "_Collar", bm_col, mats["ForgedBrass"], parent=root, uv_scale=1.5, smooth=True)

        bm_sph = bmesh.new()
        bmesh.ops.create_uvsphere(bm_sph, u_segments=56, v_segments=36, radius=0.28, matrix=Matrix.Translation((px, py, 1.18)))
        finalize_mesh_object(label, bm_sph, smat, parent=root, uv_scale=1.2, smooth=True)

    for side_tag, side in [("Left", -1.0), ("Right", 1.0)]:
        cx, cy = side * 3.85, 8.55
        bm_lv = bmesh.new()
        bmesh.ops.create_cube(bm_lv, size=1.0, matrix=Matrix.Translation((cx - 1.35, cy, 2.2)) @ Matrix.Diagonal((0.14, 0.22, 4.1, 1.0)))
        bmesh.ops.create_cube(bm_lv, size=1.0, matrix=Matrix.Translation((cx + 1.35, cy, 2.2)) @ Matrix.Diagonal((0.14, 0.22, 4.1, 1.0)))
        bmesh.ops.create_cube(bm_lv, size=1.0, matrix=Matrix.Translation((cx, cy, 4.22)) @ Matrix.Diagonal((2.84, 0.22, 0.16, 1.0)))
        for idx in range(16):
            lx = cx - 1.16 + idx * (2.32 / 15.0)
            bmesh.ops.create_cube(
                bm_lv, size=1.0,
                matrix=Matrix.Translation((lx, cy, 2.18)) @ Matrix.Rotation(0.45 * side, 4, 'Z') @ Matrix.Diagonal((0.032, 0.20, 3.9, 1.0))
            )
        for w_idx in range(6):
            wx = cx - 1.0 + w_idx * 0.40
            bmesh.ops.create_cone(bm_lv, cap_ends=True, cap_tris=False, segments=8, radius1=0.011, radius2=0.011, depth=4.1,
                                  matrix=Matrix.Translation((wx, cy - 0.22, 2.2)) @ Matrix.Rotation(0.24 * side, 4, 'Y'))
        finalize_mesh_object(f"OpticalLouverArrays_{side_tag}", bm_lv, mats["MirrorChrome"], parent=root, uv_scale=0.9, smooth=True)

    return export_glb(os.path.join(OUT_DIR, "control_deck.glb"))


# ==============================================================================
# 6. KINETIC CONTAINMENT CELL FOR C++ JOLT PHYSICS (kinetic_ingot.glb)
# ==============================================================================
def build_kinetic_ingot():
    reset_scene()
    mats = get_materials()
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=0.36)
    finalize_mesh_object("KineticContainmentCell", bm, mats["ForgedBrass"], uv_scale=2.2, smooth=True, bevel_width=0.036)
    return export_glb(os.path.join(OUT_DIR, "kinetic_ingot.glb"))


if __name__ == "__main__":
    totals = [
        build_foundry_chamber(),
        build_chronos_gyroscope(),
        build_containment_pylons(),
        build_cryo_infrastructure(),
        build_control_deck(),
        build_kinetic_ingot(),
    ]
    total_meshes = sum(m for m, _ in totals)
    total_tris = sum(t for _, t in totals)
    print(f"[BLENDER] COMPLETE: {total_meshes} discrete glTF 3D Mesh objects | {total_tris} base triangles across 6 GLB assemblies.")
