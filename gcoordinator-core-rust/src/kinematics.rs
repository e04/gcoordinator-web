use crate::{compute, geometry::distance};
use std::f64::consts::FRAC_PI_2;

// Mode 1 nozzle tilt, 2 rotating bed, 3 tilting BC bed.
fn project([x, y, z, r, t]: [f64; 5], mode: u32) -> [f64; 6] {
    let (s, c) = t.sin_cos();
    if mode == 1 {
        let (u, v) = (FRAC_PI_2 - r).sin_cos();
        return [x, y, z, u * s, v * s, c];
    }
    let (u, v) = (-r).sin_cos();
    let (x, z) = if mode == 3 {
        (x * c - z * s, x * s + z * c)
    } else {
        (x, z)
    };
    let normal = if mode == 3 {
        [-v * s, -u * s, c]
    } else {
        [0., 0., 1.]
    };
    [
        x * v - y * u,
        x * u + y * v,
        z,
        normal[0],
        normal[1],
        normal[2],
    ]
}

#[no_mangle]
pub extern "C" fn kinematics(mode: u32, step: f64, pre: usize) -> i32 {
    compute(|v| {
        let mut rows = v.chunks_exact(5);
        let mut start: [f64; 5] = rows.next()?.try_into().ok()?;
        let mut previous = project(start, mode);
        let mut out = previous.to_vec();
        if mode == 1 {
            for row in rows {
                out.extend(project(row.try_into().ok()?, mode));
            }
            return Some(out);
        }
        if step <= 0. || pre == 0 || pre > 10000 {
            return None;
        }
        // Match 0.0.2: first distance starts in machine coordinates, subsequent
        // interpolations start at the last projected point.
        previous[..3].copy_from_slice(&start[..3]);
        let mut counts = Vec::new();
        for end in rows {
            let sample = |i: usize, n: usize| {
                std::array::from_fn(|j| (end[j] - start[j]) * i as f64 / n as f64 + start[j])
            };
            let mut length = 0.;
            for i in 1..=pre {
                let q = project(sample(i, pre), mode);
                length += distance(&previous, &q);
                previous = q;
            }
            let count = (length / step).ceil();
            if !count.is_finite() || count > 2_000_000. {
                return None;
            }
            let n = count as usize;
            counts.push(count);
            let mut last = sample(pre, pre);
            let mut q = previous;
            for i in 1..=n {
                last = sample(i, n);
                q = project(last, mode);
                out.extend(q)
            }
            start = last;
            start[..3].copy_from_slice(&q[..3]);
        }
        out.extend(counts);
        Some(out)
    })
}

#[no_mangle]
pub extern "C" fn extrusion(n: usize, area: f64, den: f64, mul: f64) -> i32 {
    compute(|v| {
        let (counts, xyz) = v.split_at_checked(n)?;
        let mut i = 0;
        let mut out = Vec::with_capacity(n);
        for &count in counts {
            let mut length = 0.;
            for _ in 0..count as usize {
                length += distance(xyz.get(i..i + 3)?, xyz.get(i + 3..i + 6)?);
                i += 3;
            }
            out.push(area * length / den * mul);
        }
        Some(out)
    })
}

#[no_mangle]
pub extern "C" fn path_extrusion(
    n: usize,
    mode: u8,
    nozzle: f64,
    height: f64,
    filament: f64,
    multiplier: f64,
) -> i32 {
    let settings = crate::settings::PathSettings {
        mode,
        nozzle,
        height,
        filament,
        multiplier,
        ..Default::default()
    };
    let (a, d, m) = settings.factors();
    extrusion(n, a, d, m)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tilted_bed_rotates_positions_and_normals() {
        let actual = project([1., 2., 3., FRAC_PI_2, FRAC_PI_2], 3);
        for (a, b) in actual.into_iter().zip([2., 3., 1., 0., 1., 0.]) {
            assert!((a - b).abs() < 1e-12);
        }
    }
}
