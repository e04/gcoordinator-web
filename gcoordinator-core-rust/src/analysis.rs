use std::{collections::HashMap, f32::consts::PI};

const DEFAULT_NOZZLE: f32 = 0.4;
const DEFAULT_LAYER_HEIGHT: f32 = 0.2;
const DEFAULT_MULTIPLIER: f32 = 1.0;
const DEFAULT_FILAMENT: f32 = 1.75;

// Height band (multiples of layer height) where a previously printed bead can
// physically support a point above it.
const BED_CONTACT_Z_FACTOR: f32 = 1.35;
const MIN_SUPPORT_DZ_FACTOR: f32 = 0.15;
const MAX_SUPPORT_DZ_FACTOR: f32 = 1.90;
const IDEAL_SUPPORT_DZ_FACTOR: f32 = 1.25;

// Horizontal offset (multiples of bead width) mapping from safe to unsupported.
const SAFE_XY_RATIO: f32 = 0.35;
const UNSUPPORTED_XY_RATIO: f32 = 1.35;

// Thresholds for relaxing short bridges / small anchored arches.
const ANCHOR_RISK_THRESHOLD: f32 = 0.40;
const BRIDGE_STRAIGHTNESS_MIN: f32 = 0.65;
const BRIDGE_STRAIGHT_TARGET: f32 = 0.96;
const BRIDGE_SAFE_SPAN_WIDTHS: f32 = 3.0;
const BRIDGE_FAIL_SPAN_WIDTHS: f32 = 16.0;

// Volumetric flow rate thresholds (mm^3/s).
const FLOW_SAFE_MM3_S: f32 = 10.0;
const FLOW_MAX_MM3_S: f32 = 25.0;

// Local revisit cooling time thresholds (seconds).
const COOLING_SAFE_SEC: f32 = 10.0;
const COOLING_MIN_SEC: f32 = 2.0;

// Collision / double-extrusion thresholds.
const OVERLAP_Z_FACTOR: f32 = 0.40;
const OVERLAP_SAFE_XY_RATIO: f32 = 0.50;
const OVERLAP_HIT_XY_RATIO: f32 = 0.05;
const NOZZLE_CONE_TAN: f32 = 0.85; // ~40 deg nozzle tip taper
const TRAVEL_COLLISION_THRESHOLD: f32 = 0.25;

const MAX_SAMPLES_PER_SEGMENT: usize = 512;
const GRID_BIAS: i64 = 1 << 20;
const GRID_MASK: i64 = (1 << 21) - 1;

#[derive(Clone, Copy)]
pub(crate) struct TravelMove {
    pub a: [f32; 3],
    pub b: [f32; 3],
    pub after_segment: usize,
}

#[derive(Default)]
pub(crate) struct AnalysisOutput {
    pub overhang: Vec<f32>,
    pub collision: Vec<f32>,
    pub flow: Vec<f32>,
    pub cooling: Vec<f32>,
    pub travel_collision_positions: Vec<f32>,
    pub travel_collision_risks: Vec<f32>,
}

#[inline]
fn pack_cell(ix: i32, iy: i32, iz: i32) -> u64 {
    let x = ((ix as i64 + GRID_BIAS) & GRID_MASK) as u64;
    let y = ((iy as i64 + GRID_BIAS) & GRID_MASK) as u64;
    let z = ((iz as i64 + GRID_BIAS) & GRID_MASK) as u64;
    (x << 42) | (y << 21) | z
}

#[inline]
fn cell_coord(value: f32, size: f32) -> i32 {
    (value / size).floor() as i32
}

#[inline]
fn segment(positions: &[f32], index: usize) -> ([f32; 3], [f32; 3]) {
    let o = index * 6;
    (
        [positions[o], positions[o + 1], positions[o + 2]],
        [positions[o + 3], positions[o + 4], positions[o + 5]],
    )
}

#[inline]
fn dist3(a: [f32; 3], b: [f32; 3]) -> f32 {
    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    let dz = b[2] - a[2];
    (dx * dx + dy * dy + dz * dz).sqrt()
}

#[inline]
fn same_point(a: [f32; 3], b: [f32; 3]) -> bool {
    let dx = a[0] - b[0];
    let dy = a[1] - b[1];
    let dz = a[2] - b[2];
    dx * dx + dy * dy + dz * dz <= 1e-8
}

