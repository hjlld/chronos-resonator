#!/usr/bin/env python3
"""
Processes Nano Banana 3 generated base images into seamless tileable PBR texture sets
(Albedo, Tangent-Space Normal, Roughness, Metalness, Emissive, Instrument Atlas) and a
360-degree 2:1 Equirectangular Environment Map for the Casimir Chronos Resonator v2 scene.
"""
import os
import numpy as np
from PIL import Image

SRC_DIR = "/working_dir/c_d2c8ca6040ccdbf1/user_uploaded_files/ttl=63d/tool_generated"
OUT_DIR = "/working_dir/c_d2c8ca6040ccdbf1/artifacts/file_generation/ttl=63d/intermediate/casimir-chronos-resonator/assets/textures"

SOURCES = {
    "basalt": os.path.join(SRC_DIR, "watermarked_img_10525106123860385245.jpg"),
    "concrete": os.path.join(SRC_DIR, "watermarked_img_15495467660972308907.jpg"),
    "titanium": os.path.join(SRC_DIR, "watermarked_img_7832045876944090754.jpg"),
    "brass": os.path.join(SRC_DIR, "watermarked_img_4067226659350062513.jpg"),
    "env": os.path.join(SRC_DIR, "watermarked_img_4256502715414524043.jpg"),
    "waveguide": os.path.join(SRC_DIR, "watermarked_img_17717100048009176064.jpg"),
    "telemetry": os.path.join(SRC_DIR, "watermarked_img_14763885244306392203.jpg"),
    "yellow_crane": os.path.join(SRC_DIR, "watermarked_img_12357121742263970413.jpg"),
    "cryo_steel": os.path.join(SRC_DIR, "watermarked_img_3200945845493793724.jpg"),
    "copper_coil": os.path.join(SRC_DIR, "watermarked_img_17508613284856195410.jpg"),
}


def make_seamless_square(img_arr: np.ndarray, blend_frac: float = 0.06, size: int = 1024) -> np.ndarray:
    """Blends opposite edges smoothly so 2D UV tiling has zero hard border seams."""
    h, w, _ = img_arr.shape
    arr = img_arr.astype(np.float32)
    margin_y = max(4, int(h * 0.025))
    margin_x = max(4, int(w * 0.025))
    cropped = Image.fromarray(np.clip(arr[margin_y:h - margin_y, margin_x:w - margin_x], 0, 255).astype(np.uint8))
    arr = np.asarray(cropped.resize((size, size), Image.Resampling.LANCZOS), dtype=np.float32)
    h, w, _ = arr.shape
    bw = max(4, int(w * blend_frac))

    ramp = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, bw, dtype=np.float32))

    shifted_x = np.roll(arr, w // 2, axis=1)
    wx = np.ones((1, w, 1), dtype=np.float32)
    wx[0, :bw, 0] = ramp
    wx[0, -bw:, 0] = ramp[::-1]
    arr = arr * wx + shifted_x * (1.0 - wx)

    shifted_y = np.roll(arr, h // 2, axis=0)
    wy = np.ones((h, 1, 1), dtype=np.float32)
    wy[:bw, 0, 0] = ramp
    wy[-bw:, 0, 0] = ramp[::-1]
    arr = arr * wy + shifted_y * (1.0 - wy)
    return np.clip(arr, 0, 255).astype(np.uint8)


def height_to_normal(height_field: np.ndarray, strength: float = 3.2) -> np.ndarray:
    """Computes a wrap-around periodic tangent-space normal map (+X right, +Y up, +Z out)."""
    h = height_field.astype(np.float32) / 255.0
    dx = (
        3.0 * (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1))
        + 10.0 * (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1))
        + 3.0 * (np.roll(np.roll(h, -1, axis=0), -1, axis=1) - np.roll(np.roll(h, -1, axis=0), 1, axis=1))
        + 3.0 * (np.roll(np.roll(h, 1, axis=0), -1, axis=1) - np.roll(np.roll(h, 1, axis=0), 1, axis=1))
    ) / 32.0
    dy = (
        3.0 * (np.roll(h, -1, axis=0) - np.roll(h, 1, axis=0))
        + 10.0 * (np.roll(h, -1, axis=0) - np.roll(h, 1, axis=0))
        + 3.0 * (np.roll(np.roll(h, -1, axis=1), -1, axis=0) - np.roll(np.roll(h, -1, axis=1), 1, axis=0))
        + 3.0 * (np.roll(np.roll(h, 1, axis=1), -1, axis=0) - np.roll(np.roll(h, 1, axis=1), 1, axis=0))
    ) / 32.0

    nx = -dx * strength
    ny = dy * strength
    nz = np.ones_like(h)
    inv_len = 1.0 / np.maximum(1e-6, np.sqrt(nx * nx + ny * ny + nz * nz))
    rgb = np.stack([
        (nx * inv_len * 0.5 + 0.5) * 255.0,
        (ny * inv_len * 0.5 + 0.5) * 255.0,
        (nz * inv_len * 0.5 + 0.5) * 255.0,
    ], axis=-1)
    return np.clip(rgb, 0, 255).astype(np.uint8)


