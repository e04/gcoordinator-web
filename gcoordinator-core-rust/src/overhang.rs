use std::collections::HashMap;

const DEFAULT_NOZZLE: f32 = 0.4;
const DEFAULT_LAYER_HEIGHT: f32 = 0.2;
const DEFAULT_MULTIPLIER: f32 = 1.0;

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

const MAX_SAMPLES_PER_SEGMENT: usize = 512;
const GRID_BIAS: i64 = 1 << 20;
const GRID_MASK: i64 = (1 << 21) - 1;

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
fn point_risk_against_segment(
    p: [f32; 3],
    a: [f32; 3],
    b: [f32; 3],
    bead_width: f32,
    layer_height: f32,
) -> f32 {
    // Reject quickly if the entire supporting segment is outside the vertical window.
    let min_z = a[2].min(b[2]);
    let max_z = a[2].max(b[2]);
    let min_support_z = p[2] - MAX_SUPPORT_DZ_FACTOR * layer_height;
    let max_support_z = p[2] - MIN_SUPPORT_DZ_FACTOR * layer_height;
    if max_z < min_support_z || min_z > max_support_z {
        return 1.0;
    }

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

    let qx = a[0] + vx * t;
    let qy = a[1] + vy * t;
    let qz = a[2] + (b[2] - a[2]) * t;

    let dz = p[2] - qz;
    if dz < MIN_SUPPORT_DZ_FACTOR * layer_height || dz > MAX_SUPPORT_DZ_FACTOR * layer_height {
        return 1.0;
    }

    let dxy = (p[0] - qx).hypot(p[1] - qy);
    let xy_ratio = dxy / bead_width;
    if xy_ratio >= UNSUPPORTED_XY_RATIO {
        return 1.0;
    }

    let r_xy = ((xy_ratio - SAFE_XY_RATIO) / (UNSUPPORTED_XY_RATIO - SAFE_XY_RATIO)).clamp(0.0, 1.0);
    let dz_ratio = dz / layer_height;
    let r_z = ((dz_ratio - IDEAL_SUPPORT_DZ_FACTOR)
        / (MAX_SUPPORT_DZ_FACTOR - IDEAL_SUPPORT_DZ_FACTOR))
        .clamp(0.0, 1.0);
    r_xy.max(r_z)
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
        let end = i; // exclusive

        // A bridge must be anchored at both ends inside the same continuous run.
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

        // Subtract one bead width for the two anchor edges.
        let air_span = (path_len - bead_width).max(0.0);
        let span_risk = ((air_span / bead_width - BRIDGE_SAFE_SPAN_WIDTHS)
            / (BRIDGE_FAIL_SPAN_WIDTHS - BRIDGE_SAFE_SPAN_WIDTHS))
            .clamp(0.0, 1.0);
        // Curved arches sag more easily than straight bridges, so keep a moderate penalty.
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

/// Computes a drop/overhang risk score in `[0.0, 1.0]` for each extruding segment.
/// `0.0` means safely supported (green), `0.5` moderate overhang (yellow), `1.0` unsupported (red).
pub(crate) fn analyze_overhang(
    positions: &[f32],
    nozzle_diameter: f32,
    layer_height: f32,
    extrusion_multiplier: f32,
) -> Vec<f32> {
    let count = positions.len() / 6;
    if count == 0 {
        return Vec::new();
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
    let bead_width = (nozzle * mult).max(1e-3);

    let cell_xy = (bead_width * UNSUPPORTED_XY_RATIO).max(0.5);
    let cell_z = h.max(0.1);
    let sample_step = (bead_width * 0.5).max(0.25);
    let self_exclude_dist = bead_width * 2.0;

    let mut risks = vec![0.0f32; count];
    let mut grid: HashMap<u64, Vec<u32>> = HashMap::with_capacity(count / 2 + 16);
    let mut seg_run = vec![0u32; count];
    let mut seg_end_arc = vec![0.0f32; count];

    let mut run_id: u32 = 0;
    let mut run_arc: f32 = 0.0;
    let mut prev_end = [0.0f32; 3];
    let mut run_samples: Vec<Sample> = Vec::new();

    let flush_run = |run_samples: &mut Vec<Sample>, risks: &mut [f32]| {
        if run_samples.is_empty() {
            return;
        }
        relax_bridges(run_samples, bead_width, h);
        for s in run_samples.iter() {
            if s.risk > risks[s.segment] {
                risks[s.segment] = s.risk;
            }
        }
        run_samples.clear();
    };

    for i in 0..count {
        let (a, b) = segment(positions, i);
        if i == 0 || !same_point(a, prev_end) {
            flush_run(&mut run_samples, &mut risks);
            run_id += 1;
            run_arc = 0.0;
        }

        let len = dist3(a, b);
        let seg_start_arc = run_arc;
        run_arc += len;
        prev_end = b;

        seg_run[i] = run_id;
        seg_end_arc[i] = run_arc;

        let divisions = if len <= bead_width {
            1
        } else {
            ((len / sample_step).ceil() as usize).clamp(2, MAX_SAMPLES_PER_SEGMENT)
        };
        let sample_count = if divisions == 1 { 1 } else { divisions + 1 };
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

            let risk = if p[2] <= BED_CONTACT_Z_FACTOR * h {
                0.0
            } else {
                let cx = cell_coord(p[0], cell_xy);
                let cy = cell_coord(p[1], cell_xy);
                let cz = cell_coord(p[2], cell_z);
                let z_lo = cell_coord(p[2] - MAX_SUPPORT_DZ_FACTOR * h, cell_z);
                let z_hi = cell_coord(p[2] - MIN_SUPPORT_DZ_FACTOR * h, cell_z).min(cz);

                let mut best = 1.0f32;
                'search: for iz in z_lo..=z_hi {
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
                                let r = point_risk_against_segment(p, sa, sb, bead_width, h);
                                if r < best {
                                    best = r;
                                    if best == 0.0 {
                                        break 'search;
                                    }
                                }
                            }
                        }
                    }
                }
                best
            };

            run_samples.push(Sample {
                segment: i,
                pos: p,
                arc_len: p_arc,
                risk,
            });
        }

        insert_segment(&mut grid, i as u32, a, b, cell_xy, cell_z);
    }

    flush_run(&mut run_samples, &mut risks);
    risks
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::TAU;

    fn push_seg(out: &mut Vec<f32>, a: [f32; 3], b: [f32; 3]) {
        out.extend_from_slice(&a);
        out.extend_from_slice(&b);
    }

    #[test]
    fn first_layer_and_vertical_stack_are_safe() {
        let mut pos = Vec::new();
        for layer in 1..=5 {
            let z = layer as f32 * 0.5;
            push_seg(&mut pos, [0.0, 0.0, z], [20.0, 0.0, z]);
        }
        let risks = analyze_overhang(&pos, 0.8, 0.5, 1.0);
        assert_eq!(risks.len(), 5);
        for (i, &r) in risks.iter().enumerate() {
            assert_eq!(r, 0.0, "layer {} should be safe, got {}", i + 1, r);
        }
    }

    #[test]
    fn progressive_overhang_scales_from_green_to_yellow_to_red() {
        // Bead width = 1.0, layer height = 0.5
        let mut pos = Vec::new();
        // Base layer at y = 0
        push_seg(&mut pos, [0.0, 0.0, 0.5], [20.0, 0.0, 0.5]);
        // Layer 2: small offset (0.25w) -> green (0.0)
        push_seg(&mut pos, [0.0, 0.25, 1.0], [20.0, 0.25, 1.0]);
        // Layer 3: moderate offset (+0.85w from layer 2) -> yellow (~0.5)
        push_seg(&mut pos, [0.0, 1.1, 1.5], [20.0, 1.1, 1.5]);
        // Layer 4: severe offset (+1.45w from layer 3) -> red (1.0)
        push_seg(&mut pos, [0.0, 2.55, 2.0], [20.0, 2.55, 2.0]);

        let risks = analyze_overhang(&pos, 1.0, 0.5, 1.0);
        assert_eq!(risks[0], 0.0);
        assert_eq!(risks[1], 0.0);
        assert!(
            (risks[2] - 0.5).abs() < 0.05,
            "expected ~0.5, got {}",
            risks[2]
        );
        assert_eq!(risks[3], 1.0);
    }

    #[test]
    fn vertical_air_gap_is_high_risk() {
        let mut pos = Vec::new();
        push_seg(&mut pos, [0.0, 0.0, 0.5], [20.0, 0.0, 0.5]);
        // Floating 2 layers above with no intermediate support.
        push_seg(&mut pos, [0.0, 0.0, 1.5], [20.0, 0.0, 1.5]);

        let risks = analyze_overhang(&pos, 0.8, 0.5, 1.0);
        assert_eq!(risks[0], 0.0);
        assert_eq!(risks[1], 1.0);
    }

    #[test]
    fn spiral_cylinder_is_safe_and_flared_cone_shows_risk() {
        let build_spiral = |dr_per_turn: f32| {
            let mut pos = Vec::new();
            let turns = 10;
            let pts_per_turn = 72;
            let total = turns * pts_per_turn;
            let h = 0.5f32;
            // Flat base ring on the build plate, followed by the continuous spiral.
            let mut prev: Option<[f32; 3]> = None;
            for k in 0..=pts_per_turn {
                let theta = (k as f32 / pts_per_turn as f32) * TAU;
                let p = [20.0 * theta.cos(), 20.0 * theta.sin(), h];
                if let Some(a) = prev {
                    push_seg(&mut pos, a, p);
                }
                prev = Some(p);
            }
            for k in 1..=total {
                let turn = k as f32 / pts_per_turn as f32;
                let theta = turn * TAU;
                let r = 20.0 + turn * dr_per_turn;
                let p = [r * theta.cos(), r * theta.sin(), h + turn * h];
                if let Some(a) = prev {
                    push_seg(&mut pos, a, p);
                }
                prev = Some(p);
            }
            pos
        };

        // Vertical spiral cylinder -> all safe.
        let vertical = analyze_overhang(&build_spiral(0.0), 0.8, 0.5, 1.0);
        assert!(
            vertical.iter().all(|&r| r == 0.0),
            "vertical spiral should be completely safe, max={}",
            vertical.iter().copied().fold(0.0f32, f32::max)
        );

        // Aggressive flare (1.2mm per turn with 0.8mm bead width) -> red on upper turns.
        let flared = analyze_overhang(&build_spiral(1.2), 0.8, 0.5, 1.0);
        let upper_avg = flared[216..].iter().sum::<f32>() / (flared.len() - 216) as f32;
        assert!(
            upper_avg > 0.9,
            "flared spiral should be high risk, avg={upper_avg}"
        );
    }

    #[test]
    fn short_crosshatch_bridge_is_relaxed_while_long_bridge_stays_risky() {
        // Layer 1: parallel bars spaced 2.0mm apart at z=0.5 (width=0.8).
        let mut pos = Vec::new();
        for k in 0..=10 {
            let x = k as f32 * 2.0;
            push_seg(&mut pos, [x, 0.0, 0.5], [x, 10.0, 0.5]);
        }
        // Layer 2: orthogonal line crossing all bars (short 1.2mm air spans) -> safe.
        push_seg(&mut pos, [0.0, 5.0, 1.0], [20.0, 5.0, 1.0]);

        // Also build two pillars 20mm apart and a long 20mm bridge across them.
        push_seg(&mut pos, [0.0, 30.0, 0.5], [0.0, 40.0, 0.5]);
        push_seg(&mut pos, [20.0, 30.0, 0.5], [20.0, 40.0, 0.5]);
        push_seg(&mut pos, [0.0, 35.0, 1.0], [20.0, 35.0, 1.0]);

        let risks = analyze_overhang(&pos, 0.8, 0.5, 1.0);
        let short_bridge_risk = risks[11];
        let long_bridge_risk = *risks.last().unwrap();
        assert!(
            short_bridge_risk < 0.2,
            "short crosshatch bridge should be safe, got {short_bridge_risk}"
        );
        assert!(
            long_bridge_risk > 0.9,
            "long 20mm bridge should be risky, got {long_bridge_risk}"
        );
    }

    #[test]
    fn unsupported_rising_ramp_does_not_self_support() {
        // A ramp rising in mid-air from z=2.0 to z=4.0 with nothing underneath.
        let mut pos = Vec::new();
        for k in 0..20 {
            let x0 = k as f32 * 0.5;
            let x1 = (k + 1) as f32 * 0.5;
            let z0 = 2.0 + k as f32 * 0.1;
            let z1 = 2.0 + (k + 1) as f32 * 0.1;
            push_seg(&mut pos, [x0, 0.0, z0], [x1, 0.0, z1]);
        }
        let risks = analyze_overhang(&pos, 0.8, 0.5, 1.0);
        assert!(risks.iter().all(|&r| r == 1.0));
    }
}