#[inline]
fn closest_xy_on_segment(p: [f32; 3], a: [f32; 3], b: [f32; 3]) -> ([f32; 3], f32, f32) {
    let vx = b[0] - a[0];
    let vy = b[1] - a[1];
    let len_sq = vx * vx + vy * vy;
    let t = if len_sq > 1e-12 {
        (((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / len_sq).clamp(0.0, 1.0)
    } else if b[2] >= a[2] {
        1.0
    } else {
        0.0
    };
    let q = [a[0] + vx * t, a[1] + vy * t, a[2] + (b[2] - a[2]) * t];
    let dxy = (p[0] - q[0]).hypot(p[1] - q[1]);
    (q, dxy, t)
}

#[inline]
fn support_eval(
    p: [f32; 3],
    a: [f32; 3],
    b: [f32; 3],
    bead_width: f32,
    layer_height: f32,
) -> Option<(f32, f32)> {
    let min_z = a[2].min(b[2]);
    let max_z = a[2].max(b[2]);
    let min_support_z = p[2] - MAX_SUPPORT_DZ_FACTOR * layer_height;
    let max_support_z = p[2] - MIN_SUPPORT_DZ_FACTOR * layer_height;
    if max_z < min_support_z || min_z > max_support_z {
        return None;
    }

    let (q, dxy, t_q) = closest_xy_on_segment(p, a, b);
    let dz = p[2] - q[2];
    if dz < MIN_SUPPORT_DZ_FACTOR * layer_height || dz > MAX_SUPPORT_DZ_FACTOR * layer_height {
        return None;
    }

    let xy_ratio = dxy / bead_width;
    if xy_ratio >= UNSUPPORTED_XY_RATIO {
        return None;
    }

    let r_xy = ((xy_ratio - SAFE_XY_RATIO) / (UNSUPPORTED_XY_RATIO - SAFE_XY_RATIO)).clamp(0.0, 1.0);
    let dz_ratio = dz / layer_height;
    let r_z = ((dz_ratio - IDEAL_SUPPORT_DZ_FACTOR)
        / (MAX_SUPPORT_DZ_FACTOR - IDEAL_SUPPORT_DZ_FACTOR))
        .clamp(0.0, 1.0);
    Some((r_xy.max(r_z), t_q))
}

#[inline]
fn overlap_collision_risk(
    p: [f32; 3],
    a: [f32; 3],
    b: [f32; 3],
    bead_width: f32,
    layer_height: f32,
) -> f32 {
    let max_dz = OVERLAP_Z_FACTOR * layer_height;
    if a[2].max(b[2]) < p[2] - max_dz || a[2].min(b[2]) > p[2] + max_dz {
        return 0.0;
    }
    let (q, dxy, _) = closest_xy_on_segment(p, a, b);
    if (p[2] - q[2]).abs() >= max_dz {
        return 0.0;
    }
    let xy_ratio = dxy / bead_width;
    if xy_ratio >= OVERLAP_SAFE_XY_RATIO {
        return 0.0;
    }
    ((OVERLAP_SAFE_XY_RATIO - xy_ratio) / (OVERLAP_SAFE_XY_RATIO - OVERLAP_HIT_XY_RATIO))
        .clamp(0.0, 1.0)
}

#[inline]
fn cone_collision_risk(
    p: [f32; 3],
    a: [f32; 3],
    b: [f32; 3],
    bead_width: f32,
    min_u: f32,
    max_u: f32,
    base_hit_factor: f32,
    warn_margin_factor: f32,
) -> f32 {
    if a[2].max(b[2]) < p[2] + min_u || a[2].min(b[2]) > p[2] + max_u {
        return 0.0;
    }
    let (q, dxy, _) = closest_xy_on_segment(p, a, b);
    let u = q[2] - p[2];
    if u < min_u || u > max_u {
        return 0.0;
    }
    let cone_u = u.max(0.0);
    let hit_r = base_hit_factor * bead_width + cone_u * NOZZLE_CONE_TAN;
    let warn_r = hit_r + warn_margin_factor * bead_width;
    if dxy >= warn_r {
        return 0.0;
    }
    ((warn_r - dxy) / (warn_r - hit_r)).clamp(0.0, 1.0)
}

fn insert_segment(
    grid: &mut HashMap<u64, Vec<u32>>,
    index: u32,
    a: [f32; 3],
    b: [f32; 3],
    cell_xy: f32,
    cell_z: f32,
) {
    let dx = (b[0] - a[0]).abs() / cell_xy;
    let dy = (b[1] - a[1]).abs() / cell_xy;
    let dz = (b[2] - a[2]).abs() / cell_z;
    let steps = (dx.max(dy).max(dz).ceil() as usize).clamp(1, 2048);

    let mut last_key = u64::MAX;
    for s in 0..=steps {
        let t = s as f32 / steps as f32;
        let x = a[0] + (b[0] - a[0]) * t;
        let y = a[1] + (b[1] - a[1]) * t;
        let z = a[2] + (b[2] - a[2]) * t;
        let key = pack_cell(
            cell_coord(x, cell_xy),
            cell_coord(y, cell_xy),
            cell_coord(z, cell_z),
        );
        if key != last_key {
            grid.entry(key).or_default().push(index);
            last_key = key;
        }
    }
}

struct Sample {
    segment: usize,
    pos: [f32; 3],
    arc_len: f32,
    risk: f32,
}

fn relax_bridges(samples: &mut [Sample], bead_width: f32, layer_height: f32) {
    let n = samples.len();
    let mut i = 0;
    while i < n {
        if samples[i].risk <= ANCHOR_RISK_THRESHOLD {
            i += 1;
            continue;
        }
        let start = i;
        while i < n && samples[i].risk > ANCHOR_RISK_THRESHOLD {
            i += 1;
        }
        let end = i;

        if start == 0 || end >= n {
            continue;
        }
        let anchor_a = &samples[start - 1];
        let anchor_b = &samples[end];
        let path_len = anchor_b.arc_len - anchor_a.arc_len;
        if path_len <= 0.0 {
            continue;
        }
        let chord = dist3(anchor_a.pos, anchor_b.pos);
        let z_diff = (anchor_b.pos[2] - anchor_a.pos[2]).abs();
        let straightness = chord / path_len;
        if straightness < BRIDGE_STRAIGHTNESS_MIN || z_diff > layer_height * 1.25 {
            continue;
        }

        let air_span = (path_len - bead_width).max(0.0);
        let span_risk = ((air_span / bead_width - BRIDGE_SAFE_SPAN_WIDTHS)
            / (BRIDGE_FAIL_SPAN_WIDTHS - BRIDGE_SAFE_SPAN_WIDTHS))
            .clamp(0.0, 1.0);
        let curve_penalty = ((BRIDGE_STRAIGHT_TARGET - straightness)
            / (BRIDGE_STRAIGHT_TARGET - BRIDGE_STRAIGHTNESS_MIN))
            .clamp(0.0, 1.0)
            * 0.45;
        let bridge_risk = (span_risk + curve_penalty).clamp(0.0, 1.0);

        for sample in &mut samples[start..end] {
            sample.risk = sample.risk.min(bridge_risk);
        }
    }
}

fn check_travel_collision(
    travel: TravelMove,
    positions: &[f32],
    grid: &HashMap<u64, Vec<u32>>,
    max_printed_z: f32,
    bead_width: f32,
    h: f32,
    cell_xy: f32,
    cell_z: f32,
    nozzle_cone_h: f32,
) -> f32 {
    if travel.after_segment == 0 {
        return 0.0;
    }
    let min_z = travel.a[2].min(travel.b[2]);
    if min_z > max_printed_z + 0.20 * h {
        return 0.0;
    }
    let len = dist3(travel.a, travel.b);
    let margin = (bead_width * 1.5).max(1.0);
    if len <= 2.0 * margin {
        return 0.0;
    }

    let usable = len - 2.0 * margin;
    let step = (bead_width * 0.5).max(0.5);
    let steps = ((usable / step).ceil() as usize).clamp(1, MAX_SAMPLES_PER_SEGMENT);
    let xy_radius = (((0.75 * bead_width + nozzle_cone_h * NOZZLE_CONE_TAN + 0.40 * bead_width)
        / cell_xy)
        .ceil() as i32)
        .clamp(1, 4);

    let mut worst = 0.0f32;
    for s in 0..=steps {
        let dist_from_start = margin + usable * (s as f32 / steps as f32);
        let t = dist_from_start / len;
        let p = [
            travel.a[0] + (travel.b[0] - travel.a[0]) * t,
            travel.a[1] + (travel.b[1] - travel.a[1]) * t,
            travel.a[2] + (travel.b[2] - travel.a[2]) * t,
        ];
        if p[2] > max_printed_z + 0.20 * h {
            continue;
        }
        let cx = cell_coord(p[0], cell_xy);
        let cy = cell_coord(p[1], cell_xy);
        let z_lo = cell_coord(p[2] - 0.20 * h, cell_z);
        let z_hi = cell_coord((p[2] + nozzle_cone_h).min(max_printed_z), cell_z);

        for iz in z_lo..=z_hi {
            for dx in -xy_radius..=xy_radius {
                for dy in -xy_radius..=xy_radius {
                    let key = pack_cell(cx + dx, cy + dy, iz);
                    let Some(bucket) = grid.get(&key) else {
                        continue;
                    };
                    for &j_u32 in bucket {
                        let (sa, sb) = segment(positions, j_u32 as usize);
                        let r = cone_collision_risk(
                            p,
                            sa,
                            sb,
                            bead_width,
                            -0.20 * h,
                            nozzle_cone_h,
                            0.75,
                            0.40,
                        );
                        if r > worst {
                            worst = r;
                            if worst >= 1.0 {
                                return 1.0;
                            }
                        }
                    }
                }
            }
        }
    }
    worst
}

/// Computes overhang, collision, volumetric flow rate, and cooling revisit risks
/// in `[0.0, 1.0]` for every extruding segment, plus colliding travel segments.
#[allow(clippy::too_many_arguments)]
pub(crate) fn analyze_toolpath(
    positions: &[f32],
    extrusions: &[f32],
    feedrates: &[f32],
    timestamps: &[f32],
    travels: &[TravelMove],
    nozzle_diameter: f32,
    layer_height: f32,
    extrusion_multiplier: f32,
    filament_diameter: f32,
) -> AnalysisOutput {
    let count = positions.len() / 6;
    if count == 0 {
        return AnalysisOutput::default();
    }

    let nozzle = if nozzle_diameter.is_finite() && nozzle_diameter > 0.0 {
        nozzle_diameter
    } else {
        DEFAULT_NOZZLE
    };
    let h = if layer_height.is_finite() && layer_height > 0.0 {
        layer_height
    } else {
        DEFAULT_LAYER_HEIGHT
    };
    let mult = if extrusion_multiplier.is_finite() && extrusion_multiplier > 0.0 {
        extrusion_multiplier
    } else {
        DEFAULT_MULTIPLIER
    };
    let filament = if filament_diameter.is_finite() && filament_diameter > 0.0 {
        filament_diameter
    } else {
        DEFAULT_FILAMENT
    };
    let bead_width = (nozzle * mult).max(1e-3);
    let filament_area = PI * (filament * 0.5).powi(2);

    let cell_xy = (bead_width * UNSUPPORTED_XY_RATIO).max(0.5);
    let cell_z = h.max(0.1);
    let sample_step = (bead_width * 0.5).max(0.25);
    let self_exclude_dist = bead_width * 2.0;
    let nozzle_cone_h = (4.0 * h).clamp(2.0, 4.0);
    let cone_xy_radius = (((bead_width + nozzle_cone_h * NOZZLE_CONE_TAN + 0.5 * bead_width)
        / cell_xy)
        .ceil() as i32)
        .clamp(1, 4);

    let mut out = AnalysisOutput {
        overhang: vec![0.0; count],
        collision: vec![0.0; count],
        flow: vec![0.0; count],
        cooling: vec![0.0; count],
        travel_collision_positions: Vec::new(),
        travel_collision_risks: Vec::new(),
    };

    let mut grid: HashMap<u64, Vec<u32>> = HashMap::with_capacity(count / 2 + 16);
    let mut seg_run = vec![0u32; count];
    let mut seg_end_arc = vec![0.0f32; count];
    let mut seg_start_times = vec![0.0f32; count];

    let mut run_id: u32 = 0;
    let mut run_arc: f32 = 0.0;
    let mut prev_end = [0.0f32; 3];
    let mut max_printed_z = f32::NEG_INFINITY;
    let mut travel_idx = 0usize;
    let mut run_samples: Vec<Sample> = Vec::new();

    let flush_run = |run_samples: &mut Vec<Sample>, overhang: &mut [f32]| {
        if run_samples.is_empty() {
            return;
        }
        relax_bridges(run_samples, bead_width, h);
        for s in run_samples.iter() {
            if s.risk > overhang[s.segment] {
                overhang[s.segment] = s.risk;
            }
        }
        run_samples.clear();
    };

    for i in 0..count {
        // Check travel moves that happen right before segment `i`.
        while travel_idx < travels.len() && travels[travel_idx].after_segment <= i {
            let tr = travels[travel_idx];
            travel_idx += 1;
            let risk = check_travel_collision(
                tr,
                positions,
                &grid,
                max_printed_z,
                bead_width,
                h,
                cell_xy,
                cell_z,
                nozzle_cone_h,
            );
            if risk > TRAVEL_COLLISION_THRESHOLD {
                out.travel_collision_positions.extend_from_slice(&tr.a);
                out.travel_collision_positions.extend_from_slice(&tr.b);
                out.travel_collision_risks.push(risk);
            }
        }

        let (a, b) = segment(positions, i);
        if i == 0 || !same_point(a, prev_end) {
            flush_run(&mut run_samples, &mut out.overhang);
            run_id += 1;
            run_arc = 0.0;
        }

        let len = dist3(a, b);
        let seg_start_arc = run_arc;
        run_arc += len;
        prev_end = b;

        seg_run[i] = run_id;
        seg_end_arc[i] = run_arc;

        // 1) Volumetric flow rate risk (mm^3/s).
        let de = extrusions.get(i).copied().unwrap_or(0.0);
        let feed = feedrates.get(i).copied().unwrap_or(0.0);
        if len > 1e-6 && de > 0.0 && feed > 0.0 {
            let vol_flow = de * filament_area * (feed / 60.0) / len;
            out.flow[i] =
                ((vol_flow - FLOW_SAFE_MM3_S) / (FLOW_MAX_MM3_S - FLOW_SAFE_MM3_S)).clamp(0.0, 1.0);
        }

        let seg_end_time = timestamps.get(i).copied().unwrap_or(0.0);
        let seg_duration = if feed > 0.0 { len / (feed / 60.0) } else { 0.0 };
        let seg_start_time = (seg_end_time - seg_duration).max(0.0);
        seg_start_times[i] = seg_start_time;

        let divisions = if len <= bead_width {
            1
        } else {
            ((len / sample_step).ceil() as usize).clamp(2, MAX_SAMPLES_PER_SEGMENT)
        };
        let sample_count = if divisions == 1 { 1 } else { divisions + 1 };

        let mut seg_collision = 0.0f32;
        let mut seg_cooling = 0.0f32;

        for s in 0..sample_count {
            let t = if sample_count == 1 {
                0.5
            } else {
                s as f32 / divisions as f32
            };
            let p = [
                a[0] + (b[0] - a[0]) * t,
                a[1] + (b[1] - a[1]) * t,
                a[2] + (b[2] - a[2]) * t,
            ];
            let p_arc = seg_start_arc + len * t;
            let p_time = seg_start_time + seg_duration * t;

            let cx = cell_coord(p[0], cell_xy);
            let cy = cell_coord(p[1], cell_xy);
            let cz = cell_coord(p[2], cell_z);

            // 2) Overhang & 3) Cooling (support search below p).
            let overhang_risk = if p[2] <= BED_CONTACT_Z_FACTOR * h {
                0.0
            } else {
                let z_lo = cell_coord(p[2] - MAX_SUPPORT_DZ_FACTOR * h, cell_z);
                let z_hi = cell_coord(p[2] - MIN_SUPPORT_DZ_FACTOR * h, cell_z).min(cz);
                let mut best_overhang = 1.0f32;
                let mut latest_support_time = -1.0f32;

                for iz in z_lo..=z_hi {
                    for dx in -1..=1 {
                        for dy in -1..=1 {
                            let key = pack_cell(cx + dx, cy + dy, iz);
                            let Some(bucket) = grid.get(&key) else {
                                continue;
                            };
                            for &j_u32 in bucket {
                                let j = j_u32 as usize;
                                if seg_run[j] == run_id && p_arc - seg_end_arc[j] < self_exclude_dist
                                {
                                    continue;
                                }
                                let (sa, sb) = segment(positions, j);
                                if let Some((r, t_q)) = support_eval(p, sa, sb, bead_width, h) {
                                    if r < best_overhang {
                                        best_overhang = r;
                                    }
                                    let j_start = seg_start_times[j];
                                    let j_end = timestamps.get(j).copied().unwrap_or(j_start);
                                    let q_time = j_start + (j_end - j_start) * t_q;
                                    if q_time > latest_support_time {
                                        latest_support_time = q_time;
                                    }
                                }
                            }
                        }
                    }
                }

                if latest_support_time >= 0.0 && feed > 0.0 && p_time > latest_support_time {
                    let dt = p_time - latest_support_time;
                    let c_risk = ((COOLING_SAFE_SEC - dt) / (COOLING_SAFE_SEC - COOLING_MIN_SEC))
                        .clamp(0.0, 1.0);
                    if c_risk > seg_cooling {
                        seg_cooling = c_risk;
                    }
                }
                best_overhang
            };

            run_samples.push(Sample {
                segment: i,
                pos: p,
                arc_len: p_arc,
                risk: overhang_risk,
            });

            // 4a) Same-layer double-extrusion / self-overlap collision.
            if seg_collision < 1.0 && max_printed_z >= p[2] - OVERLAP_Z_FACTOR * h {
                let z_same_lo = cell_coord(p[2] - OVERLAP_Z_FACTOR * h, cell_z);
                let z_same_hi = cell_coord(p[2] + OVERLAP_Z_FACTOR * h, cell_z);
                'same_layer: for iz in z_same_lo..=z_same_hi {
                    for dx in -1..=1 {
                        for dy in -1..=1 {
                            let key = pack_cell(cx + dx, cy + dy, iz);
                            let Some(bucket) = grid.get(&key) else {
                                continue;
                            };
                            for &j_u32 in bucket {
                                let j = j_u32 as usize;
                                if seg_run[j] == run_id && p_arc - seg_end_arc[j] < self_exclude_dist
                                {
                                    continue;
                                }
                                let (sa, sb) = segment(positions, j);
                                let r = overlap_collision_risk(p, sa, sb, bead_width, h);
                                if r > seg_collision {
                                    seg_collision = r;
                                    if seg_collision >= 1.0 {
                                        break 'same_layer;
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // 4b) Upward nozzle-cone collision (only when printing below already-printed geometry).
            if seg_collision < 1.0 && p[2] + 0.25 * h < max_printed_z {
                let z_up_lo = cell_coord(p[2] + 0.25 * h, cell_z);
                let z_up_hi = cell_coord((p[2] + nozzle_cone_h).min(max_printed_z), cell_z);
                'up_cone: for iz in z_up_lo..=z_up_hi {
                    for dx in -cone_xy_radius..=cone_xy_radius {
                        for dy in -cone_xy_radius..=cone_xy_radius {
                            let key = pack_cell(cx + dx, cy + dy, iz);
                            let Some(bucket) = grid.get(&key) else {
                                continue;
                            };
                            for &j_u32 in bucket {
                                let j = j_u32 as usize;
                                if seg_run[j] == run_id && p_arc - seg_end_arc[j] < self_exclude_dist
                                {
                                    continue;
                                }
                                let (sa, sb) = segment(positions, j);
                                let r = cone_collision_risk(
                                    p,
                                    sa,
                                    sb,
                                    bead_width,
                                    0.25 * h,
                                    nozzle_cone_h,
                                    1.0,
                                    0.5,
                                );
                                if r > seg_collision {
                                    seg_collision = r;
                                    if seg_collision >= 1.0 {
                                        break 'up_cone;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        out.collision[i] = seg_collision;
        out.cooling[i] = seg_cooling;
        max_printed_z = max_printed_z.max(a[2].max(b[2]));
        insert_segment(&mut grid, i as u32, a, b, cell_xy, cell_z);
    }

    flush_run(&mut run_samples, &mut out.overhang);

    // Check any trailing travel moves after the last extruding segment.
    while travel_idx < travels.len() {
        let tr = travels[travel_idx];
        travel_idx += 1;
        let risk = check_travel_collision(
            tr,
            positions,
            &grid,
            max_printed_z,
            bead_width,
            h,
            cell_xy,
            cell_z,
            nozzle_cone_h,
        );
        if risk > TRAVEL_COLLISION_THRESHOLD {
            out.travel_collision_positions.extend_from_slice(&tr.a);
            out.travel_collision_positions.extend_from_slice(&tr.b);
            out.travel_collision_risks.push(risk);
        }
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::TAU;

    fn push_seg(
        pos: &mut Vec<f32>,
        ext: &mut Vec<f32>,
        feed: &mut Vec<f32>,
        time: &mut Vec<f32>,
        clock: &mut f32,
        a: [f32; 3],
        b: [f32; 3],
        e: f32,
        f: f32,
    ) {
        let len = dist3(a, b);
        if f > 0.0 {
            *clock += len / (f / 60.0);
        }
        pos.extend_from_slice(&a);
        pos.extend_from_slice(&b);
        ext.push(e);
        feed.push(f);
        time.push(*clock);
    }

    #[test]
    fn first_layer_and_vertical_stack_are_safe() {
        let (mut pos, mut ext, mut feed, mut time) = (vec![], vec![], vec![], vec![]);
        let mut clock = 0.0;
        for layer in 1..=5 {
            let z = layer as f32 * 0.5;
            // Slow speed (100 mm/min => 12s per 20mm layer) so cooling and flow are safe.
            push_seg(
                &mut pos,
                &mut ext,
                &mut feed,
                &mut time,
                &mut clock,
                [0.0, 0.0, z],
                [20.0, 0.0, z],
                3.3,
                100.0,
            );
        }
        let out = analyze_toolpath(&pos, &ext, &feed, &time, &[], 0.8, 0.5, 1.0, 1.75);
        assert!(out.overhang.iter().all(|&r| r == 0.0));
        assert!(out.collision.iter().all(|&r| r == 0.0));
        assert!(out.flow.iter().all(|&r| r == 0.0));
        assert!(out.cooling.iter().all(|&r| r == 0.0));
    }

    #[test]
    fn progressive_overhang_scales_from_green_to_yellow_to_red() {
        let (mut pos, mut ext, mut feed, mut time) = (vec![], vec![], vec![], vec![]);
        let mut clock = 0.0;
        push_seg(&mut pos, &mut ext, &mut feed, &mut time, &mut clock, [0.0, 0.0, 0.5], [20.0, 0.0, 0.5], 1.0, 300.0);
        push_seg(&mut pos, &mut ext, &mut feed, &mut time, &mut clock, [0.0, 0.25, 1.0], [20.0, 0.25, 1.0], 1.0, 300.0);
        push_seg(&mut pos, &mut ext, &mut feed, &mut time, &mut clock, [0.0, 1.1, 1.5], [20.0, 1.1, 1.5], 1.0, 300.0);
        push_seg(&mut pos, &mut ext, &mut feed, &mut time, &mut clock, [0.0, 2.55, 2.0], [20.0, 2.55, 2.0], 1.0, 300.0);

        let out = analyze_toolpath(&pos, &ext, &feed, &time, &[], 1.0, 0.5, 1.0, 1.75);
        assert_eq!(out.overhang[0], 0.0);
        assert_eq!(out.overhang[1], 0.0);
        assert!((out.overhang[2] - 0.5).abs() < 0.05);
        assert_eq!(out.overhang[3], 1.0);
    }

    #[test]
    fn volumetric_flow_rate_detects_excessive_extrusion_speed() {
        // 1.75mm filament area ~= 2.405 mm^2.
        // Move 10mm with E=5mm => volume = 12.026 mm^3.
        // At F=300 (5 mm/s, dt=2s) => flow = 6.0 mm^3/s -> safe (0.0)
        // At F=900 (15 mm/s, dt=0.667s) => flow = 18.0 mm^3/s -> caution (~0.53)
        // At F=1500 (25 mm/s, dt=0.4s) => flow = 30.1 mm^3/s -> red (1.0)
        let (mut pos, mut ext, mut feed, mut time) = (vec![], vec![], vec![], vec![]);
        let mut clock = 0.0;
        push_seg(&mut pos, &mut ext, &mut feed, &mut time, &mut clock, [0.0, 0.0, 0.5], [10.0, 0.0, 0.5], 5.0, 300.0);
        push_seg(&mut pos, &mut ext, &mut feed, &mut time, &mut clock, [0.0, 5.0, 0.5], [10.0, 5.0, 0.5], 5.0, 900.0);
        push_seg(&mut pos, &mut ext, &mut feed, &mut time, &mut clock, [0.0, 10.0, 0.5], [10.0, 10.0, 0.5], 5.0, 1500.0);

        let out = analyze_toolpath(&pos, &ext, &feed, &time, &[], 0.8, 0.5, 1.0, 1.75);
        assert_eq!(out.flow[0], 0.0);
        assert!(out.flow[1] > 0.45 && out.flow[1] < 0.65, "got {}", out.flow[1]);
        assert_eq!(out.flow[2], 1.0);
    }

    #[test]
    fn cooling_detects_fast_revisit_on_small_layers() {
        let (mut pos, mut ext, mut feed, mut time) = (vec![], vec![], vec![], vec![]);
        let mut clock = 0.0;
        // Fast 10mm line at 600 mm/min (10 mm/s) => 1.0s per layer -> red (1.0).
        push_seg(&mut pos, &mut ext, &mut feed, &mut time, &mut clock, [0.0, 0.0, 0.5], [10.0, 0.0, 0.5], 1.0, 600.0);
        push_seg(&mut pos, &mut ext, &mut feed, &mut time, &mut clock, [0.0, 0.0, 1.0], [10.0, 0.0, 1.0], 1.0, 600.0);
        // Wait 12 seconds (simulate slow layer) before layer 3 -> green (0.0).
        clock += 12.0;
        push_seg(&mut pos, &mut ext, &mut feed, &mut time, &mut clock, [0.0, 0.0, 1.5], [10.0, 0.0, 1.5], 1.0, 600.0);

        let out = analyze_toolpath(&pos, &ext, &feed, &time, &[], 0.8, 0.5, 1.0, 1.75);
        assert_eq!(out.cooling[0], 0.0);
        assert_eq!(out.cooling[1], 1.0);
        assert_eq!(out.cooling[2], 0.0);
    }

    #[test]
    fn collision_detects_double_extrusion_descending_nozzle_and_travel_hit() {
        let (mut pos, mut ext, mut feed, mut time) = (vec![], vec![], vec![], vec![]);
        let mut clock = 0.0;
        // Build a 4-layer tall wall along x=10, y=0..20 (z = 0.5, 1.0, 1.5, 2.0).
        for layer in 1..=4 {
            let z = layer as f32 * 0.5;
            push_seg(&mut pos, &mut ext, &mut feed, &mut time, &mut clock, [10.0, 0.0, z], [10.0, 20.0, z], 2.0, 300.0);
        }
        // Double extrusion right on top of layer 4 at the same Z=2.0.
        push_seg(&mut pos, &mut ext, &mut feed, &mut time, &mut clock, [10.0, 0.0, 2.0], [10.0, 20.0, 2.0], 2.0, 300.0);
        // Descending extrusion cutting across the tall wall at z=0.5 (below already-printed z=2.0!).
        push_seg(&mut pos, &mut ext, &mut feed, &mut time, &mut clock, [0.0, 10.0, 0.5], [20.0, 10.0, 0.5], 2.0, 300.0);

        // Two travels after all 6 segments:
        // 1) At z=1.0 cutting through the wall at x=10 -> collision!
        // 2) At z=5.0 flying high above the wall -> safe!
        let travels = vec![
            TravelMove { a: [0.0, 10.0, 1.0], b: [20.0, 10.0, 1.0], after_segment: 6 },
            TravelMove { a: [0.0, 10.0, 5.0], b: [20.0, 10.0, 5.0], after_segment: 6 },
        ];

        let out = analyze_toolpath(&pos, &ext, &feed, &time, &travels, 0.8, 0.5, 1.0, 1.75);
        assert_eq!(out.collision[0], 0.0);
        assert_eq!(out.collision[3], 0.0);
        assert_eq!(out.collision[4], 1.0, "same-layer double extrusion should collide");
        assert_eq!(out.collision[5], 1.0, "extruding below printed wall should collide");
        assert_eq!(out.travel_collision_risks.len(), 1);
        assert_eq!(out.travel_collision_risks[0], 1.0);
    }

    #[test]
    fn spiral_cylinder_has_no_overhang_or_collision() {
        let (mut pos, mut ext, mut feed, mut time) = (vec![], vec![], vec![], vec![]);
        let mut clock = 0.0;
        let pts_per_turn = 72;
        let h = 0.5f32;
        let mut prev: Option<[f32; 3]> = None;
        for k in 0..=pts_per_turn {
            let theta = (k as f32 / pts_per_turn as f32) * TAU;
            let p = [20.0 * theta.cos(), 20.0 * theta.sin(), h];
            if let Some(a) = prev {
                push_seg(&mut pos, &mut ext, &mut feed, &mut time, &mut clock, a, p, 0.3, 600.0);
            }
            prev = Some(p);
        }
        for k in 1..=(6 * pts_per_turn) {
            let turn = k as f32 / pts_per_turn as f32;
            let theta = turn * TAU;
            let p = [20.0 * theta.cos(), 20.0 * theta.sin(), h + turn * h];
            if let Some(a) = prev {
                push_seg(&mut pos, &mut ext, &mut feed, &mut time, &mut clock, a, p, 0.3, 600.0);
            }
            prev = Some(p);
        }
        let out = analyze_toolpath(&pos, &ext, &feed, &time, &[], 0.8, 0.5, 1.0, 1.75);
        assert!(out.overhang.iter().all(|&r| r == 0.0));
        // Ignore the very first half-turn transition where spiral lifts off the flat base ring at z=h.
        assert!(out.collision[pts_per_turn * 2..].iter().all(|&r| r == 0.0));
    }
}