def luminance(rgb: np.ndarray) -> np.ndarray:
    f = rgb.astype(np.float32)
    return 0.2126 * f[:, :, 0] + 0.7152 * f[:, :, 1] + 0.0722 * f[:, :, 2]


def save_gray_rgb(gray: np.ndarray, path: str) -> None:
    g = np.clip(gray, 0, 255).astype(np.uint8)
    rgb = np.stack([g, g, g], axis=-1)
    Image.fromarray(rgb).save(path, optimize=True)


def build_all() -> None:
    os.makedirs(OUT_DIR, exist_ok=True)

    # 1. Basalt + Inlaid Brass Floor
    basalt_raw = np.asarray(Image.open(SOURCES["basalt"]).convert("RGB"))
    basalt = make_seamless_square(basalt_raw, blend_frac=0.04)
    Image.fromarray(basalt).save(os.path.join(OUT_DIR, "basalt_albedo.jpg"), quality=92, subsampling=0)
    r, g, b = basalt[:, :, 0].astype(np.float32), basalt[:, :, 1].astype(np.float32), basalt[:, :, 2].astype(np.float32)
    lum = luminance(basalt)
    brass_score = np.clip(((r - b) - 16.0) / 34.0, 0.0, 1.0) * np.clip((lum - 62.0) / 55.0, 0.0, 1.0)
    metalness_basalt = 8.0 + brass_score * 242.0
    stone_norm = np.clip((lum - 35.0) / 85.0, 0.0, 1.0)
    wet_basalt_rough = (0.08 + 0.21 * stone_norm) * 255.0
    brass_rough = 0.14 * 255.0
    roughness_basalt = wet_basalt_rough * (1.0 - brass_score) + brass_rough * brass_score
    normal_basalt = height_to_normal(lum * 0.75 + brass_score * 48.0, strength=3.6)
    Image.fromarray(normal_basalt).save(os.path.join(OUT_DIR, "basalt_normal.png"), optimize=True)
    save_gray_rgb(roughness_basalt, os.path.join(OUT_DIR, "basalt_roughness.png"))
    save_gray_rgb(metalness_basalt, os.path.join(OUT_DIR, "basalt_metalness.png"))

    # 2. Brutalist Board-Formed Concrete Vault
    concrete_raw = np.asarray(Image.open(SOURCES["concrete"]).convert("RGB"))
    concrete = make_seamless_square(concrete_raw, blend_frac=0.07)
    Image.fromarray(concrete).save(os.path.join(OUT_DIR, "concrete_albedo.jpg"), quality=90)
    lum_c = luminance(concrete)
    Image.fromarray(height_to_normal(lum_c, strength=4.2)).save(os.path.join(OUT_DIR, "concrete_normal.png"), optimize=True)
    rough_c = (0.92 - 0.30 * np.clip((lum_c - 40.0) / 130.0, 0.0, 1.0)) * 255.0
    save_gray_rgb(rough_c, os.path.join(OUT_DIR, "concrete_roughness.png"))

    # 3. CNC Brushed Titanium & Gunmetal Armor
    titanium_raw = np.asarray(Image.open(SOURCES["titanium"]).convert("RGB"))
    titanium = make_seamless_square(titanium_raw, blend_frac=0.04)
    Image.fromarray(titanium).save(os.path.join(OUT_DIR, "titanium_albedo.jpg"), quality=92, subsampling=0)
    lum_t = luminance(titanium)
    seam_mask = np.clip((lum_t - 42.0) / 38.0, 0.0, 1.0)
    Image.fromarray(height_to_normal(lum_t, strength=4.5)).save(os.path.join(OUT_DIR, "titanium_normal.png"), optimize=True)
    save_gray_rgb((0.48 - 0.24 * seam_mask) * 255.0, os.path.join(OUT_DIR, "titanium_roughness.png"))
    save_gray_rgb((0.25 + 0.68 * seam_mask) * 255.0, os.path.join(OUT_DIR, "titanium_metalness.png"))

    # 4. Horological Forged Brass
    brass_raw = np.asarray(Image.open(SOURCES["brass"]).convert("RGB"))
    brass = make_seamless_square(brass_raw, blend_frac=0.05)
    Image.fromarray(brass).save(os.path.join(OUT_DIR, "brass_albedo.jpg"), quality=92, subsampling=0)
    lum_b = luminance(brass)
    Image.fromarray(height_to_normal(lum_b, strength=3.8)).save(os.path.join(OUT_DIR, "brass_normal.png"), optimize=True)
    save_gray_rgb(np.clip(0.34 - 0.18 * (lum_b / 255.0), 0.08, 0.50) * 255.0, os.path.join(OUT_DIR, "brass_roughness.png"))
    save_gray_rgb(np.clip(0.84 + 0.14 * (lum_b / 255.0), 0.0, 1.0) * 255.0, os.path.join(OUT_DIR, "brass_metalness.png"))

    # 5. Quantum Waveguide Emissive Circuit Map
    wave_raw = np.asarray(Image.open(SOURCES["waveguide"]).convert("RGB"))
    hw, ww, _ = wave_raw.shape
    my, mx = int(hw * 0.025), int(ww * 0.025)
    wave_crop = Image.fromarray(wave_raw[my:hw - my, mx:ww - mx]).resize((1024, 1024), Image.Resampling.LANCZOS)
    wave_arr = np.clip((np.asarray(wave_crop, dtype=np.float32) - 18.0) * 1.18, 0.0, 255.0).astype(np.uint8)
    Image.fromarray(wave_arr).save(os.path.join(OUT_DIR, "waveguide_emissive.jpg"), quality=92, subsampling=0)

    # 6. 2x2 Operator Console Telemetry & Oscilloscope Atlas (do NOT roll/offset — preserve 2x2 screen quadrants!)
    tel_raw = np.asarray(Image.open(SOURCES["telemetry"]).convert("RGB"))
    ht, wt, _ = tel_raw.shape
    # Small symmetric trim only inside outer bezel
    tmy, tmx = int(ht * 0.012), int(wt * 0.012)
    tel_crop = Image.fromarray(tel_raw[tmy:ht - tmy, tmx:wt - tmx]).resize((1024, 1024), Image.Resampling.LANCZOS)
    tel_arr = np.clip((np.asarray(tel_crop, dtype=np.float32) - 10.0) * 1.12, 0.0, 255.0).astype(np.uint8)
    Image.fromarray(tel_arr).save(os.path.join(OUT_DIR, "telemetry_screens.jpg"), quality=92, subsampling=0)

    # 7. Industrial Safety-Ochre Yellow Painted Crane Steel
    yel_raw = np.asarray(Image.open(SOURCES["yellow_crane"]).convert("RGB"))
    yel = make_seamless_square(yel_raw, blend_frac=0.04, size=1024)
    Image.fromarray(yel).save(os.path.join(OUT_DIR, "yellow_crane_albedo.jpg"), quality=90, subsampling=0)
    lum_y = luminance(yel)
    yr, yb = yel[:, :, 0].astype(np.float32), yel[:, :, 2].astype(np.float32)
    # Paint is warm yellow (high R - B); chipped steel seams have low (R - B) -> exposed metal!
    paint_mask = np.clip(((yr - yb) - 35.0) / 75.0, 0.0, 1.0)
    Image.fromarray(height_to_normal(lum_y, strength=3.9)).save(os.path.join(OUT_DIR, "yellow_crane_normal.png"), optimize=True)
    save_gray_rgb((0.46 * paint_mask + 0.30 * (1.0 - paint_mask)) * 255.0, os.path.join(OUT_DIR, "yellow_crane_roughness.png"))
    save_gray_rgb((0.14 * paint_mask + 0.88 * (1.0 - paint_mask)) * 255.0, os.path.join(OUT_DIR, "yellow_crane_metalness.png"))

    # 8. Frosted Cryogenic Dewar Tank Stainless Steel
    cryo_raw = np.asarray(Image.open(SOURCES["cryo_steel"]).convert("RGB"))
    cryo = make_seamless_square(cryo_raw, blend_frac=0.05, size=1024)
    Image.fromarray(cryo).save(os.path.join(OUT_DIR, "cryo_steel_albedo.jpg"), quality=90, subsampling=0)
    lum_cr = luminance(cryo)
    # Bright white frost crystals (lum > 188) have higher roughness & lower metalness; brushed steel (110..185) is metallic
    frost_mask = np.clip((lum_cr - 182.0) / 52.0, 0.0, 1.0)
    Image.fromarray(height_to_normal(lum_cr, strength=4.2)).save(os.path.join(OUT_DIR, "cryo_steel_normal.png"), optimize=True)
    save_gray_rgb((0.30 * (1.0 - frost_mask) + 0.78 * frost_mask) * 255.0, os.path.join(OUT_DIR, "cryo_steel_roughness.png"))
    save_gray_rgb((0.86 * (1.0 - frost_mask) + 0.12 * frost_mask) * 255.0, os.path.join(OUT_DIR, "cryo_steel_metalness.png"))

    # 9. Wound Electromagnetic Copper Induction Coils
    cop_raw = np.asarray(Image.open(SOURCES["copper_coil"]).convert("RGB"))
    # Copper bars run horizontally; wrap horizontally & vertically with gentle seam
    cop = make_seamless_square(cop_raw, blend_frac=0.04, size=1024)
    Image.fromarray(cop).save(os.path.join(OUT_DIR, "copper_coil_albedo.jpg"), quality=92, subsampling=0)
    lum_cp = luminance(cop)
    groove_mask = np.clip((lum_cp - 48.0) / 55.0, 0.0, 1.0)
    Image.fromarray(height_to_normal(lum_cp, strength=5.0)).save(os.path.join(OUT_DIR, "copper_coil_normal.png"), optimize=True)
    save_gray_rgb((0.58 - 0.38 * groove_mask) * 255.0, os.path.join(OUT_DIR, "copper_coil_roughness.png"))
    save_gray_rgb((0.15 + 0.83 * groove_mask) * 255.0, os.path.join(OUT_DIR, "copper_coil_metalness.png"))

    # 10. 360° 2:1 Equirectangular Panorama Environment Map (2048 x 1024)
    env_img = Image.open(SOURCES["env"]).convert("RGB")
    ew, eh = env_img.size
    emy, emx = int(eh * 0.03), int(ew * 0.025)
    env_cropped = env_img.crop((emx, emy, ew - emx, eh - emy)).resize((2048, 1024), Image.Resampling.LANCZOS)
    env_arr = np.asarray(env_cropped, dtype=np.float32)
    bw_env = 96
    ramp_env = (0.5 - 0.5 * np.cos(np.linspace(0, np.pi, bw_env, dtype=np.float32)))[None, :, None]
    left_edge = env_arr[:, :bw_env, :].copy()
    right_edge = env_arr[:, -bw_env:, :].copy()
    avg_seam = 0.5 * (left_edge[:, 0:1, :] + right_edge[:, -1:, :])
    env_arr[:, :bw_env, :] = avg_seam * (1.0 - ramp_env) + left_edge * ramp_env
    env_arr[:, -bw_env:, :] = right_edge * (1.0 - ramp_env) + avg_seam * ramp_env

    pole_rows = 44
    for i in range(pole_rows):
        t = (i / float(pole_rows)) ** 1.5
        top_mean = env_arr[i, :, :].mean(axis=0, keepdims=True)
        bot_mean = env_arr[1023 - i, :, :].mean(axis=0, keepdims=True)
        env_arr[i, :, :] = top_mean * (1.0 - t) + env_arr[i, :, :] * t
        env_arr[1023 - i, :, :] = bot_mean * (1.0 - t) + env_arr[1023 - i, :, :] * t

    Image.fromarray(np.clip(env_arr, 0, 255).astype(np.uint8)).save(
        os.path.join(OUT_DIR, "foundry_env_equirect.jpg"), quality=92, subsampling=0
    )

    print(f"Generated {len(os.listdir(OUT_DIR))} PBR texture files in: {OUT_DIR}")
    for fn in sorted(os.listdir(OUT_DIR)):
        fp = os.path.join(OUT_DIR, fn)
        im = Image.open(fp)
        print(f"  {fn:32s} {im.size[0]:4d}x{im.size[1]:<4d}  {os.path.getsize(fp)/1024:7.1f} KB")


if __name__ == "__main__":
    build_all()
